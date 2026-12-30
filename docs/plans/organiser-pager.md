# Organiser pager (Heyo)

**Track:** admin cost-automation (North Star). The app tells the organiser what needs them, and takes a one-tap answer, so that running the club stops depending on remembering to open the admin screens. It is one concrete Level of [in-app-agent.md](in-app-agent.md)'s "quiet agent, no chat" brief.
**Status:** intent
**Review on:** 2027-01-20 — does Grant still want this, and has a focus slot opened under the WIP cap? If yes, start slice 1 only.

> **Do not implement without Grant's explicit go-ahead in the session.** This file is the gate for starting, not a build order. It touches admin powers and sits next to money, so each slice also needs the security review in `.claude/rules/security.md` before it merges.

## Problem

Grant, 2026-12-30, on Heyo (an iPhone notification, question and widget service):

> "can we have the badminton bpm app ai hooked up? What could it do"

and then, on what he wants from it:

> "if I want to message or talk to it to tell the app create a new session, open sign up, stuff like app control"

Nobody else has asked for this, and no incident is recorded in this repo. By the template's own caveat that makes it a weaker reason to build, which is why slice 1 is read-only and has a kill criterion.

Two gaps are behind it:

1. **The app only speaks to players.** Every push trigger is for a member (`.claude/rules/push.md`). The organiser learns that something needs him by opening Admin and looking.
2. **The weekly chores have no prompt.** Creating next week's session and opening sign-ups happen on a rhythm, and both wait for him to remember.

The app's existing AI route does not cover this: it polishes announcement text and drafts release notes for the operator, and can change nothing.

## Kill criterion

Four weeks after slice 1 is live, read the Heyo event log for the BPM agent:

- If Grant acted on fewer than half of the "needs you" pages within a day (opened the linked admin page, or the condition cleared), the pages are noise. Turn the feature off and delete it.
- If any page carried something the lock-screen rule forbids, or any tap changed club data he did not intend, turn it off the same day.

Slice 2 does not start until slice 1 has passed that read.

## Non-goals

- **No chat and no free-form commands.** Heyo carries a page and a tap. "Talk to the app" (a voice shortcut or an in-app assistant that turns a sentence into an action) is a separate, larger item and is not started by this plan.
- **Players are never paged through Heyo.** Their channel stays the app's own push and the notification center.
- **Only the operator, only BPM Core.** Other clubs' organisers have no Heyo agent. A per-club pager needs a per-organiser key and is out of scope.
- **No money moves from a tap.** Marking paid, settling, refunding and matching a payment stay on the admin screens (`.claude/rules/money.md`: never guess with money).
- **No amounts and no member's private details in a page or on the widget.** The lock-screen rule that binds push bodies binds these too.
- **Not a second source of truth.** A page is a pointer to an admin screen; the app's data stays the only record.

## Slices (proposed, not decided)

| Slice | What the organiser gets | Changes club data? |
|---|---|---|
| 1. Needs you | A page when: an e-transfer lands in review, shuttle stock falls below one session's use, a join request is waiting, a problem report arrives. Each opens the matching admin page. | No |
| 1. Club widget | One home-screen card: next session, spots taken, how many unpaid (a count), shuttles ok or low. Rewritten when one of those changes. | No |
| 2. Weekly questions | "Create next Thursday's session?" and "Open sign-ups?" with Yes / No. Yes runs the same code the admin button runs, after showing exactly what it will do. | Yes |

## Open questions (answer before slice 1)

- **How a tap comes back.** Heyo can call a webhook when a question is answered. The receiving route would be a new public POST: it must verify Heyo's signature, be exempt from nothing else, and re-check the operator on every call. Read Heyo's API and webhook docs first; nothing here was verified against them.
- **Where the key lives.** A server-only App Setting on the production app service, never `NEXT_PUBLIC_*`, never in the repo. Grant adds it.
- **Which sender.** `lib/push.ts` is the only sender of member pushes and never throws. The pager should be its own small module with the same two properties (best-effort after the primary write, never throws), so a Heyo outage cannot fail a sign-up or a payment.
- **Deduping.** One page per condition until it clears, so a low shuttle count does not page on every sign-up. Heyo has a collapse key; whether that is enough or the app must remember what it sent is undecided.
- **A flag.** Slice 1 ships behind a flag with a `plannedRemoval` date, read on the server only.

## Decisions

None yet.

## Shape

Nothing built.
