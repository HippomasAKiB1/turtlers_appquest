import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSms, onAnswer, onTick, onDeliveryReport, weekPattern, checkinMenu, checkinSms, alertSms, type Checkin } from "../src/logic.ts";

const t = { noAnswerMs: 1000, escalateMs: 500 };
const waiting = (due = 1000): Checkin => ({ state: "waiting", level: -1, due_at: due, reason: null });

test("parseSms understands keyword-prefixed commands", () => {
  assert.deepEqual(parseSms("NOD 1"), { kind: "answer", code: "1" });
  assert.deepEqual(parseSms("nod  9 "), { kind: "answer", code: "9" });
  assert.deepEqual(parseSms("NOD JOIN 4821 Rahim Uddin"), { kind: "join", code: "4821", name: "Rahim Uddin" });
  assert.deepEqual(parseSms("ok 4821"), { kind: "ok", code: "4821" });
  assert.deepEqual(parseSms("NOD STOP"), { kind: "leave" });
  assert.deepEqual(parseSms("NOD JOIN 12"), { kind: "help" });
  assert.deepEqual(parseSms(""), { kind: "help" });
});

test("answer 1 closes a waiting check-in", () => {
  assert.equal(onAnswer(waiting(), "1", 0).state, "ok");
});

test("silence escalates caregiver by caregiver, then unreached", () => {
  let c = waiting(1000);
  let r = onTick(c, 999, 2, t);
  assert.equal(r.notify, null);
  r = onTick(c, 1000, 2, t);
  assert.deepEqual([r.next.state, r.next.reason, r.notify], ["alert", "No answer", 0]);
  c = r.next;
  assert.equal(onTick(c, 1200, 2, t).notify, null); // not due yet
  r = onTick(c, 1500, 2, t);
  assert.equal(r.notify, 1);
  r = onTick(r.next, 2000, 2, t);
  assert.deepEqual([r.next.state, r.notify], ["unreached", null]);
});

test("unwell answer alerts immediately; late 'fine' resolves", () => {
  let c = onAnswer(waiting(), "3", 50);
  assert.equal(c.state, "alert");
  const r = onTick(c, 50, 1, t);
  assert.equal(r.notify, 0);
  c = onAnswer(r.next, "1", 60);
  assert.equal(c.state, "resolved");
});

test("no caregivers: goes straight to unreached so the dashboard shows red", () => {
  assert.equal(onTick(waiting(0), 0, 0, t).next.state, "unreached");
});

test("USSD/SMS text stays ASCII and within 160 chars", () => {
  for (const s of [checkinMenu("Rokeya Begum"), alertSms("Rokeya Begum", "SOS", "4821", "21213"), alertSms("x".repeat(30), "Shorir kharap (unwell)", "4821", "21213"), checkinSms("x".repeat(30), "21213")]) {
    assert.ok(s.length <= 160, s);
    assert.match(s, /^[\x00-\x7F]*$/);
  }
});

test("an undelivered alert moves to the next caregiver now, not after the wait", () => {
  const alert: Checkin = { state: "alert", level: 0, due_at: 5000, reason: "No answer" };
  const moved = onDeliveryReport(alert, 0, "UNDELIVERABLE", 1200);
  assert.equal(moved.due_at, 1200);
  assert.deepEqual(onTick(moved, 1200, 2, t), { next: { ...alert, level: 1, due_at: 1700 }, notify: 1 });
  // Only a final failure, for the caregiver we are waiting on, while the alert is still open.
  assert.equal(onDeliveryReport(alert, 0, "DELIVERED", 1200), alert);
  assert.equal(onDeliveryReport(alert, 0, "ACCEPTED", 1200), alert);
  assert.equal(onDeliveryReport({ ...alert, level: 1 }, 0, "EXPIRED", 1200).due_at, 5000);
  assert.equal(onDeliveryReport({ ...alert, state: "resolved" }, 0, "REJECTED", 1200).due_at, 5000);
});

test("weekly pattern: repeated trouble is flagged before it becomes an emergency", () => {
  const A = (c: string) => ({ "2": "Oshudh lagbe (needs medicine)", "3": "Shorir kharap (unwell)" })[c]!;
  assert.equal(weekPattern("Rokeya", ["Bhalo achi (fine)", A("2"), null]), null);
  assert.match(weekPattern("Rokeya", [A("2"), "Bhalo achi (fine)", A("2")])!, /medicine 2 times/);
  assert.match(weekPattern("Rokeya", [A("2"), A("3"), A("2"), A("3")])!, /unwell 2 times/); // unwell outranks medicine
  assert.match(weekPattern("Rokeya", ["No answer", "No answer"])!, /missed 2 check-ins/);
});
