# Owner Knowledge Base — Grant

Your personal operating manual. Not agent instructions (that's `CLAUDE.md`),
not strategy (that's `ROADMAP.md`). This is *your* reference — maintain it.

Last verified against the repo: 2026-12-15. Every claim below was checked that
day; the ones that could only be checked in the Azure portal are marked so.
The three routines were not re-read on 2026-11-15 (the audit session had no
way to list them); their own dates stand.

---

## The ecosystem (3 repos)

`aigrant` (portfolio) → `bpm-marketing` (marketing site + **public design-system
showcase**) → `badminton-app` (this product). Flow: portfolio → marketing → app.

- Marketing/landing/branding work → **bpm-marketing**, never inside the app
  (Non-Goal per ROADMAP lock).
- In-app `docs/design-system/` is the implementation truth; bpm-marketing
  *presents* it beautifully. Keep them in sync when tokens change.

## Mental model (read the lock)

`ROADMAP.md` top has the 🔒 LOCKED block — North Star, Non-Goals, the gate,
WIP cap, kill-criteria, 30-day checkpoint. **Editing it = deliberate
strategy change.** The lock's critical path still reads "merge #95 → Slice-0 →
prove engagement → game/win-loss data → fan out tracks 1–3 → track 4 last";
Slice-0 shipped in v1.7 and multi-group was chosen on 2026-09-07 as the Stage-2
initiative, so the next lock edit is a strategy decision for you, not a tidy-up.

## What's automated vs what you own

**Automated (don't redo):**
- 30-day drift review — routine `trig_01AaCdW8M3FZ5ntXrLmw12CZ`, fires the 1st
  of each month at 16:00 UTC. Verified live 2026-10-07: enabled, last run
  2026-10-06 succeeded, next 2026-11-01.
- Eight `.claude/` hooks, each tied to a bug class this repo hit: flag-deploy
  sync, i18n key resolution, lint errors on the edited file, schema-additive
  warning, the tab-screenshot block, the secret-commit block, the
  security-scan warning before `gh pr create`, and plan-review dates at
  session start. The full list is in `CLAUDE.md` under "Automation
  hooks". (The soak tracker and the `bpm confirm` gate this list used to name
  were retired in August 2026 with the second deployment.)
- `main` deploys to production three times a day (only when app files
  changed) or at once from "Run workflow", via
  `.github/workflows/deploy-next.yml` → app service `vnext-badminton-app` →
  https://bpm.grantzou.com/bpm. There is ONE deployment. The name is inverted
  and historical; verify by DNS, never by name.
- The PR review bot (`REVIEW.md` policy) and the `verify` check on every PR.
  `main` is PR-only with no bypass, you included.
- Monthly docs truth audit — routine `trig_018AMzSxX5az1VA4MANtszzp`, the 15th
  at 15:45 UTC, in a fresh session. Follows `.claude/skills/docs-truth/SKILL.md`:
  checks every repo-provable claim in `docs/azure.md`, this file, and the
  Deployment / Flags / Testing sections of `CLAUDE.md`, and opens a DRAFT PR
  with corrections, or nothing when nothing is stale. It never merges.
- Weekly infrastructure lesson — routine `trig_01CRLAvnAgL3cGuyNLT86ryk`,
  Mondays at 12:47 UTC, in a fresh session. Reads the Progress checklist under
  "Learning" below, teaches the first unticked item from the field guide, and
  edits nothing. Both routines are created 2026-10-07; change the times from
  https://claude.ai/code/routines if UTC mornings are wrong for you.
- Two canaries from the same day: `__tests__/single-instance-registry.test.ts`
  (every module-level in-memory store is classified by what scale-out does to
  it) and `__tests__/anthropic-callers-canary.test.ts` (the Claude callers
  equal the list in `docs/azure.md` §4).

**You own (only you can do):**
1. **Progression leveling matrix content** — the ACE skills rubric/levels.
   Agent can't author the real content; hand it the rubric when ready.
2. **Legal/privacy calls** — PIPEDA consent model, affiliate disclosure
   (see `feedback_legal_compliance`). The multi-club rewrite shipped 2026-10-07
   (`docs/plans/legal-copy-multi-group.md`); three things there are still
   yours: the Play listing's developer name has to appear in the privacy
   policy, four flagged sentences want a lawyer's read, and whether to
   incorporate before charging.
3. **Secrets rotation timing** — the Cosmos connection string, `SESSION_SECRET`
   (rotating it signs every member and admin out), the Claude API key, the VAPID
   pair (rotating it breaks every push subscription with no 410 to clean up —
   treat as "purge the container, everyone re-opts-in"), and the FCM service
   account. None has a schedule and none has been rotated. Decide the window.
4. **Monetization intent** (value-hub Decision D) — affiliate? which retailers?
5. **Store submission** — the native shell is built and archived locally; the
   App Store and Play listings are yours, on device (`native/README.md`). Both
   listings have been live since 2026-10-07 (#549); each new shell build is
   still yours to archive and submit.
6. **The last Phase 5 decision for multi-group** — Phase 5 in
   `docs/superpowers/plans/2026-09-07-multi-group.md`. Two of its three gates
   were answered 2026-10-07: the legal copy now names two roles (the operator
   and your club's organisers), and with members-only ON a person in no club
   sees the create/join doors or their own club list and no club data (#563).
   The third, what a no-club person sees with members-only OFF, stopped
   existing when that flag retired on 2026-10-17. The flip itself happened on
   2026-10-22 (#700). Still yours: the clean week of `[group-leak]`, reviewed
   on 2026-10-29, then `TOLERATE_UNSTAMPED = false`. The order itself — multi-group,
   then pricing — is recorded in `docs/plans/multi-group.md` (2026-10-07) with
   pricing as intent only in `docs/plans/pricing.md`.
   `scripts/check-plan-reviews.mjs` will say when the next plan review is due.

## Equipment catalog

`scripts/data/equipment-catalog.json` holds **199 items** (153 rackets, 46
strings) as of 2026-11-15, up from the ~15 hand-curated rackets this section used to
describe. `lib/catalogSeed.ts` refreshes seeded rows in Cosmos on first read
(it used to only fill gaps; see "Catalog seeding REFRESHES" in `CLAUDE.md`).
Ways to grow it, lowest legal risk first:
1. **Hand-curated from manufacturer spec pages** — Yonex / Victor / Li-Ning.
2. **Crowdsource via the app** — the "what's your racket?" free-text "Other" →
   admin promotes to catalog. Already the designed mechanism.
3. ❌ **Scraping retailer sites** — ToS/legal risk; skip.
4. **Affiliate product feeds** (later, Decision D) — only if affiliate is chosen.

## Info the agent needs from you (outside VS Code)

Things not derivable from the codebase — provide when relevant:
- Real ACE progression rubric (levels + criteria).
- Club size — BPM's and any new club's (kill-criteria %s assume a count).
- Which brands/models BPM's members actually use.
- Affiliate/monetization decision + target retailers.
- PIPEDA/consent posture: OK to store game + gear + AI history? consent UX?
- Secrets-rotation window (when's a safe time to log everyone out).
- bpm-marketing: branding, what the intro should say, design-system scope.
- **Anything that lives only in the Azure portal.** The repo cannot see the
  Cosmos firewall, the backup mode, the key-rotation history, the certificate
  expiry or the real partition keys of the five hand-made containers. All but
  the key-rotation history have been read since (2026-10-14 and 2026-11-10,
  `docs/azure.md` §9); a fresh read goes there too. The ten-minute audit in
  `docs/plans/infra-baseline.md` is how those become facts.

## Learning — the infrastructure under the app

Self-paced, in this order. The guide with the modules, diagrams and
experiments is the Cloud Field Guide artifact:
https://claude.ai/artifact/AeLoB1uTqdKcF3zZ156SAo

1. **The ten-minute audit.** Open the five portal pages listed in the guide's
   "judge's checklist" and write what you find into `docs/azure.md` under the
   "Observed in the portal" heading. This is the first time the Azure side of
   the app will be documented from observation rather than memory.
2. **Module 11, for real:** one alert rule on HTTP 5xx and a health-check path.
   An hour. Then **module 8:** continuous backup and one restore drill onto the
   idle staging app. An afternoon. Both are tracked as work in
   `docs/plans/infra-baseline.md`.
3. **Three verification drills** (ten minutes each): call an admin route with no
   cookie, push to `main` directly, send a request with a forged forwarded-IP
   header. Each must fail while you watch.
4. **Read two request paths** until you can narrate them: the sign-up POST from
   the Home form to Cosmos, and the members-only gate (`requireMember`).
5. **Then choose by what surprised you:** data modelling (module 4) if the
   partition-key page did; managed identity (module 5) if the Identity page did.
   One at a time — the WIP cap applies to learning too.

Done when you can explain each of the nine pieces to a friend without the guide
open, and predict what breaks before reading the "without it" line.

**Progress** — tick an item when it is done. The weekly lesson routine reads
this list and teaches the first unticked item; it never ticks one itself.

- [ ] 1. The ten-minute audit: five portal pages read into `docs/azure.md` §9
- [ ] 2a. Module 11: one HTTP 5xx alert rule and a health-check path exist
- [ ] 2b. Module 8: continuous backup on, one restore drill done and written up
- [ ] 3. Three verification drills watched to fail (no cookie, direct push, forged header)
- [ ] 4. Two request paths narrated: sign-up POST, and `requireMember`
- [ ] 5. Next layer chosen (module 4 or module 5) and its first experiment done

Considered, not started: managed identity for Cosmos, Key Vault references,
deployment slots, Redis, a queue + worker, the capstone architecture. Each is a
module in the guide; none is a commitment.

## Parked — next session first task

**Next:** the multi-group clean-week review (item 6 above), then step 1 of Learning.
Both are decisions or observations only you can make; neither is agent work.
The agent work that follows your answers is the `TOLERATE_UNSTAMPED = false`
change; Phase 3's onboarding screens, which this line used to name, shipped
(every Phase 3 box is ticked in `docs/superpowers/plans/2026-09-07-multi-group.md`).

## Key commands

| Need | Command |
|---|---|
| See repo topology | `git log --graph --oneline --decorate --all -20` |
| Roll back production | `gh run rerun <run-id>` of the good commit's deploy if it was a "Run workflow" run (within 30 days; a re-run of a scheduled run skips), else dispatch on a throwaway branch at that commit — runbook: the `deploy-promotion` skill |
| Confirm what is live | `node scripts/smoke-prod.mjs --sha <sha>` (runs automatically after every deploy) |
| Local dev | `npm run dev` → http://localhost:3000/bpm (mock store when `COSMOS_CONNECTION_STRING` is unset) |
| Tests / lint / types | `npm test` · `npm run lint` · `npm run typecheck` |
| Drift routine | https://claude.ai/code/routines/trig_01AaCdW8M3FZ5ntXrLmw12CZ |

## Doc map

`ROADMAP.md` = where we're going (+ the lock) · `CHANGELOG.md` = what
shipped · `CLAUDE.md` = how the code works/agent rules ·
`docs/azure.md` = what is deployed, and what has been observed in the portal ·
`docs/plans/*` = active specs · GitHub milestones = live tasks ·
the Cloud Field Guide (link above) = the learning resource ·
this file = your operating manual.
