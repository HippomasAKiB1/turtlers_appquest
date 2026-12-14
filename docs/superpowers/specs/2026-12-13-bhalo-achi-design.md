# Bhalo Achen? — design (AppQuest 2.0)

Name: "Bhalo achen?" is the polite way to ask an elder "Are you well?". The parent's answer, key 1, is "Bhalo achi" (I'm fine).
The project was first called "Bhalo Achi?", which literally asks "Am I well?", and was renamed on 14 Dec 2026. Later the same day it was renamed again to "DailyNod" (one nod a day says "I am fine"), because the Applink portal limits app names to 4–9 characters and the Bangla name read awkwardly. The SMS keyword changed from BA to NOD. The parent still sees the Bangla question "kemon achen?" and answers in Bangla.

## Intent
Win AppQuest 2.0 (scorecard: Innovation 25, Applink integration 20, Technical 20, Business 20, Fit 10, Presentation 5).
Deadline per website: 14 Dec 2026. No Applink API approval yet, so the build must run end to end against the
Applink validating mock and switch to live APIs by changing env vars only.

## The product
A daily "are you okay?" check-in for elderly parents who live alone, on any phone, where **silence is the alarm**.
Every morning the parent gets a USSD prompt: `1 Bhalo achi  2 Oshudh lagbe  3 Shorir kharap`. If they press 2/3, or
do not answer, an SMS cascade wakes the nearest opted-in caregiver (neighbour, then relative). A caregiver replies
`BA OK <code>` and the cascade stops. The child (often abroad) watches it all on a web dashboard.

Pitch line: no smartphone, no app, no internet: a feature phone and one keypress a day.

## Why this idea (5-agent review, 13 Dec)
| Idea | Verdict |
|---|---|
| **Bhalo Achen?** (picked) | Highest estimated originality; consent-clean (everyone opts in); only the parent and local caregivers need Banglalink; strongest 2-min demo moment ("parent goes silent → neighbour's phone buzzes"). |
| Baki (verified shop credit) | TallyKhata / Hishab already ship digital baki + SMS; first SMS to a non-opted-in customer breaks the anti-spam rule; lender revenue hits Bangladesh Bank credit-bureau licensing; both parties must be Banglalink (~4% of pairs). |
| Shotorko (scam-number check) | Empty database at launch; labelling numbers "scam" on unverified reports invites defamation questions. |
| Kaj Ache (day-labour dispatch) | Less original (prior art: Babajob). |

## Applink APIs (each essential)
| API | Job |
|---|---|
| **USSD** | Daily check-in pushed with `mt-init`; parent can also dial in any time (`mo-init`) incl. `9 = SOS`. |
| **SMS** (MT + MO) | Escalation cascade to caregivers; caregiver opt-in `BA JOIN <code>`; acknowledgement `BA OK <code>`; fallback check-in `BA 1/2/3` if USSD push is not enabled. |
| **OTP** | Child enrols parent from the web: OTP goes to the parent's phone; sign-up is done together (phone in hand, on a visit), never by reading a code over a call → proves consent. |
| **Subscription** | On OTP success the parent is subscribed (Tk 2/day, shown before consent); subscriber-notification callback keeps a local mirror; unsubscribe stops everything. |

CaaS: not used in v1 (roadmap: one-off "medicine run" request).

## Consent and platform rules (non-negotiable)
- Nobody receives a message without opting in: parent via OTP + subscription, caregivers by texting `BA JOIN <code>` from their own phone.
- All addresses are Banglalink `tel:` numbers; the child abroad gets the dashboard, never an SMS.
- Credentials only in env; SMS/USSD bodies ASCII (Banglish), no ৳ sign; every value a JSON string; HTTP 200 ≠ success.
- `mt-init` and SMS reach to non-subscribers are unconfirmed with Applink: the SMS fallback check-in covers the first.

## Architecture (zero dependencies)
- Node 24 runs TypeScript directly; `node:http` server; `node:sqlite` store.
- `src/applink/*`: Applink's official TypeScript template client/config/types (copied, imports fixed for native TS).
- `src/server.ts`: routes — Applink callbacks (`/applink/ussd`, `/applink/sms`, `/applink/subscription`), web API, static files.
- `src/checkin.ts`: check-in state machine + escalation timers (demo-speed timings via env).
- `public/index.html`: child dashboard + enrolment; `public/demo.html`: phone simulator (parent, neighbour, relative)
  that posts the exact Applink callback payloads to our routes and renders what our app sent to the mock (`/__report`).
- Tests: `node --test` on the state machine and parsers.

## Left to the builder
Exact copy of menus, dashboard look, demo timings.
