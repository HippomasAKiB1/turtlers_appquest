# Submission kit — Bhalo Achi? (AppQuest 2.0)

## 1. Approval emails (send today, from the Team Lead's registered email)

Both go to `support@applink.com.bd`. Fill the [brackets] first.

**Email 1: SP account**

> Subject: AppQuest 2.0 | SP account approval | [Team name]
>
> Hello Applink team,
>
> We have created our Applink SP account for the AppQuest 2.0 hackathon and would like to request approval.
>
> - Team: [Team name]
> - Track: [Inter-University / Community & Industry]
> - SP account username: [username]
>
> Thank you,
> [Team Lead name], Team Lead, [phone]

**Email 2: Application** (send as soon as the app is created in the portal)

> Subject: AppQuest 2.0 | App approval | [Team name]
>
> Hello Applink team,
>
> We have created our application for the AppQuest 2.0 hackathon and would like to request approval.
>
> - Team: [Team name]
> - Application name: [name in portal]
> - Project title: Bhalo Achi? — a daily check-in for parents who live alone
> - APIs requested: USSD, SMS, OTP, Subscription (Tk 2/day)
>
> We have three questions so we can configure the app correctly:
> 1. Is app-initiated USSD (`mt-init`) available for our application? If so, what `sessionId` format should we use for sessions we start?
> 2. Can our app send MT SMS to users who have sent an MO SMS to our shortcode but are not subscribers? These are caregivers who opt in by texting us.
> 3. Is number masking enabled for our application?
>
> Thank you,
> [Team Lead name], Team Lead, [phone]

## 2. Demo video: 2 minutes, English, screen recording of `/demo`

**Before each take:**
1. Stop the server.
2. Delete `data/demo.db`.
3. Start the mock: `node <applink-skill>/scripts/mock-applink.mjs --port 8089`
4. Start the app: `node --env-file=.env.demo src/server.ts`
5. Open `http://localhost:3210/demo` at 1440×900.
6. Close any app using port 3210. On Windows, stopping `npm run demo` can leave `node` running.

| Time | On screen | Voice-over (suggested) |
|---|---|---|
| 0:00–0:12 | Title card, or the dashboard sign-up page | "Rokeya lives alone. Her son works in Dubai. If she falls on a Tuesday, who knows before Friday?" |
| 0:12–0:30 | Fill the sign-up form, then enter the code. The "Our app → Applink" panel shows `otp-request` and `otp-verify` with OK. | "Her son signs her up with her, phone in hand. Applink OTP proves she agrees, and the Subscription API bills Tk 2 a day to her Banglalink line." |
| 0:30–0:42 | Click "SMS: BA JOIN … Rahim" and "… Shila". Both phones get a welcome SMS. | "Neighbours join by texting a family code. No app, any phone." |
| 0:42–1:00 | Click "Send morning check-in". Amma's phone shows the USSD menu. Press 1, then Send. The dashboard turns green. | "Every morning, one USSD question. She presses 1. Her son sees she's fine, without a phone call." |
| 1:00–1:35 | **The climax.** Send the check-in again and do nothing. The 20-second wait is the silence. The dashboard turns turmeric, then red. Rahim's phone buzzes with the SMS. | "But what if she doesn't answer? Silence is the alarm. Rahim, two houses away, gets an SMS." |
| 1:35–1:50 | Click "SMS: BA OK" on Rahim's phone. The dashboard reads "Rahim is checking on Rokeya." | "Rahim replies OK. Everyone knows help is on the way." |
| 1:50–2:00 | Scroll to the Applink panels, where every call shows OK. | "USSD, SMS, OTP and Subscription on Applink, built for every phone in Bangladesh. Bhalo Achi?" |

Keep the "Our app → Applink" panel visible whenever you can: 20% of the score is Applink integration.

## 3. Before you submit

- [ ] Fill the P1 team table in `docs/proposal/proposal.html`, then re-render the PDF: run Chrome headless with `--print-to-pdf`, or open the HTML in Chrome, print and save as PDF (A4, no margins, background graphics on).
- [ ] Check the three statistics on P3 against their sources before submitting.
- [ ] Merge the code into `main` and push. Make sure the repo opens for the jury: public, or shared with them.
- [ ] Upload the PDF and the video, fill in the portal form, and add the GitHub link.
