/**
 * THE WEEK IN ONE LINE (docs/plans/organiser-assistant.md, job 4): the facts
 * behind the sentence over the "Needs you" cards. Pure, and shared: the screen
 * builds them from the numbers its cards already show, and the route re-reads
 * them field by field, so nothing but counts and fixed words reaches the model.
 */
import type { AdminNeedsYou } from './useAdminNeedsYou';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const CHORES = {
  no_next: 'the next session is not created yet',
  closed: 'sign-ups are still closed',
  few: 'few players have signed up and sign-ups close within a day',
} as const;
const REORDER = { now: 'reorder now', soon: 'reorder soon' } as const;

export interface WeekFacts {
  session?: { weekday: string; signedUp: number; spots: number; waiting: number };
  chore?: keyof typeof CHORES;
  paymentsToLookAt?: number;
  unpaidPlayers?: number;
  shuttles?: { tubesLeft: number; advice: keyof typeof REORDER };
  stringing?: { waiting: number; late: number };
  dormantMembers?: number;
}

export function weekdayOf(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? '';
}

/**
 * The facts, or `null` when a sentence would add nothing: it has to JOIN two
 * things, or it only repeats the one card under it (Grant, 2027-01-01: "These
 * 2 are the same thing"). A failed check is `null` too: a summary of half the
 * week reads as all of it.
 */
export function weekFacts({ breakdown, stringing, incomplete }: Pick<AdminNeedsYou, 'breakdown' | 'stringing' | 'incomplete'>): WeekFacts | null {
  if (!breakdown || incomplete) return null;
  const { crowd, week, inbox, unpaid, birds, dormant } = breakdown;
  const facts: WeekFacts = {};
  if (week) facts.chore = week.kind;
  if (inbox) facts.paymentsToLookAt = inbox;
  if (unpaid) facts.unpaidPlayers = unpaid;
  if (birds && (birds.reorder === 'now' || birds.reorder === 'soon')) facts.shuttles = { tubesLeft: birds.stock, advice: birds.reorder };
  if (stringing && stringing.waiting + stringing.late > 0) facts.stringing = stringing;
  if (dormant) facts.dormantMembers = dormant;
  const cards = Object.keys(facts).length;
  const full = !!crowd && crowd.spots > 0 && crowd.signedUp >= crowd.spots;
  if (cards === 0 || cards + (full ? 1 : 0) < 2) return null;
  if (crowd) facts.session = crowd;
  return facts;
}

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10_000 ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** What a caller sent, as plain words and counts for the model; anything unexpected is dropped. */
export function readWeekFacts(raw: unknown): Record<string, unknown> | null {
  const r = obj(raw);
  const out: Record<string, unknown> = {};
  const s = obj(r.session);
  const [signedUp, spots, waiting] = [count(s.signedUp), count(s.spots), count(s.waiting)];
  if (WEEKDAYS.includes(s.weekday as string) && signedUp !== null && spots !== null && waiting !== null) {
    out.session = { weekday: s.weekday, signedUp, spots, waiting, full: spots > 0 && signedUp >= spots };
  }
  if (typeof r.chore === 'string' && Object.hasOwn(CHORES, r.chore)) out.chore = CHORES[r.chore as keyof typeof CHORES];
  for (const k of ['paymentsToLookAt', 'unpaidPlayers', 'dormantMembers'] as const) {
    const n = count(r[k]);
    if (n) out[k] = n;
  }
  const b = obj(r.shuttles);
  const tubesLeft = count(b.tubesLeft);
  if (tubesLeft !== null && typeof b.advice === 'string' && Object.hasOwn(REORDER, b.advice)) {
    out.shuttles = { tubesLeft, advice: REORDER[b.advice as keyof typeof REORDER] };
  }
  const j = obj(r.stringing);
  const [w, late] = [count(j.waiting), count(j.late)];
  if (w !== null && late !== null && w + late > 0) out.racketsToString = { waiting: w, late };
  return Object.keys(out).length >= 2 ? out : null;
}
