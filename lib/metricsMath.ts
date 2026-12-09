/**
 * The club metrics, as pure arithmetic over rows already read
 * (docs/plans/usage-metrics.md). `lib/metrics.ts` does the reads and calls
 * `computeClubMetrics`; the admin Metrics page and the weekly report both go
 * through it, so they cannot disagree.
 *
 * TOTALS ONLY. Nothing returned here carries a name or an id: the output is
 * counts, rates and durations. Rows arrive with names because the older
 * `players` rows have no `memberId`, and the name is the only way to know two
 * rows are one person — it is used as a key and never leaves this file.
 *
 * A rate whose denominator is zero is `null`, never `0`. "Nobody joined, so
 * nobody activated" is not a 0% activation rate, and a page that drew it as
 * one would be the lying empty state with a percent sign.
 */
import type { StringEarningsReport, StringShelfReport } from './stringStockReport';

export interface MetricsSession {
  id: string;
  datetime: string;
  maxPlayers: number;
  signupOpenedAt?: string;
  settledAt?: string;
}

export interface MetricsPlayer {
  sessionId: string;
  name: string;
  memberId?: string;
  timestamp?: string;
  waitlisted?: boolean;
  removed?: boolean;
  cancelledBySelf?: boolean;
  paid?: boolean;
  paidAt?: string;
  writtenOff?: boolean;
}

export interface MetricsRosterEntry {
  memberId: string;
  name: string;
  /** When this person joined the club — membership date, else account date. */
  joinedAt?: string;
  /** How they joined (`Membership.joinedVia`), for the new members' path. */
  joinedVia?: string;
  /** Has a way back in (a PIN, a password or Google/Apple) — `!isUnclaimed`. */
  claimed?: boolean;
}

export interface MetricsInput {
  now: Date;
  /** How many recent sessions the per-session table covers. */
  sessionsShown: number;
  /** Every session of the group with a datetime, any order. */
  sessions: MetricsSession[];
  /** Player rows for those sessions. */
  players: MetricsPlayer[];
  roster: MetricsRosterEntry[];
  /** `raterMemberId` + `createdAt` of each kudos given in the group. */
  kudos: Array<{ raterMemberId: string; createdAt: string }>;
  /** Each stringing job in the group made in the last 28 days. The extra
   *  fields feed `stringingRequests`; a job without them still counts toward
   *  `stringingRequesters28d`. */
  stringingJobs: Array<{
    memberId: string;
    createdAt: string;
    readyBy?: string | null;
    claimedAt?: string;
    history?: Array<{ status: string; at: string; by: string | null }>;
  }>;
  /** The payments inbox's newest rows (`payments`, bounded), for `paymentsInbox`. */
  etransfers?: Array<{ status: string; matchedBy?: string; receivedAt: string }>;
  /** Every `playerGear` doc (PERSON-scoped; narrowed to the roster here), for `equipment`. */
  gear?: GearRow[];
  /** `stats_open` events since `SKILL_SINCE`, for `skill` (docs/plans/home-skill-lead.md's review). */
  statsOpens?: StatsOpenRow[];
  /** `memberId` of each push subscription doc (any device). */
  pushSubscriptions: Array<{ memberId: string }>;
  /**
   * Usage records from the last 28 days (`app_open`, `tab_view`, `sign_in`;
   * docs/plans/usage-metrics.md). Empty until usage tracking is switched on,
   * and then every usage figure is null rather than zero.
   */
  usageEvents?: Array<{ memberId: string; kind: string; at: string; tab?: string; via?: string }>;
  /** `client_error` rows from the last 7 days (docs/plans/client-error-beacon.md). */
  errorEvents?: Array<{ memberId: string; at: string; tab?: string }>;
  /** `app_ready` rows from the last 7 days: how long opening took on real phones (docs/plans/startup-speed.md). */
  timingEvents?: Array<{ memberId: string; at: string; ms: number; launchMs?: number; start?: string }>;
  /**
   * Every `sign_in` through the PWA-to-app migration link, all time (bounded
   * only by the events container's TTL). Kept apart from `usageEvents`
   * because a move happens once per person and would fall out of a 28-day
   * window within a month of the link going live.
   */
  migrations?: Array<{ memberId: string; at: string }>;
  /**
   * The new members' own `app_open` and `tab_view` rows since they joined
   * (docs/plans/new-member-path.md) — not the 28-day window above, which
   * would forget a member who joined five weeks ago.
   */
  journeyEvents?: Array<{ memberId: string; kind: string; at: string; tab?: string }>;
}

export interface SessionMetrics {
  /** `YYYY-MM-DD`, the session's local date as stored. */
  date: string;
  capacity: number;
  confirmed: number;
  waitlisted: number;
  /** Rows the player removed themselves. */
  cancelledBySelf: number;
  /** confirmed / capacity, capped at 1; null when capacity is 0. */
  fillRate: number | null;
  /** Minutes from sign-ups opening to the median sign-up; null when the open time was not recorded. */
  medianSignupMinutes: number | null;
  /** Minutes from sign-ups opening until the last spot went; null if it never filled or the open time is unknown. */
  minutesToFill: number | null;
}

export interface CohortRow {
  /** `YYYY-MM`: the month of each person's first session. */
  cohort: string;
  size: number;
  /** Share of the cohort who played in month +1, +2, +3; null for a month not yet over. */
  returned: Array<number | null>;
}

export interface ClubMetrics {
  generatedAt: string;
  rosterSize: number;
  /** Distinct people with a confirmed spot in the last 4 sessions, and in the 4 before. */
  activeMembers: { last4: number; previous4: number };
  sessions: SessionMetrics[];
  newMembers: {
    /** Joined in the last 90 days. */
    joined90d: number;
    /** Of those (joined at least 14 days ago), how many signed up within 14 days of joining. */
    activationEligible: number;
    activated14d: number;
    activationRate: number | null;
  };
  retention: CohortRow[];
  features: {
    /** Distinct roster members who gave kudos / requested stringing in the last 28 days, and who have push on. */
    kudosGivers28d: number;
    stringingRequesters28d: number;
    pushEnabled: number;
    kudosShare: number | null;
    stringingShare: number | null;
    pushShare: number | null;
  };
  payments: {
    /** Settled lines in the shown sessions (confirmed, not covered). */
    settledLines: number;
    paidLines: number;
    paidRate: number | null;
    /** Paid lines whose payment time is known — `paidAt` is newer than most paid rows. */
    timedLines: number;
    medianDaysToPay: number | null;
    paidWithin7dRate: number | null;
  };
  usage: UsageMetrics;
  /** Screens that crashed for roster members in the last 7 days. Zero is a real answer: the beacon is always on. */
  clientErrors: ClientErrorMetrics;
  /** How long opening the app took on roster members' phones in the last 7 days. */
  appReady: AppReadyMetrics;
  /** Player-made stringing requests, last 28 days (docs/plans/stringing-audit-fixes.md's review). */
  stringingRequests: StringingRequestMetrics;
  /** The e-transfer inbox (docs/plans/payments.md's review). */
  paymentsInbox: PaymentsInboxMetrics;
  /** Who has saved their gear (docs/plans/equipment-setup-card.md's review). */
  equipment: EquipmentMetrics;
  /** Who opens Stats, and who came from Home's skill lead (docs/plans/home-skill-lead.md, skill-leads-stats.md). */
  skill: SkillReachMetrics;
  /** How far the people who joined lately got (docs/plans/new-member-path.md). */
  newMemberPath: NewMemberPathMetrics;
  /**
   * The string shelf: stock, usage rate and job stages, as the bench reads it
   * (docs/plans/string-usage-rate.md). Attached by `clubMetrics()` after the
   * pure fold, `null` when the club does not string. Labels and counts only.
   * ADDITIVE and optional, so the pure `computeClubMetrics` never sets it.
   */
  stringShelf?: StringShelfReport | null;
  /**
   * What the bench earned, month by month (docs/plans/stringing-earnings.md):
   * the Earnings page's own fold as totals, no names. `null` for a club that
   * does not string. Attached by `clubMetrics()`.
   */
  stringEarnings?: StringEarningsReport | null;
  /**
   * The last Ledger check (`lib/ledgerReconcile.ts`), as counts: when it ran,
   * how many people it checked, and how many lines disagreed, by reason. No
   * member ids or cents, so the key-protected report can carry it to the
   * daily health check. `null` when a check has never run. Attached by
   * `clubMetrics()` like `stringShelf`; ADDITIVE and optional.
   */
  ledgerCheck?: LedgerCheckReport | null;
}

export interface LedgerCheckReport {
  at: string;
  checked: number;
  mismatches: number;
  byCode: Record<string, number>;
  unlisted: number;
  truncated: boolean;
}

/**
 * The new members' path (docs/plans/new-member-path.md): of the roster
 * members who joined in the last 90 days and since usage tracking began, how
 * many reached each step. TOTALS ONLY — never who — as the privacy policy
 * promises the organiser. Each step counts the whole cohort; they are not
 * nested (an organiser can add someone who signs up without opening the app).
 */
export interface NewMemberPathMetrics {
  /** The earliest join counted: 90 days ago, or the day usage tracking began if later. */
  since: string;
  joined: number;
  /**
   * How they joined: an invite link or code; added or let in by an organiser
   * (the door's approval is recorded as an organiser's add); started the club;
   * or before the app recorded how (a membership the migration made).
   */
  joinedVia: { invite: number; organiser: number; created: number; unrecorded: number };
  /** Have a way back in: a PIN, a password, or Google or Apple. */
  keptAccount: number;
  openedApp: number;
  /** Opened a tab other than Home. */
  lookedAround: number;
  signedUp: number;
  /** A confirmed spot in a session that has happened. */
  played: number;
  paid: number;
  /** How many of them opened each tab. */
  tabs: Record<(typeof PATH_TABS)[number], number>;
  /** Typical days from joining to the first sign-up, among those who signed up; null when nobody has. */
  medianDaysToFirstSignup: number | null;
}

/** The tabs the beacons record (`USAGE_TABS` in lib/events.ts), in nav order. */
export const PATH_TABS = ['home', 'stringing', 'skills', 'profile'] as const;

/**
 * Usage tracking went on on 2026-10-07 (docs/plans/usage-metrics.md). A
 * member who joined before then could have opened the app with nothing
 * written down, and would read as "never opened" — so they are left out.
 */
export const USAGE_RECORDED_FROM = '2026-10-07T07:00:00.000Z';

export function computeNewMemberPath(input: Pick<MetricsInput, 'now' | 'roster' | 'sessions' | 'players' | 'journeyEvents'>): NewMemberPathMetrics {
  const now = input.now.getTime();
  const floor = Math.max(now - 90 * 86_400_000, Date.parse(USAGE_RECORDED_FROM));
  const cohort = new Map<string, { joined: number; via?: string; claimed: boolean }>();
  for (const r of input.roster) {
    const joined = ms(r.joinedAt);
    if (joined === null || joined < floor || joined > now) continue;
    cohort.set(r.memberId, { joined, via: r.joinedVia, claimed: r.claimed === true });
  }

  const sessionAt = new Map(input.sessions.map((s) => [s.id, ms(s.datetime)]));
  const signedUp = new Set<string>();
  const played = new Set<string>();
  const paid = new Set<string>();
  const firstSignup = new Map<string, number>();
  for (const p of input.players) {
    const who = p.memberId ? cohort.get(p.memberId) : undefined;
    if (!who || !p.memberId) continue;
    const at = sessionAt.get(p.sessionId);
    // Only what they did as a member of THIS club: a session dated before
    // they joined is someone else's history under a reused name.
    if (at == null || at < who.joined) continue;
    signedUp.add(p.memberId);
    const t = ms(p.timestamp);
    if (t !== null) firstSignup.set(p.memberId, Math.min(firstSignup.get(p.memberId) ?? Infinity, t));
    if (isConfirmed(p) && at <= now) played.add(p.memberId);
    if (p.paid === true) paid.add(p.memberId);
  }

  const opened = new Set<string>();
  const lookedAround = new Set<string>();
  const tabSeen = new Map<string, Set<string>>(PATH_TABS.map((t) => [t, new Set<string>()]));
  for (const e of input.journeyEvents ?? []) {
    const who = cohort.get(e.memberId);
    const at = ms(e.at);
    // Re-checked: the mock store applies no WHERE, and a person in two clubs
    // has rows from before they joined this one.
    if (!who || at === null || at < who.joined) continue;
    if (e.kind === 'app_open') opened.add(e.memberId);
    if (e.kind === 'tab_view' && e.tab) {
      opened.add(e.memberId);
      tabSeen.get(e.tab)?.add(e.memberId);
      if (e.tab !== 'home') lookedAround.add(e.memberId);
    }
  }

  let invite = 0;
  let organiser = 0;
  let created = 0;
  let unrecorded = 0;
  let keptAccount = 0;
  for (const c of cohort.values()) {
    if (c.via === 'link' || c.via === 'code') invite += 1;
    else if (c.via === 'admin') organiser += 1;
    else if (c.via === 'create') created += 1;
    else unrecorded += 1;
    if (c.claimed) keptAccount += 1;
  }

  const days = [...firstSignup].map(([id, t]) => Math.max(0, (t - (cohort.get(id)?.joined ?? t)) / 86_400_000));
  const typical = median(days);
  return {
    since: new Date(floor).toISOString(),
    joined: cohort.size,
    joinedVia: { invite, organiser, created, unrecorded },
    keptAccount,
    openedApp: opened.size,
    lookedAround: lookedAround.size,
    signedUp: signedUp.size,
    played: played.size,
    paid: paid.size,
    tabs: Object.fromEntries(PATH_TABS.map((t) => [t, tabSeen.get(t)?.size ?? 0])) as NewMemberPathMetrics['tabs'],
    medianDaysToFirstSignup: typical === null ? null : Math.round(typical * 10) / 10,
  };
}

/** A `playerGear` doc as the savers count reads it: its owner and its bag. */
export interface GearRow {
  memberId?: unknown;
  /** Matches a row from before `memberId` was stamped, by roster name. */
  name?: unknown;
  items?: unknown;
}

/**
 * Roster members with gear saved. `racketSavers` is the same figure
 * `GET /api/admin/slice0` reports (both call `countGearSavers`); the second
 * is the plan's "racket AND string", which nothing counted before 2026-11-12.
 */
export interface EquipmentMetrics {
  racketSavers: number;
  racketAndStringSavers: number;
  /** racketSavers / roster size; null with an empty roster. */
  racketShare: number | null;
}

/**
 * THE one count of who has saved a racket (and a string), shared by the
 * admin slice0 page and `clubMetrics` so the two cannot disagree. `resolve`
 * maps a row's owner to a roster key, or null for someone not on THIS
 * club's roster: `playerGear` belongs to a person, who may be in two clubs,
 * so a club's count is narrowed to its roster.
 */
export function countGearSavers(
  rows: GearRow[],
  resolve: (memberId: unknown, name: unknown) => string | null,
): { racketSavers: number; racketAndStringSavers: number } {
  const rackets = new Set<string>();
  const both = new Set<string>();
  for (const g of rows) {
    if (!Array.isArray(g?.items)) continue;
    const cats = new Set((g.items as Array<{ category?: unknown }>).map((i) => i?.category));
    if (!cats.has('racket')) continue;
    const key = resolve(g.memberId, g.name);
    if (!key) continue;
    rackets.add(key);
    if (cats.has('string')) both.add(key);
  }
  return { racketSavers: rackets.size, racketAndStringSavers: both.size };
}

/**
 * Slice-0's clock: the four-week window restarted on 2026-08-16, and it is the
 * default `since` of `GET /api/admin/slice0`. The skill plans' `reach` is read
 * over it, so the report reads over it too.
 */
export const SKILL_SINCE = '2026-08-16';

export interface StatsOpenRow {
  memberId?: unknown;
  name?: unknown;
  kind?: unknown;
  at?: unknown;
  source?: unknown;
}

/** Stats reach over `SKILL_SINCE` (docs/plans/skill-leads-stats.md): `reach` = openers / roster. */
export interface SkillReachMetrics {
  since: string;
  rosterSize: number;
  /** Roster members who opened Stats at least once. A floor: the beacon needs a live member cookie. */
  statsOpeners: number;
  /** Of those, the ones whose open came from Home's skill lead (`source: 'home'`). */
  homeLeadTappers: number;
  /** statsOpeners / rosterSize; null with an empty roster. */
  reach: number | null;
}

/**
 * THE one count of who opened Stats, and who came from Home, shared by the
 * admin slice0 page and `clubMetrics` so the two cannot disagree (the
 * `countGearSavers` rule). `resolve` maps an event's owner to a roster key, or
 * null for someone not on THIS club's roster.
 */
export function countStatsReach(
  rows: StatsOpenRow[],
  resolve: (memberId: unknown, name: unknown) => string | null,
  since: string,
): { statsOpeners: number; homeLeadTappers: number } {
  const openers = new Set<string>();
  const fromHome = new Set<string>();
  for (const e of rows) {
    if (e?.kind !== 'stats_open' || typeof e.at !== 'string' || e.at < since) continue;
    const key = resolve(e.memberId, e.name);
    if (!key) continue;
    openers.add(key);
    if (e.source === 'home') fromHome.add(key);
  }
  return { statsOpeners: openers.size, homeLeadTappers: fromHome.size };
}

/**
 * Stringing requests a PLAYER made (the job's first history entry is
 * `requested`, by the player it belongs to), from roster members, in the last
 * 28 days. A request is ANSWERED at the first of: a stringer claiming it
 * (`claimedAt`, stamped since 2026-11-11), or it moving off `requested` on the
 * bench. Jobs claimed before `claimedAt` existed, and still `requested`, read
 * as unanswered — an undercount, never an overcount.
 */
export interface StringingRequestMetrics {
  requests28d: number;
  answeredWithin24h: number;
  /** answeredWithin24h / requests28d; null with no requests. */
  answeredWithin24hRate: number | null;
  /** Requests in the window nobody has answered yet. */
  unanswered: number;
  /** Requests that carry a ready-by date. */
  withReadyBy: number;
}

/**
 * The e-transfer inbox, from its newest rows (the same bounded read the admin
 * card counts from). `waiting` is the "Needs a look" list. Rates are null when
 * nothing arrived in the window, never 0.
 */
export interface PaymentsInboxMetrics {
  received28d: number;
  autoMatched28d: number;
  adminMatched28d: number;
  ignored28d: number;
  /** autoMatched28d / received28d; null when nothing arrived. */
  autoMatchRate: number | null;
  waiting: number;
  /** Days the oldest waiting payment has waited; null when none wait. */
  oldestWaitingDays: number | null;
}

/**
 * How long opening the app took on members' real phones, last 7 days
 * (`app_ready`, docs/plans/startup-speed.md). Milliseconds from the page
 * starting. A figure from fewer than `MIN_TIMING_SAMPLES` opens is null —
 * "—", never a number two opens happened to produce.
 */
export interface AppReadyMetrics {
  opens7d: number;
  /** The typical open: half were faster. */
  medianMs: number | null;
  /** A slow open: nine in ten were faster. */
  slowMs: number | null;
  /** The typical time to the launch screen leaving. */
  medianLaunchMs: number | null;
  /** The same, for fresh opens and for quick returns that skipped the launch screen. */
  byStart: Record<string, { opens: number; medianMs: number | null }>;
}

export const MIN_TIMING_SAMPLES = 3;

/** The value `q` of the way through an ascending list (nearest rank). */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length < MIN_TIMING_SAMPLES) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i];
}

/** Screens that crashed for roster members (docs/plans/client-error-beacon.md). */
export interface ClientErrorMetrics {
  last7d: number;
  members7d: number;
  /** Crashes by tab; a crash with no tab named is under `unknown`. */
  byTab: Record<string, number>;
}

/**
 * How members use the app, from the usage records. Every field is null until
 * there is a record to count — "nobody opened the app" and "nothing is being
 * recorded" are different answers, and only the first is a zero.
 */
export interface UsageMetrics {
  /** The earliest usage record in the window; null = nothing recorded yet. */
  firstRecordedAt: string | null;
  /** Distinct members who opened the app in each of the last 4 rolling weeks, oldest first; null for a week that began before recording did. */
  weeklyActive: Array<number | null>;
  /** Distinct members who opened the app in the last 28 days (or since recording began). */
  activeSoFar: number | null;
  /** Average distinct members opening the app per day, over the full days recorded. */
  avgDailyActive: number | null;
  /** avgDailyActive ÷ activeSoFar — how many of the month's members come back on a given day. Null under a week of records. */
  stickiness: number | null;
  /** App opens per member who opened it, last 7 days. */
  opensPerActive7d: number | null;
  /** Tab views by tab, last 28 days. */
  tabViews: Record<string, number> | null;
  /** Sign-ins by method, last 28 days. */
  signInMethods: Record<string, number> | null;
  /**
   * Distinct roster members who have signed into the store app through the
   * "Move to the app" link, all time — a zero once usage is recorded (nobody
   * has moved), null before (nothing is being recorded).
   */
  movedToApp: number | null;
  /** When the latest of those moves happened; null when none has. */
  movedToAppLastAt: string | null;
}

const DAY = 86_400_000;
const norm = (s: string) => s.trim().toLowerCase();
const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const ms = (iso: string | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

const monthKey = (iso: string) => iso.slice(0, 7);
const addMonths = (key: string, k: number): string => {
  const [y, m] = key.split('-').map(Number);
  const idx = y * 12 + (m - 1) + k;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
};

/** A confirmed spot: on the list, not waitlisted, not removed. */
const isConfirmed = (p: MetricsPlayer) => p.removed !== true && p.waitlisted !== true;

export function computeClubMetrics(input: MetricsInput): ClubMetrics {
  const now = input.now.getTime();

  // One key per person: their member id, or for a legacy row without one the
  // roster member holding that name, or else the bare name.
  const idByName = new Map<string, string>();
  for (const r of input.roster) idByName.set(norm(r.name), r.memberId);
  const personKey = (p: MetricsPlayer): string =>
    p.memberId ?? idByName.get(norm(p.name)) ?? `name:${norm(p.name)}`;

  const past = input.sessions
    .filter((s) => (ms(s.datetime) ?? Infinity) <= now)
    .sort((a, b) => a.datetime.localeCompare(b.datetime));
  const bySession = new Map<string, MetricsPlayer[]>();
  for (const p of input.players) {
    const list = bySession.get(p.sessionId);
    if (list) list.push(p);
    else bySession.set(p.sessionId, [p]);
  }
  const rowsOf = (id: string) => bySession.get(id) ?? [];

  // --- Active members ------------------------------------------------------
  const attendees = (ss: MetricsSession[]) => {
    const set = new Set<string>();
    for (const s of ss) for (const p of rowsOf(s.id)) if (isConfirmed(p)) set.add(personKey(p));
    return set.size;
  };
  const activeMembers = {
    last4: attendees(past.slice(-4)),
    previous4: attendees(past.slice(-8, -4)),
  };

  // --- Per-session table ---------------------------------------------------
  const shown = past.slice(-input.sessionsShown);
  const sessions: SessionMetrics[] = shown.map((s) => {
    const rows = rowsOf(s.id);
    const confirmed = rows.filter(isConfirmed).length;
    const opened = ms(s.signupOpenedAt);
    let medianSignupMinutes: number | null = null;
    let minutesToFill: number | null = null;
    if (opened !== null) {
      // Every row that signed up after the open, cancelled or not: speed is
      // about the tap, and a later cancel does not make the tap slower.
      const offsets = rows
        .map((p) => ms(p.timestamp))
        .filter((t): t is number => t !== null && t >= opened)
        .map((t) => (t - opened) / 60_000)
        .sort((a, b) => a - b);
      medianSignupMinutes = median(offsets);
      if (s.maxPlayers > 0 && offsets.length >= s.maxPlayers) {
        minutesToFill = offsets[s.maxPlayers - 1];
      }
    }
    return {
      date: s.datetime.slice(0, 10),
      capacity: s.maxPlayers,
      confirmed,
      waitlisted: rows.filter((p) => p.removed !== true && p.waitlisted === true).length,
      cancelledBySelf: rows.filter((p) => p.removed === true && p.cancelledBySelf === true).length,
      fillRate: s.maxPlayers > 0 ? Math.min(1, confirmed / s.maxPlayers) : null,
      medianSignupMinutes,
      minutesToFill,
    };
  });

  // --- First appearance per person ----------------------------------------
  // Over ALL past sessions, not the shown ones: "new" means new to the club.
  const firstSignup = new Map<string, number>(); // any sign-up row, by its own timestamp
  const monthsPlayed = new Map<string, Set<string>>(); // confirmed, by session month
  for (const s of past) {
    const month = monthKey(s.datetime);
    for (const p of rowsOf(s.id)) {
      const key = personKey(p);
      const t = ms(p.timestamp) ?? ms(s.datetime);
      if (t !== null && t < (firstSignup.get(key) ?? Infinity)) firstSignup.set(key, t);
      if (isConfirmed(p)) {
        const set = monthsPlayed.get(key) ?? new Set<string>();
        set.add(month);
        monthsPlayed.set(key, set);
      }
    }
  }

  // --- New members and activation -----------------------------------------
  let joined90d = 0;
  let activationEligible = 0;
  let activated14d = 0;
  for (const r of input.roster) {
    const joined = ms(r.joinedAt);
    if (joined === null || joined > now || now - joined > 90 * DAY) continue;
    joined90d += 1;
    if (now - joined < 14 * DAY) continue; // too new to judge
    activationEligible += 1;
    const first = firstSignup.get(r.memberId);
    if (first !== undefined && first - joined <= 14 * DAY) activated14d += 1;
  }

  // --- Monthly retention cohorts -------------------------------------------
  const thisMonth = monthKey(input.now.toISOString());
  const cohorts = new Map<string, string[]>();
  for (const [key, months] of monthsPlayed) {
    const first = [...months].sort()[0];
    const list = cohorts.get(first) ?? [];
    list.push(key);
    cohorts.set(first, list);
  }
  const retention: CohortRow[] = [...cohorts.keys()]
    .sort()
    .filter((c) => c < thisMonth) // the current month's cohort has nothing to return to yet
    .slice(-6)
    .map((cohort) => {
      const people = cohorts.get(cohort)!;
      const returned = [1, 2, 3].map((k) => {
        const target = addMonths(cohort, k);
        // A month still in progress would read low by construction.
        if (target >= thisMonth) return null;
        const n = people.filter((key) => monthsPlayed.get(key)!.has(target)).length;
        return n / people.length;
      });
      return { cohort, size: people.length, returned };
    });

  // --- Feature adoption ----------------------------------------------------
  const rosterIds = new Set(input.roster.map((r) => r.memberId));
  const within28 = (iso: string) => {
    const t = ms(iso);
    return t !== null && t <= now && now - t <= 28 * DAY;
  };
  const distinct = (ids: string[]) => new Set(ids.filter((id) => rosterIds.has(id))).size;
  const kudosGivers28d = distinct(input.kudos.filter((k) => within28(k.createdAt)).map((k) => k.raterMemberId));
  const stringingRequesters28d = distinct(
    input.stringingJobs.filter((j) => within28(j.createdAt)).map((j) => j.memberId),
  );
  const pushEnabled = distinct(input.pushSubscriptions.map((p) => p.memberId));
  const rosterSize = input.roster.length;

  // --- Payments over the shown sessions -----------------------------------
  let settledLines = 0;
  let paidLines = 0;
  const daysToPay: number[] = [];
  for (const s of shown) {
    const settledAt = ms(s.settledAt);
    if (settledAt === null) continue;
    for (const p of rowsOf(s.id)) {
      if (!isConfirmed(p) || p.writtenOff === true) continue;
      settledLines += 1;
      if (p.paid !== true) continue;
      paidLines += 1;
      const paidAt = ms(p.paidAt);
      // Paid before the bill was frozen counts as same-day, not negative.
      if (paidAt !== null) daysToPay.push(Math.max(0, (paidAt - settledAt) / DAY));
    }
  }

  const usage = computeUsage(input.usageEvents ?? [], input.migrations ?? [], rosterIds, now);

  return {
    generatedAt: input.now.toISOString(),
    rosterSize,
    activeMembers,
    sessions,
    newMembers: {
      joined90d,
      activationEligible,
      activated14d,
      activationRate: ratio(activated14d, activationEligible),
    },
    retention,
    features: {
      kudosGivers28d,
      stringingRequesters28d,
      pushEnabled,
      kudosShare: ratio(kudosGivers28d, rosterSize),
      stringingShare: ratio(stringingRequesters28d, rosterSize),
      pushShare: ratio(pushEnabled, rosterSize),
    },
    payments: {
      settledLines,
      paidLines,
      paidRate: ratio(paidLines, settledLines),
      timedLines: daysToPay.length,
      medianDaysToPay: median(daysToPay),
      paidWithin7dRate: ratio(daysToPay.filter((d) => d <= 7).length, daysToPay.length),
    },
    usage,
    clientErrors: computeClientErrors(input.errorEvents ?? [], rosterIds, input.now),
    appReady: computeAppReady(input.timingEvents ?? [], rosterIds, input.now),
    stringingRequests: computeStringingRequests(input.stringingJobs, rosterIds, now),
    paymentsInbox: computePaymentsInbox(input.etransfers ?? [], now),
    equipment: computeEquipment(input.gear ?? [], input.roster),
    skill: computeSkill(input.statsOpens ?? [], input.roster),
    newMemberPath: computeNewMemberPath(input),
  };
}

/** A row's owner on this roster, by id, else by name (older rows carry a name only). */
function rosterResolver(roster: MetricsRosterEntry[]): (memberId: unknown, name: unknown) => string | null {
  const ids = new Set(roster.map((r) => r.memberId));
  const byName = new Map(roster.map((r) => [r.name.trim().toLowerCase(), r.memberId]));
  return (memberId, name) => {
    if (typeof memberId === 'string' && ids.has(memberId)) return memberId;
    return typeof name === 'string' ? byName.get(name.trim().toLowerCase()) ?? null : null;
  };
}

function computeEquipment(rows: GearRow[], roster: MetricsRosterEntry[]): EquipmentMetrics {
  const counts = countGearSavers(rows, rosterResolver(roster));
  return { ...counts, racketShare: ratio(counts.racketSavers, roster.length) };
}

function computeSkill(rows: StatsOpenRow[], roster: MetricsRosterEntry[]): SkillReachMetrics {
  const counts = countStatsReach(rows, rosterResolver(roster), SKILL_SINCE);
  return { since: SKILL_SINCE, rosterSize: roster.length, ...counts, reach: ratio(counts.statsOpeners, roster.length) };
}

/** When a player's request was first answered: claimed, or moved off `requested`. */
function answeredAt(job: MetricsInput['stringingJobs'][number]): number | null {
  const times: number[] = [];
  const claimed = ms(job.claimedAt);
  if (claimed !== null) times.push(claimed);
  const moved = (job.history ?? []).find((h) => h.status !== 'requested');
  const movedAt = ms(moved?.at);
  if (movedAt !== null) times.push(movedAt);
  return times.length ? Math.min(...times) : null;
}

export function computeStringingRequests(
  jobs: MetricsInput['stringingJobs'],
  rosterIds: Set<string>,
  now: number,
): StringingRequestMetrics {
  const requests = jobs.filter((j) => {
    const t = ms(j.createdAt);
    const first = j.history?.[0];
    return (
      t !== null && t <= now && now - t <= 28 * DAY &&
      rosterIds.has(j.memberId) &&
      first?.status === 'requested' && first.by === j.memberId
    );
  });
  let answeredWithin24h = 0;
  let unanswered = 0;
  for (const j of requests) {
    const at = answeredAt(j);
    if (at === null) unanswered += 1;
    else if (at - (ms(j.createdAt) as number) <= DAY) answeredWithin24h += 1;
  }
  return {
    requests28d: requests.length,
    answeredWithin24h,
    answeredWithin24hRate: ratio(answeredWithin24h, requests.length),
    unanswered,
    withReadyBy: requests.filter((j) => typeof j.readyBy === 'string' && j.readyBy.length > 0).length,
  };
}

export function computePaymentsInbox(rows: NonNullable<MetricsInput['etransfers']>, now: number): PaymentsInboxMetrics {
  const window = rows.filter((p) => {
    const t = ms(p.receivedAt);
    return t !== null && t <= now && now - t <= 28 * DAY;
  });
  const autoMatched28d = window.filter((p) => p.status === 'matched' && p.matchedBy === 'auto').length;
  const waitingRows = rows.filter((p) => p.status === 'review');
  const oldest = waitingRows.reduce<number | null>((min, p) => {
    const t = ms(p.receivedAt);
    return t === null ? min : min === null ? t : Math.min(min, t);
  }, null);
  return {
    received28d: window.length,
    autoMatched28d,
    adminMatched28d: window.filter((p) => p.status === 'matched' && p.matchedBy !== 'auto').length,
    ignored28d: window.filter((p) => p.status === 'ignored').length,
    autoMatchRate: ratio(autoMatched28d, window.length),
    waiting: waitingRows.length,
    oldestWaitingDays: oldest === null ? null : Math.max(0, Math.floor((now - oldest) / DAY)),
  };
}

function computeAppReady(
  raw: NonNullable<MetricsInput['timingEvents']>,
  rosterIds: Set<string>,
  now: Date,
): AppReadyMetrics {
  const since = now.getTime() - 7 * DAY;
  const all: number[] = [];
  const launch: number[] = [];
  const byStart = new Map<string, number[]>();
  for (const e of raw) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t) || t < since || t > now.getTime() || !rosterIds.has(e.memberId)) continue;
    if (!Number.isFinite(e.ms) || e.ms < 0) continue;
    all.push(e.ms);
    if (typeof e.launchMs === 'number' && Number.isFinite(e.launchMs)) launch.push(e.launchMs);
    const key = e.start ?? 'open';
    const list = byStart.get(key) ?? [];
    list.push(e.ms);
    byStart.set(key, list);
  }
  const asc = (xs: number[]) => [...xs].sort((a, b) => a - b);
  const sorted = asc(all);
  return {
    opens7d: all.length,
    medianMs: quantile(sorted, 0.5),
    slowMs: quantile(sorted, 0.9),
    medianLaunchMs: quantile(asc(launch), 0.5),
    byStart: Object.fromEntries([...byStart].map(([k, xs]) => [k, { opens: xs.length, medianMs: quantile(asc(xs), 0.5) }])),
  };
}

function computeClientErrors(
  raw: NonNullable<MetricsInput['errorEvents']>,
  rosterIds: Set<string>,
  now: Date,
): ClientErrorMetrics {
  const since = now.getTime() - 7 * DAY;
  const members = new Set<string>();
  const byTab: Record<string, number> = {};
  let last7d = 0;
  for (const e of raw) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t) || t < since || t > now.getTime() || !rosterIds.has(e.memberId)) continue;
    last7d += 1;
    members.add(e.memberId);
    const tab = e.tab ?? 'unknown';
    byTab[tab] = (byTab[tab] ?? 0) + 1;
  }
  return { last7d, members7d: members.size, byTab };
}

function computeUsage(
  raw: NonNullable<MetricsInput['usageEvents']>,
  rawMigrations: NonNullable<MetricsInput['migrations']>,
  rosterIds: Set<string>,
  now: number,
): UsageMetrics {
  const events = raw
    .map((e) => ({ ...e, t: ms(e.at) }))
    .filter((e): e is typeof e & { t: number } => e.t !== null && e.t <= now && now - e.t <= 28 * DAY && rosterIds.has(e.memberId));
  // All time, roster only; the mock store applies no WHERE, so the kind and
  // method are re-checked by the reader and the window and roster here.
  const migrations = rawMigrations
    .map((e) => ({ ...e, t: ms(e.at) }))
    .filter((e): e is typeof e & { t: number } => e.t !== null && e.t <= now && rosterIds.has(e.memberId));
  if (events.length === 0 && migrations.length === 0) {
    return {
      firstRecordedAt: null, weeklyActive: [null, null, null, null], activeSoFar: null, avgDailyActive: null,
      stickiness: null, opensPerActive7d: null, tabViews: null, signInMethods: null,
      movedToApp: null, movedToAppLastAt: null,
    };
  }
  const movedToApp = new Set(migrations.map((e) => e.memberId)).size;
  const movedToAppLastAt = migrations.length ? new Date(Math.max(...migrations.map((e) => e.t))).toISOString() : null;
  if (events.length === 0) {
    // A move is a sign-in, so this only happens when the last usage record
    // aged out of the window; the move count still stands on its own.
    return {
      firstRecordedAt: null, weeklyActive: [null, null, null, null], activeSoFar: null, avgDailyActive: null,
      stickiness: null, opensPerActive7d: null, tabViews: null, signInMethods: null,
      movedToApp, movedToAppLastAt,
    };
  }
  const first = Math.min(...events.map((e) => e.t));
  const opens = events.filter((e) => e.kind === 'app_open');
  const openersIn = (from: number, to: number) =>
    new Set(opens.filter((e) => e.t >= from && e.t < to).map((e) => e.memberId)).size;

  const weeklyActive = [3, 2, 1, 0].map((k) => {
    const from = now - 7 * (k + 1) * DAY;
    return from < first ? null : openersIn(from, now - 7 * k * DAY);
  });
  const activeSoFar = new Set(opens.map((e) => e.memberId)).size;

  // Only full days after the first record count, so a half day of records
  // does not halve the daily average.
  const fullDays = Math.min(28, Math.floor((now - first) / DAY));
  let avgDailyActive: number | null = null;
  if (fullDays >= 1) {
    let total = 0;
    for (let d = 0; d < fullDays; d++) total += openersIn(now - (d + 1) * DAY, now - d * DAY);
    avgDailyActive = total / fullDays;
  }
  const stickiness = fullDays >= 7 && avgDailyActive !== null ? ratio(avgDailyActive, activeSoFar) : null;

  const opens7 = opens.filter((e) => now - e.t <= 7 * DAY);
  const opensPerActive7d = ratio(opens7.length, new Set(opens7.map((e) => e.memberId)).size);

  const countBy = (kind: string, field: 'tab' | 'via') => {
    const out: Record<string, number> = {};
    for (const e of events) {
      const key = e[field];
      if (e.kind === kind && typeof key === 'string') out[key] = (out[key] ?? 0) + 1;
    }
    return Object.keys(out).length ? out : null;
  };

  return {
    firstRecordedAt: new Date(first).toISOString(),
    weeklyActive,
    activeSoFar,
    avgDailyActive,
    stickiness,
    opensPerActive7d,
    tabViews: countBy('tab_view', 'tab'),
    signInMethods: countBy('sign_in', 'via'),
    movedToApp,
    movedToAppLastAt,
  };
}
