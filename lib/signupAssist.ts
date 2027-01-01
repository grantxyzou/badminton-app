/**
 * The two rules behind the assistant's sign-up jobs
 * (docs/plans/organiser-assistant.md, jobs 2 and 3): when to open, and which
 * regulars are not on the list. Pure. The model is offered these answers to
 * choose from or to word; it never decides who or when by itself.
 */
import { clubWallClock, withClubTz } from './fmt';
import { addDays, type PastSession } from './nextSession';
import { weekdayOf } from './weekLine';
import { isGuestRow } from './plusOne';
import { membersFirstOpen } from './membersFirst';
import type { Player, Session } from './types';

const HOUR = 3_600_000;

/** How many past sessions both rules look at. */
export const LOOKBACK_SESSIONS = 6;

export interface OpenedSession extends PastSession {
  /** When its sign-ups opened. */
  openedAt: string;
  daysBefore: number;
}

/** A past session whose opening was recorded; `null` for one that has none. */
export function openedSession(session: Session, counts: PastSession): OpenedSession | null {
  const [played, opened] = [clubWallClock(session.datetime).date, clubWallClock(session.signupOpenedAt).date];
  if (!played || !opened || !session.signupOpenedAt) return null;
  // Calendar days, not hours over 24: Monday 7:30 AM for Thursday 8 PM is 3 days, not 4.
  const daysBefore = Math.round((Date.parse(`${played}T00:00:00Z`) - Date.parse(`${opened}T00:00:00Z`)) / (24 * HOUR));
  return daysBefore >= 1 ? { ...counts, openedAt: session.signupOpenedAt, daysBefore } : null;
}

export interface OpenChoice {
  daysBefore: number;
  opensAt: string;
  weekday: string;
}

/** Sessions a pattern of openings needs. */
const MIN_OPENED = 2;

/**
 * The opening times worth weighing, the usual one first: the same number of
 * days ahead as usual, at the hour the last one opened. A day earlier joins it
 * only when two of the last three had spots left. Newest first in `opened`.
 */
export function openChoices(sessionAt: string, opened: readonly OpenedSession[]): OpenChoice[] {
  if (opened.length < MIN_OPENED) return [];
  const date = clubWallClock(sessionAt).date;
  const time = clubWallClock(opened[0].openedAt).time;
  const recent = opened.slice(0, 3);
  const days = recent.map((o) => o.daysBefore).sort((a, b) => a - b);
  const usual = days[Math.floor((days.length - 1) / 2)];
  const choice = (daysBefore: number): OpenChoice => {
    const day = addDays(date, -daysBefore);
    return { daysBefore, opensAt: withClubTz(day, time), weekday: weekdayOf(day) };
  };
  const unfilled = recent.filter((o) => o.signedUp + o.waiting < o.spots).length;
  return unfilled >= 2 ? [choice(usual), choice(usual + 1)] : [choice(usual)];
}

type Row = Pick<Player, 'memberId' | 'name' | 'removed' | 'waitlisted' | 'guestOf'>;
export interface RosterPerson {
  memberId: string;
  name: string;
}

/** A regular played at least half of the last sessions, and never fewer than three. */
const MIN_PLAYED = 3;

/**
 * Regulars with no row on this week's list. Someone who cancelled has a row:
 * they answered, and are not asked again. A row with no account is matched by
 * name, so nobody an admin typed in is told they are missing.
 */
export function missingRegulars(roster: readonly RosterPerson[], past: ReadonlyArray<readonly Row[]>, current: readonly Row[]): RosterPerson[] {
  const need = Math.max(MIN_PLAYED, Math.ceil(past.length / 2));
  const played = new Map<string, number>();
  for (const rows of past) {
    const inIt = new Set(rows.filter((r) => !r.removed && !r.waitlisted && !isGuestRow(r)).map((r) => r.memberId));
    for (const id of inIt) if (id) played.set(id, (played.get(id) ?? 0) + 1);
  }
  const own = current.filter((r) => !isGuestRow(r));
  const ids = new Set(own.map((r) => r.memberId));
  const names = new Set(own.map((r) => r.name.trim().toLowerCase()));
  return roster.filter((p) => (played.get(p.memberId) ?? 0) >= need && !ids.has(p.memberId) && !names.has(p.name.trim().toLowerCase()));
}

/** People get a day to sign up by themselves, unless the deadline is nearer than that. */
const WAIT_HOURS = 24;

/**
 * Is it time to nudge? Open, spots left, and not too soon after opening. People
 * waiting are next in line for the spots, so they count as taken, except inside
 * a members-first window, which is what holds them back.
 */
export function nudgeDue(
  session: Pick<Session, 'datetime' | 'deadline' | 'signupOpen' | 'signupOpenedAt' | 'maxPlayers' | 'membersFirst' | 'membersFirstReleasedAt'>,
  current: readonly Pick<Row, 'removed' | 'waitlisted'>[],
  now: number,
): boolean {
  const start = Date.parse(session.datetime);
  const deadline = Date.parse(session.deadline ?? '');
  const closes = Number.isFinite(deadline) ? Math.min(deadline, start) : start;
  // Absent `signupOpen` means open; an unknown opening time says nothing about waiting.
  if (session.signupOpen === false || !(closes > now)) return false;
  const window = membersFirstOpen(session, now);
  if (current.filter((r) => !r.removed && !(window && r.waitlisted)).length >= session.maxPlayers) return false;
  const opened = Date.parse(session.signupOpenedAt ?? '');
  return !Number.isFinite(opened) || now - opened >= WAIT_HOURS * HOUR || closes - now <= WAIT_HOURS * HOUR;
}

/** The longest message a nudge carries, typed or drafted. */
export const NUDGE_MAX = 140;
