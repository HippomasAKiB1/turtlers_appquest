// End-to-end: the real server against Applink's validating mock (run unmodified).
// Mock path: APPLINK_MOCK env, else the local Claude Code plugin install.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { DatabaseSync } from "node:sqlite";

// The parent's morning question goes by USSD (demo) or SMS (live while Applink's USSD is paused); test/e2e-sms.test.ts runs this file as SMS.
const CHANNEL = process.env.E2E_CHANNEL === "sms" ? "sms" : "ussd";
const MOCK = process.env.APPLINK_MOCK ?? join(homedir(), ".claude/plugins/cache/applink/applink/1.0.0/scripts/mock-applink.mjs");
const MP = 41000 + Math.floor(Math.random() * 1000), SP = MP + 1000;
const M = `http://127.0.0.1:${MP}`, S = `http://127.0.0.1:${SP}`;
const dir = mkdtempSync(join(tmpdir(), "dailynod-e2e-"));
const kids: ChildProcess[] = [];

const RAHIM = "tel:8801911000001", SHILA = "tel:8801411000002";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | undefined | null | false>, what: string, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}
const post = async (path: string, body: unknown) => {
  const r = await fetch(S + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(j)}`);
  return j;
};
const get = async (url: string) => (await fetch(url)).json();
type Out = { service: string; verdict: string; body: { destinationAddresses?: string[]; message?: string; ussdOperation?: string; deliveryStatusRequest?: string } };
const outbound = async () => (await get(`${S}/api/demo/state`)).outbound as Out[];
const smsTo = async (addr: string) => (await outbound())
  .filter((o) => o.service === "sms-send" && o.body.destinationAddresses?.includes(addr)).map((o) => o.body.message ?? "");

let token = "", code = "", parent = "";
const dash = async () => get(`${S}/api/p/${token}`);
const phone = (from: string, type: "sms" | "ussd", message: string, extra: object = {}) =>
  post("/api/demo/phone", { from, type, message, ...extra });

let sid = 0;
/** Starts a check-in and answers it on the parent's phone, over whichever channel this run uses. */
async function checkinAndAnswer(key: string) {
  const n = (await outbound()).length;
  await post(`/api/p/${token}/checkin`, {});
  const q = await until(async () => (await outbound()).slice(n).find((o) => CHANNEL === "ussd"
    ? o.service === "ussd-send" && o.body.ussdOperation === "mt-init"
    : o.service === "sms-send" && o.body.destinationAddresses?.includes(parent)), "morning question");
  assert.match(q.body.message ?? "", /^DailyNod: Rokeya, kemon achen\?/);
  if (CHANNEL === "ussd") await phone(parent, "ussd", key, { op: "mo-cont", sessionId: `e2e-${++sid}` });
  else await phone(parent, "sms", `NOD ${key}`);
}

before(async () => {
  assert.ok(existsSync(MOCK), `Applink mock not found at ${MOCK}. Set APPLINK_MOCK (see README).`);
  kids.push(spawn(process.execPath, [MOCK, "--port", String(MP)], { stdio: "ignore" }));
  // Same profile as `npm run demo`, moved to spare ports with a throwaway DB and fast timings.
  const demo = Object.fromEntries(Object.entries(parseEnv(readFileSync(".env.demo", "utf8")))
    .map(([k, v]) => [k, String(v).replace("127.0.0.1:8089", `127.0.0.1:${MP}`)]));
  kids.push(spawn(process.execPath, ["src/server.ts"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, ...demo, CHECKIN_CHANNEL: CHANNEL, PORT: String(SP), DB_PATH: join(dir, "e2e.db"), NO_ANSWER_MS: "300", ESCALATE_MS: "2500" },
  }));
  await until(() => get(`${M}/__report`).then(() => true), "mock");
  await until(() => get(`${S}/api/demo/state`).then(() => true), "server");
});

after(() => {
  for (const k of kids) k.kill();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold the DB a moment */ }
});

test("sign-up with OTP consent, then two family members join by SMS", async () => {
  const { enrolId } = await post("/api/enrol", { name: "Rokeya", childName: "Tanvir", msisdn: "01911223344" });
  ({ token } = await post("/api/enrol/verify", { enrolId, otp: "123456" }));
  code = (await dash()).code;
  parent = (await get(`${S}/api/demo/state`)).parent.subscriber_id;
  assert.match(code, /^\d{4}$/);

  await phone(RAHIM, "sms", `NOD JOIN ${code} Rahim`);
  await phone(SHILA, "sms", `NOD JOIN ${code} Shila`);
  assert.deepEqual((await dash()).caregivers.map((c: { name: string }) => c.name), ["Rahim", "Shila"]);
  assert.match((await smsTo(SHILA))[0], /thank you Shila/);
});

test(`parent answers 3 by ${CHANNEL}: first caregiver alerted, NOD OK closes it`, async () => {
  await checkinAndAnswer("3");
  if (CHANNEL === "sms") await until(async () => (await smsTo(parent)).some((m) => m.includes("Help asche")), "parent told help is coming");
  const alert = await until(async () => (await smsTo(RAHIM)).find((m) => m.includes("ALERT")), "alert to Rahim");
  assert.match(alert, /Shorir kharap/);
  assert.ok(alert.length <= 160 && /^[\x20-\x7E]*$/.test(alert), "alert SMS is one ASCII part");
  assert.equal((await smsTo(SHILA)).filter((m) => m.includes("ALERT")).length, 0, "Shila not bothered yet");

  await phone(RAHIM, "sms", `NOD OK ${code}`);
  const cur = (await dash()).current;
  assert.equal(cur.state, "resolved");
  assert.equal(cur.closed_by, "Rahim");
});

test("delivery report: Rahim's phone is off, so Shila is alerted at once, not after the wait", async () => {
  await checkinAndAnswer("9");
  await until(async () => (await smsTo(RAHIM)).filter((m) => m.includes("SOS")).length === 1, "SOS to Rahim");
  const sent = await outbound();
  assert.equal(sent.findLast((o) => o.service === "sms-send" && o.body.destinationAddresses?.includes(RAHIM))?.body.deliveryStatusRequest, "1", "alerts ask for a delivery report");

  // The requestId Applink gave us for that SMS, as we stored it.
  const db = new DatabaseSync(join(dir, "e2e.db"), { readOnly: true });
  const { request_id } = db.prepare("SELECT request_id FROM alert_sends WHERE address = ? ORDER BY id DESC LIMIT 1").get(RAHIM) as { request_id: string };
  db.close();
  const report = { destinationAddress: RAHIM, timeStamp: "20261214090000", requestId: request_id, deliveryStatus: "UNDELIVERABLE" };
  const t0 = Date.now();
  for (let i = 0; i < 2; i++) { // redelivered report must count once
    const r = await fetch(`${S}/applink/sms-report`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report) });
    assert.equal((await r.json()).statusCode, "S1000");
  }
  await until(async () => (await smsTo(SHILA)).some((m) => m.includes("SOS")), "SOS to Shila", 2000);
  assert.ok(Date.now() - t0 < 2000, "did not wait for the 2.5 s escalation timer");
  const events = (await dash()).events.map((e: { text: string }) => e.text);
  assert.equal(events.filter((t: string) => t.includes("could not reach Rahim")).length, 1);
  await phone(SHILA, "sms", `NOD OK ${code}`);
  assert.equal((await dash()).current.closed_by, "Shila");
});

test("silence is the alarm: no answer escalates Rahim, then Shila, then unreached", async () => {
  await post(`/api/p/${token}/checkin`, {});
  await until(async () => (await dash()).current.state === "unreached", "unreached");
  assert.ok((await smsTo(RAHIM)).some((m) => m.includes("did not answer")), "Rahim told about silence");
  assert.ok((await smsTo(SHILA)).some((m) => m.includes("did not answer")), "Shila told after Rahim");
});

test("callbacks: forged or repeated payloads get S1000 and are ignored", async () => {
  const cb = async (path: string, body: object) => {
    const r = await fetch(S + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(r.status, 200, "always 200, or Applink redelivers");
    assert.equal((await r.json()).statusCode, "S1000");
  };
  const sms = { version: "1.0", applicationId: "APP_000375", encoding: "0" };
  const before = (await outbound()).length;
  await cb("/applink/sms", { ...sms, sourceAddress: "tel:all", message: `NOD JOIN ${code} Everyone`, requestId: "f1" });
  await cb("/applink/sms", { ...sms, applicationId: "APP_999999", sourceAddress: "tel:8801911000009", message: `NOD JOIN ${code} Eve`, requestId: "f2" });
  await cb("/applink/sms", "not json" as unknown as object);
  await cb("/applink/subscription", { applicationId: "APP_000375", password: "wrong", subscriberId: parent, status: "UNREGISTERED", timeStamp: "2612140900", version: "1.0" });
  await cb("/applink/subscription", { applicationId: "APP_000375", subscriberId: parent, status: "UNREGISTERED", timeStamp: "2612140901", version: "1.0" });
  await cb("/applink/ussd", { ...sms, sourceAddress: "tel:all", message: "*213#", sessionId: "s1", ussdOperation: "mo-init", requestId: "f3" });
  await cb("/applink/sms", { ...sms, sourceAddress: "tel:8801911000008", message: "NOD 1" }); // no requestId
  await sleep(300);
  assert.equal((await dash()).caregivers.length, 2, "no forged caregiver");
  assert.equal((await dash()).status, "active", "forged unsubscribe ignored");
  assert.equal((await outbound()).length, before, "nothing sent, nobody texted");

  // The same real message delivered twice is handled once.
  const join = { ...sms, sourceAddress: "tel:8801911000003", message: `NOD JOIN ${code} Nila`, requestId: "dup-1" };
  await cb("/applink/sms", join);
  await cb("/applink/sms", join);
  await until(async () => (await dash()).caregivers.length === 3, "Nila joins");
  await sleep(300);
  assert.equal((await smsTo("tel:8801911000003")).length, 1, "one welcome SMS");
});

test("guessing family codes stops after 5 tries; other sites cannot trigger an OTP", async () => {
  const guesser = "tel:8801911000077";
  for (let i = 0; i < 7; i++) await phone(guesser, "sms", `NOD JOIN ${String((Number(code) + 1 + i) % 10000).padStart(4, "0")} X`);
  assert.equal((await smsTo(guesser)).length, 5, "replies stop after 5 wrong codes");
  const r = await fetch(`${S}/api/enrol`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: '{"name":"a","childName":"b","msisdn":"01911223344"}' });
  assert.equal(r.status, 415);
});

test(CHANNEL === "sms" ? "parent texts NOD STOP: unsubscribed on Applink" : "stop from the dashboard unsubscribes on Applink", async () => {
  if (CHANNEL === "sms") await phone(parent, "sms", "NOD STOP");
  else await post(`/api/p/${token}/stop`, {});
  await until(async () => (await dash()).status === "stopped", "stopped");
});

test("Applink's mock accepted every request we made", async () => {
  const rep = (await get(`${M}/__report`)) as { service: string; verdict: string; problems: string[] }[];
  assert.deepEqual(rep.filter((r) => r.verdict !== "OK").map((b) => `${b.service}: ${b.problems.join("; ")}`), []);
  const used = new Set(rep.map((r) => r.service));
  for (const s of ["otp-request", "otp-verify", "sms-send", ...(CHANNEL === "ussd" ? ["ussd-send"] : [])]) assert.ok(used.has(s), `used ${s}`);
});
