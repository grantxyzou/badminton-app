import { getContainer, ensureContainer } from './cosmos';
import { groupScope } from './groupScope';
import { rosterMembers } from './roster';
import { USAGE_KINDS, ERROR_KINDS, TIMING_KINDS } from './events';
import { computeClubMetrics, USAGE_RECORDED_FROM, SKILL_SINCE, type ClubMetrics, type LedgerCheckReport, type MetricsPlayer, type MetricsSession } from './metricsMath';
import { isUnclaimed } from './claimLinks';
import { readStringReports } from './stringStockReport';
import { lastReconcile } from './ledgerReconcile';
import { isFlagOn } from './flags';

/**
 * The ONE place club metrics are read (docs/plans/usage-metrics.md). The admin
 * Metrics route and the key-protected weekly report both call `clubMetrics`,
 * so the page and the report cannot disagree — the lesson `buildReceiptInput`
 * exists for.
 *
 * Throws on a failed read; callers answer 503 `read_failed`. A metric that
 * reads as zero because Cosmos was down is the lying empty state, and this is
 * the screen an admin makes decisions from.
 */

/** How far back the history reads go: a year of sessions and a month on top for the cohorts' first months. */
const HISTORY_DAYS = 400;
const DAY = 86_400_000;
/** The `via` the migration claim route signs in with (`lib/authMigration.ts`). */
const MIGRATE_VIA = 'migrate';
/** A move is one row per person per device; a club is under a hundred people. */
const MIGRATIONS_LIMIT = 1000;
/** The inbox rows read, newest first — the same bound as `inboxCount` in lib/paymentsInbox.ts. */
const INBOX_ROWS = 200;
/** The new members' journey rows: a handful of people, a few months of opens and tab views. */
const JOURNEY_ROWS = 5000;

export const SESSIONS_SHOWN = [8, 12, 26] as const;
export type SessionsShown = (typeof SESSIONS_SHOWN)[number];

export function parseSessionsShown(raw: string | null): SessionsShown {
  const n = Number(raw);
  return (SESSIONS_SHOWN as readonly number[]).includes(n) ? (n as SessionsShown) : 8;
}

export async function clubMetrics(groupId: string, sessionsShown: SessionsShown, now = new Date()): Promise<ClubMetrics> {
  const scope = groupScope(groupId);
  const sinceMs = now.getTime() - HISTORY_DAYS * DAY;
  const since28 = new Date(now.getTime() - 28 * DAY).toISOString();

  await Promise.all([
    ensureContainer('kudos', '/recipientMemberId'),
    ensureContainer('stringingJobs', '/memberId'),
    ensureContainer('pushSubscriptions', '/memberId'),
    ensureContainer('payments', '/id'),
    ensureContainer('playerGear', '/memberId'),
  ]);

  // Sessions are one doc a week, so the group's whole list is small. The
  // legacy `'current-session'` doc is a real past session for BPM.
  const sessionRows = await scope.query<{
    id?: unknown; datetime?: unknown; maxPlayers?: unknown; signupOpenedAt?: unknown; settled?: { at?: unknown } | null;
  }>('sessions', {
    select: 'c.id, c.datetime, c.maxPlayers, c.signupOpenedAt, c.settled',
    includeLegacy: true,
  });
  const sessions: MetricsSession[] = [];
  for (const s of sessionRows) {
    if (typeof s.id !== 'string' || typeof s.datetime !== 'string') continue;
    const t = Date.parse(s.datetime);
    if (!Number.isFinite(t) || t < sinceMs) continue;
    sessions.push({
      id: s.id,
      datetime: s.datetime,
      maxPlayers: typeof s.maxPlayers === 'number' ? s.maxPlayers : 0,
      signupOpenedAt: typeof s.signupOpenedAt === 'string' ? s.signupOpenedAt : undefined,
      settledAt: typeof s.settled?.at === 'string' ? s.settled.at : undefined,
    });
  }
  const sessionIds = new Set(sessions.map((s) => s.id));

  const playerRows = sessionIds.size === 0 ? [] : await scope.query<Record<string, unknown>>('players', {
    select:
      'c.sessionId, c.name, c.memberId, c.timestamp, c.waitlisted, c.removed, c.cancelledBySelf, c.paid, c.paidAt, c.writtenOff',
    where: 'ARRAY_CONTAINS(@sessionIds, c.sessionId)',
    params: [{ name: '@sessionIds', value: [...sessionIds] }],
  });
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const players: MetricsPlayer[] = [];
  for (const p of playerRows) {
    // Re-checked: the mock store does not apply the ARRAY_CONTAINS.
    if (typeof p.sessionId !== 'string' || !sessionIds.has(p.sessionId) || typeof p.name !== 'string') continue;
    players.push({
      sessionId: p.sessionId,
      name: p.name,
      memberId: str(p.memberId),
      timestamp: str(p.timestamp),
      waitlisted: p.waitlisted === true,
      removed: p.removed === true,
      cancelledBySelf: p.cancelledBySelf === true,
      paid: p.paid === true,
      paidAt: str(p.paidAt),
      writtenOff: p.writtenOff === true,
    });
  }

  const roster = (await rosterMembers(groupId)).map((e) => ({
    memberId: e.member.id,
    name: e.membership?.name ?? e.member.name,
    // A backfilled membership's date is the day the migration ran, not the
    // day the person joined; their account date is the better answer.
    joinedAt:
      e.membership && e.membership.joinedVia !== 'backfill' ? e.membership.joinedAt : e.member.createdAt,
    joinedVia: e.membership?.joinedVia,
    // A way back in, read off the account: the signed-out steps of joining
    // (the door's ask, "Keep your account") write no record of their own.
    claimed: !isUnclaimed(e.member),
  }));

  const kudosRows = await scope.query<{ raterMemberId?: unknown; createdAt?: unknown }>('kudos', {
    select: 'c.raterMemberId, c.createdAt',
    where: 'c.createdAt >= @since',
    params: [{ name: '@since', value: since28 }],
  });
  const jobRows = await scope.query<{
    memberId?: unknown; createdAt?: unknown; readyBy?: unknown; claimedAt?: unknown; history?: unknown;
  }>('stringingJobs', {
    select: 'c.memberId, c.createdAt, c.readyBy, c.claimedAt, c.history',
    where: 'c.createdAt >= @since',
    params: [{ name: '@since', value: since28 }],
  });
  // PERSON scoped: one doc per device, keyed by the person. Narrowed to the
  // roster inside the math, because a person can be in two clubs.
  // The usage records (docs/plans/usage-metrics.md). Bounded to 28 days and
  // three kinds; empty until usage tracking is switched on.
  await ensureContainer('events', '/memberId');
  const usageRows = await scope.query<{ memberId?: unknown; kind?: unknown; at?: unknown; tab?: unknown; via?: unknown }>('events', {
    select: 'c.memberId, c.kind, c.at, c.tab, c.via',
    where: 'c.at >= @since AND ARRAY_CONTAINS(@kinds, c.kind)',
    params: [
      { name: '@since', value: since28 },
      { name: '@kinds', value: [...USAGE_KINDS] },
    ],
  });
  const since7 = new Date(now.getTime() - 7 * DAY).toISOString();
  const errorRows = await scope.query<{ memberId?: unknown; kind?: unknown; at?: unknown; tab?: unknown }>('events', {
    select: 'c.memberId, c.kind, c.at, c.tab',
    where: 'c.at >= @since AND ARRAY_CONTAINS(@kinds, c.kind)',
    params: [
      { name: '@since', value: since7 },
      { name: '@kinds', value: [...ERROR_KINDS] },
    ],
  });
  const timingRows = await scope.query<{ memberId?: unknown; kind?: unknown; at?: unknown; ms?: unknown; launchMs?: unknown; start?: unknown }>('events', {
    select: 'c.memberId, c.kind, c.at, c.ms, c.launchMs, c.start',
    where: 'c.at >= @since AND ARRAY_CONTAINS(@kinds, c.kind)',
    params: [
      { name: '@since', value: since7 },
      { name: '@kinds', value: [...TIMING_KINDS] },
    ],
  });
  // The "Move to the app" sign-ins, all time (the container's TTL is the only
  // bound): one per person, so a 28-day window would lose them within a month
  // of the link going live. Cosmos filters by kind and method; the mock does
  // not, so both are re-checked here.
  const migrationRows = await scope.query<{ memberId?: unknown; kind?: unknown; via?: unknown; at?: unknown }>('events', {
    select: 'c.memberId, c.kind, c.via, c.at',
    where: 'c.kind = @kind AND c.via = @via',
    params: [
      { name: '@kind', value: 'sign_in' },
      { name: '@via', value: MIGRATE_VIA },
    ],
    limit: MIGRATIONS_LIMIT,
  });
  // The new members' path (docs/plans/new-member-path.md): the app opens and
  // tab views of the people who joined lately, since they joined — not the
  // 28-day window above. The cohort is decided again in the math; this only
  // narrows the read to the people who could be in it.
  const journeyFloor = Math.max(now.getTime() - 90 * DAY, Date.parse(USAGE_RECORDED_FROM));
  const newcomerIds = roster
    .filter((r) => (r.joinedAt ? Date.parse(r.joinedAt) : NaN) >= journeyFloor)
    .map((r) => r.memberId);
  const journeyRows = newcomerIds.length === 0 ? [] : await scope.query<{ memberId?: unknown; kind?: unknown; at?: unknown; tab?: unknown }>('events', {
    select: 'c.memberId, c.kind, c.at, c.tab',
    where: 'ARRAY_CONTAINS(@newcomerIds, c.memberId) AND ARRAY_CONTAINS(@kinds, c.kind) AND c.at >= @since',
    params: [
      { name: '@newcomerIds', value: newcomerIds },
      { name: '@kinds', value: ['app_open', 'tab_view'] },
      { name: '@since', value: new Date(journeyFloor).toISOString() },
    ],
    limit: JOURNEY_ROWS,
  });
  // The e-transfer inbox: the newest rows, the same bounded read the admin
  // card counts "Needs a look" from (`inboxCount`), so the two agree. Status
  // and dates only — no sender, amount or memo leaves this function.
  const paymentRows = await scope.query<{ status?: unknown; matchedBy?: unknown; receivedAt?: unknown }>('payments', {
    select: 'c.status, c.matchedBy, c.receivedAt',
    orderBy: 'c.receivedAt DESC',
    limit: INBOX_ROWS,
  });
  // Stats opens since Slice-0's clock, for `skill` (the skill plans' `reach`).
  // One kind, so the read stays small; re-checked in the math, since the mock
  // store applies no WHERE.
  const statsOpenRows = await scope.query<{ memberId?: unknown; name?: unknown; kind?: unknown; at?: unknown; source?: unknown }>('events', {
    select: 'c.memberId, c.name, c.kind, c.at, c.source',
    where: 'c.kind = @kind AND c.at >= @since',
    params: [
      { name: '@kind', value: 'stats_open' },
      { name: '@since', value: SKILL_SINCE },
    ],
  });
  // PERSON scoped, like push below: one doc per person's bag. Narrowed to the
  // roster inside the math (`countGearSavers`), the same count slice0 makes.
  const { resources: gearRows } = await getContainer('playerGear')
    .items.query<{ memberId?: unknown; name?: unknown; items?: unknown }>({ query: 'SELECT c.memberId, c.name, c.items FROM c' })
    .fetchAll();
  const { resources: pushRows } = await getContainer('pushSubscriptions')
    .items.query<{ memberId?: unknown }>({ query: 'SELECT c.memberId FROM c' })
    .fetchAll();

  // The string shelf and what the bench earned (docs/plans/string-usage-rate.md,
  // stringing-earnings.md), read once; both null for a club that does not string.
  const { stringShelf, stringEarnings } = await readStringReports(groupId, now);

  const metrics = computeClubMetrics({
    now,
    sessionsShown,
    sessions,
    players,
    roster,
    kudos: kudosRows.flatMap((r) =>
      typeof r.raterMemberId === 'string' && typeof r.createdAt === 'string'
        ? [{ raterMemberId: r.raterMemberId, createdAt: r.createdAt }]
        : [],
    ),
    stringingJobs: jobRows.flatMap((r) =>
      typeof r.memberId === 'string' && typeof r.createdAt === 'string'
        ? [{
            memberId: r.memberId,
            createdAt: r.createdAt,
            readyBy: typeof r.readyBy === 'string' ? r.readyBy : null,
            ...(typeof r.claimedAt === 'string' ? { claimedAt: r.claimedAt } : {}),
            history: Array.isArray(r.history)
              ? r.history.flatMap((h: { status?: unknown; at?: unknown; by?: unknown }) =>
                  typeof h?.status === 'string' && typeof h.at === 'string'
                    ? [{ status: h.status, at: h.at, by: typeof h.by === 'string' ? h.by : null }]
                    : [],
                )
              : [],
          }]
        : [],
    ),
    gear: gearRows,
    statsOpens: statsOpenRows,
    etransfers: paymentRows.flatMap((r) =>
      typeof r.status === 'string' && typeof r.receivedAt === 'string'
        ? [{ status: r.status, receivedAt: r.receivedAt, ...(typeof r.matchedBy === 'string' ? { matchedBy: r.matchedBy } : {}) }]
        : [],
    ),
    pushSubscriptions: pushRows.flatMap((r) => (typeof r.memberId === 'string' ? [{ memberId: r.memberId }] : [])),
    // Re-checked in the math (window, roster); the mock store applies no WHERE.
    usageEvents: usageRows.flatMap((r) =>
      typeof r.memberId === 'string' && typeof r.kind === 'string' && typeof r.at === 'string' &&
      (USAGE_KINDS as readonly string[]).includes(r.kind)
        ? [{
            memberId: r.memberId,
            kind: r.kind,
            at: r.at,
            ...(typeof r.tab === 'string' ? { tab: r.tab } : {}),
            ...(typeof r.via === 'string' ? { via: r.via } : {}),
          }]
        : [],
    ),
    errorEvents: errorRows.flatMap((r) =>
      typeof r.memberId === 'string' && typeof r.at === 'string' && (ERROR_KINDS as readonly string[]).includes(r.kind as string)
        ? [{ memberId: r.memberId, at: r.at, ...(typeof r.tab === 'string' ? { tab: r.tab } : {}) }]
        : [],
    ),
    timingEvents: timingRows.flatMap((r) =>
      typeof r.memberId === 'string' && typeof r.at === 'string' && typeof r.ms === 'number' && (TIMING_KINDS as readonly string[]).includes(r.kind as string)
        ? [{
            memberId: r.memberId,
            at: r.at,
            ms: r.ms,
            ...(typeof r.launchMs === 'number' ? { launchMs: r.launchMs } : {}),
            ...(typeof r.start === 'string' ? { start: r.start } : {}),
          }]
        : [],
    ),
    // Re-checked in the math too (cohort, join date): the mock applies no WHERE.
    journeyEvents: journeyRows.flatMap((r) =>
      typeof r.memberId === 'string' && newcomerIds.includes(r.memberId) && typeof r.kind === 'string' && typeof r.at === 'string' &&
      (r.kind === 'app_open' || r.kind === 'tab_view')
        ? [{ memberId: r.memberId, kind: r.kind, at: r.at, ...(typeof r.tab === 'string' ? { tab: r.tab } : {}) }]
        : [],
    ),
    migrations: migrationRows.flatMap((r) =>
      typeof r.memberId === 'string' && typeof r.at === 'string' && r.kind === 'sign_in' && r.via === MIGRATE_VIA
        ? [{ memberId: r.memberId, at: r.at }]
        : [],
    ),
  });
  // The last Ledger check, as counts only (no ids, no cents): the daily
  // health check reads it through the reports key. `null` with the mirror
  // off, as in the payments inbox: a stored check would only age, and read
  // as a stale one.
  const reconcile = isFlagOn('NEXT_PUBLIC_FLAG_LEDGER_MIRROR') ? await lastReconcile(groupId) : null;
  let ledgerCheck: LedgerCheckReport | null = null;
  if (reconcile) {
    // A null-prototype tally: the codes are the server's own, but a map
    // keyed by text never inherits from Object.prototype here.
    const byCode: Record<string, number> = Object.create(null);
    for (const m of reconcile.mismatches) byCode[m.code] = (byCode[m.code] ?? 0) + 1;
    ledgerCheck = {
      at: reconcile.at,
      checked: reconcile.checked,
      mismatches: reconcile.mismatches.length,
      byCode,
      unlisted: reconcile.unlisted,
      truncated: reconcile.truncated,
    };
  }
  return { ...metrics, stringShelf, stringEarnings, ledgerCheck };
}
