# Organiser alerts (and, later, one-tap answers)

**Track:** admin cost-automation (North Star). The app tells the organiser what needs them, so that running the club stops depending on remembering to open the admin screens.
**Status:** intent
**Review on:** 2027-01-20 — does Grant still want this, and has a focus slot opened under the WIP cap? If yes, start slice 1 only.

> **Do not implement without Grant's explicit go-ahead in the session.** This file is the gate for starting, not a build order. Slice 2 touches an admin power, so it needs the security review in `.claude/rules/security.md` before it merges.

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
| Someone asks to join | Yes: a push and a notice (`lib/joinNotify.ts`) |
| An e-transfer or card payment lands in review | No. It waits in the Payments inbox (`lib/paymentsInbox.ts`) |
| Shuttles are running out | No. The runway is worked out (`lib/birdRunway.ts`) and shown on the admin screens only |
| A member sends a problem report | No. It is stored (`lib/feedback.ts`) and read on the admin screens |
| Next week's session is not created, or sign-ups are still closed | No |

So the gap is three missing alerts and two weekly chores with no prompt. It is not a missing channel: the app already has a sender that reaches organisers.

The app's AI route does not cover this: it polishes announcement text and drafts release notes for the operator, and can change nothing.

## Kill criterion

Four weeks after slice 1 is live, count for each alert type how often the condition cleared within a day of the push (the review row was resolved, stock was logged, the report was opened). The app has to record that itself; a push only knows that it was sent.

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
| 1. Three alerts | A push and a notice when: a payment lands in review, shuttle runway falls below the "now" line, a problem report arrives. Each opens the matching admin page. Sent to the club's organisers, like the join-request push. | No | No |
| 2. Weekly questions | "Create next Thursday's session?" and "Open sign-ups?" answered with one tap from the lock screen. Yes runs the same code the admin button runs, after showing exactly what it will do. | Yes | Only if the tap must work without opening the app |

## Open questions

Before slice 1:

- **Where each alert fires.** The review row and the report have a write to hang a best-effort send on. The shuttle alert has no such moment; it belongs on the hourly tick (`lib/tick.ts`), which runs late and skips runs by its own account, so it must stamp before it sends and page once per crossing, not once per tick.
- **Who is told.** Every organiser of the club, as the join-request push does, or the operator alone. The first matches the existing push and works for other clubs.
- **A flag.** Registered in `lib/flags.ts` with a `plannedRemoval` date and listed in `deploy-next.yml`, read on the server.

Before slice 2:

- **Push that opens a confirm page, or a Heyo question.** A push that opens the admin page with the action ready needs nothing new. A Heyo question is answered without opening the app, but adds an outside service, a key in App Settings and a public webhook route.
- **If Heyo: what was checked.** From its command-line help on 2026-12-31: events are delivered to one signed webhook per agent; a question takes up to four buttons and can require the phone to be unlocked (slice 2 should); a question stays open seven days at most. Not checked: the signature scheme and the HTTP API. The webhook route would be a public POST that verifies the signature and re-checks the operator on every call; it passes `proxy.ts`'s guards as they are, since Heyo sends no browser origin.
- **Timed questions ride the tick**, so "Monday morning" can be hours late. Decide whether that is acceptable before promising a time.

## Decisions

- **2026-12-31: slice 1 uses the app's own push, not Heyo.** The first version assumed the app had no way to reach an organiser. It has: `lib/push.ts` already sends the join-request push to a club's organisers and records a notice beside it. Heyo would have added a vendor, a key and a webhook to do what three more calls to the existing sender do. Heyo stays a candidate for slice 2 only, where its one advantage (an answer from the lock screen) applies.
- **2026-12-31: this is not a Level of [in-app-agent.md](in-app-agent.md).** The first version claimed it was. That plan's levels are a tool layer, work that arrives as ordinary app UI, and generated screens; a rule-based push is none of them. The two plans share only the brief that chat is out.
- **2026-12-31: the Heyo club widget was dropped.** The first version proposed one without noticing the app already ships a home-screen widget.

## Shape

Nothing built.
