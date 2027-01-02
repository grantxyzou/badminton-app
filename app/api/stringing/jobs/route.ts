/**
 * GET  /api/stringing/jobs — the bench (admin) or your own jobs (player).
 * POST /api/stringing/jobs — log a racket onto the bench. Admin only.
 *
 * ONE ROUTE, TWO AUDIENCES, AND THE STRIP IS THE POINT
 * ---------------------------------------------------
 * The bench sees `StringingJob`: everything, the bench status included. A
 * player sees `PlayerStringingJob`: their own job's quote and bill, no
 * stringer, and the player vocabulary. A stringer who is not an admin sees
 * `StringerJob`: the spec and none of the money. `toPlayerJob` and
 * `toStringerJob` are the only ways a job reaches a non-admin, so a strip
 * cannot be forgotten at a call site — the same shape the codebase uses for
 * `deleteToken` and `pinHash`.
 *
 * The player's price was a $4 band until 2026-10-28; it is exact now
 * (docs/plans/stringing-canvas-redesign.md). `priceCents` stays a
 * strip-canary for the STRINGER, and the raw field never leaves the server
 * for anyone else — a player gets `quote`, in dollars, for their own job.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { ensureContainer } from '@/lib/cosmos';
import { readMembership } from '@/lib/groups';
import { groupScope } from '@/lib/groupScope';
import { nextJobSequence } from '@/lib/stringingJobNo';
import { resolveGroupId } from '@/lib/groupContext';
import { stringingServiceOnFor } from '@/lib/stringingService';
import { canStringIn } from '@/lib/roster';
import { verifyLiveMemberAuth, isAdminAuthedWithMember } from '@/lib/auth';
import { lastStrungFromJobs } from '@/lib/restring';
import { isArchived, benchOrder } from '@/lib/stringingOrder';
import { isFlagOn } from '@/lib/flags';
import { getClientIp, checkRateLimit } from '@/lib/rateLimit';
import {
  isStringingStatus,
  isValidTension,
  playerStageFor,
  playerStageIndex,
  formatJobNo,
  WALK_UP_ID_PREFIX,
  WALK_UP_NAME_MAX,
  WALK_UP_CONTACT_MAX,
} from '@/lib/stringing';
import { isBillable } from '@/lib/stringingBilling';
import { isNoCharge, noChargeOf } from '@/lib/stringingCharge';
import { withListPrice } from '@/lib/stringingListPrice';
import { invoiceRefusal, invoiceView } from '@/lib/stringingInvoiceView';
import { emailWalkUp } from '@/lib/stringingWalkUpEmail';
import type { StringingJob, PlayerStringingJob, StringerJob, StringerPendingEdit } from '@/lib/types';
import { toPlayerPendingEdit } from '@/lib/stringingPendingEdit';

export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;
const READS_PER_HOUR = 120;
const WRITES_PER_HOUR = 60;
const MAX_LABEL = 80;
/** A colour's name, as the requests route allows it. */
const MAX_COLOUR = 64;
/** `readyBy` is a DATE. It shipped as free text, which could not be translated,
 *  could not be compared, and so made "overdue" impossible — see
 *  lib/stringingDue.ts. Validated here rather than only in the form, because
 *  the form is not the only thing that can POST. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDateOrNull(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !ISO_DATE.test(value.trim())) return undefined;
  const t = value.trim();
  return Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? undefined : t;
}

function ensureJobs(): Promise<void> {
  return ensureContainer('stringingJobs', '/memberId');
}

/**
 * Archived means "off the bench", and it is checked in TWO places on purpose.
 *
 * The SQL predicate keeps real Cosmos from shipping rows nobody will render.
 * The JS check is the one that actually works everywhere: the mock store does
 * not parse SQL at all — it applies one filter per PARAMETER NAME it
 * recognises and ignores the WHERE clause — so a parameterless predicate like
 * `NOT IS_DEFINED(c.archivedAt)` matches every row in the container under test
 * while looking correct in production. Belt and braces, and the braces are the
 * JS.
 */
// `isArchived` and `benchOrder` live in lib/stringingOrder.ts since the widget
// snapshot (lib/widget.ts) names the same racket this route leads with.
export { isArchived, benchOrder };

const LIVE_SQL = '(NOT IS_DEFINED(c.archivedAt) OR c.archivedAt = null)';
/**
 * `NOT IS_NULL(...)`, never `!= null`.
 *
 * Cosmos evaluates a comparison between two different JSON types to Undefined,
 * and a WHERE clause excludes Undefined rows — so `c.archivedAt != null` on a
 * String compares String-vs-Null, yields Undefined, and matches ZERO archived
 * jobs in production. It looked correct and passed every test, because the mock
 * store ignores the WHERE clause entirely and this predicate binds no parameter
 * for it to recognise. The JS re-check below cannot save it either: that guards
 * against too MANY rows coming back, not too few.
 *
 * `LIVE_SQL` above is fine for the same reason stated in reverse — its
 * `c.archivedAt = null` is a Null-vs-Null comparison on the only rows where it
 * is reached, which is well-defined.
 */
const ARCHIVED_SQL = '(IS_DEFINED(c.archivedAt) AND NOT IS_NULL(c.archivedAt))';

/**
 * Bench order: pinned first (most recently pinned wins), then newest.
 *
 * Sorted in JS, NOT with `ORDER BY c.prioritizedAt`. Cosmos omits documents
 * that lack the ordered field rather than sorting them last, so an ORDER BY
 * here would silently hide every job nobody had pinned — which is most of them,
 * and which would look like a data-loss bug rather than a sort bug. The route
 * already sorted in JS before this; this only adds a key.
 */

// `toPlayerPendingEdit` (the player's diff) lives in lib/stringingPendingEdit.ts,
// so the admin bench's card can say the same diff without importing a route.

/**
 * What a STRINGER sees of a job assigned to them.
 *
 * A third projection, and it exists because the two that came before answer
 * different questions. The bench view is "everything, you own this club"; the
 * player view is "your racket, and what it costs". A stringer needs the SPEC —
 * what to put on, at what tension, for whom — and none of the money. What the
 * club charges is not their business, and `priceCents` stays a strip-canary
 * for them exactly as it is for a player.
 *
 * Note what IS here that a player never gets: `status`, the bench vocabulary.
 * They are working the bench, so they get its words.
 */
/**
 * A WALK-UP's contact rides only when the caller asks (docs/plans/
 * stringing-walk-ups.md): the stringer the job is ASSIGNED to is the one who
 * tells them it is ready, so their own queue asks for it; the "Waiting for a
 * stringer" list every stringer in the club sees does not.
 */
export function toStringerJob(job: StringingJob, opts: { contact?: boolean } = {}): StringerJob {
  return {
    id: job.id,
    jobNo: job.jobNo,
    memberId: job.memberId,
    memberName: job.memberName,
    status: job.status,
    racketLabel: job.racketLabel,
    stringLabel: job.stringLabel,
    ...(job.stringColor ? { stringColor: job.stringColor } : {}),
    // So the stringer takes the player's string, not one from the reel.
    ...(job.ownString === true ? { ownString: true } : {}),
    tensionMains: job.tensionMains,
    tensionCrosses: job.tensionCrosses,
    method: job.method,
    readyBy: job.readyBy,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...stringerPendingEdit(job),
    ...(job.walkUp === true ? { walkUp: true } : {}),
    ...(job.walkUp === true && opts.contact && job.walkUpContact ? { walkUpContact: job.walkUpContact } : {}),
    // Their OWN queue only (`contact` is that list's opt-in): a finished or
    // invoiced job carries its invoice, the price with it, so the stringer can
    // check the figure before they send (docs/plans/stringing-invoice.md).
    ...(opts.contact && (job.invoice || invoiceRefusal(job) === null) ? { invoice: invoiceView(job) } : {}),
  };
}

/** The player's diff with the money taken OUT, here on the server: a stringer
 *  sees that a change is waiting and what it is, never what it costs. */
function stringerPendingEdit(job: StringingJob): { pendingEdit?: StringerPendingEdit } {
  const edit = toPlayerPendingEdit(job);
  if (!edit) return {};
  const { priceFrom: _pf, priceTo: _pt, reason, ...rest } = edit;
  // Only a price changing leaves the stringer nothing to read — and then the
  // reason goes too: a note written to explain a PRICE ("so it's a little
  // more") is the one place money could ride along in words.
  return Object.keys(rest).length > 1
    ? { pendingEdit: reason ? { ...rest, reason } : rest }
    : { pendingEdit: { proposedAt: rest.proposedAt } };
}

/** The ONLY way a job reaches a non-admin. See the file docblock. */
export function toPlayerJob(job: StringingJob): PlayerStringingJob {
  return {
    id: job.id,
    jobNo: job.jobNo,
    stage: playerStageFor(job.status),
    stageIndex: playerStageIndex(job.status),
    racketLabel: job.racketLabel,
    stringLabel: job.stringLabel,
    ...(job.stringColor ? { stringColor: job.stringColor } : {}),
    tensionMains: job.tensionMains,
    tensionCrosses: job.tensionCrosses,
    method: job.method,
    // The quote, exact (docs/plans/stringing-canvas-redesign.md). Null for an
    // unpriced job, which the card says as "Not priced yet", never as free.
    quote: typeof job.priceCents === 'number' ? job.priceCents / 100 : null,
    // No charge, as a decision (a free restring, or the stringer's own
    // racket): the card says "Free", not "Not priced yet".
    ...(noChargeOf(job) ? { free: true as const } : {}),
    /**
     * The EXACT amount, but only once the job is billable.
     *
     * Separate from the quote because they answer different questions: the
     * quote is what the stringer has written down, the bill is what is owed
     * now (finished, priced, unpaid) and is the figure the balance card adds.
     */
    amountDue: isBillable(job) ? Math.round(job.priceCents!) / 100 : null,
    readyBy: job.readyBy,
    paid: job.paidAt !== null,
    ...(job.invoice ? { invoice: { no: job.invoice.no, sentAt: job.invoice.sentAt } } : {}),
    pendingEdit: toPlayerPendingEdit(job),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function trimmed(value: unknown, max = MAX_LABEL): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

export async function GET(req: NextRequest) {
  // Flag read SERVER-side: the price a stringer charges is admin-only data, and
  // a client flag cannot protect a database.
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  // Rule 4 — rate limit before auth, so it cannot be bypassed.
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-read:${ip}`, READS_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  const admin = await isAdminAuthedWithMember(req);
  // LIVE: the stringer view hands back walk-ups' emails and phones, so a
  // cookie cut off by "Sign out everywhere" must stop here too, as it does
  // on every write (Claude Security F24, 2026-11-17).
  const caller = await verifyLiveMemberAuth(req);
  if (!admin.authed && !caller) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  try {
    await ensureJobs();
    // Every read below is the GROUP's bench: a stringer in two clubs sees two
    // benches, one per cookie claim, never a merge.
    const groupId = resolveGroupId(req);
    const scope = groupScope(groupId);

    /**
     * `?view=player` forces the PLAYER projection for anybody, including an
     * admin.
     *
     * Without it this route branched on the caller's role alone, so a stringer
     * looking at their OWN Home card received the bench view — every member's
     * jobs, shaped with `status` instead of `stage`. The card then crashed on a
     * missing translation key, which is the loud version of the bug; the quiet
     * version was an admin's Home card showing somebody else's racket.
     *
     * An admin is also a player. Which VIEW you want is a property of the
     * screen you are on, not of who you are, so the screen says.
     */
    const asPlayer = req.nextUrl.searchParams.get('view') === 'player';

    /**
     * `?view=stringer` — the jobs assigned to the caller, for the person doing
     * the work. Gated on `canString` AND on assignment, so it can only ever
     * return their own queue; a member without the flag gets an empty list
     * rather than an error, because "you are not a stringer" is not a secret
     * worth a distinct status but is also not something to explain here.
     * `canString` rides along (additive) so the Stringing tab can offer a
     * stringer their Bench even when nothing is assigned to them yet.
     */
    if (req.nextUrl.searchParams.get('view') === 'stringer') {
      const me = caller?.memberId ?? (admin.authed ? admin.memberId : null);
      if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

      // THIS club's answer (lib/roster.ts): a stringer for one club is not
      // one at another, so the same person asking under a different cookie
      // claim gets the empty list.
      const canString = await canStringIn(groupId, me).catch(() => false);
      if (!canString) return NextResponse.json({ jobs: [], view: 'stringer', canString: false });

      const [resources, open] = await Promise.all([
        scope.query<StringingJob>('stringingJobs', {
          where: `c.stringerId = @stringerId AND ${LIVE_SQL}`,
          params: [{ name: '@stringerId', value: me }],
        }),
        /* Requests nobody has taken (docs/plans/stringing-request-nudge.md):
           a stringer is nudged about these after 48 hours, so their card
           lists them with "Take it" — a push about a request they could not
           see would open an empty screen. Same money-free projection. */
        scope.query<StringingJob>('stringingJobs', {
          where: `c.status = @status AND (NOT IS_DEFINED(c.stringerId) OR IS_NULL(c.stringerId)) AND ${LIVE_SQL}`,
          params: [{ name: '@status', value: 'requested' }],
        }),
      ]);
      // Re-filtered: the mock recognises @stringerId but not the archive
      // predicate, and an archived job is off the bench for everyone.
      const jobs = resources
        .filter((j) => j.stringerId === me && !isArchived(j))
        .sort(benchOrder)
        .map((j) => toStringerJob(j, { contact: true }));
      // Oldest first: the one that has waited longest is the one to take.
      const unclaimed = open
        .filter((j) => j.status === 'requested' && !j.stringerId && !isArchived(j) && !j.cancelledAt)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((j) => toStringerJob(j));
      return NextResponse.json({ jobs, unclaimed, view: 'stringer', canString: true });
    }

    if (admin.authed && !asPlayer) {
      // The bench. `?mine=true` filters to the caller's own claimed jobs —
      // the design's Mine / All segment.
      const mine = req.nextUrl.searchParams.get('mine') === 'true';
      /**
       * `?archived=true` returns ONLY archived jobs — an inclusion, not a
       * merge, because the archive is its own screen. Admin-only, and safe to
       * gate on `admin.authed` alone: this whole branch is already behind it.
       *
       * It returns full `StringingJob` docs like the bench does, so the archive
       * row can flag "still owed" from `isBillable` without a second fetch.
       */
      const wantArchived = req.nextUrl.searchParams.get('archived') === 'true';
      const shelf = wantArchived ? ARCHIVED_SQL : LIVE_SQL;
      const resources = await scope.query<StringingJob>('stringingJobs', mine
        ? {
            where: `c.stringerId = @stringerId AND ${shelf}`,
            params: [{ name: '@stringerId', value: admin.memberId }],
          }
        : { where: shelf });
      const jobs = resources
        .filter((j) => isArchived(j) === wantArchived)
        .sort(benchOrder);
      return NextResponse.json({ jobs, view: 'bench' });
    }

    // Their own jobs, stripped. Single-partition — the reason `/memberId` is
    // the partition key.
    //
    // Identity from EITHER cookie: `/api/admin` does not mint a
    // `member_session`, so an admin asking for the player view has only the
    // admin cookie to identify them by. Falling back to it is what lets a
    // stringer see their own rackets on Home.
    const memberId = caller?.memberId ?? (admin.authed ? admin.memberId : null);
    if (!memberId) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
    // Every job of theirs, archived included — still one partition. The list
    // drops archived rows below; `lastStrungAt` keeps them, because archiving
    // takes a racket off the bench, it does not un-string it.
    const resources = (await scope.query<StringingJob>('stringingJobs', {
      where: 'c.memberId = @memberId',
      params: [{ name: '@memberId', value: memberId }],
      partitionKey: memberId,
    })).filter((j) => j.memberId === memberId);
    // A player never sees an archived job. Archiving is how a stringer says
    // "this is done with"; leaving it on someone's Home card afterwards would
    // make the two screens disagree about the same racket.
    const jobs = resources
      .filter((j) => !isArchived(j))
      .sort(benchOrder)
      .map(toPlayerJob);
    // A date and nothing else — no price, no stringer.
    return NextResponse.json({ jobs, view: 'player', lastStrungAt: lastStrungFromJobs(resources) });
  } catch (err) {
    // Never `catch { return [] }` — a load failure must not render as "no
    // jobs", which is the lying-empty-state rule this codebase already carries.
    console.error('GET /api/stringing/jobs failed:', err);
    return NextResponse.json({ error: 'read_failed' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-write:${ip}`, WRITES_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  // Rule 3 — auth before body parsing. Mutating, so the role is re-read.
  const admin = await isAdminAuthedWithMember(req);
  if (!admin.authed) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // A club with stringing switched off takes no new job, from the bench either
  // (docs/plans/stringing-add-on.md).
  if (!(await stringingServiceOnFor(resolveGroupId(req)))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  /**
   * A WALK-UP: someone not on the roster (docs/plans/stringing-walk-ups.md).
   * The partition key is minted HERE and any `memberId` in the body is
   * ignored — a client-chosen id could name a member (their balance) or a
   * ledger sentinel (`~club`). The name is what the stringer typed.
   */
  const walkUp = body.walkUp === true;
  const memberId = walkUp ? `${WALK_UP_ID_PREFIX}${randomBytes(8).toString('hex')}` : trimmed(body.memberId);
  const memberName = trimmed(body.memberName, walkUp ? WALK_UP_NAME_MAX : MAX_LABEL);
  const racketLabel = trimmed(body.racketLabel);
  const stringLabel = trimmed(body.stringLabel);
  if (!memberId || !memberName || !racketLabel || !stringLabel) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  // A member's job never carries a `~` id: that prefix is the ledger's
  // sentinels and the walk-ups', and with groups off nothing below checks the
  // id against a roster.
  if (!walkUp && memberId.startsWith('~')) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  // Optional; blank is absent, never ''. Too long is refused, not cut.
  let walkUpContact: string | undefined;
  if (walkUp && body.walkUpContact !== undefined && body.walkUpContact !== null) {
    if (typeof body.walkUpContact !== 'string' || body.walkUpContact.trim().length > WALK_UP_CONTACT_MAX) {
      return NextResponse.json({ error: 'invalid_contact' }, { status: 400 });
    }
    walkUpContact = body.walkUpContact.trim() || undefined;
  }
  if (!isValidTension(body.tensionMains) || !isValidTension(body.tensionCrosses)) {
    return NextResponse.json({ error: 'invalid_tension' }, { status: 400 });
  }
  const priceCents =
    body.priceCents === null || body.priceCents === undefined
      ? null
      : Number.isInteger(body.priceCents) && body.priceCents >= 0 && body.priceCents <= 100000
        ? (body.priceCents as number)
        : undefined;
  if (priceCents === undefined) {
    return NextResponse.json({ error: 'invalid_price' }, { status: 400 });
  }
  // The colour of the string (docs/plans/stringing-string-pickers.md), as the
  // player's request already carries it: the palette's English name, or
  // "<mains> / <crosses>" for two. Optional; too long is refused, not cut.
  let stringColor: string | undefined;
  if (body.stringColor !== undefined && body.stringColor !== null) {
    if (typeof body.stringColor !== 'string' || body.stringColor.trim().length > MAX_COLOUR) {
      return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
    }
    stringColor = body.stringColor.trim() || undefined;
  }
  // No charge, as a decision (docs/plans/stringing-job-kinds.md): it cannot
  // ride with a price.
  if (body.noCharge !== undefined && body.noCharge !== null && !isNoCharge(body.noCharge)) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const noCharge = isNoCharge(body.noCharge) ? body.noCharge : null;
  if (noCharge && priceCents !== null && priceCents > 0) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const readyBy = isoDateOrNull(body.readyBy);
  if (readyBy === undefined) {
    return NextResponse.json({ error: 'invalid_date' }, { status: 400 });
  }
  const status = body.status === undefined ? 'received' : body.status;
  if (!isStringingStatus(status)) {
    return NextResponse.json({ error: 'invalid_status' }, { status: 400 });
  }

  const now = new Date().toISOString();
  try {
    await ensureJobs();
    const scope = groupScope(resolveGroupId(req));

    // The job is billed to this person IN THIS CLUB, so they must be on its
    // roster (audit, 2026-11-05): any member id was accepted, and an admin of
    // one club could put a charge on someone who only plays in another.
    // A walk-up is on no roster by definition; the club it belongs to is the
    // scope's, stamped by `create` like any job.
    if (!walkUp && isFlagOn('NEXT_PUBLIC_FLAG_MULTI_GROUP') && (await readMembership(scope.groupId, memberId))?.status !== 'active') {
      return NextResponse.json({ error: 'not_on_roster' }, { status: 404 });
    }

    // Job NUMBER only — the id stays random. A sequential id would be
    // enumerable, and this number is printed on a tag anyone can read.
    // Per group: each club's tags count from J-0001.
    const sequence = await nextJobSequence(scope);

    const drafted: StringingJob = {
      id: `job-${randomBytes(8).toString('hex')}`,
      memberId,
      jobNo: formatJobNo(sequence),
      memberName,
      // Whoever logs it claims it by default; the design's Mine filter is only
      // useful if jobs land somewhere rather than in an unclaimed pile.
      stringerId: admin.memberId ?? null,
      stringerName: admin.name ?? null,
      status,
      racketLabel,
      stringLabel,
      // The player's own string (docs/plans/string-stock-audit-fixes.md):
      // `true` or absent, never `false`, so an older job and a new club-string
      // job read the same.
      ...(body.ownString === true ? { ownString: true } : {}),
      // The player's own string names no shelf colour.
      ...(stringColor && body.ownString !== true ? { stringColor } : {}),
      tensionMains: body.tensionMains,
      tensionCrosses: body.tensionCrosses,
      method: trimmed(body.method, 120) ?? 'Zach · 2 strings, 4 knots',
      priceCents: noCharge ? null : priceCents,
      ...(noCharge ? { noCharge } : {}),
      readyBy,
      acceptedAt: null,
      paidAt: null,
      sessionId: trimmed(body.sessionId, 60),
      createdAt: now,
      updatedAt: now,
      history: [{ status, at: now, by: admin.memberId ?? null }],
      ...(walkUp ? { walkUp: true } : {}),
      ...(walkUpContact ? { walkUpContact } : {}),
      // Owed once its invoice is sent, not at Ready (docs/plans/stringing-invoice.md).
      billOn: 'invoice',
    };
    // The shelf's price for this string today, beside the job's own.
    const job = await withListPrice(scope.groupId, drafted);

    const created = await scope.create('stringingJobs', job);

    /* A walk-up who gave an EMAIL gets the spec, once, now (docs/plans/
       stringing-walk-ups.md, 2026-11-12; Grant: "automatically email"). After
       the job's own write, and never able to fail it: `emailWalkUp` swallows
       every error and stamps the outcome on the job, which the answer carries
       so the job page can say "Sent". A phone number, or no contact, sends
       nothing and stamps nothing. */
    const spec = await emailWalkUp(scope, created, 'spec');
    const answer: StringingJob = spec ? { ...job, walkUpEmails: { spec } } : job;
    return NextResponse.json({ job: answer }, { status: 201 });
  } catch (err) {
    console.error('POST /api/stringing/jobs failed:', err);
    return NextResponse.json({ error: 'write_failed' }, { status: 503 });
  }
}
