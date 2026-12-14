# DailyNod

[![test](https://github.com/HippomasAKiB1/turtlers_appquest/actions/workflows/test.yml/badge.svg)](https://github.com/HippomasAKiB1/turtlers_appquest/actions/workflows/test.yml)

*One nod a day says "I am fine". DailyNod asks a parent who lives alone one question each morning; a single key press answers it, and silence raises the alarm.*

**A daily "are you okay?" for parents who live alone. It works on any Banglalink phone, and silence is the alarm.**

![The demo: the parent's button phone, two caregivers' phones and the family dashboard during an alert](docs/proposal/demo.png)

Every morning the parent's phone shows one question, pushed over USSD:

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

AppQuest 2.0 entry · Theme 2, Human Potential, Health & Society · Category 06, Accessibility, Assistive Tech & Inclusion.

## How it uses Applink

| Applink API | What it does in DailyNod |
|---|---|
| **USSD** (`mt-init`, `mo-init`, `mo-cont`, `mt-fin`) | Pushes the morning check-in to the parent's handset. The parent can also dial in at any time to report a problem or press SOS, and can stop the service from the same menu. |
| **SMS** (send, receive, delivery reports) | Caregivers join by texting `NOD JOIN <family code> <name>`. Alerts go out one caregiver at a time, and `NOD OK <code>` closes an alert and tells the others to stand down. Every alert asks for a delivery report: if it comes back undeliverable (phone off, dead number), the next caregiver is alerted at once instead of after the wait. `NOD 1/2/3/9` by SMS is the fallback if USSD push is unavailable. |
| **OTP** | The child signs the parent up on the web. The code goes to the parent's own phone, so entering it proves the parent agreed. Verifying it activates the subscription. |
| **Subscription** | Tk 2/day on the parent's line. The subscriber-notification callback keeps our local copy in sync, and unsubscribe works from the dashboard or the parent's USSD menu. |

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

Tests: `npm test` runs the unit tests for the check-in and escalation rules. `npm run test:e2e` starts the real server against Applink's mock, plays the whole story (sign-up, joins, an "unwell" answer, `NOD OK`, then a silent morning that escalates to every caregiver) and fails if the mock marks any request as invalid. Set `APPLINK_MOCK` to the mock's path if it is not in the default plugin location. GitHub Actions runs both on every push.

The demo page has three button phones (the parent, a neighbour and a niece) next to the live dashboard. They send exactly the callback payloads Applink sends. Underneath, the page shows every request our app made to Applink, with the mock's verdict on each.

**To go live,** copy `.env.example` to `.env` and fill in the app ID, password and endpoint URLs from the Applink portal. Then register these callback URLs: `/applink/sms`, `/applink/ussd`, `/applink/subscription`, and `/applink/sms-report` as the delivery report URL. Set `APPLINK_CALLBACK_IPS` to the addresses Applink calls back from; the server refuses to start without it. Run with `npm start`.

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
| `docs/video/record.mjs` | Records the demo video (captions included) from a fresh mock and server. |

## Open questions for Applink support

- Is app-initiated USSD (`mt-init`) enabled for our application, and what `sessionId` format should we use? If not, set `CHECKIN_CHANNEL=sms`.
- Can MT SMS reach caregivers who messaged our shortcode but are not paying subscribers?
- Which source IPs do callbacks come from (for `APPLINK_CALLBACK_IPS`)?
- Is number masking on for our app? Caregiver codes work either way, but it changes how numbers appear on the dashboard.

## Disclosure

- Built during AppQuest 2.0 (December 2026).
- AI tools used: Claude Code (Anthropic) helped with design review, code and documentation.
- We used Applink's official "Applink as a Skill" plugin as a reference and run its mock unmodified for local testing. It is not included in this repository.
- Fonts: Hind Siliguri and VT323 (Google Fonts, SIL Open Font License).
