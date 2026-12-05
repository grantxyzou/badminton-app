/**
 * Shared formatting helpers for dates, times, and ISO assembly.
 *
 * These were duplicated across components/admin/CommandCenter/* and the
 * legacy editors. Centralizing here so timezone behavior + presentation
 * stay consistent and a single tweak (e.g., locale) propagates.
 */

/**
 * The club's clock. Every session date and time the app shows reads in
 * Vancouver time, whatever zone the phone is in (CLAUDE.md, "Session times
 * display in Vancouver time"). Without it a Thursday 7 PM Pacific session read
 * "Fri, Nov 20 · 3:00 AM" on a device set to UTC.
 */
export const CLUB_TIME_ZONE = 'America/Vancouver';

const CLUB_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: CLUB_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** The club clock's wall-clock reading of `ms`, as numbers. */
function clubParts(ms: number): Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number> {
  const out = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of CLUB_PARTS.formatToParts(new Date(ms))) {
    if (p.type in out) out[p.type as keyof typeof out] = Number(p.value);
  }
  return out;
}

/** Minutes the club's clock is ahead of UTC at the instant `ms` (−420 for Vancouver at −07:00). */
function clubOffsetMinutes(ms: number): number {
  const p = clubParts(ms);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60000);
}

/**
 * Compose the ISO 8601 datetime Cosmos stores from a date and a time an admin
 * typed, READ ON THE CLUB'S CLOCK: `YYYY-MM-DDTHH:MM:00±HH:MM` with Vancouver's
 * offset for that day (tzdata decides it, DST or not). Returns '' when either
 * input is missing — the session route reads '' as "clear".
 *
 * It used to be `withLocalTz`, which stamped the PHONE's offset. Every screen
 * shows session times on the club's clock, so an organiser who saved the
 * session from Toronto (2026-12-03) saved the time they typed as Toronto
 * time, and the whole club saw it two hours early (6 PM for 8 PM). The form
 * shows club time, so the value it saves is club time, wherever the phone is.
 *
 * Input it cannot read keeps the old shape with no offset, so the session
 * route answers 400 `invalid_datetime` instead of storing a wrong moment.
 */
export function withClubTz(date: string, time: string): string {
  if (!date || !time) return '';
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(wall)) return `${date}T${time}:00`;
  // Guess with the offset at the wall time read as UTC, then once more at the
  // instant that guess gives: two reads settle the day the clocks change.
  const offset = clubOffsetMinutes(wall - clubOffsetMinutes(wall) * 60000);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${date}T${time}:00${sign}${hh}:${mm}`;
}

/**
 * The date and time inputs for a stored moment, on the club's clock — the
 * inverse of `withClubTz`. Reading the stored string's own digits
 * (`iso.slice(11, 16)`) showed whatever zone wrote it, so a session saved
 * from Toronto came back into the form two hours off from what every other
 * screen showed. '' for both when there is no moment to read.
 */
export function clubWallClock(iso: string | undefined | null): { date: string; time: string } {
  const ms = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(ms)) return { date: '', time: '' };
  const p = clubParts(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return { date: `${p.year}-${two(p.month)}-${two(p.day)}`, time: `${two(p.hour)}:${two(p.minute)}` };
}

/**
 * The zone to format `iso` in. A bare `YYYY-MM-DD` (a shuttle purchase's
 * `date`) is a calendar day, not a moment: `new Date('2026-11-19')` is UTC
 * midnight, which is still Nov 18 in Vancouver, so it is read back in UTC to
 * land on the day that was written. Anything with a time is a moment, and
 * reads on the club's clock.
 */
function zoneFor(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : CLUB_TIME_ZONE;
}

/** Short, locale-aware date — 'May 7'. */
export function fmtShortDate(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: zoneFor(iso) });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Day-of-week + short date — 'Wed, May 7'. */
export function fmtSessionLabel(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: zoneFor(iso) });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Day-of-week + month/day/year — 'Wed, May 7, 2026'. */
export function fmtFullDate(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: zoneFor(iso) });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Day-of-week + time — 'Thu, 8:00 PM'. Used for the sign-up deadline display. */
export function fmtDeadline(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Time of day only — '7:00 PM'. Beside `fmtSessionLabel` on the console's session card. */
export function fmtTime(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: CLUB_TIME_ZONE });
  } catch {
    return iso.slice(11, 16);
  }
}

/**
 * A money figure for a stat TILE: three tiles side by side on a 390px phone
 * leave each number 75px at `--fs-stat` (20px Space Grotesk), measured
 * 2026-10-27. Cents do not fit past $9.99: "$999.99" is 77px, "($205.00)" 92.
 *
 * Grant's ladder (2026-10-27): $9.99 · $480 · $3.4K · $99K · $1.2M, and a
 * negative in accounting brackets, ($205). Takes CENTS, as the ledger does.
 * Rows and receipts keep the exact figure; this is for tiles only.
 */
export function fmtMoneyTile(cents: number): string {
  const dollars = Math.abs(cents) / 100;
  const tenth = (n: number) => n.toFixed(1).replace(/\.0$/, '');
  // 999.5, 9,950 and 999,500 are where a rounded figure would roll into the
  // next rung, so it takes that rung's form ($1K, never $1000 or $10.0K).
  const s =
    dollars < 10 ? `$${dollars.toFixed(2)}`
    : dollars < 999.5 ? `$${Math.round(dollars)}`
    : dollars < 9_950 ? `$${tenth(dollars / 1_000)}K`
    : dollars < 999_500 ? `$${Math.round(dollars / 1_000)}K`
    : `$${tenth(dollars / 1_000_000)}M`;
  return cents < 0 ? `(${s})` : s;
}

/**
 * Dollars as a person reads a price: `$30` when whole, `$30.50` when not.
 *
 * Never rounded. A `$34.50` restring must not read `$35` on the card and
 * `$34.50` on the bill, which is what a `Math.round` here would do. The
 * stringing surfaces share this one; three older private copies (the balance
 * card, the payments card, a player's profile sheet) say the same thing.
 */
export function fmtMoney(dollars: number): string {
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}
