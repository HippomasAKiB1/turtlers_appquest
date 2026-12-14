// Pure check-in rules: no I/O, so they are unit-tested in test/logic.test.ts.

export type State = "waiting" | "ok" | "alert" | "resolved" | "unreached";
export type Checkin = { state: State; level: number; due_at: number; reason: string | null };
export type Timings = { noAnswerMs: number; escalateMs: number };

export const ANSWERS: Record<string, string> = {
  "1": "Bhalo achi (fine)",
  "2": "Oshudh lagbe (needs medicine)",
  "3": "Shorir kharap (unwell)",
  "9": "SOS",
};

// USSD screens are plain ASCII, < 160 chars.
export const checkinMenu = (name: string) =>
  `DailyNod: ${name}, kemon achen?\n1 Bhalo achi\n2 Oshudh lagbe\n3 Shorir kharap\n9 SOS`.slice(0, 160);
// The SMS check-in, used while Applink's USSD is paused: one ASCII part.
export const checkinSms = (name: string, shortcode: string) =>
  `DailyNod: ${name}, kemon achen? Text NOD 1 bhalo achi, NOD 2 oshudh lagbe, NOD 3 shorir kharap or NOD 9 SOS to ${shortcode}`;
export const dialInMenu = (name: string) => `${checkinMenu(name)}\n0 Service bondho`.slice(0, 160);

export type Sms =
  | { kind: "answer"; code: string }
  | { kind: "join"; code: string; name: string }
  | { kind: "ok"; code: string }
  | { kind: "leave" }
  | { kind: "help" };

/** MO SMS arrives as "<keyword> <text>"; the keyword NOD is optional here. */
export function parseSms(text: string): Sms {
  const t = text.trim().split(/\s+/).filter(Boolean);
  if (t[0]?.toUpperCase() === "NOD") t.shift();
  const [cmd = "", arg = "", ...rest] = t;
  const c = cmd.toUpperCase();
  if (ANSWERS[c]) return { kind: "answer", code: c };
  if (c === "JOIN" && /^\d{4}$/.test(arg)) return { kind: "join", code: arg, name: rest.join(" ").slice(0, 40) };
  if (c === "OK" && /^\d{4}$/.test(arg)) return { kind: "ok", code: arg };
  if (c === "STOP") return { kind: "leave" };
  return { kind: "help" };
}

/** The parent answered (USSD key or SMS). */
export function onAnswer(c: Checkin, code: string, now: number): Checkin {
  if (!ANSWERS[code]) return c;
  if (code === "1") {
    if (c.state === "waiting") return { ...c, state: "ok", reason: ANSWERS["1"] };
    if (c.state === "alert" || c.state === "unreached") return { ...c, state: "resolved", reason: "Parent answered: fine" };
    return c;
  }
  // Already escalating: keep the cascade where it is, just record the newer reason.
  if (c.state === "alert") return { ...c, reason: ANSWERS[code] };
  // 2/3/9 (also after an all-clear): alert now; the next tick notifies the first caregiver.
  return { state: "alert", level: -1, due_at: now, reason: ANSWERS[code] };
}

/**
 * Advance a check-in on the clock. Returns the new check-in and which caregiver
 * (by join order) to notify, if any. Silence is the alarm.
 */
export function onTick(c: Checkin, now: number, caregivers: number, t: Timings): { next: Checkin; notify: number | null } {
  if (now < c.due_at) return { next: c, notify: null };
  if (c.state === "waiting") {
    const alert: Checkin = { state: "alert", level: -1, due_at: now, reason: "No answer" };
    return onTick(alert, now, caregivers, t);
  }
  if (c.state !== "alert") return { next: c, notify: null };
  const level = c.level + 1;
  if (level >= caregivers) return { next: { ...c, state: "unreached" }, notify: null };
  return { next: { ...c, level, due_at: now + t.escalateMs }, notify: level };
}

/** Early warning from the last 7 days: a pattern worth acting on before it becomes an emergency. */
export function weekPattern(name: string, reasons: (string | null)[]): string | null {
  const count = (r: string) => reasons.filter((x) => x === r).length;
  const ill = count(ANSWERS["3"]), med = count(ANSWERS["2"]), quiet = count("No answer");
  if (ill >= 2) return `${name} felt unwell ${ill} times this week. A doctor's visit may help.`;
  if (med >= 2) return `${name} asked for medicine ${med} times this week. Check the medicine has not run out.`;
  if (quiet >= 2) return `${name} missed ${quiet} check-ins this week. Worth a call.`;
  return null;
}

// Final failure states of an SMS delivery report. ACCEPTED/UNKNOWN are not failures.
const UNDELIVERED = new Set(["UNDELIVERABLE", "EXPIRED", "REJECTED", "DELETED"]);

/** The alert SMS to caregiver `level` came back with a delivery report. A phone that is off should not cost the wait. */
export function onDeliveryReport(c: Checkin, level: number, status: string, now: number): Checkin {
  if (c.state !== "alert" || c.level !== level || !UNDELIVERED.has(status)) return c;
  return { ...c, due_at: Math.min(c.due_at, now) };
}

export function alertSms(parent: string, reason: string, code: string, shortcode: string): string {
  const head = reason === "SOS" ? "DailyNod SOS" : reason === "No answer" ? "DailyNod" : "DailyNod ALERT";
  const what = reason === "No answer" ? "did not answer today" : `pressed ${reason}`;
  return `${head}: ${parent} ${what}. Please check on them. Text NOD OK ${code} to ${shortcode}`;
}
