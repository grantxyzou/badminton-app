# One BPM on iPhone and web

**Track:** Native app (`docs/plans/native-shell.md`): the native iPhone app that replaces the shell reads the same as the web app.
**Status:** in-flight
**Review on:** 2027-01-31 — did the second side-by-side review of the iPhone app and the web app find nothing open?

## Problem

Grant, 2026-12-27: "can we review the iOS app and the Webapp end to end from UX perspective? Identify usability issues, and areas to make them cohesive", then "plan for an end to end fix everything properly goal". The review walked the member flow on both, on the mock store, and found 20 things. Four of them were defects in this app; the rest were the iPhone app's to fix, or choices this repo had already recorded.

## Kill criterion

The same review, run again on both apps in light and dark, still finds a place where the two say or do different things for the same job and no doc records it as a choice.

## Non-goals

- Renaming anything Grant named. The review flagged "Payment", "Submit request", "See what kind of strings are offered", zoom being off and the 10/11px labels; each is a recorded decision (#1037, #615, #871, `docs/plans/ui-scale.md`, the type ladder), so the iPhone app follows them.
- A native rebuild of any page here. What the iPhone app lacks opens as this app's page.

## Decisions

- **The When tile's hour has no leading zero** ("3:38 AM", not "03:38 AM"): `hour: 'numeric'`. The iPhone app already read that way, and an English clock has none.
- **A saved Stats & privacy answer reaches every holder of the hook.** Stats and Profile each hold `useStatsPrivacy` and both stay mounted; after "Keep it private" on Stats, Profile read "On" until a reload while the server held `false`. A bare `STATS_PRIVACY_EVENT`, like `BALANCE_EVENT`: holders re-read. It beat a shared module-level store, which `__tests__/single-instance-registry.test.ts` would want registered and which hands a holder a value instead of the server's answer.
- **The header's three buttons sit under a sheet's backdrop** (layer 54, under 55). At 60 they stayed bright and tappable above the scrim of an open sheet.
- **The seeded week names its venue in `locationName`.** The seed wrote `locationVenue`, which no screen or type reads, so the mock's Location tile had no place name.
- **Tap targets: no change.** Measured by probing above and below each control's centre, every member control on Home, Stringing and Stats takes 44px; the first pass of the review had measured drawn boxes. The one short target (39px) is Home's title, the dev-mode gesture, not a member's control.
- **A Profile page can be named in the address**: `?tab=profile&view=<page>`, for the pages a member reaches from Profile's own list (`PROFILE_VIEWS`, an allowlist; anything else opens the list). It goes through the one-shot marker Home's "See details" already used, so `ProfileTab` still has one way in. It beat a route per page: the app is one page by design.
- **Inside the iPhone app's sheet, Back closes the sheet** (`&embed=1`, `lib/embeddedPage.ts`). The list Back would go to is the app's own screen there. The page sends Back to `bpm://close`, which only the app answers. It beat hiding Back from the app's side: the app cannot tell a page's Back from a sub-page's.
- **A page under Edit profile closes the sheet too, when the app opened it directly** (the contact email). The app has its own Edit profile, so the page's Back has nowhere of the web's to go. Opened from the web's Edit profile inside the sheet, Back returns there as usual.
- **"What's new" is not opened from the iPhone app.** The notes are this app's releases; the iPhone app has its own versions.

## Where everything is

The web app has four tabs (Home, Stringing, Stats, Profile); the iPhone app has two (Home, Profile). The difference is deliberate (Grant, 2026-12-27: the iPhone app stays contained): everything is reachable on both, and what the iPhone app has no screen of its own for opens as the web's own page in a sheet. Names are the same on both.

| A member wants to | Web | iPhone |
|---|---|---|
| See this week, sign up, cancel, add a guest | Home | Home |
| See what they owe and pay ("Payment") | Home | Home; "See details" and "Add a code" open the web's Account balance and Credit pages |
| See their level | Home's level card, which opens the Stats tab | Home's level card, which opens Your stats (web page) |
| Check in, log a game, gear and racket fit | Stats tab | Profile → Your stats (web page) |
| Ask for a restring, see what strings are offered | Stringing tab | Home's Stringing card (the full page opens as a sheet) |
| Work the stringing bench (stringers, admins) | Stringing tab → Stringing jobs; Admin → Stringing | Profile → Stringing jobs (native) |
| Switch club | Profile → Your clubs | Profile → Your clubs (native list) |
| Join or create a club | Profile → Your clubs | Not in the app: the web, or an invite link |
| Credit, Account balance | Profile | Profile → Money (web pages) |
| Report a problem, Support | Profile | Profile → Help (web pages) |
| Stats & privacy, Privacy policy | Profile | Profile → Privacy (web pages) |
| What's new | Profile | Not in the app (the web's list is about the web) |
| Name, picture, contact email | Profile → Edit profile | Profile → Edit profile (native); the picture and the contact email open the web's pages |
| PIN, email and password, Apple, Google | Profile → How you sign in | Profile → How you sign in (native) |
| Notifications | Profile | Profile → Notifications (native) |
| Language, light or dark | Header toggles | Follows the phone |
| Admin | Profile → Admin tools | Profile → Admin tools (web page) |
| Home-screen widget, the App Clip | Not on the web | iPhone only |

## Shape

| Piece | File |
|---|---|
| When tile's time | `components/HomeTab.tsx` (`TIME_SHORT`), `__tests__/components/HomeTab.time.test.tsx` |
| Shared privacy answer | `lib/useStatsPrivacy.ts`, `__tests__/use-stats-privacy-shared.test.tsx` |
| Header buttons under the scrim | `app/globals.css`, `__tests__/sheet-covers-header-canary.test.ts` |
| Seeded venue | `lib/cosmos.ts`, `__tests__/dev-seed-venue.test.ts` |
| Legal pages' top bar, for the app to hide | `app/legal/layout.tsx`, `__tests__/legal-header-hook.test.ts` |
| A page by address | `lib/profileView.ts`, `components/HomeShell.tsx`, `__tests__/profile-view.test.ts` |
| Back inside the iPhone app | `lib/embeddedPage.ts`, `components/ProfileTab.tsx`, `__tests__/embedded-page.test.ts`, `__tests__/components/ProfileTab.embedded.test.tsx` |
