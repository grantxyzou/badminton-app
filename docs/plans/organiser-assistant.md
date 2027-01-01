# Organiser's assistant

**Track:** admin cost-automation (North Star). Running the week takes fewer decisions and less typing.
**Status:** in-flight (jobs 1 and 4 built 2027-01-01)
**Review on:** 2027-02-12 — were the court suggestions taken, and did the week line say anything the cards did not? Should it open sign-ups by itself?

## Problem

Grant, 2027-01-01, after hearing that rules and not AI pick the "Needs you" cards:

> "So effectively we gave the AI in BPM access to the group? What else can we let it take over?"

> "I need AI assists and the first 3 jobs that does not Need AI to be smart (by using AI) and the 3 that need AI"

## Kill criterion

By the review date: a job whose suggestion is refused or ignored most weeks is removed, not tuned. Any sentence that states something false about the club stops that job the same day.

## Non-goals

- **Acting alone.** It prepares, and a person taps. Grant approved that start on 2027-01-01; letting it open sign-ups by itself is a later decision, his.
- Marking anyone paid, refunds, removing members, changing ranks.
- A chat box. See [in-app-agent.md](in-app-agent.md).

## Jobs

| Job | What the AI adds | Approved by | Status |
|---|---|---|---|
| 1. Draft next session | Whether to book a court more or fewer, and why | Create | built |
| 2. Open sign-ups | When to open, and why | Open | next |
| 3. Nudge regulars | Who usually plays and has not signed up; the message | Send | next |
| 4. The week in one line | Joins two or more cards into a sentence | none needed | built |
| 5. Explain a bill | "+$1.20 vs last week: one player was covered" | none needed | after |
| 6. Who sent this payment | A likely name when the bank's matches nobody | Confirm | after |

**Jobs 3 and 6 send names to Anthropic.** The privacy page must say so before either ships.

## Decisions

- **2027-01-01: the app works out the numbers and the choices; the AI picks and words.** Court numbers worth weighing come from `courtChoices`; with one choice the model is not asked at all. Letting the model read the raw history and decide freely lost: it could suggest ten courts.
- **2027-01-01: a reply has to be grounded.** Every number and weekday in a sentence must be in the facts, or the sentence is dropped. This refuses invented figures; it cannot prove a sentence true, which is why acting takes a tap.
- **2027-01-01: counts only for jobs 1 and 4.** No names and no typed text reach the model, so there is nothing to leak and nobody can write instructions to it through their name.
- **2027-01-01: the dates are a rule, not AI.** The same weekday next week, past any week off, is instant and never wrong in a new way.
- **2027-01-01: no line over a lone card.** It would say the card twice, the complaint that started the cards.
- **2027-01-01: any club's admin has it, 20 calls a day per club.** Answers are cached per club on the facts, so reopening a screen asks nothing.
- **2027-01-01: the line's facts come from the screen**, so it cannot disagree with the cards. The route re-reads them field by field.

## Shape

| Piece | Where |
|---|---|
| The one call, its cache and its check | `lib/assistant.ts` |
| Dates, court choices, spots | `lib/nextSession.ts` |
| The week's facts | `lib/weekLine.ts` |
| Routes | `app/api/admin/assist/next-session/route.ts`, `app/api/admin/assist/week/route.ts` |
| Screens | `components/admin/AdvanceSessionForm.tsx`, `components/admin/CommandCenter/NeedsYouCards.tsx` |
| The daily allowance | `lib/aiBudget.ts` |
| Tests | `__tests__/assistant.test.ts`, `__tests__/next-session.test.ts` |
