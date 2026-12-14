import { randomInt, randomUUID } from "node:crypto";
import * as A from "./applink.ts";
import { one, all, run, log, type Parent, type Caregiver, type CheckinRow } from "./db.ts";
import { ANSWERS, checkinMenu, checkinSms, dialInMenu, parseSms, onAnswer, onTick, alertSms, onDeliveryReport as onDeliveryReportRule, weekPattern, type Checkin } from "./logic.ts";

const num = (v: string | undefined, d: number) => (v ? Number(v) : d);
export const T = {
  noAnswerMs: num(process.env.NO_ANSWER_MS, 2 * 3600_000),
  escalateMs: num(process.env.ESCALATE_MS, 30 * 60_000),
};
const CHANNEL = process.env.CHECKIN_CHANNEL === "sms" ? "sms" : "ussd"; // ussd = mt-init push
const CHECKIN_HOUR = num(process.env.CHECKIN_HOUR, 9);
const DAILY = process.env.DAILY_CHECKIN !== "off";
const SHORTCODE = process.env.SHORTCODE ?? "21213";
const PRICE = process.env.PRICE_TEXT ?? "Tk 2 per day";

/** Error whose message is safe to show the user. */
export class UserError extends Error {}

const now = () => Date.now();
const dhakaDay = (t = now()) => new Date(t + 6 * 3600_000).toISOString().slice(0, 10);
const dhakaHour = (t = now()) => new Date(t + 6 * 3600_000).getUTCHours();

export const parentByToken = (token: string) => one<Parent>("SELECT * FROM parents WHERE token = ?", token);
const parentByAddress = (addr: string) => one<Parent>("SELECT * FROM parents WHERE subscriber_id = ?", A.toTel(addr));
const parentByCode = (code: string) => one<Parent>("SELECT * FROM parents WHERE code = ? AND status = 'active'", code);
const caregiversOf = (pid: number) => all<Caregiver>("SELECT * FROM caregivers WHERE parent_id = ? ORDER BY joined_at, id", pid);
const latest = (pid: number) => one<CheckinRow>("SELECT * FROM checkins WHERE parent_id = ? ORDER BY id DESC LIMIT 1", pid);

const save = (id: number, c: Checkin, closedBy: string | null = null) =>
  run("UPDATE checkins SET state = ?, level = ?, due_at = ?, reason = ?, closed_by = COALESCE(?, closed_by) WHERE id = ?",
    c.state, c.level, c.due_at, c.reason, closedBy, id);

async function safely(pid: number, what: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    log(pid, "system", `${what} failed: ${(e as Error).message}`);
    console.error(`[dailynod] ${what}:`, (e as Error).message);
  }
}
const sms = (pid: number, to: string[], text: string) =>
  to.length ? safely(pid, "SMS", () => A.sendSms(to, text)) : Promise.resolve();

/* ── Enrolment: OTP proves the parent consents; verify activates the subscription ── */

const lastOtp = new Map<string, number>(); // shortcut: in-memory rate limit, move to DB/Redis when multi-instance

export async function startEnrol(name: string, childName: string, msisdn: string) {
  name = name?.trim().slice(0, 40); childName = childName?.trim().slice(0, 40);
  if (!name || !childName) throw new UserError("Please fill in both names.");
  if (!/^[\x20-\x7E]+$/.test(name)) throw new UserError("Parent name in English letters please (SMS/USSD are ASCII).");
  if (!/^(?:\+?88)?01[49]\d{8}$/.test(msisdn?.replace(/[\s-]/g, "") ?? "")) {
    throw new UserError("Enter a Banglalink number (019 or 014).");
  }
  const tel = A.toTel(msisdn);
  if (now() - (lastOtp.get(tel) ?? 0) < 60_000) throw new UserError("Please wait a minute before asking for another code.");
  if (lastOtp.size > 10_000) for (const [k, t] of lastOtp) if (now() - t > 60_000) lastOtp.delete(k);
  lastOtp.set(tel, now());
  const res = await A.requestOtp(tel);
  const id = randomUUID();
  run("INSERT INTO enrolments (id, reference_no, name, child_name, created_at) VALUES (?, ?, ?, ?, ?)",
    id, String(res.referenceNo), name, childName, now());
  return { enrolId: id, price: PRICE };
}

export async function verifyEnrol(enrolId: string, otp: string) {
  const e = one<{ reference_no: string; name: string; child_name: string; created_at: number; attempts: number }>(
    "SELECT * FROM enrolments WHERE id = ?", enrolId);
  if (!e) throw new UserError("Sign-up not found. Please start again.");
  if (now() - e.created_at > 5 * 60_000) throw new UserError("The code expired. Please start again.");
  if (e.attempts >= 3) throw new UserError("Too many tries. Please start again.");
  if (!/^\d{4,8}$/.test(otp ?? "")) throw new UserError("Enter the code from the SMS.");
  run("UPDATE enrolments SET attempts = attempts + 1 WHERE id = ?", enrolId);
  try {
    const res = await A.verifyOtp(e.reference_no, otp);
    const sub = A.toTel(String(res.subscriberId));
    run("DELETE FROM enrolments WHERE id = ?", enrolId);
    const existing = one<Parent>("SELECT * FROM parents WHERE subscriber_id = ?", sub);
    if (existing) {
      run("UPDATE parents SET name = ?, child_name = ?, status = 'active', consent_at = ? WHERE id = ?",
        e.name, e.child_name, now(), existing.id);
      log(existing.id, "system", `Re-subscribed with consent (OTP verified).`);
      return { token: existing.token };
    }
    let code: string;
    do code = String(randomInt(1000, 10000)); while (one("SELECT 1 FROM parents WHERE code = ?", code));
    const token = randomUUID();
    const r = run("INSERT INTO parents (subscriber_id, name, child_name, code, token, status, consent_at) VALUES (?, ?, ?, ?, ?, 'active', ?)",
      sub, e.name, e.child_name, code, token, now());
    log(Number(r.lastInsertRowid), "system", `${e.name} subscribed with consent (OTP verified, ${PRICE}). Family code ${code}.`);
    return { token };
  } catch (err) {
    if (err instanceof A.ApplinkError && ["E1850", "E1851", "E1855"].includes(err.code)) {
      throw new UserError(err.code === "E1850" ? "Wrong code, try again." : "The code expired. Please start again.");
    }
    throw err;
  }
}

export async function stopService(p: Parent) {
  const res = await A.unregister(p.subscriber_id);
  // S1000 only means "processed" (Applink's sample: S1000 + "not registered"); the state is in subscriptionStatus.
  if (!String(res.subscriptionStatus ?? "").toUpperCase().startsWith("UNREG")) {
    throw new UserError("Applink did not confirm the stop. Please try again.");
  }
  run("UPDATE parents SET status = 'stopped' WHERE id = ?", p.id);
  log(p.id, "system", "Service stopped (unsubscribed).");
}

/* ── Daily check-in ── */

export async function startCheckin(p: Parent) {
  const t = now();
  // shortcut: app-generated numeric sessionId for mt-init; confirm the expected format with Applink support.
  const sessionId = CHANNEL === "ussd" ? `${t}${randomInt(100, 1000)}` : null;
  run("INSERT INTO checkins (parent_id, day, session_id, state, level, due_at, reason, started_at) VALUES (?, ?, ?, 'waiting', -1, ?, NULL, ?)",
    p.id, dhakaDay(t), sessionId, t + T.noAnswerMs, t);
  log(p.id, "checkin", `Morning check-in sent to ${p.name} (${CHANNEL.toUpperCase()}).`);
  if (sessionId) await safely(p.id, "USSD push", () => A.sendUssd(sessionId, p.subscriber_id, checkinMenu(p.name), "mt-init"));
  else await sms(p.id, [p.subscriber_id], checkinSms(p.name, SHORTCODE));
}

async function answer(p: Parent, code: string, via: string) {
  let row = latest(p.id);
  if (!row || row.state === "ok" || row.state === "resolved") {
    if (code === "1" && row && row.day === dhakaDay()) return; // already fine today
    const t = now();
    const r = run("INSERT INTO checkins (parent_id, day, state, level, due_at, started_at) VALUES (?, ?, 'waiting', -1, ?, ?)",
      p.id, dhakaDay(t), t + T.noAnswerMs, t);
    row = one<CheckinRow>("SELECT * FROM checkins WHERE id = ?", Number(r.lastInsertRowid))!;
  }
  const next = onAnswer(row, code, now());
  save(row.id, next, next.state === "resolved" ? p.name : null);
  log(p.id, "answer", `${p.name} pressed ${code}: ${ANSWERS[code]} (${via}).`);
  if (next.state === "resolved" && row.state !== "resolved") {
    await sms(p.id, notified(p.id, row.level), `DailyNod: ${p.name} just answered "fine". No need to go. Thank you!`);
  }
  if (next.state === "alert") await sweep();
}

const notified = (pid: number, level: number) => caregiversOf(pid).slice(0, level + 1).map((c) => c.address);

let busy = false;
/** Runs every few seconds: starts due daily check-ins and advances escalations. Restart-safe (state is in SQLite). */
export async function sweep() {
  if (busy) return;
  busy = true;
  try {
    const t = now();
    if (DAILY && dhakaHour(t) >= CHECKIN_HOUR) {
      for (const p of all<Parent>("SELECT * FROM parents WHERE status = 'active' AND id NOT IN (SELECT parent_id FROM checkins WHERE day = ?)", dhakaDay(t))) {
        await startCheckin(p);
      }
    }
    for (const row of all<CheckinRow>("SELECT * FROM checkins WHERE state IN ('waiting','alert') AND due_at <= ?", t)) {
      const p = one<Parent>("SELECT * FROM parents WHERE id = ?", row.parent_id)!;
      if (p.status !== "active") { save(row.id, { ...row, state: "resolved" }, "Service stopped"); continue; } // opted out: no more messages
      const cgs = caregiversOf(p.id);
      const { next, notify } = onTick(row, t, cgs.length, T);
      save(row.id, next);
      if (row.state === "waiting") log(p.id, "alert", `${p.name} did not answer. Silence is the alarm.`);
      if (notify !== null) {
        const cg = cgs[notify];
        log(p.id, "alert", `SMS alert sent to ${cg.name} (${next.reason}).`);
        await safely(p.id, "SMS", async () => {
          const res = await A.sendSms([cg.address], alertSms(p.name, next.reason ?? "", p.code, SHORTCODE), true);
          run("INSERT INTO alert_sends (request_id, address, checkin_id, level) VALUES (?, ?, ?, ?)",
            String(res.requestId ?? ""), cg.address, row.id, notify);
        });
      }
      if (next.state === "unreached") log(p.id, "alert", `No caregiver confirmed yet. ${p.child_name}, please call ${p.name}.`);
    }
  } finally {
    busy = false;
  }
}

/* ── Applink callbacks ── */

export type SmsCallback = { sourceAddress: string; message: string; requestId?: string };
export type UssdCallback = { sourceAddress: string; message: string; sessionId: string; ussdOperation: string };

// Family codes are 4 digits so they are easy to type on a button phone; guessing is stopped here instead.
// shortcut: in-memory, move to a shared store when multi-instance.
const wrongCodes = new Map<string, number[]>();
function guessing(from: string) {
  const t = now(), recent = (wrongCodes.get(from) ?? []).filter((x) => t - x < 3600_000);
  if (wrongCodes.size > 10_000) wrongCodes.clear();
  wrongCodes.set(from, recent);
  return recent.length >= 5;
}
const wrongCode = (from: string) => wrongCodes.set(from, [...(wrongCodes.get(from) ?? []), now()]);
const MAX_CAREGIVERS = 5;

const HELP = `DailyNod: family members text NOD JOIN <family code> <your name> to ${SHORTCODE}. Parents: NOD 1 fine, NOD 2 medicine, NOD 3 unwell, NOD 9 SOS.`;

export async function onSms(cb: SmsCallback) {
  const from = A.toTel(cb.sourceAddress);
  if (from.toLowerCase() === "tel:all") return; // never a real sender: refuse before it can become a caregiver
  const cmd = parseSms(cb.message);
  const parent = parentByAddress(from);

  if (cmd.kind === "answer" && parent?.status === "active") {
    await answer(parent, cmd.code, "SMS");
    return sms(parent.id, [from], `DailyNod: ${REPLY[cmd.code]}`); // an SMS answer needs a visible "got it"
  }
  if (cmd.kind === "leave" && parent?.status === "active") {
    try {
      await stopService(parent);
    } catch (e) { // a consent action must never fail silently
      log(parent.id, "system", `Stop by SMS failed: ${(e as Error).message}`);
      return sms(parent.id, [from], `DailyNod: we could not stop the service just now. Please text NOD STOP to ${SHORTCODE} again.`);
    }
    return sms(0, [from], "DailyNod: service bondho. No more check-ins or charges. Your family can sign you up again.");
  }
  // An answer we cannot match means a parent's reply is lost and caregivers get a false alarm: make it visible.
  if (cmd.kind === "answer") console.warn(`[dailynod] answer "${cmd.code}" from unmatched sender ${A.mask(from)}`);

  if ((cmd.kind === "join" || cmd.kind === "ok") && guessing(from)) return; // 5 wrong codes in an hour: stop answering

  if (cmd.kind === "join") {
    const p = parentByCode(cmd.code);
    if (!p || p.subscriber_id === from) {
      wrongCode(from);
      return sms(0, [from], `DailyNod: family code ${cmd.code} not found. Check the code and try again.`);
    }
    const already = one("SELECT 1 FROM caregivers WHERE parent_id = ? AND address = ?", p.id, from);
    if (!already && caregiversOf(p.id).length >= MAX_CAREGIVERS) {
      return sms(p.id, [from], `DailyNod: ${p.name} already has ${MAX_CAREGIVERS} family members signed up. Ask one to text NOD STOP first.`);
    }
    const name = cmd.name || `Caregiver ${from.slice(-3)}`;
    run("INSERT OR IGNORE INTO caregivers (parent_id, address, name, joined_at) VALUES (?, ?, ?, ?)", p.id, from, name, now());
    log(p.id, "join", `${name} joined as caregiver #${caregiversOf(p.id).length}.`);
    return sms(p.id, [from], `DailyNod: thank you ${name}. We will SMS you ONLY if ${p.name} needs help. Text NOD STOP to ${SHORTCODE} to leave.`);
  }

  if (cmd.kind === "ok") {
    const p = parentByCode(cmd.code);
    const cg = p && one<Caregiver>("SELECT * FROM caregivers WHERE parent_id = ? AND address = ?", p.id, from);
    if (!p || !cg) { wrongCode(from); return sms(0, [from], HELP); }
    const row = latest(p.id);
    if (!row || (row.state !== "alert" && row.state !== "unreached")) {
      return sms(p.id, [from], `DailyNod: thanks ${cg.name}, nothing is open for ${p.name} right now.`);
    }
    save(row.id, { ...row, state: "resolved" }, cg.name);
    log(p.id, "ack", `${cg.name} is checking on ${p.name}. Alert closed.`);
    const others = notified(p.id, row.level).filter((a) => a !== from);
    return sms(p.id, others, `DailyNod: ${cg.name} is checking on ${p.name}. No need to go.`);
  }

  if (cmd.kind === "leave") {
    for (const cg of all<Caregiver>("SELECT * FROM caregivers WHERE address = ?", from)) log(cg.parent_id, "join", `${cg.name} left.`);
    run("DELETE FROM caregivers WHERE address = ?", from);
    return sms(0, [from], "DailyNod: you will not get any more alerts. Thank you.");
  }

  return sms(0, [from], HELP);
}

// shortcut: in-process USSD session state (2-minute TTL), move to Redis when running more than one instance.
const ussdStage = new Map<string, { stage: "confirmStop"; at: number }>();
const REPLY: Record<string, string> = {
  "1": "Dhonnobad! Bhalo thakben.",
  "2": "Apnar poribar ke janano hocche.",
  "3": "Apnar poribar ke janano hocche. Help asche.",
  "9": "SOS pathano hoyeche. Help asche.",
};

export async function onUssd(cb: UssdCallback) {
  const p = parentByAddress(cb.sourceAddress);
  const reply = (msg: string, op: "mt-cont" | "mt-fin") =>
    safely(p?.id ?? 0, "USSD reply", () => A.sendUssd(cb.sessionId, cb.sourceAddress, msg, op));
  for (const [k, v] of ussdStage) if (now() - v.at > 120_000) ussdStage.delete(k);

  if (!p || p.status !== "active") return reply("DailyNod: this number is not signed up. Ask your family to join you.", "mt-fin");
  if (cb.ussdOperation === "mo-init") return reply(dialInMenu(p.name), "mt-cont");

  const key = cb.message.trim();
  if (ussdStage.get(cb.sessionId)?.stage === "confirmStop") {
    ussdStage.delete(cb.sessionId);
    if (key !== "1") return reply("Thik ache, service cholbe.", "mt-fin");
    await reply("Service bondho. Allah hafez.", "mt-fin");
    return safely(p.id, "Unsubscribe", () => stopService(p));
  }
  if (key === "0") {
    ussdStage.set(cb.sessionId, { stage: "confirmStop", at: now() });
    return reply("Service bondho korben?\n1 Ha\n2 Na", "mt-cont");
  }
  if (!ANSWERS[key]) return reply(`Bhul number.\n${checkinMenu(p.name)}`, "mt-cont");
  await reply(REPLY[key], "mt-fin"); // answer the handset first: USSD sessions time out in seconds
  return answer(p, key, "USSD");
}

/** SMS delivery report. If an alert could not reach a caregiver (phone off, dead number), try the next one now. */
export async function onDeliveryReport(r: { requestId: string; destinationAddress: string; deliveryStatus: string }) {
  // Only reports for alerts we actually sent count: the report carries no applicationId.
  const sent = one<{ id: number; checkin_id: number; level: number; address: string }>(
    "SELECT * FROM alert_sends WHERE request_id = ? AND address = ? ORDER BY id DESC LIMIT 1", r.requestId, A.toTel(r.destinationAddress));
  if (!sent) return;
  const status = r.deliveryStatus.toUpperCase();
  run("UPDATE alert_sends SET status = ? WHERE id = ?", status, sent.id);
  const row = one<CheckinRow>("SELECT * FROM checkins WHERE id = ?", sent.checkin_id)!;
  const next = onDeliveryReportRule(row, sent.level, status, now());
  if (next === row) return;
  save(row.id, next);
  const p = one<Parent>("SELECT * FROM parents WHERE id = ?", row.parent_id)!;
  const cg = one<Caregiver>("SELECT * FROM caregivers WHERE parent_id = ? AND address = ?", p.id, sent.address);
  log(p.id, "alert", `The alert could not reach ${cg?.name ?? "a caregiver"} (${status.toLowerCase()}, phone off?). Trying the next person now.`);
  await sweep();
}

export function onSubscription(cb: { subscriberId: string; status: string }) {
  const p = parentByAddress(cb.subscriberId);
  if (!p) return;
  const status = String(cb.status).toUpperCase(); // samples carry a trailing dot: compare by prefix
  const next = status.startsWith("UNREG") ? "stopped" : status.startsWith("REG") ? "active" : null;
  if (!next || next === p.status) return;
  run("UPDATE parents SET status = ? WHERE id = ?", next, p.id);
  log(p.id, "system", `Applink subscription is now ${next === "active" ? "ACTIVE" : "STOPPED"}.`);
}

/* ── Dashboard ── */

export function dashboard(p: Parent) {
  const cgs = caregiversOf(p.id);
  const week = all<{ day: string; state: string; reason: string | null }>(
    "SELECT day, state, reason FROM checkins WHERE parent_id = ? AND day >= ? ORDER BY id", p.id, dhakaDay(now() - 6 * 86400_000));
  return {
    name: p.name, childName: p.child_name, code: p.code, status: p.status, shortcode: SHORTCODE, price: PRICE,
    phone: A.mask(p.subscriber_id),
    caregivers: cgs.map((c, i) => ({ order: i + 1, name: c.name, phone: A.mask(c.address) })),
    current: latest(p.id) ?? null,
    week,
    pattern: weekPattern(p.name, week.map((w) => w.reason)),
    events: all("SELECT at, kind, text FROM events WHERE parent_id = ? ORDER BY id DESC LIMIT 40", p.id),
  };
}
