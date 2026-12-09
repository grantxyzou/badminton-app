---
paths:
  - "lib/metrics*.ts"
  - "lib/operator.ts"
  - "lib/useUsageBeacons.ts"
  - "lib/engagement.ts"
  - "lib/events.ts"
  - "lib/reportsAccess.ts"
  - "lib/clubKey.ts"
  - "lib/authSession.ts"
  - "app/api/events/**"
  - "app/api/admin/metrics/**"
  - "app/api/admin/slice0/**"
  - "app/api/reports/**"
  - "components/admin/MetricsPage.tsx"
  - "app/error.tsx"
  - "app/global-error.tsx"
  - "__tests__/*metrics*.test.ts"
  - "__tests__/usage-*.test.ts"
  - "__tests__/admin-slice0-route.test.ts"
  - "__tests__/useUsageBeacons.test.tsx"
  - "__tests__/components/MetricsPage.test.tsx"
---

# Usage metrics (first-party tracking, the Metrics page, the report keys)

<!-- Moved word for word from the root CLAUDE.md on 2026-11-09 (step 2 of the trim), to keep the always-loaded file short. -->

`docs/plans/usage-metrics.md`, its flag `NEXT_PUBLIC_FLAG_USAGE_METRICS` was ON from 2026-10-07 and retired 2026-10-21, ON branch kept, so stopping the beacons is now a code change, not a setting. **Three usage kinds only**, in the existing append-only `events` container: `sign_in` (written by `completeSignIn`, whose `via` argument is REQUIRED so no sign-in path can forget it; group create/join/switch pass `null`), and the `app_open` / `tab_view` beacons from `lib/useUsageBeacons.ts` (mounted once in `HomeShell`, signed-in only, admin tab excluded, `tab` and `platform` from bounded lists). Sign-ups, cancels, kudos, stringing, push and reports are counted from their OWN containers, never re-logged as events. **The operator is STAFF** (roles v2 PR 4, 2026-11-03): the ids in `OPERATOR_MEMBER_IDS` skip those three kinds (`skipsUsageRecord` in `lib/operator.ts`, read by `POST /api/events` and `recordSignIn`) so one person checking a payment ten times a day cannot carry a club of thirty's daily-active; a `client_error` from that phone is still written, and the list IS the staff list — no field, no setter (`__tests__/usage-staff.test.ts`). **A fourth kind is an ERROR, not usage** (`client_error`, 2026-10-25, `docs/plans/client-error-beacon.md`): `reportClientError()` in `lib/engagement.ts`, fired from `app/error.tsx` and `app/global-error.tsx`, at most 3 per page load and never for a stale-chunk error (which reloads itself), carrying only `where` (`ERROR_WHERES`) and the tab — no message, stack or URL. It is read as `clientErrors` by `GET /api/admin/slice0` and `clubMetrics()` (last 7 days, roster-narrowed), so the key-protected report carries it into the daily health check; it is how a screen that breaks in a player's browser gets noticed without the player saying so.
- **`lib/metrics.ts` `clubMetrics()` is the one reader**; the admin `GET /api/admin/metrics` and the key-protected `GET /api/reports/metrics` both call it, so the page and the weekly report cannot disagree. `lib/metricsMath.ts` is pure. Every aggregate is narrowed to the roster, and a metric without enough data is `null` ("—"), never 0 — the lying-empty-state rule on a screen an admin decides from.
- **Two blocks answer plan reviews** (2026-11-11): `stringingRequests` (player requests in 28 days, answered within 24 h by a claim — `StringingJob.claimedAt` — or a move off `requested`, unanswered, with a ready-by date) and `paymentsInbox` (e-transfers in 28 days by who matched them, the auto-match share, and what waits in "Needs a look"). Pure halves in `lib/metricsMath.ts` (`computeStringingRequests`, `computePaymentsInbox`); the inbox read takes status and dates only. A third, `equipment` (2026-11-12): roster members with a racket saved, and with a racket AND a string. **`countGearSavers` is the one count**: `GET /api/admin/slice0`'s `racketSavers` calls it too, so the admin page and the report cannot disagree. A fourth, `skill` (2026-11-15): roster members who opened Stats since Slice-0's clock (`SKILL_SINCE`, 2026-08-16), how many of them came from Home's skill lead, and `reach` = openers ÷ roster; **`countStatsReach` is the one count**, and slice0's `skill` block calls it too.
- **`ledgerCheck`** (2026-11-23): the last Ledger check (`lastReconcile`, `lib/ledgerReconcile.ts`) as counts only (`at`, `checked`, `mismatches`, `byCode`, `unlisted`, `truncated`), attached after the pure fold like `stringShelf`, `null` before any check. The daily health routine reads it through `BPM_REPORTS_KEY`; never add member ids or cents to it.
- **The new members' path** (`newMemberPath`, 2026-11-12, `docs/plans/new-member-path.md`; Grant: "two people joined the group … what was their path"): of the roster members who joined in the last 90 days AND since usage tracking began (`USAGE_RECORDED_FROM`, so nobody reads as "never opened" for want of a record), how many kept their account (`!isUnclaimed`), opened the app, looked past Home, signed up, played and paid, the tabs they opened, how they joined, and the typical days to a first sign-up. `computeNewMemberPath` is pure; `clubMetrics` reads the cohort's own `app_open` / `tab_view` rows since they joined (bounded), not the 28-day window. The signed-out joining steps write nothing and still do not. Counts only, like everything here.
- **The report carries the bench's earnings** (`stringEarnings`, 2026-11-27, `docs/plans/stringing-earnings.md`; Grant: "YEs to total in report"): the Earnings page's own months as numbers, from the page's own read (`readStringReports` in `lib/stringStockReport.ts` loads the shelf and the earnings once), with what was given away (`freeJobs`, `mineJobs` and their string cost), the discounts and `overallCents` since 2026-12-04 (`docs/plans/stringing-job-kinds.md`). It is the club's money: `GET /api/admin/metrics` re-checks the admin on every call (`isAdminAuthedWithMember`), and the reports key now reads money totals, so treat it as sensitive as the payments key, and **stricter**: the payments key (`/api/admin/payments/key`) is any admin's, while **creating or replacing the report key is an ORGANISER's, in every club** (Grant, 2026-12-04: "organizer only"; `POST /api/admin/reports/key` answers 403 `organiser_only` to any other admin, BPM's is also the operator's alone, and `GET` carries `canMint` so the card says "Only an organiser can create the report key" instead of showing a button that is refused). A key an admin kept after a demotion could otherwise have kept reading the club's income.
- **Totals only, never a list of names.** `GET /api/reports/feedback` is operator-club only and strips `ip` and `name` and cuts `url` to its path (an invite token rides in the query).
- **`x-reports-key`** is a read-only per-club secret minted on the Metrics page (`lib/reportsAccess.ts`, hashed in `clubSettings`, compared through `lib/clubKey.ts` — the same helper the payments key uses). The scheduled report helpers read it from the `BPM_REPORTS_KEY` environment variable; it is never pasted into a chat.
- **Retention is a Cosmos container TTL on `events`** (396 days, set in the portal), not purge code. The privacy policy promises 13 months; account deletion already deletes a member's events.
- **Never point a browser at production to test this** — it writes real `app_open` / `tab_view` rows. Use the mock store (`SEED_DEV_SCENARIO=metrics-history`).
