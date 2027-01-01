# Organiser alerts (and, later, one-tap answers)

**Track:** admin cost-automation (North Star). The app tells the organiser what needs them, so that running the club stops depending on remembering to open the admin screens.
**Status:** in-flight (slice 1 built 2027-01-01, behind `NEXT_PUBLIC_FLAG_ORGANISER_ALERTS`)
**Review on:** 2027-02-05 — the four-week read of slice 1 (see Kill criterion). Keep, cut or start slice 2?

> **Slice 1 was started on Grant's go-ahead (2027-01-01: "start slice 1"). Do not start slice 2 without another.** Slice 2 touches an admin power, so it needs the security review in `.claude/rules/security.md` before it merges.

> **Corrected 2026-12-31.** The first version (#1101) said the app never speaks to its organiser and proposed Heyo for everything. Both were wrong; see Decisions. The file keeps its name so the link in #1101 still resolves.

## Problem

Grant, 2026-12-30, on Heyo (an iPhone notification, question and widget service):

> "can we have the badminton bpm app ai hooked up? What could it do"

and then, on what he wants from it:

> "if I want to message or talk to it to tell the app create a new session, open sign up, stuff like app control"

Nobody else has asked for this, and no incident is recorded in this repo. By the template's own caveat that makes it a weaker reason to build, which is why slice 1 is read-only and has a kill criterion.

What the app tells an organiser today, read from the code on 2026-12-31:

| What needs them | Are they told? |
|---|---|
| Someone asks to join | Yes: a push (`lib/joinNotify.ts`) |
| An e-transfer or card payment lands in review | No. It waits in the Payments inbox (`lib/paymentsInbox.ts`) |
| Shuttles are running out | No. The runway is worked out (`lib/birdRunway.ts`) and shown on the admin screens only |
| A member sends a problem report | Yes, when mail is set up: an email to the operator (`lib/reportEmail.ts`) |
| Next week's session is not created, or sign-ups are still closed | No |

So the gap is two missing alerts and two weekly chores with no prompt. It is not a missing channel: the app already has a sender that reaches organisers.

The app's AI route does not cover this: it polishes announcement text and drafts release notes for the operator, and can change nothing.

## Kill criterion

Four weeks after slice 1 is live, count for each alert type how often the condition cleared within a day of the alert. Both are readable from what is already stored: a review row's `createdAt` against its `resolvedAt`, and the alert's `shuttlesLowAt` stamp against the date of the next shuttle purchase or stock-take.

- If fewer than half cleared within a day, the alerts are noise. Delete the ones that failed, and do not start slice 2.
- If any push carried something the lock-screen rule forbids, turn that alert off the same day.

Slice 2 does not start until slice 1 has passed that read, and not at all unless Grant still wants to answer from the lock screen once the alerts exist.

## Non-goals

- **No chat and no free-form commands.** "Talk to the app" (a voice shortcut or an in-app assistant that turns a sentence into an action) is a separate, larger item and is not started by this plan.
- **No new channel for slice 1.** The alerts go through the app's own push and Notifications page.
- **No money moves from a tap.** Marking paid, settling, refunding and matching a payment stay on the admin screens (`.claude/rules/money.md`: never guess with money).
- **No amounts and no member's private details in a push.** The lock-screen rule binds these like every other push.
- **No organiser view on the app's home-screen widget.** That widget is a member's (`docs/plans/native-widgets.md`). An organiser card is its own item if the alerts turn out not to be enough.

## Slices (proposed, not decided)

| Slice | What the organiser gets | Changes club data? | Needs Heyo? |
|---|---|---|---|
| 1. Two alerts | A push and a notice when a payment lands in review, and when shuttle runway falls below the "now" line. Each opens Admin. Sent to the club's organisers, like the join-request push. | No | No |
| 2. Weekly questions | "Create next Thursday's session?" and "Open sign-ups?" answered with one tap from the lock screen. Yes runs the same code the admin button runs, after showing exactly what it will do. | Yes | Only if the tap must work without opening the app |

## Open questions

Before slice 2:

- **Push that opens a confirm page, or a Heyo question.** A push that opens the admin page with the action ready needs nothing new. A Heyo question is answered without opening the app, but adds an outside service, a key in App Settings and a public webhook route.
- **If Heyo: what was checked.** From its command-line help on 2026-12-31: events are delivered to one signed webhook per agent; a question takes up to four buttons and can require the phone to be unlocked (slice 2 should); a question stays open seven days at most. Not checked: the signature scheme and the HTTP API. The webhook route would be a public POST that verifies the signature and re-checks the operator on every call; it passes `proxy.ts`'s guards as they are, since Heyo sends no browser origin.
- **Timed questions ride the tick**, so "Monday morning" can be hours late. Decide whether that is acceptable before promising a time.

## Decisions

- **2026-12-31: slice 1 uses the app's own push, not Heyo.** The first version assumed the app had no way to reach an organiser. It has: `lib/push.ts` already sends the join-request push to a club's organisers and records a notice beside it. Heyo would have added a vendor, a key and a webhook to do what three more calls to the existing sender do. Heyo stays a candidate for slice 2 only, where its one advantage (an answer from the lock screen) applies.
- **2027-01-01: two alerts, not three.** Building it showed a problem report already emails the operator, and a report belongs to the deployment, not to a club, so it has no organisers to tell. It was dropped from the slice.
- **2027-01-01: organisers only, as the join-request push.** Admins who are not organisers are not told.
- **2027-01-01: one payment alert an hour per club.** Anyone can email a club's inbox something that looks like a transfer; the alert says "a payment is waiting", so one covers every row that lands in the hour.
- **2027-01-01: only an authenticated e-transfer alerts, and a card row from another club's Stripe account never does** (security review of the slice). An unauthenticated email still lands in the inbox; it does not ring phones or fill the Notifications page. The Stripe webhook does not wait on the alert.
- **2027-01-01: shuttles alert once per crossing.** The stamp is cleared when stock is back above the line, so a club that stays low is told once, not every hour.
- **2027-01-01: no push outside 10 a.m. to 8 p.m. Vancouver**, the payments run's window. A payment that lands at night still writes its notice; the shuttle check waits for the next daytime tick.
- **2027-01-01: the stamp is written before the send**, the tick's rule: a crash can miss an alert and cannot double one.
- **2027-01-01: a credit un-tick files a review row and sends no alert.** The organiser who un-ticked it is the one who made the row.
- **2027-01-01: an alert is marked as one** (Grant: "identify notifications send by alert differently than regular notification"). The push title starts "Organiser:", and its row on the Notifications page carries the Organiser pill and icon tone. Each alert opens the page that deals with it (`lib/adminView.ts`), not the top of Admin, and a waiting payment is now one of the things "Needs you" counts.
- **2026-12-31: this is not a Level of [in-app-agent.md](in-app-agent.md).** The first version claimed it was. That plan's levels are a tool layer, work that arrives as ordinary app UI, and generated screens; a rule-based push is none of them. The two plans share only the brief that chat is out.
- **2026-12-31: the Heyo club widget was dropped.** The first version proposed one without noticing the app already ships a home-screen widget.

## Shape

Slice 1 (2027-01-01):

| Piece | Where |
|---|---|
| The two alerts, their stamp doc and the flag read | `lib/organiserAlerts.ts` |
| Payment in review | called from `POST /api/payments/etransfer` (a new, unmatched row) and `fileCardReview` in `lib/cardPay.ts` (a newly filed Stripe outcome) |
| Shuttles low | the `shuttleAlert` job on the hourly tick (`lib/tick.ts`), reading `lib/birdStock.ts` and `lib/birdRunway.ts` |
| The notices | `payment_review` and `shuttles_low` in `lib/notices.ts`, drawn by `components/NotificationsPage.tsx`; a tap opens the Payments inbox or Birds (`lib/adminView.ts`) |
| Tests | `__tests__/organiser-alerts.test.ts` |
