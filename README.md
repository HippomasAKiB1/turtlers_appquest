# DailyNod

[![test](https://github.com/HippomasAKiB1/turtlers_appquest/actions/workflows/test.yml/badge.svg)](https://github.com/HippomasAKiB1/turtlers_appquest/actions/workflows/test.yml)

*One nod a day says "I am fine". DailyNod asks a parent who lives alone one question each morning; a single key press answers it, and silence raises the alarm.*

**A daily "are you okay?" for parents who live alone. It works on any Banglalink phone, and silence is the alarm.**

![The demo: the parent's button phone, two caregivers' phones and the family dashboard during an alert](docs/proposal/demo.png)

Every morning the parent's phone gets one question. Applink has paused USSD for an upgrade, so for now it comes by SMS and the parent texts back `NOD 1`. Once USSD is back, it is a pushed menu (already built, and what the demo shows):

```
DailyNod: Rokeya Begum, kemon achen?
1 Bhalo achi
2 Oshudh lagbe
3 Shorir kharap
9 SOS
```

- They press **1**: the family dashboard turns green.
- They press **2, 3 or 9**: the nearest caregiver who opted in gets an SMS right away.
- They **don't answer**: same thing, after a grace period. If that caregiver does not reply `NOD OK <code>`, the next one gets an SMS.

The child, often working in Dhaka or abroad, sees it all live on a web dashboard, which also flags patterns early ("asked for medicine 2 times this week"). The parent needs no smartphone, no app and no internet.

AppQuest 2.0 entry by team Turtlers (American International University-Bangladesh) · Theme 2, Human Potential, Health & Society · Category 06, Accessibility, Assistive Tech & Inclusion.

[Proposal (PDF)](docs/proposal/DailyNod-Proposal.pdf) · [Demo video with narration (95 s)](docs/video/dailynod-demo.mp4)

## Status (18 December 2026)

- **Approved on Applink** as `APP_019323`: SMS (shortcode 21213, keyword `nod`) and Subscription with OTP (Tk 2 per day).
- **Live API check:** `/subscription/query-base` with the approved app's credentials returns `S1000 Success`.
- **Full story tested on Applink's official mock:** sign-up, joins, check-in, alerts, delivery reports and stop. The demo video shows this run.
- **Not done yet:** a test on real handsets. USSD stays on the mock until Applink finishes its upgrade.

## How it uses Applink

| Applink API | What it does in DailyNod |
|---|---|
| **USSD** (`mt-init`, `mo-init`, `mo-cont`, `mt-fin`). Paused by Applink for an upgrade: built, and tested end to end on Applink's mock. | Pushes the morning check-in to the parent's handset. The parent can also dial in at any time to report a problem or press SOS, and can stop the service from the same menu. |
| **SMS** (send, receive, delivery reports) | Caregivers join by texting `NOD JOIN <family code> <name>`. Alerts go out one caregiver at a time, and `NOD OK <code>` closes an alert and tells the others to stand down. Every alert asks for a delivery report: if it comes back undeliverable (phone off, dead number), the next caregiver is alerted at once instead of after the wait. While USSD is paused, the morning question goes by SMS: the parent texts `NOD 1/2/3/9` to answer and gets a short "got it" reply, or `NOD STOP` to end the service (`CHECKIN_CHANNEL=sms`, the live setting). |
| **OTP** | The child signs the parent up on the web. The code goes to the parent's own phone, so entering it proves the parent agreed. Verifying it activates the subscription. |
| **Subscription** | Tk 2/day on the parent's line. The subscriber-notification callback keeps our local copy in sync, and unsubscribe works from the dashboard, by the parent texting `NOD STOP`, or from the USSD menu. |

**Consent is built in.** Nobody gets a message unless they opted in. The parent opts in with OTP plus subscription. Caregivers opt in by texting us first from their own phone.

## Run it (no Applink account needed)

Requirements: Node 24+. There are no npm dependencies: Node runs the TypeScript directly and SQLite is built in.

```bash
# 1. Start the Applink validating mock from Applink's official skill repo (run it unmodified)
git clone https://github.com/hSenidMobileCPaaS/Applink-as-a-Skill ../applink-skill
node ../applink-skill/scripts/mock-applink.mjs --port 8089

# 2. Start DailyNod in demo mode (all Applink URLs point at the mock)
npm run demo

# 3. Open http://localhost:3210/demo
```

Tests: `npm test` runs the unit tests for the check-in and escalation rules. `npm run test:e2e` starts the real server against Applink's mock, plays the whole story (sign-up, joins, an "unwell" answer, `NOD OK`, then a silent morning that escalates to every caregiver) twice, once with the morning question by USSD and once by SMS, and fails if the mock marks any request as invalid. Set `APPLINK_MOCK` to the mock's path if it is not in the default plugin location. GitHub Actions runs both on every push.

The demo page has three button phones (the parent, a neighbour and a niece) next to the live dashboard. They send exactly the callback payloads Applink sends. Underneath, the page shows every request our app made to Applink, with the mock's verdict on each.

**To go live,** copy `.env.example` to `.env` and fill in the app ID, password and endpoint URLs from the Applink portal. Then register these callback URLs: `/applink/sms`, `/applink/subscription`, `/applink/sms-report` as the delivery report URL, and `/applink/ussd` once Applink's USSD is back. Set `APPLINK_CALLBACK_IPS` to the addresses Applink calls back from; the server refuses to start without it. Run with `npm start`.

## Code map

| File | What it holds |
|---|---|
| `src/logic.ts` | Pure check-in rules: menus, SMS commands, escalation state machine (unit-tested). |
| `src/service.ts` | Enrolment, daily check-in, escalation sweep, and the Applink callback handlers. |
| `src/applink.ts` | Applink HTTP client, written from the published API contract. |
| `src/server.ts` | HTTP routes, the callback trust checks, and the demo-only simulator endpoints. |
| `src/db.ts` | SQLite schema. State lives here, so a restart never loses an escalation in progress. |
| `public/` | Family dashboard, sign-up, and the demo phone simulator. |
| `docs/superpowers/specs/` | Design notes and why we chose this idea. |
| `docs/video/record.mjs` | Records the demo video from a fresh mock and server, then mixes in the narration from `docs/video/voice/`. |

## Open questions for Applink support

- USSD is paused on Applink for an upgrade (Applink support, 14 Dec 2026). When it returns: which keyword on service code 213 (every three-digit keyword we tried was taken), is `mt-init` enabled, and what `sessionId` format should we use? Then set `CHECKIN_CHANNEL=ussd`.
- Does the parent pay anything to text `NOD 1` to 21213 (mobile-originated traffic charging is off)?
- Can MT SMS reach caregivers who messaged our shortcode but are not paying subscribers?
- Which source IPs do callbacks come from (for `APPLINK_CALLBACK_IPS`)?

## Disclosure

- Built during AppQuest 2.0 (December 2026).
- AI tools used: Claude Code (Anthropic) helped with design review, code and documentation. The demo video is narrated by an AI voice made with [ElevenLabs](https://elevenlabs.io).
- We used Applink's official "Applink as a Skill" plugin as a reference and run its mock unmodified for local testing. It is not included in this repository.
- Fonts: Hind Siliguri and VT323 (Google Fonts, SIL Open Font License).
