/**
 * POST /api/stringing/requests — a player asks for a restring.
 *
 * SEPARATE FROM THE ADMIN POST, DELIBERATELY.
 *
 * `POST /api/stringing/jobs` takes `memberId` and `memberName` from the BODY,
 * because a stringer logging a walk-up is filing on someone else's behalf.
 * That is correct there and catastrophic here: a player who could name the
 * member would be able to file requests as anybody. So this route never reads
 * an identity from the body at all — it takes it from the `member_session`
 * cookie and nothing else. Two handlers with two rules beats one handler with
 * a branch, because the branch is where the body-trust leaks.
 *
 * What a player may set is the racket, the string (and its colour) and the
 * tension. What they may NOT set is the price (the stringer's, and never
 * theirs to propose), the status (always `requested` — they have not handed
 * anything over yet), the stringer, or the ready-by date. Those are claims about the bench.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { ensureContainer } from '@/lib/cosmos';
import { groupScope } from '@/lib/groupScope';
import { nextJobSequence } from '@/lib/stringingJobNo';
import { resolveGroupId } from '@/lib/groupContext';
import { requireGroupMember } from '@/lib/auth';
import { isFlagOn } from '@/lib/flags';
import { stringingServiceOnFor } from '@/lib/stringingService';
import { getClientIp, checkRateLimit } from '@/lib/rateLimit';
import { isValidTension, formatJobNo } from '@/lib/stringing';
import { readShopOpen } from '@/lib/stringingShop';
import { notifyStringersOfRequest } from '@/lib/stringingRequestNotify';
import { toPlayerJob, isArchived } from '../jobs/route';
import type { StringingJob } from '@/lib/types';

export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;
const REQUESTS_PER_HOUR = 10;
/**
 * How many unfinished requests one player may have at once.
 *
 * Not a rate limit — that is separate and IP-keyed. This bounds the SHELF: a
 * stringer with forty open requests from one member has a mess to sort out in
 * person, and the app should not have helped create it. Three is more rackets
 * than anybody hands over at one session.
 */
const MAX_OPEN_PER_MEMBER = 3;
const OPEN_STATUSES = ['requested', 'received', 'strung', 'ready'];

function ensureJobs(): Promise<void> {
  return ensureContainer('stringingJobs', '/memberId');
}

function label(value: unknown, max = 80): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

export async function POST(req: NextRequest) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  // Rule 4 — rate limit first, so it cannot be bypassed by an unauthorised
  // caller hammering the route.
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-request:${ip}`, REQUESTS_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  // Identity from the cookie. Never the body — see the file docblock. And the
  // membership re-read, so a removed member's cookie cannot file a request
  // that pushes every admin on the roster (security review, 2026-10-24).
  const caller = await requireGroupMember(req);
  if (!caller) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // The shop sign is enforced HERE, not only in the UI. The Home card decides
  // whether to show the button from the same value, but a client cannot be
  // trusted to have looked.
  const groupId = resolveGroupId(req);
  // The club's own switch (docs/plans/stringing-add-on.md): a club that runs
  // no stringing answers exactly as the deployment flag off does.
  if (!(await stringingServiceOnFor(groupId))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const open = await readShopOpen(groupId);
  if (open !== true) {
    // `null` (unknown) refuses too. A request accepted while we could not tell
    // whether anyone is stringing is a racket nobody is expecting.
    return NextResponse.json({ error: 'shop_closed' }, { status: 409 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const racketLabel = label(body.racketLabel);
  const stringLabel = label(body.stringLabel);
  if (!racketLabel || !stringLabel) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  if (!isValidTension(body.tensionMains) || !isValidTension(body.tensionCrosses)) {
    return NextResponse.json({ error: 'invalid_tension' }, { status: 400 });
  }
  // Optional, and never refused: a colour that is not a short string is
  // dropped rather than failing a restring over a detail the stringer
  // confirms at hand-over anyway. Kept apart from `stringLabel` so stock
  // still matches the job to its reel by label.
  // 64: a two-colour set of two of the club's own colours is "<30> / <30>".
  const stringColor = label(body.stringColor, 64);

  const now = new Date().toISOString();
  try {
    await ensureJobs();
    const scope = groupScope(groupId);

    // Single-partition read — the reason /memberId is the partition key.
    const existing = await scope.query<StringingJob>('stringingJobs', {
      where: 'c.memberId = @memberId',
      params: [{ name: '@memberId', value: caller.memberId }],
      partitionKey: caller.memberId,
    });
    // Archived jobs do not count. The cap bounds the SHELF, and an archived
    // job is off the shelf by definition — without this, archiving a job that
    // was abandoned mid-process (still `received`, racket long since collected)
    // would leave that member permanently at their limit with no way to see
    // why, because the job they are being blocked by is hidden from them.
    const openCount = existing.filter(
      (j) => OPEN_STATUSES.includes(j.status) && !isArchived(j),
    ).length;
    if (openCount >= MAX_OPEN_PER_MEMBER) {
      return NextResponse.json({ error: 'too_many_open' }, { status: 409 });
    }

    const sequence = await nextJobSequence(scope);

    const job: StringingJob = {
      id: `job-${randomBytes(8).toString('hex')}`,
      memberId: caller.memberId,
      jobNo: formatJobNo(sequence),
      memberName: caller.name,
      // Unclaimed: a request is not yet anybody's work. The stringer takes it
      // on the bench, which is also what moves it off `requested`.
      stringerId: null,
      stringerName: null,
      status: 'requested',
      racketLabel,
      stringLabel,
      // "I have my own": the stock counts no set for it
      // (docs/plans/string-stock-audit-fixes.md). A colour is the shelf's
      // business, so an own-string request keeps none.
      ...(stringColor && body.ownString !== true ? { stringColor } : {}),
      ...(body.ownString === true ? { ownString: true } : {}),
      tensionMains: body.tensionMains,
      tensionCrosses: body.tensionCrosses,
      method: 'Zach · 2 strings, 4 knots',
      // The player does not propose a price and is not quoted one yet.
      priceCents: null,
      readyBy: null,
      acceptedAt: null,
      paidAt: null,
      sessionId: null,
      createdAt: now,
      updatedAt: now,
      history: [{ status: 'requested', at: now, by: caller.memberId }],
      // Owed once its invoice is sent, not at Ready (docs/plans/stringing-invoice.md).
      billOn: 'invoice',
    };

    await scope.create('stringingJobs', job);
    /* Tell the people who string. Awaited, best-effort, never able to fail
       the request — the same posture as the player notices on the bench PATCH.
       Nothing told anyone a request existed before this (audit 2026-10-11). */
    await notifyStringersOfRequest(job, groupId);
    // The PLAYER view back, not the raw document. Symmetry with GET matters
    // here: a create that echoed the full job would hand back exactly the
    // fields the read is careful to strip.
    return NextResponse.json({ job: toPlayerJob(job) }, { status: 201 });
  } catch (err) {
    console.error('POST /api/stringing/requests failed:', err);
    return NextResponse.json({ error: 'write_failed' }, { status: 503 });
  }
}
