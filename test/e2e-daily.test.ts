// The automatic morning check-in: not before CHECKIN_HOUR (Dhaka time), exactly once a day, and not again after a restart.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

const MOCK = process.env.APPLINK_MOCK ?? join(homedir(), ".claude/plugins/cache/applink/applink/1.0.0/scripts/mock-applink.mjs");
const MP = 43000 + Math.floor(Math.random() * 1000), SP = MP + 1000, S = `http://127.0.0.1:${SP}`;
const dir = mkdtempSync(join(tmpdir(), "dailynod-daily-"));
const demo = Object.fromEntries(Object.entries(parseEnv(readFileSync(".env.demo", "utf8")))
  .map(([k, v]) => [k, String(v).replace("127.0.0.1:8089", `127.0.0.1:${MP}`)]));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = async (url: string) => (await fetch(url)).json();
async function until(fn: () => Promise<unknown>, what: string) {
  for (const end = Date.now() + 20_000; ; await sleep(150)) {
    try { if (await fn()) return; } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}

const mock = spawn(process.execPath, [MOCK, "--port", String(MP)], { stdio: "ignore" });
let server: ChildProcess | undefined;
async function start(hour: number) {
  server?.kill();
  await sleep(300);
  server = spawn(process.execPath, ["src/server.ts"], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, ...demo, CHECKIN_CHANNEL: "sms", DAILY_CHECKIN: "on", CHECKIN_HOUR: String(hour),
      PORT: String(SP), DB_PATH: join(dir, "daily.db"), NO_ANSWER_MS: "600000" },
  });
  await until(() => get(`${S}/api/demo/state`), "server");
}
let parent = "";
const morningSms = async () => ((await get(`${S}/api/demo/state`)).outbound as { service: string; body: { destinationAddresses?: string[]; message?: string } }[])
  .filter((o) => o.service === "sms-send" && o.body.destinationAddresses?.includes(parent) && o.body.message?.includes("kemon achen")).length;
const post = async (path: string, body: unknown) =>
  (await fetch(S + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

after(() => {
  server?.kill();
  mock.kill();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold the DB a moment */ }
});

test("daily check-in waits for the hour, fires once, and survives a restart without repeating", async () => {
  await start(24); // an hour that never comes
  const { enrolId } = await post("/api/enrol", { name: "Rokeya", childName: "Tanvir", msisdn: "01911223344" });
  await post("/api/enrol/verify", { enrolId, otp: "123456" });
  parent = (await get(`${S}/api/demo/state`)).parent.subscriber_id;
  await sleep(4500); // two sweeps
  assert.equal(await morningSms(), 0, "nothing before the check-in hour");

  await start(0); // the hour has come
  await until(async () => (await morningSms()) === 1, "the morning SMS");
  await sleep(4500);
  assert.equal(await morningSms(), 1, "once per day, not every sweep");

  await start(0); // restart the same day, same database
  await sleep(4500);
  assert.equal(await morningSms(), 1, "a restart does not send it again");
});
