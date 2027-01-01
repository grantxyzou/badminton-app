# Attention cards

**Track:** admin cost-automation (North Star). Admin opens on what needs the organiser, so running the club takes less looking.
**Status:** in-flight (steps 1 and 2 built 2027-01-01; step 3's sentence built in [organiser-assistant.md](organiser-assistant.md))
**Review on:** 2027-02-05 — is the top of Admin quiet when nothing is wrong? Is step 3 still wanted?

> Grant gave step 3 its go-ahead on 2027-01-01 as job 4 of [organiser-assistant.md](organiser-assistant.md): the sentence that joins cards. The AI ordering or wording the cards themselves is NOT part of that.

## Problem

Grant, 2027-01-01, on a screenshot of Admin with a Birds tile reading "2, ~0 weeks left" above a row reading "Birds: reorder now":

> "These 2 are the same thing. My goal, AI can create those at a glance cards at times when information and attention is needed"

The tiles were always there whether or not they had anything to say, and the list under them repeated the one that did.

## Kill criterion

By the review date, if Admin shows a card most days that nobody acts on (dormant members is the likely one), that card's rule is removed or tightened. A top of screen that always has something on it is the old tiles again.

## Non-goals

- **The AI does not decide whether something is true.** Rules decide that a card exists and supply its number; a model could miss a payment or invent a count.
- No new notifications. Those are [organiser-pager.md](organiser-pager.md).
- No cards for players. This is the organiser's console.

## Steps

| Step | What changes | AI? |
|---|---|---|
| 1. Cards that come and go | The tiles and the list become one set of cards, one per thing to act on. Birds and Roster move to the menu. | No |
| 2. More triggers | Sign-ups still closed, next session not created, a half-full session near its deadline. | No |
| 3. The AI layer | Orders the cards, words them, and joins related ones ("Thursday is full and you have 2 tubes"). With no answer from the model, step 1's cards show as they are. | Yes |

## Decisions

- **2027-01-01: a quiet week shows nothing, heading included.** The first cut said "Nothing needs you right now."; Grant: "Dont show". A failed check still speaks up, keeping the cards that loaded, or the silence could not be trusted.
- **2027-01-01: the heading wears the AI badge** (Grant, on a screenshot of the cards: "AI tag"). Rules pick the cards, so its label says "Picked out by the app", as the strings map's does, until step 3 puts a model behind them.
- **2027-01-01: size follows what there is to say** (Grant, on a lone full-width card over a red error card: "the size is unesscary"). A card with the row to itself is one short line, and a failed check is a line of text.
- **2027-01-01: step 2 is one card, not three** (`lib/weekSignal.ts`). Closed, few and no-next are stages of one week, so at most one is true. "Closed" compares with when sign-ups opened last week (`prevSnapshot.signupOpensOffsetHours`, never under a day; three days when nothing was recorded), and stays quiet when they were opened and closed again. "Few" is half the spots or fewer in the last 24 hours before the deadline, people waiting counted, and not in the first six hours after they open. "No next" starts the day after playing and waits out skip-list weeks.
- **2027-01-01: "Unpaid" waits for the bill** (Grant: "wait for the bill"). It counted from sign-up, so it stood most of the week; it starts when the session is settled.
- **2027-01-01: no push for these.** They show when Admin is opened; a push is organiser-pager's slice 2.
- **2027-01-01: Birds and Roster became menu rows with their numbers**, so both still open on a quiet week. This supersedes "At a glance should be at the very top" (2026-11-04).
- **2027-01-01: the cards and Profile's "N need you" read the same signals** (`lib/useAdminNeedsYou.ts`), so the count and the cards cannot disagree.

## Shape

| Piece | Where |
|---|---|
| The signals, each able to fail alone | `lib/useAdminNeedsYou.ts` |
| The week's chore | `lib/weekSignal.ts` |
| The cards | `components/admin/CommandCenter/NeedsYouCards.tsx` |
| Where they sit, and the menu rows | `components/admin/CommandCenter/CommandCenter.tsx` |
| Tests | `__tests__/components/NeedsYouCards.test.tsx`, `__tests__/week-signal.test.ts` |
