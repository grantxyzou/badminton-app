# Picking the strings and the colour

**Track:** ROADMAP North Star — the stringing service (the bench). Follows `docs/plans/stringing-job-kinds.md` and `docs/plans/string-stock-by-colour.md`.
**Status:** in-flight
**Review on:** 2027-01-15 — has a hybrid been made from the two pickers (by Grant or a player), and do jobs now carry a colour? If jobs still arrive with no colour, the row is not being seen or the strings still have no reel colours set.

## Problem

Grant, 2026-12-04, after the first hybrid rule shipped:

- "Hybrid stringing is unclear in the UX, since I have no clear way to pick and select the string for main and cross."
- "Related to selection on strings, the colour tracking is not clear. Player can't pick the colour and I can't specify them either."

What the code did: the bench's new-job form had ONE text box for the string, so a hybrid was typed "BG80 / BG65" by hand and a colour "BG80 · white"; the job page showed a colour and could not change it; `POST` and `PATCH` on jobs did not accept `stringColor` at all. A player could not ask for a hybrid, and saw a colour choice only for a string with two or more colours on offer, which needs the stringer's reel colours (or a catalogue link) that most of the shelf did not have.

## Kill criterion

A job made from the pickers is read differently from one typed by hand: the shelf does not take half a set (or a packet) of each string, or a colour picked for a side does not come off that string's colour.

## Non-goals

- A new way to STORE a hybrid or a colour. The label stays "mains / crosses" and the colour its English name (or "mains / crosses"), the forms `splitSides` and `colourIdOf` already read, so the stock count, Earnings and every older job are untouched.
- A colour for only one side of a hybrid. One stored colour means both sides; two means one each.
- Letting a player type a colour wish for a string with no colours set (Q6: hide the row, as before).
- A flag on the shelf list for strings with no colours set. Drawn on the canvas, left out: the row's one line is already full, and a second line is what Grant asked not to have. The shelf sheet still sets them.

## Decisions

Grant, 2026-12-04, on the canvas: "Go with your picks".

- **A switch, then a second picker.** "Different string on the crosses" on the bench's form (a second text box with the same shelf suggestions) and on the player's request sheet (a list of the other shelf strings that are not out). `sidesLabel` (`lib/stringingSides.ts`) joins the two into the one stored label, the inverse of `splitSides`; the same string twice, or no crosses picked, is one string.
- **A hybrid's price starts at the dearer of its two strings** (Q5), on the bench's form and in the player's summary; either string with no shelf price leaves it empty ("Ask" for the player). The same rule `listPriceCents` uses for the discount.
- **One colour row everywhere** (`components/stringing/ColourChoice.tsx`): the request sheet, the new-job form and the job page pick a colour the same way. It replaced the request sheet's own inline picker.
- **The bench can always say the colour.** Its choices (`benchColours`) are the club's reel colours for that string, else the whole palette, never narrowed by stock: the stringer is holding the string. `POST /api/stringing/jobs` accepts `stringColor`; `PATCH` accepts it from an admin (a string or `null`), like `ownString` a correction to the spec that moves the shelf's per-colour count and nobody's bill. A stringer who is not an admin is still refused any field but `status`.
- **The player's row shows whenever the string has a colour** (it needed two or more). More than one leads with "Any", chosen until they say: the stringer picks, and can now record which on the job page. Exactly one is shown, chosen, and sent as before. Before, the first colour was preselected, so a player who did not care was recorded as asking for white.
- **A hybrid has a row per side.** `sidesColour` joins two different colours as "mains / crosses", which `colourIdOf` already reads as a two-colour set and `splitSides` hands back one per side, so each side draws from its own string's colour pool.

## Shape

| Piece | File |
|---|---|
| Joining the two sides, pure | `lib/stringingSides.ts` (`sidesLabel`, `sidesColour`) |
| The bench's colours | `lib/stringShelf.ts` (`benchColours`) |
| The colour row | `components/stringing/ColourChoice.tsx`, `.colour-choice` in `app/globals.css` |
| The player's sheet | `components/stringing/RequestStringingSheet.tsx` |
| The bench | `components/admin/CommandCenter/StringingIntake.tsx`, `StringingJobDetail.tsx`, `components/stringing/JobColourEditor.tsx` |
| Writes | `app/api/stringing/jobs/route.ts` (POST), `app/api/stringing/jobs/[id]/route.ts` (PATCH) |
| Tests | `__tests__/stringing-string-pickers.test.ts`, `__tests__/components/StringingStringPickers.test.tsx`, `__tests__/components/RequestStringingSheet.test.tsx` |
