/**
 * POST /api/stringing/jobs/[id]/accept — the player answers a proposed change.
 *
 * THE NARROWLY-SCOPED ROUTE THE BENCH PATCH ASKED FOR. Its sibling's docblock
 * has said since Stage 1: "A player has no write path to their own job at all
 * ... When the player side lands, accepting a quote gets its own narrowly-scoped
 * route rather than an extra field here." This is that route, and the scope is
 * the point — the only thing a player may do to their own job is answer a
 * question the stringer asked. They cannot set a price, move a status, or
 * propose anything themselves.
 *
 * AUTHORISATION IS THE PARTITION KEY. Identity comes from the `member_session`
 * cookie and never from the body — the same rule `requests/route.ts` states —
 * and the document is read at `item(id, caller.memberId)`. Because `/memberId`
 * IS the partition key, another member's job id simply misses: there is no
 * ownership comparison to get backwards, because there is no branch. The JS
 * re-check below is belt to that brace, since the mock store ignores partition
 * keys entirely and would otherwise hand back a row from anybody's partition.
 */
import { NextRequest, NextResponse } from 'next/server';
import { groupScope } from '@/lib/groupScope';
import { resolveGroupId } from '@/lib/groupContext';
import { verifyLiveMemberAuth } from '@/lib/auth';
import { isFlagOn } from '@/lib/flags';
import { getClientIp, checkRateLimit } from '@/lib/rateLimit';
import { toPlayerJob } from '../../route';
import { mirrorStringingChanged } from '@/lib/ledgerMirror';
import { withListPrice } from '@/lib/stringingListPrice';
import type { StringingJob } from '@/lib/types';

export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;
/** Its own bucket. Answering is rare and deliberate; it must not share a budget
 *  with the bench's own writes. */
const ANSWERS_PER_HOUR = 30;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  // Rule 4 — rate limit before auth.
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-accept:${ip}`, ANSWERS_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  const caller = await verifyLiveMemberAuth(req);
  if (!caller) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const decision = body && typeof body === 'object' ? body.decision : null;
  if (decision !== 'accept' && decision !== 'decline') {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  try {
    const scope = groupScope(resolveGroupId(req));
    // The caller's OWN partition. Not a filter — the address itself.
    const job = await scope.read<StringingJob>('stringingJobs', id, caller.memberId);
    if (!job || job.memberId !== caller.memberId || job.id !== id) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    const pending = job.pendingEdit;
    if (!pending) {
      // Nothing to answer. A 409 rather than a silent success, because the
      // likely cause is a stale sheet — the stringer withdrew the change, or
      // it was already answered on another device — and the client needs to
      // reload rather than believe it did something.
      return NextResponse.json({ error: 'no_pending_edit' }, { status: 409 });
    }

    const now = new Date().toISOString();
    const next: StringingJob = { ...job, updatedAt: now, pendingEdit: null };

    if (decision === 'accept') {
      if (pending.racketLabel !== undefined) next.racketLabel = pending.racketLabel;
      if (pending.stringLabel !== undefined) {
        next.stringLabel = pending.stringLabel;
        // The colour was picked for the OLD string; the new one may not come
        // in it. The stringer confirms it at hand-over, so none beats a stale one.
        delete next.stringColor;
      }
      if (pending.tensionMains !== undefined) next.tensionMains = pending.tensionMains;
      if (pending.tensionCrosses !== undefined) next.tensionCrosses = pending.tensionCrosses;
      if (pending.priceCents !== undefined && pending.priceCents !== job.priceCents) {
        // The PATCH refuses to re-price a PAID job (`job_paid`); a proposal
        // made before the payment must not slip the same change in by being
        // accepted after it (audit, 2026-11-05).
        if (job.paidAt) {
          /* Paid some other way meanwhile (the inbox, credit): the ask is
             over, so it is withdrawn here rather than left as a prompt that
             fails every time (code review, 2026-11-16). Best-effort: a write
             that loses its etag leaves it for the next look. */
          await scope.replace('stringingJobs', { ...job, pendingEdit: null, updatedAt: now }, caller.memberId);
          return NextResponse.json({ error: 'job_paid' }, { status: 409 });
        }
        next.priceCents = pending.priceCents;
        // An agreed price makes it a paid job, whatever it was marked before.
        if (typeof pending.priceCents === 'number' && pending.priceCents > 0) delete next.noCharge;
      }
      // The field that has existed since Stage 1 with nothing ever writing it.
      next.acceptedAt = now;
      next.pendingEditDeclinedAt = null;
    } else {
      // Declining changes NOTHING about the job — the old values stand. All it
      // records is that somebody was asked and said no, which is what stops the
      // bench reading "no answer yet" forever.
      next.pendingEditDeclinedAt = now;
    }

    // `replace`: a job the stringer deleted meanwhile must not be recreated by
    // the player's answer to a proposal that no longer exists.
    // The shelf's price beside the agreed one, when the price or the string moved.
    const pricedAnew = next.priceCents !== job.priceCents || next.stringLabel !== job.stringLabel;
    const toWrite = pricedAnew ? await withListPrice(scope.groupId, next) : next;
    const written = await scope.replace('stringingJobs', toWrite, caller.memberId);
    if (!written) {
      // Gone, or changed under this answer (the stringer edited the proposal
      // meanwhile): the player answers again against what it became.
      const still = await scope.read<StringingJob>('stringingJobs', id, caller.memberId);
      return still
        ? NextResponse.json({ error: 'changed_elsewhere' }, { status: 409 })
        : NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    // Through `toPlayerJob`, like every other player-facing response: the
    // strip cannot be forgotten at a call site.
    // The ledger mirror, as every other job write calls it: an accepted
    // re-price moves the charge (audit, 2026-11-05 — this route wrote the job
    // and left the ledger at the old price, so the reconcile flagged it).
    await mirrorStringingChanged(scope, job, next);
    return NextResponse.json({ job: toPlayerJob(next) });
  } catch (err) {
    console.error(`POST /api/stringing/jobs/${id}/accept failed:`, err);
    return NextResponse.json({ error: 'write_failed' }, { status: 503 });
  }
}
