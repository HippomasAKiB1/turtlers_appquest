import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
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
const ip = (req: http.IncomingMessage) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

// Applink's callback source IPs. Required in production; "off" only when a reverse proxy enforces it
// (behind a proxy the socket address is the proxy's).
const IPS = (process.env.APPLINK_CALLBACK_IPS ?? "").trim();
if (!DEMO && !IPS) throw new Error("Set APPLINK_CALLBACK_IPS to Applink's callback IPs (comma-separated), or to off if your proxy enforces them.");
const CALLBACK_IPS = new Set(IPS === "off" ? [] : IPS.split(",").map((s) => s.trim()).filter(Boolean));
const sha = (s: string) => createHash("sha256").update(s).digest();
const ourPassword = (s: string) => timingSafeEqual(sha(s), sha(process.env.APPLINK_PASSWORD ?? ""));

/**
 * Callback bodies are unauthenticated JSON from the internet. Returns null for anything we must
 * ignore: wrong source IP, bad JSON, someone else's applicationId or password, missing fields, a redelivery.
 */
async function callback(req: http.IncomingMessage, path: string, fields: string[], key = (b: Record<string, unknown>) => str(b.requestId)) {
  const drop = (why: string) => (console.warn(`[bhalo-achen] ignored ${path}: ${why}`), null); // never log the body
  if (CALLBACK_IPS.size && !CALLBACK_IPS.has(ip(req))) return drop("source IP not allowed");
  let b: Record<string, unknown>;
  try { b = await readJson(req); } catch { return drop("bad JSON"); }
  for (const f of fields) if (!str(b[f])) return drop(`missing ${f}`);
  // Fields the published contract marks "always sent" are required, so a forger cannot just leave them out.
  if (fields.includes("applicationId") && b.applicationId !== APP_ID) return drop("other applicationId");
  if (fields.includes("password") && !ourPassword(str(b.password))) return drop("wrong password");
  // We text sourceAddress back: it must be one person's tel: address, never tel:all.
  const from = str(b.sourceAddress);
  if (b.sourceAddress !== undefined && (!/^tel:[^\s,]{4,60}$/.test(from) || /^tel:all$/i.test(from))) return drop("bad sourceAddress");
  const k = key(b);
  if (k.length > 100) return drop("oversized key"); // bounds the idempotency table
  if (!firstTime(k)) return drop("duplicate");
  return b;
}

// Always 200 + S1000, even for payloads we ignore: anything else makes Applink redeliver them.
const ACK = { statusCode: "S1000", statusDetail: "Success" };
const ack = (res: http.ServerResponse, work: (() => Promise<unknown> | unknown) | null) => {
  send(res, 200, ACK);
  if (work) Promise.resolve().then(work).catch((e) => console.error("[bhalo-achen] callback:", e));
};

// shortcut: in-memory limits on OTP sign-ups (stop SMS bombing): 10 per IP and 300 overall per hour.
// Move to a shared store when multi-instance; behind a proxy, key on the trusted forwarded address.
const enrolHits = new Map<string, number[]>();
function tooManyEnrols(addr: string) {
  const t = Date.now(), fresh = (h: number[] = []) => h.filter((x) => t - x < 3600_000);
  if (enrolHits.size > 10_000) for (const [k, h] of enrolHits) if (!fresh(h).length) enrolHits.delete(k);
  const hits = [...fresh(enrolHits.get(addr)), t], all = [...fresh(enrolHits.get("*")), t];
  enrolHits.set(addr, hits);
  enrolHits.set("*", all);
  return hits.length > 10 || all.length > 300;
}

const HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN", // the demo page frames the dashboard
  "Referrer-Policy": "no-referrer", // the dashboard token is in the URL
};

async function route(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  const post = req.method === "POST";
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  if (path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
    // JSON only: a cross-site HTML form cannot send it, so other sites cannot trigger OTP SMS from visitors' browsers.
    if (post && !String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "Send JSON" });
  }

  // ── Applink inbound callbacks (URLs registered in the Applink portal) ──
  if (post && path === "/applink/sms") {
    const b = await callback(req, path, ["applicationId", "requestId", "sourceAddress", "message"]);
    return ack(res, b && (() => S.onSms({ sourceAddress: str(b.sourceAddress), message: str(b.message) })));
  }
  if (post && path === "/applink/ussd") {
    const b = await callback(req, path, ["applicationId", "requestId", "sourceAddress", "sessionId", "ussdOperation"]);
    return ack(res, b && (() => S.onUssd({ sourceAddress: str(b.sourceAddress), message: str(b.message), sessionId: str(b.sessionId), ussdOperation: str(b.ussdOperation) })));
  }
  if (post && path === "/applink/sms-report") {
    // Delivery report: no applicationId in the payload, so it only acts on requestIds we stored at send time.
    const b = await callback(req, path, ["requestId", "destinationAddress", "deliveryStatus"], (x) => `${str(x.requestId)}:${str(x.deliveryStatus)}`);
    return ack(res, b && (() => S.onDeliveryReport({ requestId: str(b.requestId), destinationAddress: str(b.destinationAddress), deliveryStatus: str(b.deliveryStatus) })));
  }
  if (post && path === "/applink/subscription") {
    // Carries our API password: never log this body.
    const b = await callback(req, path, ["applicationId", "password", "subscriberId", "status", "timeStamp"],
      (x) => `${str(x.subscriberId)}:${str(x.status)}:${str(x.timeStamp)}`);
    return ack(res, b && (() => S.onSubscription({ subscriberId: str(b.subscriberId), status: str(b.status) })));
  }

  // ── Web API ──
  if (post && path === "/api/enrol") {
    if (tooManyEnrols(ip(req))) throw new S.UserError("Too many sign-ups from this network. Please try again in an hour.");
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
    if (b.type === "report") {
      // Phone switched off: the network reports our latest alert to it as undeliverable.
      const sent = one<{ request_id: string; address: string }>("SELECT request_id, address FROM alert_sends WHERE address = ? ORDER BY id DESC LIMIT 1", str(b.from));
      if (sent) {
        const body = { destinationAddress: sent.address, timeStamp: new Date().toISOString().replace(/\D/g, "").slice(0, 14), requestId: sent.request_id, deliveryStatus: "UNDELIVERABLE" };
        inboundLog.push({ at: Date.now(), route: "/applink/sms-report", body });
        await S.onDeliveryReport(body);
      }
    } else if (b.type === "sms") {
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
      console.error("[bhalo-achen]", e);
      send(res, 500, { error: "Something went wrong. Please try again." });
    }))
  .listen(PORT, DEMO ? "127.0.0.1" : undefined, () => { // the demo exposes a dashboard token: keep it on this machine
    console.log(`Bhalo Achen on http://localhost:${PORT}${DEMO ? "  (demo: /demo)" : ""}`);
    console.log(`Applink services enabled: ${enabledServices().join(", ") || "none"}`);
  });

setInterval(() => S.sweep().catch((e) => console.error("[bhalo-achen] sweep:", e)), 2000);
