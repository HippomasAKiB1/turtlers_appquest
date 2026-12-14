# Submission kit — DailyNod (AppQuest 2.0)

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
> - Application name: DailyNod
> - SMS keyword: NOD (caregivers text `NOD JOIN <family code> <name>`)
> - Project title: DailyNod — a daily check-in for parents who live alone
> - APIs: SMS, Subscription with OTP (Tk 2/day). USSD once your upgrade is done.
>
> We have a few questions so we can configure the app correctly:
> 1. You told us USSD is being upgraded. When it is back, can we get a USSD keyword on 213 (every three-digit keyword we tried was taken), and is app-initiated USSD (`mt-init`) allowed? Until then our morning check-in goes by SMS.
> 2. Can our app send MT SMS to users who have sent an MO SMS to our shortcode but are not subscribers? These are caregivers who opt in by texting us.
> 3. Is number masking enabled for our application?
> 4. Which source IP addresses do your callbacks come from? We only accept callbacks from those.
> 5. Please enable SMS delivery reports for our application. Our delivery report URL is https://[host]/applink/sms-report.
> 6. Parents answer the check-in by texting `nod 1` to 21213. With mobile-originated traffic charging off, is that SMS free for them?
>
> Thank you,
> [Team Lead name], Team Lead, [phone]

## 2. Demo video (ready): `docs/video/dailynod-demo.mp4`

85 seconds, 1440×900, English captions, no sound. It is recorded by a script, so it is the same every time:

```bash
npm i --no-save playwright          # only for recording; not an app dependency
node docs/video/record.mjs --rehearse
node docs/video/record.mjs          # then convert: ffmpeg -i docs/video/out/dailynod-demo.webm -c:v libx264 -pix_fmt yuv420p -crf 20 docs/video/dailynod-demo.mp4
```

The script starts its own fresh Applink mock and server, so nothing needs to be running. Set `APPLINK_MOCK` to the mock's path if it is not in the default plugin location. The script prints a `cue` line with the time of every caption: use those to time the voice-over instead of the estimates below.

**Voice-over: recommended.** The portal asks for an English video, and judges may expect narration. A human voice beats a robot one. Speak over the MP4, timed to the captions (times from the recorder's cue sheet):

| Time | On screen | Say |
|---|---|---|
| 0:00–0:08 | Title card | "Rokeya lives alone. Her son works in Dubai. If she falls on a Tuesday, who finds out before Friday?" |
| 0:08–0:26 | Sign-up form and OTP | "Her son signs her up together with her. The Applink OTP goes to her own phone, so entering it proves she agrees to two taka a day." |
| 0:26–0:32 | Rahim and Shila join | "Neighbours join by texting her family code. Any phone, no app." |
| 0:32–0:43 | USSD menu, she presses 1, dashboard green | "One question every morning: USSD here, by SMS while Applink upgrades USSD. She presses one. Her son sees she is fine." |
| 0:43–1:07 | Rahim's phone off, silent morning, alert jumps to Shila | "Another morning, no answer. Silence is the alarm. Rahim's phone is off, and Applink's delivery report says so, so Shila is alerted at once." |
| 1:07–1:14 | Shila replies NOD OK | "Shila replies OK. The family knows help is on the way." |
| 1:14–1:25 | Applink log, every call OK, end card | "SMS, OTP and Subscription live on Applink, USSD ready for its return. Every call accepted. DailyNod: one nod a day." |

## 3. Before you submit

- [ ] Fill the P1 team table in `docs/proposal/proposal.html`, then re-render the PDF: run Chrome headless with `--print-to-pdf`, or open the HTML in Chrome, print and save as PDF (A4, no margins, background graphics on).
- [x] The three statistics on P3 were checked against their sources (Mistry et al. 2022; bdnews24, Nov 2025; BTRC 2026).
- [ ] Merge the code into `main` and push. Make sure the repo opens for the jury: public, or shared with them.
- [ ] Optional: record a voice-over for the video (script above).
- [ ] Upload the PDF and the video, fill in the portal form, and add the GitHub link.
