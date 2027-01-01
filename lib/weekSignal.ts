/**
 * THE WEEK'S ONE CHORE (docs/plans/attention-cards.md, step 2): what the
 * club's current session needs from its organiser right now, or nothing.
 *
 * The three are stages of one week, so at most one is ever true:
 *
 *   sign-ups never opened  ->  too few in, deadline close  ->  played, no next one
 *
 * Each rule is written to stay quiet when the organiser meant it: sign-ups
 * opened and then closed again are a decision, and a date on the skip list is
 * a week off. Pure: the caller reads, and passes `now`.
 */
import { clubWallClock } from './fmt';
import type { Session } from './types';

export type WeekSignal =
  /** The session has been played and the next is not created. Days since it. */
  | { kind: 'no_next'; days: number }
  /** Sign-ups are still closed past the time they usually open. */
  | { kind: 'closed'; hoursToStart: number }
  /** The deadline is close and half the spots or fewer are taken. */
  | { kind: 'few'; signedUp: number; spots: number; hoursLeft: number };

type WeekSession = Pick<Session, 'datetime' | 'endDatetime' | 'deadline' | 'maxPlayers' | 'signupOpen' | 'signupOpenedAt' | 'prevSnapshot'>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** When the last session recorded no opening time, sign-ups are late this long before the start. */
export const DEFAULT_OPENS_HOURS = 72;
/** However late the last one opened, a day's notice is the least a player should get. */
const MIN_OPENS_HOURS = 24;
/** How close the deadline is before an empty list is worth a card. */
export const FEW_WINDOW_HOURS = 24;
/** Sign-ups opened this recently have had no chance to fill, so an empty list says nothing. */
export const JUST_OPENED_HOURS = 6;

const ms = (iso: string | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY;
const dateOf = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);

/** Has the session been played? An `endDatetime` is optional, so the start stands in. */
export function sessionIsOver(session: Partial<WeekSession> | null | undefined, now: number): boolean {
  const end = ms(session?.endDatetime) ?? ms(session?.datetime);
  return end !== null && end <= now;
}

/** `skipDates`: the club's weeks off, `YYYY-MM-DD`. Used only once the session is over. */
export function weekSignal(
  session: Partial<WeekSession> | null | undefined,
  players: ReadonlyArray<{ removed?: boolean; waitlisted?: boolean }>,
  skipDates: readonly string[],
  now: number,
): WeekSignal | null {
  const start = ms(session?.datetime);
  if (!session || start === null) return null;

  if (sessionIsOver(session, now)) {
    const played = dayNumber(clubWallClock(session.datetime).date);
    const today = dayNumber(clubWallClock(new Date(now).toISOString()).date);
    // The next week the club plays: a week on from this one, past any week off.
    let next = played + 7;
    while (skipDates.includes(dateOf(next))) next += 7;
    // Not on the night itself, and not until the week before the next one.
    return today > played && today >= next - 7 ? { kind: 'no_next', days: today - played } : null;
  }

  const closes = Math.min(ms(session.deadline) ?? start, start);
  if (start <= now || closes <= now) return null;

  if (session.signupOpen === false) {
    if (session.signupOpenedAt) return null;
    const usual = session.prevSnapshot?.signupOpensOffsetHours ?? 0;
    const opens = usual > 0 ? Math.max(usual, MIN_OPENS_HOURS) : DEFAULT_OPENS_HOURS;
    return now >= start - opens * HOUR ? { kind: 'closed', hoursToStart: (start - now) / HOUR } : null;
  }

  const opened = ms(session.signupOpenedAt);
  if (opened !== null && now - opened < JUST_OPENED_HOURS * HOUR) return null;

  const spots = session.maxPlayers ?? 0;
  const live = players.filter((p) => !p.removed);
  // People waiting want to play too (a members-first window holds them back
  // with spots free), so a long waitlist is not a quiet session.
  if (spots > 0 && closes - now <= FEW_WINDOW_HOURS * HOUR && live.length * 2 <= spots) {
    return { kind: 'few', signedUp: live.filter((p) => !p.waitlisted).length, spots, hoursLeft: (closes - now) / HOUR };
  }
  return null;
}
