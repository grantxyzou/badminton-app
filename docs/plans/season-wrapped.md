# Season wrapped: every member's year in story screens

**Track:** North Star — between-session engagement (ROADMAP §LOCKED); the share-card pipeline the Set-up card already built (`equipment-setup-card.md`).
**Status:** in-flight — built in #1071; `NEXT_PUBLIC_FLAG_REPLAY` ON in production since 2026-12-06 (Grant: "Turn it on").
**Review on:** 2026-12-16 — is it being built for this year end? If yes: of 2026's sessions, how many have tubes logged and how many members logged at least one game (both decide which screens can ship)? If no: push to the next season end.

## Problem

Grant, 2026-11-04: *"Spotify wrap but for badminton shareable to social media story."*

Grant, 2026-12-03, after seeing a Wrapped of his own year building the app: *"What if everyone in BPM has a BPM Year End?"* — and on its content: *"something creative but relatable"*, *"Avoid using animal"*, *"Healthy competition is good"*.

Nothing in the app today gives a member a reason to post about the club. The one share surface is the Set-up card's gear image, which is about equipment, not about them. A season story is the kind of thing a member posts without being asked, and every post is an invite the club did not have to send.

No member has asked for this. It is Grant's idea.

## Kill criterion

- A `wrapped_shared` engagement event, written when the share sheet is confirmed (never on open). If under a fifth of the members who open their story share it in its first month, it is a curiosity and the next season's version is not built.
- If anyone asks for their name to be taken off someone else's posted card, the two-sided consent below was not enough, and rivals and partners leave the shareable card (they stay in the story).

## Non-goals

- **Anything about what a member did NOT do**: sessions missed, late cancels, losing streaks, a lapsed streak. The story celebrates the year (the Stats rule "nothing counts sessions you missed").
- **Money**: no amount paid, owed or spent, on any screen or on the card.
- **Animals.** A shuttle is a shuttle: no "birds", feathers or geese in the copy (Grant, 2026-12-03).
- **A bottom of any list.** Competition shows only the top; nobody is told they placed last.
- **A server-rendered image.** The card is drawn on the phone by the canvas path the Set-up card uses, and shared through the native share sheet; nothing is uploaded.
- **A video.** The story is screens to tap through; the card is one still, story-sized.

## Decisions

- **2026-12-03 — Privacy is the player's call, not the app's.** Grant: *"privacy here is … the players cuz at the end of the day chooses to share or not."* This replaces the 2026-11-04 draft's "never name another member". Before sharing, the player sees the card and turns each line on or off. A line naming another member (a rival, a partner) needs the other person's consent too: it appears only if that person also has club comparison revealed (below).
- **2026-12-03 — Content is creative and relatable.** Each number is turned into something a club member can picture (a flight, the CN Tower, Vancouver rain). The test for a line: would someone screenshot it and send it to the group chat?
- **2026-12-03 — Healthy competition is in.** Club awards and rankings use the consent Stats already asks for (`ClubConsentSheet`, `lib/useStatsPrivacy.ts`, `isComparisonRevealed()` in `lib/statsPrivacy.ts`): a member who revealed club comparison is ranked and can be named; a member who kept it private gets their own story with no rankings. No new setting.
- **2026-12-03 — Only the top is shown, and everyone gets an award.** A placing appears only when it flatters ("top 10% for hours on court"); below that, the screen shows a personal best instead. A member who tops nothing club-wide gets an award against their own year (e.g. "most improved since June").

- **2026-12-04 — It is called BPM Replay.** Grant picked "Replay" over "Wrapped" (Spotify's word) when asked for a badminton word for looking back; the options offered were Change Ends, Interval, Review, Rally and Let. The file keeps its slug.
- **2026-12-04 — The icon is the bird.** Grant, on the design canvas: *"Just the bird is fine. Document that whenever we need an icon."* Every Wrapped screen's brand row and the score sheet's seal use `public/brand/launch/shuttle.png` alone. The rule for the whole app is in `.claude/rules/design-system.md`, and `ShuttleIcon` now draws the bird too (Grant: *"switch to the bird"*).
- **2026-12-04 — Hours are a lap of the world, not a trip to one city.** The first draft said "Vancouver to Hong Kong and back, twice"; Grant asked why Hong Kong, and it had no answer beyond a guess about members' travel. A lap around the globe needs no tie to any place.
- **2026-12-04 — Sessions are counted in enamel shuttle pins.** One gold-rimmed enamel pin of the bird per Thursday played, pressed into court-green felt on the closing score sheet. Grant: *"These pins are amazing."*
- **2026-12-06 — The club's shuttles get a screen of their own.** Grant: *"Can we add birds data like total use, etc? group data."* Screen 5 shows the club's whole season in shuttles (total, tubes, how often a fresh one came out, the busiest night, the shuttle the club bought most) and lights the member's own share in gold inside it. No money: tubes and shuttles only, never what they cost.
- **2026-12-06 — The racket is revealed by stringing it, not by opening a card pack.** Grant asked for reveals that do not rip open a pack of cards, and picked stringing from three (unzip the bag, string it, smash). The member taps the frame, the racket is strung on the machine while the tension counts up to their own tension, then their racket card arrives. Grant: *"Go with the stringing reveal for screen 4."*
- **2026-12-06 — Screen 4 is the card pack after all.** Grant, after seeing the stringing reveal built: *"I like the card pack actually."* The member tears open a sealed foil pack and their racket card is inside. The stringing reveal stays on the design canvas as the other way in, not in the Replay.
- **2026-12-06 — The way in is a Replay card on Home.** Of two options (the date tile flips over, or a card in place of the level card), Grant picked the card: *"B then tapping would connect with the shooting shuttle perfectly."* For the Replay weeks the level card makes way for "Your year on court is ready" with the bird on it. Tapping it opens screen 1 around that same bird, which rewinds back along its shot and then plays it forward and lands. Gold on Home breaks its "green marks only the main action" rule on purpose, only for those weeks.
- **2026-12-06 — Hours are a flight from Vancouver to New York, the same for everyone.** This reverses 2026-12-04's lap of the world. Grant first asked for *"Vancouver to cities that people are from"*. The app does not know where anyone is from, so he settled it: *"just do like NYC for everyone then."* "58 hours: Vancouver to New York and back, five times." YVR–JFK is scheduled near 5 h east and 5 h 45 west, so about 5½ h a leg. No new Profile field.
- **2026-12-06 — Two lines leave the story.** Grant, on the canvas: on screen 2, *"remove the About 5 1/2 string"* (the line ends on "Five times."); on the club's shuttles, *"remove"* of "The gold ones are yours: about 56." The gold shuttles stay in the pile, and the yardstick still names the member's own share.
- **2026-12-06 — Built as the canvas has it, with these choices made in building** (Grant: *"build it"*):
  - The read is `GET /api/replay` and the maths `lib/replaySeason.ts`, not the `stats/season` / `seasonWrapped.ts` names below; the route answers only the caller's own year (no `?name=`), and 404s with the flag off.
  - The Replay weeks are December 1 to January 31, Vancouver time: December shows this year, January last year. Outside them the Home card stays the level card and `/api/replay` is never read.
  - A regular is named only when that member is active and has club comparison revealed, read on the server; the screen shows at most two, from the first twelve people the member was on court with most.
  - Your court splits the six check-in skills into thirds: front (net play, serves and returns), mid (drives), rear (clears and lifts, smashes, drops). Each third is its skills' average to the half point. The type is the strongest third (Net Rusher, Drive Machine, Back-Court Boss), or All-Court Player when the thirds sit within half a point; the blind spot line shows only when the level read says the member is better than they think.
  - The two events are `wrapped_opened` (each open of the story) and `wrapped_shared` (a share confirmed or the picture saved), counted by Slice-0 as events and members, which is what the kill criterion divides.
  - A screen the member has nothing for shows its "add yours for next year" side, as designed (hours, regulars, racket, string, check-in); the club's shuttles screen, which has no such side, is left out when no tubes were logged. A member with something to set up ends on "Make next year's Replay yours".
- **2026-12-06 — Share from every screen.** Grant: *"add a share to all screens"*. One share button in the story's top bar; each screen with the member's own data shares its own picture, the rest share the score sheet. The regulars' picture keeps the nights and leaves the names out, because they agreed to be on this member's story, not on whatever app it is posted to; the court's leaves out the blind spot. Pinned by `__tests__/replay-share-cards.test.ts`.
- **2026-12-06 — The club's shuttles fall and fill the screen, then get a yardstick.** Grant: *"drop birds from top to fill up the page then do like a common reference."* All of the season's shuttles drop and pile up, with the member's share in gold. Then: nose to tail they would reach 80 m, six courts end to end (a shuttle is about 8.5 cm, a court 13.4 m).
- **2026-12-06 — The racket pack holds a card per string.** Grant: *"Add more cards in the card pack. Strings they used a string per card."* The pack opens on the racket card; behind it is one card for each string this club strung for the member this season (a hybrid is two), with the string in the racket now first, then the most restrung. Each shows the tension last used, how many times, the catalog's ratings when the catalog knows the string, and the last restring. Up to six. Tap (or swipe) deals the top card to the back, and the last card leads back to the racket; this replaces flipping the one card over. The screen stays up 3 s longer for each card past two. A string the catalog does not know keeps its own name and no ratings, and a name two catalog strings share is matched to neither. Pinned by `__tests__/replay-strings.test.ts`.
- **2026-12-07 — No word is cut.** Grant: *"Fix all the truncations too. Words need to show."* Nothing in the story or its pictures ends in an ellipsis any more. A long name wraps, or steps down a size by its length (`components/replay/fitSize.ts`; a Chinese character counts as two letters wide). The gold eyebrow keeps clear of the share and close buttons. The string card stacks its "last strung" line and meters up from its foot. The score sheet scales to fit above its share button. On a share picture a line shrinks its type before it ever narrows, and wrapped text shrinks rather than dropping a line. Pinned by `__tests__/replay-no-truncation.test.ts`.

## Shape

### What is built (2026-12-06)

| Piece | Where |
|---|---|
| The flag, ON in production since 2026-12-06 (#1077) | `NEXT_PUBLIC_FLAG_REPLAY` (`lib/flags.ts`, both workflows); the card still shows only in December and January |
| The season read, the caller's own year in the caller's club | `GET /api/replay`; maths in `lib/replaySeason.ts`; `__tests__/replay-season.test.ts`, `__tests__/group-replay.test.ts` |
| The story: eight screens, tap on and back, hold to pause, the bar's own animation is the clock | `components/replay/` (`ReplayStory.tsx`, `screens.ts`, `screens/*`) |
| The door: the Replay card in the level card's slot, at its height | `components/home/ReplayLead.tsx` |
| The card to share, drawn on the phone | `screens/SheetScreen.tsx`, drawn by `lib/replayShareCanvas.ts`, handed over by `lib/shareImage.ts` |
| The racket pack's string cards: one per string strung this season | `lib/replayStrings.ts` (`seasonStrings`, matched to the catalog by name), read in `app/api/replay/route.ts`; dealt by `screens/RacketScreen.tsx` |
| A picture from every screen (the share button beside the close) | `useReplayShare.ts` draws a screen's picture as it opens; `shareCards.ts` decides its words (no other member's name, no blind spot); `drawReplayFact` in `lib/replayShareCanvas.ts` draws it |
| The beacons | `wrapped_opened`, `wrapped_shared` in `lib/events.ts`, read by `app/api/admin/slice0/route.ts` |

Where the build differs from the canvas (2026-12-06), on purpose unless marked:

- **No "Watch again" on the score sheet.** The canvas (W6) drew one; the story has no restart, and the close button and Home's card already replay it. Add it only if someone asks.
- **The ready screen's three rows all open Stats.** Racket, string and skill check-in all live on the Stats tab (the Equipment register and the check-in), so one destination is right, not a shortcut.
- **Regulars wear their own avatars** (`MemberAvatar`), not the canvas's drawn medallion faces: a member who set a picture sees it, and nobody is drawn a face they did not choose.
- **The score sheet's seal has its own row** beside "Next match". On the canvas it floated over the bottom-right field and, with a real string name, covered it (found on the local run).
- **The string field drops "tension" from its label** when no tension is recorded, rather than promising a number it does not show.
- **The Start screen's flying shuttle is an animated picture** (`public/replay/fly.webp`, 104 frames at 40 ms, 1.1 MB), and it stays that size: re-encoding came out LARGER (1.16 MB at quality 80), and it is already drawn at under twice its pixel size, so shrinking it would show. It loads only when a member opens the story, never with Home.

Not built yet: the rewind from the Home card into screen 1 (the story opens on screen 1 directly), the per-line on/off before sharing, and every screen in the tables below that the canvas did not draw (points, rivalries, awards).

### The first proposal (2026-12-03)

### The screens

Sample numbers. A screen with no data for this member is skipped, never shown as zero.

**Your year**

| Screen | Sample copy | Built from |
|---|---|---|
| Hours on court | "58 hours on court. That's Vancouver to New York and back. Five times." (YVR–JFK scheduled times, about 5½ h a leg) | sessions attended (not waitlisted, not removed) × each session's start to `endDatetime` (optional on legacy sessions: skip those) |
| Thursday nights | "31 Thursday nights. While Vancouver rained, you played." | the same sessions, counted |
| Points played | "1,820 points played, more than the 1,776 stairs of the CN Tower." (or a share of the Grouse Grind's 2,830 steps) | `gameResults`: the sum of both scores in every game the member played |
| Shuttles | "You went through about 56 shuttles, 4½ tubes' worth." | each attended session's pooled tubes (`lib/birdUsages.ts`) × 12 ÷ that session's players |
| The club's shuttles | "BPM Core went through 936 shuttles: 78 tubes, opened one Thursday at a time. A fresh shuttle every 6 minutes, all year." Chips: "Busiest night · 3 tubes · Mar 12", "The club's shuttle · Victor Master No.3". The member's share (the row above) is lit in gold inside the club's pile. | the group's 2026 sessions (`groupScope`): pooled tubes summed (`normalizeBirdUsages`) × 12; minutes per shuttle = the same sessions' start to `endDatetime` ÷ shuttles; busiest night = the session with the most tubes; the club's shuttle = the `BirdPurchase.name` with the most tubes bought in 2026 (pooled usage is not tied to a purchase, so this is most bought, not most used). Sessions with no tubes logged make the total "about" (rule below) |
| Strings | "You broke 4 strings. The stringer knows you by name." / "26 lbs, every time." | `stringingJobs` for the member |
| Then and now | "Level 4.2 → 5.0 since June." | level check-ins (`assessments`), first and latest of the season |
| Brought friends | "You brought 3 friends to their first BPM night." | plus-ones (`lib/plusOne.ts`) |

**Your rivalries** (lines naming another member follow the two-sided consent above)

| Screen | Sample copy | Built from |
|---|---|---|
| Rival | "Your rival: Kento. 5–4 to you this year." | `gameResults`: the opponent faced most often, head-to-head record |
| Best partnership | "You and Viktor won 8 of 11." | `gameResults`: the teammate played with most, wins together |
| Game of the year | "24–22 against Kento and Sindhu." | `gameResults`: the member's longest deuce game |
| Deuce record | "9 games went to deuce. You won 6." | `gameResults`: games past 20–20 |

**Club awards** (members who revealed club comparison only)

| Award | Goes to |
|---|---|
| Iron Player | most sessions played |
| Marathoner | most points played |
| Climber | biggest level jump |
| First on Court | most often among a session's first five sign-ups |
| Clutch | best record in deuce games |
| Hype Person | most kudos given (`lib/kudos.ts`) |
| Game of the Year | the club's longest deuce game |

**The card**: the member's best four or five lines from the screens above, each with an on/off toggle, on a 1080 × 1920 image.

### The pieces

| Piece | Where |
|---|---|
| A season read: every number above for one member in one club, roster-narrowed, members-only gated; the club awards read once per club | a new `GET /api/stats/season`, pure maths in `lib/seasonWrapped.ts` |
| The card: drawn by the Set-up card's canvas code at story size | `lib/setupShareCanvas.ts` (generalised) or a sibling; `lib/shareImage.ts` for the sheet |
| The door: a Replay card on Home in the level card's place for the Replay weeks, shown once a season has enough rows; tapping it opens screen 1 | `components/home/` |
| The beacon: `wrapped_shared` on a confirmed share, in the `events` allowlist | `app/api/events/route.ts`, `lib/engagement.ts` |
| The season boundary: a club setting later; the first cut is the calendar year | `lib/seasonWrapped.ts` |

### Open before building

- **Is the data there?** Read from production before writing code: how many 2026 sessions have tubes logged, and how many members logged at least one game. Thin game logging cuts the rivalry screens and most awards.
- **When a session's tubes were never logged**, the shuttle count is computed from the sessions that have them and labelled "about"; it never guesses the missing nights.
