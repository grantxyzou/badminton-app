---
name: run-badminton-app
description: Run, launch, start, build, test, or screenshot the BPM Badminton app — boot the dev server offline (mock store, no Cosmos), drive a real sign-up flow, and capture a screenshot. Use when asked to run the app, see a change in the browser, smoke-test, or verify the UI locally.
---

# Run BPM Badminton

Next.js 16 (Turbopack) mobile-first web app served under the **`/bpm`** basePath.
It runs fully **offline** against an in-memory mock store when `COSMOS_CONNECTION_STRING`
is unset — no database, no prod data. The driver is
[`smoke.sh`](smoke.sh): it boots the server, proves mock mode, drives a real
API sign-up, and screenshots Home. `curl` is the reliable way to drive/observe
the data layer; headless Chrome captures the UI.

All paths below are relative to the repo root (`<unit>/`).

## Prerequisites

- **Node 22.22.2+** and npm (`package.json` `engines`; `.npmrc` sets `engine-strict`, so an older Node refuses to install).
- A Chromium-family browser for screenshots — already present on macOS at
  `/Applications/Google Chrome.app/...`; on Linux install one:
  `sudo apt-get install -y chromium-browser` (the driver auto-detects it).

## Setup

```bash
npm install
```

No `.env.local` is needed for the offline path — the driver passes the required
env inline, and **omitting `COSMOS_CONNECTION_STRING` selects the mock store.**
(For a persistent config you can also `cp .env.local.example .env.local`; it now
includes `NEXT_PUBLIC_BASE_PATH=/bpm` — see Gotchas for why that var matters.)

## Run (agent path) — the driver

```bash
bash .claude/skills/run-badminton-app/smoke.sh
```

Boots the dev server on `:3100` in mock mode, then asserts, in order:
`mock store confirmed` → Lin (a plain member, PIN 2468) signs in → `POST /api/players -> 201`
→ `roster contains Lin` → Grant (the admin, PIN 1130) signs in → `/api/admin/settings`
answers 200 for Grant and 401 for Lin → writes `/tmp/bpm-shots/welcome.png` (the
signed-out Welcome page; members only shows nothing else to a signed-out browser).
Prints `SMOKE OK` and stops the server. It refuses to start if the port is already
taken, because the checks would then run against that other server.

- `PORT=3200 bash …/smoke.sh` — use another port (3000 is often taken).
- `KEEP=1 bash …/smoke.sh` — leave the server running for further poking; it
  prints the pid + URL to kill later.
- `OUT=/some/dir bash …/smoke.sh` — change where the screenshot lands.

## Run (just launch, for interactive work)

The driver wraps this exact command — run it directly to keep the server up.
**The `NEXT_PUBLIC_BASE_PATH=/bpm` prefix is mandatory** (see Gotchas):

```bash
NEXT_PUBLIC_BASE_PATH=/bpm COSMOS_CONNECTION_STRING= \
SEED_DEV_SCENARIO=fresh-thursday SEED_DEV_ADMIN=Grant:1130 \
  npm run dev -- --port 3100
```

App at **http://localhost:3100/bpm**. The seed creates a signup-open session
(Fri Jun 5, 11820 Horseshoe Way), 6 invite-list members (Lin has PIN 2468 and the email lin@example.com, so "Forgot your PIN?" works locally: the 6-digit code prints in the server's terminal),
a racket catalog, and skill snapshots — all in memory.

⚠️ **This command sets NO feature flags**, so whatever is still flag-gated
(`lib/flags.ts`) is dark and the app looks behind production. To match
production, use the next-mode launch below instead.

## Run as production (all flags on)

Production builds with `NEXT_PUBLIC_ENV=stable` (no preview banner) and every
`NEXT_PUBLIC_FLAG_*` that `deploy-next.yml` sets; `dev:next` matches both.
Two npm scripts replicate that locally (flag list kept in sync with
`.github/workflows/deploy-next.yml`):

```bash
PORT=3100 npm run dev:next:mock   # ★ all vnext features + OFFLINE mock store + seed (safe)
PORT=3100 npm run dev:next        # all vnext features against the REAL DB in .env.local (mutates prod!)
```

- **`dev:next:mock`** is the one you almost always want: it prepends
  `COSMOS_CONNECTION_STRING=` (forces the mock store — wins over `.env.local`
  because Next doesn't override already-set `process.env`) + the `fresh-thursday`
  seed, then reuses `dev:next`. Fake data, every feature visible, zero prod risk.
- **`dev:next`** inherits `.env.local`'s real Cosmos connection — only use it
  when you deliberately want to see/edit live data.
- Flags read from `process.env` at runtime in `next dev`, so these take effect
  immediately (no rebuild). Keep the `dev:next` flag list aligned with
  `deploy-next.yml` when flags are added/retired —
  `__tests__/dev-next-flag-parity.test.ts` fails on drift in either direction.
  It exists because the script had silently fallen two flags behind
  (`GEAR_RECOMMENDER`, `STATS_V2`), which rendered the Gear register darker
  locally than it actually is on next — the "looks behind, code is identical"
  trap this section warns about, landing on the section itself.

## Drive it with curl (data layer — reliable)

```bash
B=http://localhost:3100/bpm
J=$(mktemp)                                           # cookie jar: every club read needs a member
curl -s -c "$J" -X POST "$B/api/players/recover" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Lin","pin":"2468"}'                     # sign in as Lin
curl -s -b "$J" "$B/api/session"                      # active session JSON
curl -s -b "$J" -X POST "$B/api/players" \
  -H 'Content-Type: application/json' -d '{}'        # sign up (201); the name comes from the account
curl -s -b "$J" "$B/api/players"                      # roster — Lin present
```

Signed out, every club read answers 401 (rule 13). The dev server ignores
`X-Client-IP` (only the test suite trusts it), and PIN sign-in allows 5 tries an
hour per name and address, so a fresh server is the way to reset it. Most routes live
under `/bpm/api/*`; `?tab=home|stringing|skills|profile|admin` deep-links a tab and `?dev` shows the DevPanel.

## Screenshot a screen

Use the `verify-ui` skill (Playwright, navigating by clicking). A headless
Chrome shot of a `?tab=` URL or one using `--virtual-time-budget` is refused by
`block-tab-screenshot.mjs`, because both produce a plausible picture of the
wrong screen.

## Test

```bash
npm test          # vitest, mock store, no DB
```

## Gotchas

- **`NEXT_PUBLIC_BASE_PATH=/bpm` is mandatory and easy to miss.** `next.config.js`
  sets `basePath: '/bpm'` (server side) but does **not** export the env var (a
  copied `.env.local.example` sets it). Without it the client bundle fetches `/api/*`
  with no prefix → 404 → the whole app shows **"You're offline / Couldn't load"**
  even though the server is fine. This is the #1 way the app looks broken when it
  isn't. The dev log shows the tell: `GET /api/players 404` (no `/bpm`).
- **Mock vs prod is decided by one env var.** `if (process.env.COSMOS_CONNECTION_STRING)`
  → real Cosmos; else mock + dev seeds. The seed functions early-return under real
  Cosmos, so the log line `… Mock store only.` is your **proof** you're offline and
  safe. The driver hard-fails if it doesn't see it.
- **Headless Chrome ≠ real browser for fetches.** `--virtual-time-budget` advances
  the clock past `load` but can terminate in-flight fetches, cascading through the
  app's `reportFetchFailure` into a false offline state. curl is the source of truth
  for data; Playwright/real browsers render data tabs cleanly.
- **Port 3000 is often already bound** by another dev server — pass `--port`/`PORT=`.
- The app is **mobile-first**; screenshot at `~440×900` or it looks stretched.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Every tab shows "You're offline / Couldn't load" | `NEXT_PUBLIC_BASE_PATH=/bpm` not set. Add the prefix to the launch command. |
| Driver prints `FAIL: not in mock mode` | A `COSMOS_CONNECTION_STRING` is set (shell or `.env.local`). Unset it / move `.env.local` aside to force the mock store. |
| `npm run dev` exits immediately / `EADDRINUSE` | Port taken. `PORT=3200 bash …/smoke.sh` or `--port 3200`. |
