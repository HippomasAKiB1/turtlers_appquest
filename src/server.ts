import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { enabledServices, queryBase } from "./applink.ts";
import { firstTime, one } from "./db.ts";
import * as S from "./service.ts";

const PORT = Number(process.env.PORT ?? 3000);
const APP_ID = process.env.APPLINK_APP_ID!;
const DEMO = process.env.DEMO === "1";
const MOCK_REPORT = process.env.MOCK_REPORT_URL; // e.g. http://127.0.0.1:8089/__report

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const inboundLog: { at: number; route: string; body: unknown }[] = []; // demo only: what "Applink" posted to us
const baseCache = { at: 0, size: null as number | null };

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64_000) throw new S.UserError("Body too large");
  }
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new S.UserError("Invalid JSON");
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Callback bodies come from outside our trust boundary: check shape and our applicationId. */
function callback(body: Record<string, unknown>, fields: string[]) {
  if (str(body.applicationId) && body.applicationId !== APP_ID) return null;
  for (const f of fields) if (!str(body[f])) return null;
  return body;
}

// Applink wants a fast S1000; the real work runs after the response.
const ack = (res: http.ServerResponse, work: () => Promise<unknown> | unknown) => {
  send(res, 200, { statusCode: "S1000", statusDetail: "Success" });
  Promise.resolve().then(work).catch((e) => console.error("[bhalo-achi] callback:", e));
};

async function route(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  const post = req.method === "POST";

  // ── Applink inbound callbacks (URLs registered in the Applink portal) ──
  if (post && path === "/applink/sms") {
    const b = callback(await readJson(req), ["sourceAddress", "message"]);
    if (!b) return send(res, 400, { statusCode: "E1312", statusDetail: "Bad callback" });
    if (!firstTime(str(b.requestId))) return send(res, 200, { statusCode: "S1000", statusDetail: "Duplicate" });
    return ack(res, () => S.onSms({ sourceAddress: str(b.sourceAddress), message: str(b.message) }));
  }
  if (post && path === "/applink/ussd") {
    const b = callback(await readJson(req), ["sourceAddress", "sessionId", "ussdOperation"]);
    if (!b) return send(res, 400, { statusCode: "E1312", statusDetail: "Bad callback" });
    if (!firstTime(str(b.requestId))) return send(res, 200, { statusCode: "S1000", statusDetail: "Duplicate" });
    return ack(res, () => S.onUssd({ sourceAddress: str(b.sourceAddress), message: str(b.message), sessionId: str(b.sessionId), ussdOperation: str(b.ussdOperation) }));
  }
  if (post && path === "/applink/subscription") {
    // Carries our API password: never log this body.
    const b = callback(await readJson(req), ["subscriberId", "status"]);
    if (!b) return send(res, 400, { statusCode: "E1312", statusDetail: "Bad callback" });
    return ack(res, () => S.onSubscription({ subscriberId: str(b.subscriberId), status: str(b.status) }));
  }

  // ── Web API ──
  if (post && path === "/api/enrol") {
    const b = await readJson(req);
    return send(res, 200, await S.startEnrol(str(b.name), str(b.childName), str(b.msisdn)));
  }
  if (post && path === "/api/enrol/verify") {
    const b = await readJson(req);
    return send(res, 200, await S.verifyEnrol(str(b.enrolId), str(b.otp)));
  }
  const m = path.match(/^\/api\/p\/([\w-]{36})(\/stop|\/checkin)?$/);
  if (m) {
    const p = S.parentByToken(m[1]);
    if (!p) return send(res, 404, { error: "Not found" });
    if (!m[2] && req.method === "GET") return send(res, 200, S.dashboard(p));
    if (post && m[2] === "/stop") { await S.stopService(p); return send(res, 200, { ok: true }); }
    if (post && m[2] === "/checkin" && DEMO) { await S.startCheckin(p); return send(res, 200, { ok: true }); }
  }

  // ── Demo-only: a phone simulator that plays the Applink side ──
  if (DEMO && path === "/api/demo/state") {
    const outbound = MOCK_REPORT ? ((await (await fetch(MOCK_REPORT)).json()) as { service: string; verdict: string; body: string }[]) : [];
    const parent = one<{ token: string; subscriber_id: string; name: string; code: string }>("SELECT token, subscriber_id, name, code FROM parents ORDER BY id DESC LIMIT 1");
    if (Date.now() - baseCache.at > 30_000) {
      baseCache.at = Date.now();
      try { baseCache.size = await queryBase(); } catch { /* not provisioned */ }
    }
    const baseSize = baseCache.size;
    return send(res, 200, {
      parent, baseSize, timings: S.T,
      outbound: outbound.map((r, i) => ({ i, service: r.service, verdict: r.verdict, body: JSON.parse(r.body || "{}") }))
        .map(({ body: { password, applicationId, ...rest }, ...r }) => ({ ...r, body: rest })),
      inbound: inboundLog.slice(-30),
    });
  }
  if (DEMO && post && path === "/api/demo/phone") {
    // Build the exact payload Applink would POST, then run it through the real callback handlers.
    const b = await readJson(req);
    const base = { version: "1.0", applicationId: APP_ID, sourceAddress: str(b.from), requestId: randomUUID().replace(/-/g, "") };
    if (b.type === "sms") {
      const body = { ...base, message: str(b.message), encoding: "0" };
      inboundLog.push({ at: Date.now(), route: "/applink/sms", body });
      await S.onSms(body);
    } else {
      const body = { ...base, message: str(b.message), sessionId: str(b.sessionId) || `${Date.now()}`, ussdOperation: str(b.op) || "mo-init", encoding: "440" };
      inboundLog.push({ at: Date.now(), route: "/applink/ussd", body });
      await S.onUssd(body);
    }
    return send(res, 200, { ok: true });
  }

  // ── Static files ──
  if (req.method === "GET") {
    const file = path === "/" ? "index.html" : path === "/demo" ? "demo.html" : normalize(path).replace(/^[/\\]+/, "");
    if (file.includes("..")) return send(res, 400, { error: "Bad path" });
    try {
      const data = await readFile(join("public", file));
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      return res.end(data);
    } catch { /* fall through */ }
  }
  send(res, 404, { error: "Not found" });
}

http
  .createServer((req, res) =>
    route(req, res).catch((e) => {
      if (e instanceof S.UserError) return send(res, 400, { error: e.message });
      console.error("[bhalo-achi]", e);
      send(res, 500, { error: "Something went wrong. Please try again." });
    }))
  .listen(PORT, () => {
    console.log(`Bhalo Achi on http://localhost:${PORT}${DEMO ? "  (demo: /demo)" : ""}`);
    console.log(`Applink services enabled: ${enabledServices().join(", ") || "none"}`);
  });

setInterval(() => S.sweep().catch((e) => console.error("[bhalo-achi] sweep:", e)), 2000);
