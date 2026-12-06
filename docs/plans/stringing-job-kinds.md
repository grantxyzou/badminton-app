# Stringing job kinds: paid, free, my racket

**Track:** ROADMAP North Star — the stringing service (the bench). Follows `docs/plans/stringing-earnings.md`.
**Status:** in-flight
**Review on:** 2027-01-15 — has Grant sorted the eleven old not-priced jobs from Earnings, and does "After string cost" now read as what his paid work made? If the list was never opened, the tag belongs on the job page only and the list is weight.

## Problem

Grant, 2026-12-04, after the club report showed 17 strung jobs, 11 with no price, $95 of work against $177.20 of string (after string cost −$82.20):

- "The 11 jobs probably closer to the Aug to Oct time frame they were offered free since I needed to have friends racket to learn. Some are discounted some are offered free."
- "Some are for my own rackets"
- "For 1 and 2 they might be offered out in the future too."

A job had a price or it did not. `$0` and "not priced yet" were the same thing to every reader (`isFinishedUnpaid`, `priced()`), and nothing said whose racket it was. So Earnings called a free restring for a friend "not priced", counted its string, and read as a loss on work that was never meant to earn.

## Kill criterion

A figure in Earnings moves for a reason that is not a job being sorted: paid work plus what was given away does not add back up to everything that left the shelf (`overallCents`), or a job marked free still shows as money owed on a player's Home.

## Non-goals

- A reason for a discount. A discount is a lower price; the app says how much was taken off, not why (Grant went with this pick, Q4).
- A "My racket" that checks whose job it is. It is a mark the stringer puts on a job; nothing ties it to the stringer's own account.
- Hiding given-away string. It still left the shelf and is still said, apart from paid work.
- The hybrid picker and the colour field. Same conversation, their own change.

## Decisions

Grant, 2026-12-04, on the canvas's six questions: "Go with your picks".

- **A job is Paid, Free or My racket** (`StringingJob.noCharge?: 'free' | 'mine'`, absent = paid). Read only through `noChargeOf` (`lib/stringingCharge.ts`): the mark counts only while the job carries no price, so a price always wins and the two can never disagree. Additive: every job from before reads as before.
- **Setting the mark takes the price with it, and a price takes the mark off.** `PATCH { noCharge }` (admin only; a stringer's body allows `status` alone) writes `priceCents: null` and withdraws a proposed price; the ledger mirror then voids the charge like any un-pricing. A PAID job answers 409 `job_paid`, the price's own rule: money received is not made free underneath its payment. Nobody is asked to confirm, as they are for a new price: owing nothing is not a surprise worth a prompt.
- **Earnings leads with paid work** (Q1). A no-charge job is not in `jobs`, `workCents`, `stringCostCents`, the per-string rows or "not priced". Its string is counted in `free` or `mine` on the month ({ jobs, sets, costCents }), from the same `jobParts` as everything else. The page's "Given away" card lists both, the discounts, and "Overall, everything counted" (work − all string), the figure the page used to lead with.
- **My rackets are listed under given away, not left out** (Q2): the string left the club's shelf either way.
- **A discount is measured against the shelf's price of that day** (Q4): `listCents` is written by the server whenever a job's price or string changes (`withListPrice`, `lib/stringingListPrice.ts`): the string's shelf price, the own-string rate for a player's own string, the dearer side of a hybrid, nothing when the shelf has no price. `discountCents` is list − price for a paid job. Stored, not looked up at read time, for the reason `priceOn` exists: a later change to the shelf's prices must not move a month that is over. A job from before has none, so no discount is claimed for it.
- **The old jobs are sorted from Earnings** (Q3): each month carries `unpriced` (job id, member id, who, string, day), the page lists them, and a tap opens three answers: Free, My racket, or Paid with an amount. **Paid writes the price and `paid: true` in one request**: these jobs are over, and a price alone would put the amount on the player's Home as owed today. A job somebody still owes for is priced on its own page.
- **The player's card says "Free"** (`toPlayerJob`'s `free: true`), never "Not priced yet", for either mark. The list price and the discount never reach a player.
- **A deleted no-charge job keeps its string under given away**: its `stringUse` row keeps the mark, and `deletedPaidJobs` folds it back in beside the paid ones.
- **Negative money reads "−$82.20"** on the Earnings page; `fmtMoney` gave "$-82.20".

- **From the security review of this change** (the `security-reviewer` agent, 2026-12-04; no leak and no new hole, two broken flows and four smaller points, all fixed here):
  - **A job that owes nothing is never chased.** A job made free after its invoice went out kept the invoice, and the day-3 and day-7 reminders looked only at "has an invoice, unpaid": the player would have been emailed "Reminder: $0.00 for your restring". `openInvoice` (`lib/stringingInvoiceRemind.ts`) now needs a price, which also covers a price cleared by hand.
  - **Every job the sort list shows can be sorted.** A job ticked paid with no price holds no payment in the ledger, so marking it free is allowed and takes the tick with it, and its first price is not a re-price: the mirror is shown it as unpaid until then, so the charge and the payment are both written. A job stored at `$0` (the only way to say "free" before) takes "Paid $X" without an ask, because the same move marks it paid and nobody is left owing.
  - **"Free" is something the player was told.** A new price on a free job answers `confirm_required` like a changed price, unless the same body marks it paid.
  - **One line clears the mark for every price writer** in the PATCH (a walk-up's applied proposal skipped it).
  - **A deleted job keeps what Earnings read from it**: the `stringUse` row keeps `listCents` (the discount) and is written for a no-charge job with the player's own string (`leavesAUse`), which takes no set.
  - **A free job reads "Free"** in a walk-up's emails and on the receipt, where it read "Ask".

## Shape

| Piece | File |
|---|---|
| The rule, pure | `lib/stringingCharge.ts` (`noChargeOf`, `discountCents`) |
| The shelf's price for a job | `lib/stringingListPrice.ts` (`listPriceCents`, `withListPrice`) |
| Writes | `app/api/stringing/jobs/route.ts` (POST), `app/api/stringing/jobs/[id]/route.ts` (PATCH), `.../accept/route.ts` |
| The fold and the report | `lib/stringingEarnings.ts`, `lib/earningsPeriods.ts`, `lib/stringStockReport.ts` |
| Screens | `components/admin/CommandCenter/StringingIntake.tsx`, `StringingJobDetail.tsx`, `components/stringing/StringingEarnings.tsx` (`Unpriced`, `GivenAway`), `components/stringing/SortUnpricedSheet.tsx`, `components/stringing/RacketProgressCard.tsx` |
| Tests | `__tests__/stringing-job-kinds.test.ts`, `__tests__/stringing-earnings.test.ts`, `__tests__/earnings-periods.test.ts`, `__tests__/components/StringingJobKinds.test.tsx` |
