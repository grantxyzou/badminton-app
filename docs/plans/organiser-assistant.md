# Organiser's assistant

**Track:** admin cost-automation (North Star). Running the week takes fewer decisions and less typing.
**Status:** in-flight (all six jobs built 2027-01-01)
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
| 2. Open sign-ups | The day to open, and why | the sign-ups switch | built |
| 3. Nudge regulars | The message; the app finds who is missing | Send | built |
| 4. The week in one line | Joins two or more cards into a sentence | none needed | built |
| 5. Explain a bill | "+$1.20 vs last week: one player was covered" | none needed | built |
| 6. Who sent this payment | A likely name when the bank's matches nobody | Choose, then mark paid | built |

**Job 6 sends names to Anthropic,** and the privacy page says so in the same change. Job 3 was going to and does not: see Decisions.

## Decisions

- **2027-01-01: the app works out the numbers and the choices; the AI picks and words.** Court numbers worth weighing come from `courtChoices`; with one choice the model is not asked at all. Letting the model read the raw history and decide freely lost: it could suggest ten courts.
- **2027-01-01: a reply has to be grounded.** Every number and weekday in a sentence must be in the facts, or the sentence is dropped. This refuses invented figures; it cannot prove a sentence true, which is why acting takes a tap.
- **2027-01-01: counts only for jobs 1 and 4.** No names and no typed text reach the model, so there is nothing to leak and nobody can write instructions to it through their name.
- **2027-01-01: the app picks who to nudge; the AI writes the message.** Who usually plays is a count, so sending the names and attendance out bought nothing. The model gets the weekday and "plenty" or "a few" spots.
- **2027-01-01: a nudge is once per session,** a day after opening (sooner if the deadline is under a day away), 10 a.m. to 8 p.m. only, and never to someone who cancelled: they answered. The stamp is its own doc (`clubSettings`, `kind: 'nudged'`), taken before the send: other routes write the whole session back and could lose a field on it. In a members-first window only its members are asked.
- **2027-01-01: a bill is explained once, at settle, and stored** (`kind: 'billNote'` in `clubSettings`). Asking when a member opens Home lost: thirty phones would spend the club's allowance. The line carries when both bills were frozen and shows only while neither has changed. It names the date it compares with, because "last time" is not the same night for everyone. A session whose courts or tubes were edited after its bill froze is not explained at all: the causes would be invented. The model is told what moved and which way, never an amount; the app prints the difference. Reasons that pushed the other way are left out, so it cannot blame one.
- **2027-01-01: the payer guess can only be a label or "none", with one of four fixed reasons.** Names are typed by other people, so nothing the model writes reaches the screen. It is sent only people with a finalized bill and no remembered bank name, and only for an email Google vouched for.
- **2027-01-01: a guess is not remembered by default.** A remembered bank name pays by itself from then on (`.claude/rules/money.md`, never guess with money), so that stays a separate tick.
- **2027-01-01: no second Open button.** The suggestion sits under the sign-ups switch, which is the tap.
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
| When to open, who is missing | `lib/signupAssist.ts`, read by `lib/signupAssistRead.ts` |
| Why a share changed | `lib/billNote.ts`, written by `app/api/session/settle/route.ts`, read by `app/api/players/unpaid/route.ts` |
| Routes | `app/api/admin/assist/next-session/route.ts`, `app/api/admin/assist/week/route.ts`, `app/api/admin/assist/signups/route.ts`, `app/api/admin/assist/nudge/route.ts`, `app/api/admin/assist/payer/route.ts` |
| Screens | `components/admin/AdvanceSessionForm.tsx`, `components/admin/CommandCenter/NeedsYouCards.tsx`, `components/admin/CommandCenter/SignupAssist.tsx`, `components/admin/CommandCenter/PaymentsInboxCard.tsx`, `components/payments/BillNoteLine.tsx` |
| The daily allowance | `lib/aiBudget.ts` |
| Tests | `__tests__/assistant.test.ts`, `__tests__/next-session.test.ts`, `__tests__/signup-assist.test.ts`, `__tests__/group-signup-assist.test.ts`, `__tests__/bill-note.test.ts`, `__tests__/group-payer-assist.test.ts` |
