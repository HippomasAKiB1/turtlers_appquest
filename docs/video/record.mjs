// Records the DailyNod demo video. Starts its own fresh Applink mock + server.
// Needs Playwright, which is not an app dependency: npm i --no-save playwright
// node docs/video/record.mjs --rehearse   (check every selector, no video)
// node docs/video/record.mjs              (record -> docs/video/out/dailynod-demo.webm)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

const REPO = join(import.meta.dirname, "../..");
const MOCK = process.env.APPLINK_MOCK ?? join(homedir(), ".claude/plugins/cache/applink/applink/1.0.0/scripts/mock-applink.mjs");
const REHEARSE = process.argv.includes("--rehearse");
const MP = 8189, SP = 3215, BASE = `http://127.0.0.1:${SP}`;
const OUT = join(import.meta.dirname, "out");
mkdirSync(OUT, { recursive: true });

const kids = [];
kids.push(spawn(process.execPath, [MOCK, "--port", String(MP)], { stdio: "ignore" }));
const demo = Object.fromEntries(Object.entries(parseEnv(readFileSync(join(REPO, ".env.demo"), "utf8")))
  .map(([k, v]) => [k, String(v).replace("127.0.0.1:8089", `127.0.0.1:${MP}`)]));
kids.push(spawn(process.execPath, ["src/server.ts"], {
  cwd: REPO, stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, ...demo, PORT: String(SP), DB_PATH: join(mkdtempSync(join(tmpdir(), "dailynod-rec-")), "demo.db"), NO_ANSWER_MS: "12000", ESCALATE_MS: "30000" },
}));
const cleanup = () => kids.forEach((k) => k.kill());
process.on("exit", cleanup);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; ; i++) { try { await fetch(`${BASE}/api/demo/state`); break; } catch { if (i > 80) throw new Error("server did not start"); await sleep(150); } }

/* ── overlays: cursor, caption, title cards ── */
async function overlays(page) {
  await page.evaluate(() => {
    if (document.getElementById("demo-cursor")) return;
    const c = document.createElement("div");
    c.id = "demo-cursor";
    c.innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3L19 12L12 13L9 20L5 3Z" fill="white" stroke="#1F2A44" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
    c.style.cssText = "position:fixed;z-index:999999;pointer-events:none;left:-40px;top:-40px;transition:left .08s,top .08s;filter:drop-shadow(1px 2px 2px rgba(0,0,0,.35))";
    document.body.appendChild(c);
    document.addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; });
    const b = document.createElement("div");
    b.id = "demo-caption";
    b.style.cssText = `position:fixed;z-index:999998;left:50%;bottom:28px;transform:translateX(-50%);max-width:1100px;
      padding:14px 26px;border-radius:12px;background:rgba(31,42,68,.94);color:#fff;font:500 23px/1.35 "Hind Siliguri",system-ui,sans-serif;
      text-align:center;opacity:0;transition:opacity .35s;pointer-events:none;box-shadow:0 6px 24px rgba(31,42,68,.25)`;
    document.body.appendChild(b);
  });
}
const T0 = Date.now();
async function caption(page, text, hold = 0) {
  if (text) console.log(`cue ${((Date.now() - T0) / 1000).toFixed(1)}s  ${text}`); // voice-over cue sheet (offset by page load)
  await page.waitForLoadState();
  await overlays(page); // re-inject after any navigation
  await page.evaluate((t) => { const b = document.getElementById("demo-caption"); if (t) b.textContent = t; b.style.opacity = t ? "1" : "0"; }, text);
  await sleep(text ? 900 + hold : 400);
}
async function card(page, title, sub, ms) {
  await page.evaluate(([t, s]) => {
    const d = document.createElement("div");
    d.id = "demo-card";
    d.style.cssText = `position:fixed;inset:0;z-index:999997;background:#EEF3F7;display:flex;flex-direction:column;justify-content:center;
      padding:0 160px;font-family:"Hind Siliguri",system-ui,sans-serif;color:#1F2A44;transition:opacity .6s`;
    d.innerHTML = `<div style="display:flex;align-items:center;gap:22px"><span style="width:54px;height:54px;border-radius:50%;background:#2E7D4F;box-shadow:16px 0 0 -4px #C98A00"></span>
      <span style="font:700 76px/1 'Hind Siliguri',sans-serif;letter-spacing:-.01em">DailyNod</span></div>
      <p style="font:600 38px/1.3 'Hind Siliguri',sans-serif;margin:40px 0 0;max-width:1000px">${t}</p>
      <p style="font:400 26px/1.45 'Hind Siliguri',sans-serif;margin:18px 0 0;color:#5B6478;max-width:1000px">${s}</p>`;
    document.body.appendChild(d);
  }, [title, sub]);
  await sleep(ms);
  await page.evaluate(() => { const d = document.getElementById("demo-card"); d.style.opacity = "0"; setTimeout(() => d.remove(), 700); });
  await sleep(700);
}

async function must(page, sel, label) {
  const el = page.locator(sel).first();
  if (!(await el.isVisible().catch(() => false))) throw new Error(`"${label}" not visible: ${sel}`);
  if (REHEARSE) console.log(`REHEARSAL OK: ${label}`);
  return el;
}
async function click(page, sel, label, after = 900) {
  const el = await must(page, sel, label);
  const box = await el.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
  await sleep(350);
  await el.click();
  await sleep(after);
}
async function type(page, sel, text, label) {
  await click(page, sel, label, 200);
  await (await must(page, sel, label)).pressSequentially(text, { delay: 55 });
  await sleep(350);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
  ...(REHEARSE ? {} : { recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } }),
});
const page = await context.newPage();
try {
  /* 1. Title */
  await page.goto(`${BASE}/`);
  await page.evaluate(() => document.fonts.ready);
  await overlays(page);
  await card(page, "Rokeya lives alone. Her son works in Dubai.",
    "If she falls on a Tuesday, who finds out before Friday? A daily “are you okay?” for parents who live alone, on any Banglalink phone.", REHEARSE ? 100 : 6500);

  /* 2. Sign-up with OTP consent */
  await caption(page, "Her son signs her up together with her, her phone in his hand.");
  await type(page, "#f-start [name=name]", "Rokeya Begum", "parent name");
  await type(page, "#f-start [name=msisdn]", "01911223344", "parent number");
  await type(page, "#f-start [name=childName]", "Tanvir", "child name");
  await click(page, "#f-start .check input", "consent tick", 500);
  await caption(page, "Applink OTP goes to her own phone. Entering it proves she agrees to Tk 2 a day.");
  await click(page, "#f-start button", "send code", 1600);
  await type(page, "#f-verify [name=otp]", "482913", "OTP");
  await click(page, "#f-verify button", "verify", 2200);
  await caption(page, "OTP verified: her Applink subscription is active.", 1200);

  /* 3. Caregivers join */
  await page.goto(`${BASE}/demo`);
  await page.evaluate(() => document.fonts.ready);
  await overlays(page);
  await sleep(1500);
  await caption(page, "Neighbours join by texting her family code. Any phone, no app.");
  await click(page, "#ph-rahim [data-sms=join]", "Rahim join", 1800);
  await click(page, "#ph-shila [data-sms=join]", "Shila join", 2200);

  /* 4. Morning check-in, she is fine */
  await caption(page, "Every morning one question reaches her phone. Shown as USSD on Applink's test server; live, it goes by SMS until Applink's USSD upgrade.", 1500);
  await click(page, "#go", "send check-in", 2200);
  await caption(page, "She presses 1: “Bhalo achi”, I'm fine.");
  await click(page, '#ph-parent .keys button:text-is("1")', "key 1", 500);
  await click(page, "#ph-parent .keys .call", "Send key", 2600);
  await caption(page, "Her son sees it on the dashboard. No phone call needed.", 1800);

  /* 5. Silence + phone off */
  await caption(page, "Another morning. Rahim's phone is switched off.");
  await click(page, "#ph-rahim [data-sms=power]", "Rahim power", 1200);
  await click(page, "#go", "send check-in again", 1500);
  await caption(page, "This time she doesn't answer. Silence is the alarm.");
  if (!REHEARSE) {
    await page.waitForFunction(() => [...document.querySelectorAll("#in li")].some((l) => l.textContent.includes("UNDELIVERABLE")), null, { timeout: 60_000 });
    await caption(page, "The alert to Rahim comes back undeliverable, so Shila is alerted at once.", 2600);
    await page.waitForFunction(() => document.querySelector("#ph-shila .body").textContent.includes("did not answer"), null, { timeout: 20_000 });
    await sleep(1500);

    /* 6. Shila acknowledges */
    await caption(page, "Shila replies NOD OK. The family knows help is on the way.");
    await click(page, "#ph-shila [data-sms=ok]", "Shila OK", 3800);

    /* 7. The Applink proof */
    // Real numbers from Applink's validating mock, not a slogan.
    const { n, ok } = await page.evaluate(async () => {
      const s = await (await fetch("/api/demo/state")).json();
      return { n: s.outbound.length, ok: s.outbound.filter((o) => o.verdict === "OK").length };
    });
    await caption(page, "");
    await page.evaluate(() => {
      for (const o of document.querySelectorAll(".wire ol")) o.style.fontSize = "16px";
      window.scrollTo({ top: document.querySelector(".wire").offsetTop - 24, behavior: "smooth" });
    });
    await sleep(1500);
    await caption(page, `${n} calls to Applink's validating mock: ${ok} accepted, ${n - ok} rejected. SMS + delivery reports, USSD, OTP, Subscription.`, 3800);
    // True as of 18 Dec 2026: query-base with the approved app's credentials. No SMS had been sent to a real handset yet.
    await caption(page, "On the real Applink: our app is approved, and our live API check returned S1000 Success.", 3000);
    await caption(page, "");
    await card(page, "Silence is the alarm.", "DailyNod on Applink · github.com/HippomasAKiB1/turtlers_appquest", 4500);
  }
  console.log(REHEARSE ? "REHEARSAL PASSED" : "recorded");
} catch (e) {
  console.error("DEMO ERROR:", e.message);
  process.exitCode = 1;
} finally {
  const video = page.video();
  await context.close();
  if (video) { copyFileSync(await video.path(), join(OUT, "dailynod-demo.webm")); console.log("video:", join(OUT, "dailynod-demo.webm")); }
  await browser.close();
  cleanup();
}
