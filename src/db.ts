import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";

mkdirSync("data", { recursive: true });
export const db = new DatabaseSync(process.env.DB_PATH ?? "data/bhalo-achen.db");

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS parents (
  id INTEGER PRIMARY KEY,
  subscriber_id TEXT UNIQUE NOT NULL,   -- opaque Applink id, stored exactly as returned
  name TEXT NOT NULL,
  child_name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,            -- 4-digit family code caregivers use: BA JOIN <code>
  token TEXT UNIQUE NOT NULL,           -- dashboard link secret
  status TEXT NOT NULL,                 -- active | stopped
  consent_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS caregivers (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER NOT NULL REFERENCES parents(id),
  address TEXT NOT NULL,
  name TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  UNIQUE (parent_id, address)
);
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER NOT NULL REFERENCES parents(id),
  day TEXT NOT NULL,                    -- YYYY-MM-DD, Asia/Dhaka
  session_id TEXT,
  state TEXT NOT NULL,
  level INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  reason TEXT,
  started_at INTEGER NOT NULL,
  closed_by TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,                   -- checkin | answer | alert | ack | join | system
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS enrolments (
  id TEXT PRIMARY KEY,
  reference_no TEXT NOT NULL,           -- Applink OTP reference: server-side only
  name TEXT NOT NULL,
  child_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inbound (request_id TEXT PRIMARY KEY);  -- callback idempotency
CREATE TABLE IF NOT EXISTS alert_sends (  -- matches SMS delivery reports back to an escalation step
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL,             -- Applink SMS requestId, as returned by the send
  address TEXT NOT NULL,
  checkin_id INTEGER NOT NULL REFERENCES checkins(id),
  level INTEGER NOT NULL,
  status TEXT                           -- latest deliveryStatus
);
CREATE INDEX IF NOT EXISTS alert_sends_req ON alert_sends (request_id, address);
`);

export type Parent = {
  id: number; subscriber_id: string; name: string; child_name: string;
  code: string; token: string; status: string; consent_at: number;
};
export type Caregiver = { id: number; parent_id: number; address: string; name: string; joined_at: number };
export type CheckinRow = {
  id: number; parent_id: number; day: string; session_id: string | null; state: string;
  level: number; due_at: number; reason: string | null; started_at: number; closed_by: string | null;
};

export const one = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).get(...p) as T | undefined;
export const all = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).all(...p) as T[];
export const run = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).run(...p);

export const log = (parentId: number, kind: string, text: string) =>
  run("INSERT INTO events (parent_id, at, kind, text) VALUES (?, ?, ?, ?)", parentId, Date.now(), kind, text);

/** True the first time a callback requestId is seen; Applink may retry callbacks. */
export const firstTime = (requestId: string | undefined) =>
  !requestId || run("INSERT OR IGNORE INTO inbound (request_id) VALUES (?)", requestId).changes === 1;
