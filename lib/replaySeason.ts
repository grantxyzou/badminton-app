/**
 * BPM Replay: one member's year on court, as numbers the story screens turn
 * into pictures (`docs/plans/season-wrapped.md`). PURE: every function here
 * takes rows already read and answers a number, so the route
 * (`app/api/replay/route.ts`) is only reads and this file is only maths.
 *
 * The rules the plan sets, which each function keeps:
 * - Nothing about what a member did NOT do: a screen with no data is null, and
 *   the story skips it. Never a zero.
 * - No money. Tubes and shuttles only, never what they cost.
 * - A line naming another member needs that member's consent (club comparison
 *   revealed), checked by the route before a name reaches `regulars`.
 */

/** The club plays in Vancouver; a session's "day" is its Vancouver date. */
export const REPLAY_TZ = 'America/Vancouver';

/** A shuttle tube holds twelve. */
export const SHUTTLES_PER_TUBE = 12;

/** YVR to JFK is scheduled near 5 h east and 5 h 45 west: about 5½ h a leg. */
export const NYC_LEG_HOURS = 5.5;

/** A shuttle is about 8.5 cm nose to tail; a court is 13.4 m long. */
export const SHUTTLE_LENGTH_M = 0.085;
export const COURT_LENGTH_M = 13.4;

/** The year a date falls in, in Vancouver. */
export function vancouverYear(iso: string): number | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const y = new Intl.DateTimeFormat('en-CA', { timeZone: REPLAY_TZ, year: 'numeric' }).format(d);
  return Number(y);
}

/**
 * The Replay weeks: December 1 to January 31. In December the story is this
 * year's; in January it is last year's. Outside the weeks there is no season
 * to show, and the Home card stays away.
 */
export function replaySeasonFor(now: Date): number | null {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: REPLAY_TZ, year: 'numeric', month: 'numeric' }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  if (month === 12) return year;
  if (month === 1) return year - 1;
  return null;
}

export interface SeasonSession {
  id: string;
  datetime?: string;
  endDatetime?: string;
  /** Tubes logged for the night (pooled and per-purchase together); null when none were logged. */
  tubes: number | null;
}

export interface SeasonRow {
  sessionId: string;
  name?: string;
  memberId?: string;
  guestOf?: string;
  removed?: boolean;
  waitlisted?: boolean;
}

/** A row that took a spot on the night: not removed, not left waiting. */
export function attended(row: SeasonRow): boolean {
  return row.removed !== true && row.waitlisted !== true;
}

/**
 * Is this row the member's own? By id when the row has one; a legacy row with
 * none is matched by roster name, and a guest row never is (the same rule as
 * the attendance read, Claude Security F28).
 */
export function isOwnRow(row: SeasonRow, memberId: string, rosterName: string): boolean {
  if (row.memberId) return row.memberId === memberId;
  if (row.guestOf) return false;
  return (row.name ?? '').trim().toLowerCase() === rosterName.trim().toLowerCase();
}

/** The season's played sessions: in the year (Vancouver), already started, oldest first. */
export function seasonSessions<T extends { datetime?: string }>(sessions: T[], year: number, now: Date): T[] {
  return sessions
    .filter((s) => typeof s.datetime === 'string' && vancouverYear(s.datetime) === year && new Date(s.datetime).getTime() <= now.getTime())
    .sort((a, b) => (a.datetime ?? '').localeCompare(b.datetime ?? ''));
}

function minutesOf(s: Pick<SeasonSession, 'datetime' | 'endDatetime'>): number | null {
  if (!s.datetime || !s.endDatetime) return null;
  const m = (new Date(s.endDatetime).getTime() - new Date(s.datetime).getTime()) / 60000;
  // A session longer than eight hours, or ending before it starts, is a typo.
  return Number.isFinite(m) && m > 0 && m <= 480 ? m : null;
}

/** The weekday a club mostly plays on (0 Sunday … 6 Saturday), in Vancouver. */
export function usualWeekday(sessions: Pick<SeasonSession, 'datetime'>[]): number | null {
  const counts = new Map<number, number>();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: REPLAY_TZ, weekday: 'short' });
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (const s of sessions) {
    if (!s.datetime) continue;
    const d = days.indexOf(fmt.format(new Date(s.datetime)));
    if (d >= 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestN = 0;
  for (const [d, n] of counts) if (n > bestN) { best = d; bestN = n; }
  return best;
}

export interface HoursRead {
  /** Nights played. */
  nights: number;
  /** The weekday they were mostly on, 0–6, for "31 Thursdays". */
  weekday: number | null;
  /** Hours on court, whole. Sessions with no end time are left out of the hours, not the nights. */
  hours: number;
  /** Full Vancouver ↔ New York round trips those hours cover. */
  roundTrips: number;
  /** Whole hours left after the round trips. */
  spareHours: number;
  /** One-way legs, for drawing the arcs. */
  legs: number;
}

export function hoursRead(mine: SeasonSession[]): HoursRead | null {
  if (mine.length === 0) return null;
  let minutes = 0;
  for (const s of mine) minutes += minutesOf(s) ?? 0;
  const hours = Math.round(minutes / 60);
  const roundTrips = Math.floor(hours / (2 * NYC_LEG_HOURS));
  const spareHours = Math.round(hours - roundTrips * 2 * NYC_LEG_HOURS);
  return {
    nights: mine.length,
    weekday: usualWeekday(mine),
    hours,
    roundTrips,
    spareHours,
    legs: Math.floor(hours / NYC_LEG_HOURS),
  };
}

export interface Regular {
  memberId: string;
  name: string;
  together: number;
}

/**
 * Everyone who was on court on the member's nights, most nights first. Only
 * rows with a member id count: a guest is nobody's regular, and a legacy
 * name-only row cannot be asked for consent. Ties go to the name, so the
 * order is stable.
 */
export function regularCandidates(rows: SeasonRow[], myNights: ReadonlySet<string>, memberId: string): Regular[] {
  const byId = new Map<string, { name: string; nights: Set<string> }>();
  for (const r of rows) {
    if (!r.memberId || r.memberId === memberId || r.guestOf || !attended(r) || !myNights.has(r.sessionId)) continue;
    const entry = byId.get(r.memberId) ?? { name: r.name ?? '', nights: new Set<string>() };
    entry.nights.add(r.sessionId);
    if (r.name) entry.name = r.name;
    byId.set(r.memberId, entry);
  }
  return [...byId.entries()]
    .map(([id, e]) => ({ memberId: id, name: e.name, together: e.nights.size }))
    .sort((a, b) => b.together - a.together || a.name.localeCompare(b.name));
}

export interface ClubShuttles {
  /** Shuttles the club went through: logged tubes × 12. */
  shuttles: number;
  tubes: number;
  /** True when some played nights had no tubes logged, so the total is "about". */
  approx: boolean;
  /** Minutes on court per shuttle, over the nights that logged both tubes and an end time. */
  minutesPerShuttle: number | null;
  /** The night with the most tubes. */
  busiest: { tubes: number; datetime: string } | null;
  /** The member's share: each of their nights' shuttles ÷ that night's players, summed. */
  mine: number | null;
  /** Nose to tail, metres. */
  metres: number;
  /** The same, in courts end to end. */
  courts: number;
  /** The member's share, nose to tail, metres. */
  mineMetres: number | null;
}

export function clubShuttles(
  sessions: SeasonSession[],
  rows: SeasonRow[],
  myNights: ReadonlySet<string>,
): ClubShuttles | null {
  let tubes = 0;
  let missing = 0;
  let pairMinutes = 0;
  let pairShuttles = 0;
  let busiest: ClubShuttles['busiest'] = null;
  const playersOn = new Map<string, number>();
  for (const r of rows) if (attended(r)) playersOn.set(r.sessionId, (playersOn.get(r.sessionId) ?? 0) + 1);

  let mine = 0;
  let mineCounted = false;
  for (const s of sessions) {
    if (s.tubes === null || s.tubes <= 0) { missing += 1; continue; }
    tubes += s.tubes;
    const m = minutesOf(s);
    if (m !== null) { pairMinutes += m; pairShuttles += s.tubes * SHUTTLES_PER_TUBE; }
    if (s.datetime && (!busiest || s.tubes > busiest.tubes)) busiest = { tubes: s.tubes, datetime: s.datetime };
    const players = playersOn.get(s.id) ?? 0;
    if (myNights.has(s.id) && players > 0) {
      mine += (s.tubes * SHUTTLES_PER_TUBE) / players;
      mineCounted = true;
    }
  }
  if (tubes === 0) return null;
  const shuttles = tubes * SHUTTLES_PER_TUBE;
  const metres = shuttles * SHUTTLE_LENGTH_M;
  const mineWhole = mineCounted ? Math.round(mine) : null;
  return {
    shuttles,
    tubes,
    approx: missing > 0,
    minutesPerShuttle: pairShuttles > 0 ? Math.max(1, Math.round(pairMinutes / pairShuttles)) : null,
    busiest,
    mine: mineWhole && mineWhole > 0 ? mineWhole : null,
    metres: Math.round(metres),
    courts: Math.round((metres / COURT_LENGTH_M) * 10) / 10,
    mineMetres: mineWhole && mineWhole > 0 ? Math.round(mineWhole * SHUTTLE_LENGTH_M * 10) / 10 : null,
  };
}

/** The shuttle the club bought most of in the year, by name. Ties go to the latest bought. */
export function clubShuttleName(purchases: { name?: string; tubes?: number; date?: string }[], year: number): string | null {
  const byName = new Map<string, { tubes: number; last: string; name: string }>();
  for (const p of purchases) {
    const name = (p.name ?? '').trim();
    if (!name || !p.date || vancouverYear(p.date) !== year || !(typeof p.tubes === 'number' && p.tubes > 0)) continue;
    const key = name.toLowerCase();
    const e = byName.get(key) ?? { tubes: 0, last: '', name };
    e.tubes += p.tubes;
    if (p.date > e.last) e.last = p.date;
    byName.set(key, e);
  }
  let best: { tubes: number; last: string; name: string } | null = null;
  for (const e of byName.values()) {
    if (!best || e.tubes > best.tubes || (e.tubes === best.tubes && e.last > best.last)) best = e;
  }
  return best?.name ?? null;
}

/** Court thirds, from the check-in's skills. A skill the member never rated is left out of its third. */
export const COURT_ZONES = {
  front: ['net_play', 'serves_returns'],
  mid: ['drives'],
  rear: ['clears_lifts', 'smashes', 'drops'],
} as const;

export type CourtZone = keyof typeof COURT_ZONES;
export type CourtType = 'net' | 'drive' | 'rear' | 'all';

export interface CourtRead {
  front: number;
  mid: number;
  rear: number;
  /** Which kind of player the strongest third makes them; `all` when the thirds are within half a point. */
  type: CourtType;
  /** The weakest third. Null for an all-court player: there is no corner to point at. */
  weakest: CourtZone | null;
  /** True when logged games rate them above their own check-in (the 'above' blind spot; 'below' is never shown). */
  betterThanTheyThink: boolean;
}

export function courtRead(
  ratings: { skillKey: string; value: number }[] | null | undefined,
  blindSpotDirection: 'above' | 'below' | null | undefined,
): CourtRead | null {
  if (!ratings || ratings.length === 0) return null;
  const zone = (keys: readonly string[]): number | null => {
    const vals = ratings.filter((r) => keys.includes(r.skillKey) && typeof r.value === 'number').map((r) => r.value);
    if (vals.length === 0) return null;
    return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 2) / 2;
  };
  const front = zone(COURT_ZONES.front);
  const mid = zone(COURT_ZONES.mid);
  const rear = zone(COURT_ZONES.rear);
  if (front === null || mid === null || rear === null) return null;
  const zones: [CourtZone, number][] = [['front', front], ['mid', mid], ['rear', rear]];
  const top = zones.slice().sort((a, b) => b[1] - a[1]);
  const spread = top[0][1] - top[2][1];
  const type: CourtType = spread < 0.5 ? 'all' : top[0][0] === 'front' ? 'net' : top[0][0] === 'mid' ? 'drive' : 'rear';
  return {
    front,
    mid,
    rear,
    type,
    weakest: type === 'all' ? null : top[2][0],
    betterThanTheyThink: blindSpotDirection === 'above',
  };
}

/** What `GET /api/replay` answers. Every screen's block is null when it has nothing to show. */
export interface ReplayData {
  season: number;
  club: string;
  /** The member's roster name in this club. */
  name: string;
  hours: HoursRead | null;
  /** Up to two, each of whom has club comparison revealed. Empty: the screen shows its "add yours" side. */
  regulars: Regular[];
  racket: ReplayRacket | null;
  shuttles: (ClubShuttles & { clubShuttle: string | null }) | null;
  court: CourtRead | null;
  /** The club's next night, when it is still ahead. */
  next: { datetime: string; signupOpen: boolean } | null;
}

export interface ReplayRacket {
  catalogId: string | null;
  brand: string | null;
  model: string;
  playStyle: string | null;
  balance: string | null;
  flex: string | null;
  weight: string | null;
  string: {
    catalogId: string | null;
    label: string;
    tensionLbs: number | null;
    /** The catalog's 1–10 ratings; a rating the catalog does not carry is null. */
    ratings: { repulsion: number | null; control: number | null; durability: number | null; sound: number | null };
  } | null;
  /** Restrings this season on the club's bench. */
  strungThisSeason: number;
  lastStrungAt: string | null;
  /**
   * One card each in the racket pack: every string the member played this
   * season (`lib/replayStrings.ts`), the one in the racket now first. Additive
   * (2026-12-06); a reader that finds none falls back to `string`.
   */
  strings?: ReplayString[];
}

/** A string the member played this season: one card in the racket pack. */
export interface ReplayString {
  catalogId: string | null;
  label: string;
  /** The tension it was last strung at, on the side it was on. */
  tensionLbs: number | null;
  /** Restrings with it this season on the club's bench; 0 for a string strung elsewhere. */
  times: number;
  lastStrungAt: string | null;
  /** The string in the racket now. */
  inRacket: boolean;
  ratings: { repulsion: number | null; control: number | null; durability: number | null; sound: number | null };
}
