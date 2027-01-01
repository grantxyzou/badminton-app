/**
 * The next session, worked out from the last ones
 * (docs/plans/organiser-assistant.md, job 1). Pure: the dates follow a rule and
 * need no model, and the court numbers a model may pick from are decided here.
 */
import { capacityForCourts, type ClubRun } from './clubRun';
import { clubWallClock, withClubTz } from './fmt';
import type { Session } from './types';

const DAY = 86_400_000;

/** `YYYY-MM-DD` plus whole days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export interface NextDates {
  date: string;
  /** Days from the session's date to its end and its deadline (0 = the same day); `null` = it had none. */
  endOffset: number | null;
  deadlineOffset: number | null;
}

/** The same weekday in the next week the club plays: in the future, and not a week off. */
export function nextDates(
  session: Pick<Session, 'datetime'> & Partial<Pick<Session, 'endDatetime' | 'deadline'>>,
  skipDates: readonly string[],
  now: number,
): NextDates | null {
  const last = clubWallClock(session.datetime);
  if (!last.date) return null;
  let date = addDays(last.date, 7);
  while (skipDates.includes(date) || Date.parse(withClubTz(date, last.time)) <= now) date = addDays(date, 7);
  const offset = (iso: string | undefined): number | null => {
    const d = clubWallClock(iso).date;
    return d ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`)) / DAY) : null;
  };
  return { date, endOffset: offset(session.endDatetime), deadlineOffset: offset(session.deadline) };
}

/** One past session, as counts. Newest first wherever a list of these is passed. */
export interface PastSession {
  courts: number;
  spots: number;
  signedUp: number;
  waiting: number;
}

/** How many sessions the pattern is read from. */
export const PATTERN_SESSIONS = 3;

/**
 * The court numbers worth weighing, this week's first. One more only when
 * people were left waiting at two of the last three; one fewer only when every
 * one of the three would have fitted. Otherwise there is nothing to decide.
 */
export function courtChoices(past: readonly PastSession[]): number[] {
  const recent = past.slice(0, PATTERN_SESSIONS);
  const courts = recent[0]?.courts ?? 0;
  if (recent.length < PATTERN_SESSIONS || courts < 1) return [];
  const choices = [courts];
  const perCourt = recent[0].spots / courts;
  if (courts < 20 && recent.filter((s) => s.waiting > 0).length >= 2) choices.push(courts + 1);
  else if (courts > 1 && recent.every((s) => s.signedUp + s.waiting <= perCourt * (courts - 1))) choices.push(courts - 1);
  return choices;
}

/** Spots for a new court number: the club's own rule, else the same spots per court as last time. */
export function spotsFor(courts: number, last: PastSession, run: ClubRun): number {
  return capacityForCourts(courts, run) ?? Math.max(1, Math.min(100, Math.round((last.spots / last.courts) * courts)));
}
