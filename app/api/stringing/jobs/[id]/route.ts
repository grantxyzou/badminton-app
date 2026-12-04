/**
 * PATCH /api/stringing/jobs/[id] — move a job along the bench. Admin only.
 *
 * Every field here is stringer-owned. A player has no write path to their own
 * job at all in Stage 1, deliberately: the states this route sets are claims
 * about the physical world ("I have the racket", "it is strung", "you paid
 * me") and only the person holding the racket can make them. When the player
 * side lands, accepting a quote gets its own narrowly-scoped route rather than
 * an extra field here.
 *
 * Corrections are first-class. `canTransition` permits any status to any
 * status — see lib/stringing.ts for why — so what protects the record is the
 * append-only `history`, not a refusal.
 */
import { NextRequest, NextResponse } from 'next/server';
import { notifyPlayerOfStage, notifyPlayerOfPendingEdit } from '@/lib/stringingNotifyDispatch';

import { groupScope } from '@/lib/groupScope';
import { resolveGroupId } from '@/lib/groupContext';
import { canStringIn, stringerIn } from '@/lib/roster';
import { isAdminAuthedWithMember, verifyLiveMemberAuth } from '@/lib/auth';
import { isFlagOn } from '@/lib/flags';
import { getClientIp, checkRateLimit } from '@/lib/rateLimit';
import { isStringingStatus, isValidTension, canTransition, STRINGING_FLOW, PROPOSAL_REASON_MAX, isWalkUpJob, walkUpEmailOf, walkUpEmailInFlight, walkUpJobClosed } from '@/lib/stringing';
import { emailWalkUp } from '@/lib/stringingWalkUpEmail';
import { notifyStringerOfAssignment } from '@/lib/stringingRequestNotify';
import { isArchived } from '@/lib/stringingOrder';
import { mirrorStringingChanged, mirrorStringingDeleted } from '@/lib/ledgerMirror';
import { hasPrice, isNoCharge, noChargeOf } from '@/lib/stringingCharge';
import { withListPrice } from '@/lib/stringingListPrice';
import { leavesAUse, recordStringUse } from '@/lib/stringStock';
import { forgetShelfExtras } from '@/lib/stringShelfRead';
import type { StringingJob, PendingEdit, WalkUpEmailStamp } from '@/lib/types';
import { toStringerJob } from '../route';
import { fileCreditReview } from '@/lib/creditReview';

export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;
const WRITES_PER_HOUR = 120;
/* Its own, much smaller bucket. Deleting is not something anyone does in bulk,
   and a budget shared with PATCH would let ordinary bench work exhaust it. */
const DELETES_PER_HOUR = 20;

/**
 * Validate a proposed change into a `PendingEdit`, keeping only fields that
 * actually DIFFER from the job as it stands.
 *
 * Dropping no-op fields is what keeps the player's prompt honest: a diff
 * listing "BG65 → BG65" alongside a real price change reads as three changes
 * and teaches people to skim. If nothing differs there is nothing to ask.
 */
function parseProposal(
  raw: unknown,
  job: StringingJob,
  now: string,
  by: string | null,
): { value: PendingEdit } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'invalid_request' };
  const b = raw as Record<string, unknown>;
  const out: PendingEdit = { proposedAt: now, proposedBy: by };

  for (const key of ['racketLabel', 'stringLabel'] as const) {
    if (b[key] === undefined) continue;
    const v = typeof b[key] === 'string' ? (b[key] as string).trim() : '';
    if (!v || v.length > 80) return { error: 'invalid_request' };
    if (v !== job[key]) out[key] = v;
  }

  if (b.tensionMains !== undefined || b.tensionCrosses !== undefined) {
    const mains = (b.tensionMains ?? job.tensionMains) as number;
    const crosses = (b.tensionCrosses ?? job.tensionCrosses) as number;
    if (!isValidTension(mains) || !isValidTension(crosses)) {
      return { error: 'invalid_tension' };
    }
    if (mains !== job.tensionMains) out.tensionMains = mains;
    if (crosses !== job.tensionCrosses) out.tensionCrosses = crosses;
  }

  if (b.priceCents !== undefined) {
    const p = b.priceCents;
    const ok = p === null || (Number.isInteger(p) && (p as number) >= 0 && (p as number) <= 100000);
    if (!ok) return { error: 'invalid_price' };
    if (p !== job.priceCents) out.priceCents = p as number | null;
  }

  // A reason EXPLAINS a change; it is not one. So it is read after the diff is
  // known, and does not count toward `changed` below — "why" with no "what"
  // would ask the player to agree to nothing.
  const changed = Object.keys(out).some((k) => k !== 'proposedAt' && k !== 'proposedBy');
  if (!changed) return { error: 'no_change' };

  if (b.reason !== undefined && b.reason !== null) {
    if (typeof b.reason !== 'string') return { error: 'invalid_request' };
    const why = b.reason.trim();
    if (why.length > PROPOSAL_REASON_MAX) return { error: 'invalid_reason' };
    // Blank is "no reason given", stored as absent rather than as ''.
    if (why) out.reason = why;
  }
  return { value: out };
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-patch:${ip}`, WRITES_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const admin = await isAdminAuthedWithMember(req);
  /**
   * A STRINGER MAY MOVE THEIR OWN JOB ALONG, or take an unclaimed request
   * for themselves (below), and nothing else.
   *
   * The person doing the work is the one who knows it is strung, and making
   * them message an admin to record that is the same support-burden shape the
   * access-request flow was built to remove. But `canString` is deliberately
   * not admin, so the write it buys is exactly one field — see the gate below,
   * which refuses every other key outright.
   *
   * Null for an admin: this only resolves for a non-admin caller, so admin
   * permissions are untouched.
   */
  const stringer = admin.authed ? null : await verifyLiveMemberAuth(req);
  if (!admin.authed && !stringer) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  /* Who is doing this, for the audit trail. The guard above no longer narrows
     `admin` to the authed variant on its own — two callers can reach here — so
     the actor is resolved once rather than re-narrowed at each use. */
  const actorId = admin.authed ? admin.memberId : (stringer?.memberId ?? null);

  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  // The partition key VALUE, not the doc id — the mock store ignores partition
  // keys, so getting this wrong only breaks in production.
  const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
  if (!memberId) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  try {
    const groupId = resolveGroupId(req);
    const scope = groupScope(groupId);
    const job = await scope.read<StringingJob>('stringingJobs', id, memberId);
    if (!job) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    /**
     * The stringer's write, narrowed at the point of use.
     *
     * Two conditions, both required: the job must be ASSIGNED to them (a
     * stringer is not an admin over the whole bench), and `status` must be the
     * only field they send. Price, paid, assignment and proposals are admin
     * fields, and a caller sending one is refused outright rather than having
     * it quietly dropped — a write that silently does less than it says is
     * worse than one that fails.
     */
    /* TAKING an unclaimed request is a stringer's too (docs/plans/stringing-
       request-nudge.md, Grant 2026-11-12): they are nudged about requests
       nobody has taken, so they may take one — for THEMSELVES, on a job still
       at `requested` with nobody on it, and with nothing else in the body.
       Two stringers tapping at once: the second write fails its etag below
       and answers 409 `changed_elsewhere`. Assigning to someone else stays
       an admin's. */
    let stringerClaim: { id: string; name: string } | null = null;
    if (stringer) {
      // Per club (lib/roster.ts): the switch is THIS club's grant.
      const canStringMember = await canStringIn(groupId, stringer.memberId).catch(() => false);
      if (!canStringMember) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      }
      if (body.claim === true) {
        if (Object.keys(body).some((k) => k !== 'memberId' && k !== 'claim')) {
          return NextResponse.json({ error: 'forbidden_field' }, { status: 403 });
        }
        if (job.stringerId || job.status !== 'requested' || isArchived(job) || job.cancelledAt) {
          // Taken, moved on or withdrawn since their card loaded.
          return NextResponse.json({ error: 'already_taken' }, { status: 409 });
        }
        stringerClaim = await stringerIn(groupId, stringer.memberId).catch(() => null);
        if (!stringerClaim) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      } else {
        if (job.stringerId !== stringer.memberId) {
          return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
        }
        const allowed = new Set(['memberId', 'status']);
        if (Object.keys(body).some((k) => !allowed.has(k))) {
          return NextResponse.json({ error: 'forbidden_field' }, { status: 403 });
        }
      }
    }

    /* "SEND AGAIN" for a walk-up's spec email (2026-11-12). Admin only — a
       stringer's body allows `status` alone and was refused above — and only
       when the spec email is FAILED or MISSING: one that went is never sent
       twice. The tap claims the send first, under the job's etag, as
       `{ sending: true }` — NOT a bare `ok: false`, which reads exactly like a
       failure, so a second tap that read the job after the claim landed would
       claim again and send a second email. While the claim is recent
       (`walkUpEmailInFlight`) every other tap answers 409 `sending`. A job
       that is over (withdrawn, collected, archived) gets nothing more. Each
       409 carries the job as it now stands, so the page can show "Sent" or
       "Sending…" instead of a failure. Nothing else may ride in the body. */
    if (body.resendSpecEmail !== undefined) {
      if (!admin.authed) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      if (body.resendSpecEmail !== true || Object.keys(body).some((k) => k !== 'memberId' && k !== 'resendSpecEmail')) {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (!walkUpEmailOf(job)) return NextResponse.json({ error: 'no_email' }, { status: 409 });
      if (walkUpJobClosed(job)) return NextResponse.json({ error: 'job_closed', job }, { status: 409 });
      if (job.walkUpEmails?.spec?.ok === true) return NextResponse.json({ error: 'already_sent', job }, { status: 409 });
      if (walkUpEmailInFlight(job.walkUpEmails?.spec)) return NextResponse.json({ error: 'sending', job }, { status: 409 });
      const claimed = await scope.replace<StringingJob>(
        'stringingJobs',
        { ...job, walkUpEmails: { ...job.walkUpEmails, spec: { at: new Date().toISOString(), ok: false, sending: true } } },
        memberId,
      );
      if (!claimed) {
        const current = await scope.read<StringingJob>('stringingJobs', id, memberId);
        return NextResponse.json({ error: 'changed_elsewhere', ...(current ? { job: current } : {}) }, { status: 409 });
      }
      const spec = await emailWalkUp(scope, claimed, 'spec');
      return NextResponse.json({ job: { ...job, walkUpEmails: { ...job.walkUpEmails, ...(spec ? { spec } : {}) } } });
    }

    const now = new Date().toISOString();
    const next: StringingJob = { ...job, updatedAt: now };
    /* A WALK-UP has no app, so nobody can confirm a change in it
       (docs/plans/stringing-walk-ups.md): the stringer agrees it at the
       counter, and a change applies at once. A proposal would sit forever
       under "Waiting on {name}". */
    const walkUp = isWalkUpJob(job);

    if (body.status !== undefined) {
      if (!isStringingStatus(body.status) || !canTransition(job.status, body.status)) {
        return NextResponse.json({ error: 'invalid_status' }, { status: 400 });
      }
      // Only append when it actually moved. Re-tapping the current step is a
      // no-op, not an audit entry — otherwise the history fills with noise and
      // stops being readable as the record of what happened.
      if (body.status !== job.status) {
        next.status = body.status;
        next.history = [...job.history, { status: body.status, at: now, by: actorId }];
      }
    }

    /* NO CHARGE, as a decision (docs/plans/stringing-job-kinds.md): a restring
       given away (`'free'`) or the stringer's own racket (`'mine'`); `null`
       takes the mark off. Admin only: a stringer's body allows `status` alone
       and was refused above. It takes the price with it, so it follows the
       price's own rule for money already received: a PAID job is not made
       free underneath its payment (un-pay it first). Nobody is asked, as they
       are for a new price: owing nothing is never a surprise worth a prompt. */
    if (body.noCharge !== undefined) {
      if (body.noCharge !== null && !isNoCharge(body.noCharge)) {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (body.noCharge !== null) {
        if (typeof body.priceCents === 'number' && body.priceCents > 0) {
          return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
        }
        // Money received is the price's own rule. A job ticked paid with NO
        // price holds no payment (there was nothing to pay): it can be marked,
        // and the tick goes with it, since a free job is not a paid one.
        if (job.paidAt && hasPrice(job) && body.paid !== false) {
          return NextResponse.json({ error: 'job_paid' }, { status: 409 });
        }
        if (job.paidAt && !hasPrice(job) && body.paid === undefined) {
          next.paidAt = null;
          next.paidVia = undefined;
          next.paymentId = undefined;
        }
        next.noCharge = body.noCharge;
        next.priceCents = null;
        // A proposed new price is over with the price itself.
        if (next.pendingEdit?.priceCents !== undefined) next.pendingEdit = null;
      } else {
        delete next.noCharge;
      }
    }

    if (body.priceCents !== undefined && !(isNoCharge(body.noCharge))) {
      const p = body.priceCents;
      const valid = p === null || (Number.isInteger(p) && p >= 0 && p <= 100000);
      if (!valid) return NextResponse.json({ error: 'invalid_price' }, { status: 400 });
      /**
       * Changing a price the player has ALREADY been told needs their answer,
       * so it goes through `propose` instead — 409 here, with `force` as the
       * escape hatch for a genuine typo. Setting the FIRST price is a direct
       * write: there is nobody to confirm with yet.
       *
       * Gated on an actual CHANGE, not on the key being present. This route has
       * already been bitten by over-eager validation — the "does not invalidate
       * a legacy row on an unrelated PATCH" test exists because of it — and
       * `StringingJobDetail` spreads its whole body, so a status tap must not
       * trip a price guard.
       *
       * Same guard-then-escape shape as settle's "unsettle first": money that
       * somebody has been quoted does not change quietly.
       *
       * `force` IS reachable now: the detail screen's ellipsis beside "Send to
       * {name}" opens a two-tap "Change without asking". It is the exception
       * and is shaped like one — a ghost button, a confirm that names the new
       * price, and copy saying the player is neither asked nor told. Asking
       * keeps the filled button.
       */
      /**
       * A PAID BILL CANNOT BE RE-PRICED, `force` or not.
       *
       * Money received is money received. The ledger's payment entry is
       * `payment:<job>:<ms(paidAt)>` at the price paid, and its id is derived,
       * so re-pricing the job underneath it leaves that entry standing at the
       * old amount beside a new charge: the owed account for the job nets to
       * new − old while the row says paid, and the daily reconcile reports it
       * forever (the backfill computes the same ids, so nothing repairs it).
       * The path to a correction is unpaid → re-price → paid: the void, the
       * new charge and a new payment under a new `paidAt` then all follow from
       * the transitions. `paid: false` in the SAME body counts — the mirror
       * reads prev against next and sees both moves at once.
       */
      // "Paid" here is money received AT A PRICE. A job ticked paid before it
      // had one holds no payment in the ledger, so its first price is not a
      // re-price (docs/plans/stringing-job-kinds.md: the sort list's "Paid").
      if (job.paidAt && hasPrice(job) && p !== job.priceCents && body.paid !== false) {
        return NextResponse.json({ error: 'job_paid' }, { status: 409 });
      }
      // The player was told something: a price, $0, or "Free". A new figure
      // needs their answer, UNLESS the same move marks it paid: then nobody is
      // left owing it, and there is nothing to agree to.
      const told = job.priceCents !== null || noChargeOf(job) !== null;
      if (told && p !== job.priceCents && body.force !== true && !walkUp && body.paid !== true) {
        return NextResponse.json({ error: 'confirm_required' }, { status: 409 });
      }
      next.priceCents = p;
      // A price makes it a paid job, whatever it was marked before.
      if (typeof p === 'number' && p > 0) delete next.noCharge;
      /**
       * A forced write INVALIDATES any outstanding proposal.
       *
       * Otherwise the two price mechanisms drift apart and the older one wins:
       * propose $34, then force $35, and the player is shown "$35 → $34" — a
       * diff that reads as coherent while describing a price the admin has
       * already moved past. Accepting it would then silently revert the $35
       * with no signal to anybody.
       *
       * Not reachable from the UI today (nothing sends `force`), but the route
       * accepts it, and a feature whose entire point is that a price cannot
       * change without agreement should not leave a live proposal pointing at
       * a number that no longer exists.
       */
      if (p !== job.priceCents) {
        next.pendingEdit = null;
      }
    }

    if (body.propose !== undefined) {
      const proposal = parseProposal(body.propose, job, now, actorId);
      if ('error' in proposal) {
        return NextResponse.json({ error: proposal.error }, { status: 400 });
      }
      // The same rule as the direct write above: asking the player to agree
      // to a new price on a bill they have already paid is still re-pricing a
      // paid bill. `parseProposal` keeps only fields that differ, so a
      // `priceCents` here IS a change.
      if (job.paidAt && proposal.value.priceCents !== undefined && body.paid !== false) {
        return NextResponse.json({ error: 'job_paid' }, { status: 409 });
      }
      if (walkUp) {
        // Applied, not held: the same validated diff (only fields that
        // differ), written straight onto the job. No `pendingEdit`, so no
        // push below, and the ledger mirror sees an ordinary price change.
        const { proposedAt: _at, proposedBy: _by, reason: _why, ...change } = proposal.value;
        Object.assign(next, change);
        next.pendingEdit = null;
      } else {
        next.pendingEdit = proposal.value;
        // A fresh ask clears the last refusal: the bench should say "waiting on
        // Lin", not go on reporting a no she has already been asked past.
        next.pendingEditDeclinedAt = null;
      }
    }

    if (body.tensionMains !== undefined || body.tensionCrosses !== undefined) {
      const mains = body.tensionMains ?? job.tensionMains;
      const crosses = body.tensionCrosses ?? job.tensionCrosses;
      if (!isValidTension(mains) || !isValidTension(crosses)) {
        return NextResponse.json({ error: 'invalid_tension' }, { status: 400 });
      }
      next.tensionMains = mains;
      next.tensionCrosses = crosses;
    }

    /* The player's OWN string, or the club's (docs/plans/string-stock-audit-
       fixes.md). Admin only: a stringer's body allows `status` alone and was
       refused above. A correction, not a price — it moves the shelf's count,
       never anyone's bill, so nobody is asked. Stored as `true` or absent. */
    if (body.ownString !== undefined) {
      if (typeof body.ownString !== 'boolean') {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (body.ownString) next.ownString = true;
      else delete next.ownString;
    }

    /* The colour of the string that went in (docs/plans/stringing-string-pickers.md).
       Admin only, like `ownString`: a correction to the spec, which moves the
       shelf's per-colour count and nobody's bill. A string or `null`. */
    if (body.stringColor !== undefined) {
      if (body.stringColor !== null && (typeof body.stringColor !== 'string' || body.stringColor.trim().length > 64)) {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      const colour = typeof body.stringColor === 'string' ? body.stringColor.trim() : '';
      if (colour) next.stringColor = colour;
      else delete next.stringColor;
    }

    if (body.paid !== undefined) {
      // A credit payment is un-ticked through a review (docs/plans/money-audit.md,
      // gap 6): the job stays paid; `review: true` files it under Needs a look.
      if (body.paid === false && job.paidAt && job.paidVia === 'credit') {
        if (body.review !== true) return NextResponse.json({ error: 'paid_with_credit' }, { status: 409 });
        const filed = await fileCreditReview(scope, {
          kind: 'stringing', ref: job.id, pk: job.memberId, memberId: job.memberId,
          amountCents: Math.round(job.priceCents ?? 0), paidAt: job.paidAt, memberName: job.memberName,
        });
        return NextResponse.json({ review: filed.id, job }, { status: 202 });
      }
      // Boolean in, timestamp out: "when" is worth keeping and "whether" is
      // recoverable from it, never the other way round.
      next.paidAt = body.paid === true ? (job.paidAt ?? now) : null;
      // HOW, beside when (docs/plans/money-audit.md, transparency item 1): a
      // tick here is the stringer's own hand; an un-tick forgets the method
      // and the payment link with it, as the session row's does.
      if (body.paid === true) {
        if (!job.paidAt) next.paidVia = 'manual';
      } else {
        next.paidVia = undefined;
        next.paymentId = undefined;
      }
      /* PAYING WITHDRAWS A PROPOSED NEW PRICE (code review, 2026-11-16). A paid
         bill is never re-priced, so `accept` refuses it (`job_paid`), and the
         player was left with a prompt they could only fail at while the bench
         read "Waiting on {name}". The ask is over: it goes, like archiving. */
      const pricePending = next.pendingEdit?.priceCents !== undefined && next.pendingEdit.priceCents !== next.priceCents;
      if (next.paidAt && !job.paidAt && pricePending) next.pendingEdit = null;
    }

    if (body.claim === true && admin.authed) {
      next.stringerId = admin.memberId;
      next.stringerName = admin.name;
    }
    if (stringerClaim) {
      // The name this club knows them by, like an admin's assignment.
      next.stringerId = stringerClaim.id;
      next.stringerName = stringerClaim.name;
    }

    /**
     * Assign to SOMEBODY ELSE. `claim` above only ever assigns to the caller,
     * which is exactly why the bench conflated "who strings this" with "which
     * admin tapped the button". `null` unassigns.
     *
     * The name is denormalised beside the id like every other name on this
     * doc: the bench renders without a lookup per row, and a job stays a
     * record of who actually strung it even if that person later leaves.
     */
    if (body.stringerId !== undefined) {
      if (body.stringerId === null) {
        next.stringerId = null;
        next.stringerName = null;
      } else if (typeof body.stringerId === 'string') {
        // Re-checked here rather than trusted from the picker: the list
        // endpoint is a convenience, this is the gate. A stringer of THIS
        // club, under the name this club knows them by.
        const assignee = await stringerIn(groupId, body.stringerId).catch(() => null);
        if (!assignee) {
          return NextResponse.json({ error: 'not_a_stringer' }, { status: 400 });
        }
        next.stringerId = assignee.id;
        next.stringerName = assignee.name;
      } else {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
    }

    // The first time anybody takes the job, by claiming it or being assigned
    // it: when a request was ANSWERED, which the club report reads
    // (`stringingRequests` in lib/metricsMath.ts). Kept on a reassign or an
    // unassign, so it stays "first taken", never "last touched". Additive.
    if (!job.claimedAt && !job.stringerId && next.stringerId) next.claimedAt = now;

    if (body.archived !== undefined) {
      // Boolean in, timestamp out — same shape as `paid` above, and the
      // re-archive of an already-archived job keeps the original stamp so
      // "when did this leave the bench" survives a stray double-tap.
      next.archivedAt = body.archived === true ? (job.archivedAt ?? now) : null;

      /**
       * ARCHIVING WITHDRAWS AN UNANSWERED PROPOSAL.
       *
       * Without this the two features combine into a dead state: a player
       * never sees an archived job, so archiving one with a question
       * outstanding removes the only way to answer it — while the bench goes
       * on displaying "Waiting on Lin to confirm", which is then simply false.
       * Nobody would guess that un-archiving is the way out.
       *
       * Withdrawing is the honest reading of the gesture. Archiving a job says
       * "I am done with this"; you cannot be done with it and still be waiting
       * on somebody. Re-proposing after un-archiving costs one tap, and no
       * price moves in the meantime — a withdrawn proposal was never applied.
       */
      if (body.archived === true) {
        next.pendingEdit = null;
      }
    }

    if (body.prioritized !== undefined) {
      next.prioritizedAt = body.prioritized === true ? (job.prioritizedAt ?? now) : null;
    }

    if (body.readyBy !== undefined) {
      // Same rule as POST: a date or nothing. Legacy rows holding free text are
      // read back unchanged — this only governs what may be WRITTEN, so
      // existing jobs are not invalidated by the tightening.
      const r = body.readyBy;
      if (r === null || r === '') {
        next.readyBy = null;
      } else if (typeof r === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.trim())) {
        next.readyBy = r.trim();
      } else {
        return NextResponse.json({ error: 'invalid_date' }, { status: 400 });
      }
    }

    /* A walk-up with an EMAIL hears that it is READY, once (2026-11-12; Grant:
       "yes" to a second email): on the first FORWARD move to ready — an undo
       to `strung` and back is not news twice — and never once a ready email
       has gone (`walkUpEmails.ready.ok`). The send is CLAIMED on this very
       write, under its etag, before anything is sent: stamped only after the
       send, an undo and a redo landing while the mail server was still
       answering read no stamp and sent a second email. A claim in flight
       (`walkUpEmailInFlight`) holds a second move off; an undo carries the
       claim along with the rest of the job. */
    const claimsReadyEmail =
      next.status === 'ready' &&
      job.status !== 'ready' &&
      STRINGING_FLOW.indexOf('ready') > STRINGING_FLOW.indexOf(job.status) &&
      !!walkUpEmailOf(job) &&
      job.walkUpEmails?.ready?.ok !== true &&
      !walkUpEmailInFlight(job.walkUpEmails?.ready);
    if (claimsReadyEmail) {
      next.walkUpEmails = { ...job.walkUpEmails, ready: { at: now, ok: false, sending: true } };
    }

    // One rule for every price writer above (the direct write, a walk-up's
    // applied proposal): a job that carries a price is a paid job.
    if (hasPrice(next)) delete next.noCharge;
    // The shelf's price beside the job's own, whenever the price or the string
    // it is for moved, so a discount is measured against that day's shelf.
    const pricedAnew = next.priceCents !== job.priceCents || next.stringLabel !== job.stringLabel
      || (next.ownString === true) !== (job.ownString === true);
    const toWrite = pricedAnew ? await withListPrice(scope.groupId, next) : next;

    // `replace`, not `upsert`: a job archived and DELETED from another phone
    // between the read above and this write must stay deleted, not come back
    // with a new status and its price intact.
    const written = await scope.replace('stringingJobs', toWrite, memberId);
    if (!written) {
      // `undefined` is "gone or changed under you": a job edited from another
      // phone between the read and this write is still there, and the tap
      // should be made again against what it became, not reported missing.
      const still = await scope.read<StringingJob>('stringingJobs', id, memberId);
      return still
        ? NextResponse.json({ error: 'changed_elsewhere' }, { status: 409 })
        : NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    // The ledger mirror: a charge while billable, a payment when paid, voids
    // on the way back. `job` is the row before the write.
    // A job ticked paid BEFORE it had a price holds no payment in the ledger
    // (there was nothing to pay), so its first price is when the payment is
    // written: the mirror is shown it as unpaid until now. Ids are derived,
    // so a payment that somehow exists already is refused, never doubled.
    const firstPriceOnPaid = !!job.paidAt && !hasPrice(job) && hasPrice(written) && !!written.paidAt;
    await mirrorStringingChanged(scope, firstPriceOnPaid ? { ...job, paidAt: null } : job, written);
    // Marking a job the player's own string hands its set back to the shelf:
    // players should not read "Out" for another minute.
    if ((job.ownString === true) !== (next.ownString === true) || (job.stringColor ?? '') !== (next.stringColor ?? '')) forgetShelfExtras(scope.groupId);

    /* THE NOTIFICATION SEAM'S ONLY CALLER.
       `lib/stringingNotify.ts` and its adapter shipped with nothing on either
       side of them, which meant no player was ever told their racket was ready
       — the biggest half-finished piece in the app. This is that wiring.

       Fired only when the status ACTUALLY moved (the same test the history
       append uses), so re-tapping the current step does not re-send.

       Archiving and pinning deliberately fall outside this: neither touches
       `status`, so neither appends to `history` nor sends anything. They are
       facts about the STRINGER'S list, not about the racket — nobody needs to
       be told their job moved up a queue they cannot see.

       AWAITED but never allowed to fail the request: the admin's action is
       about the racket, not the email. `notifyPlayerOfStage` swallows and logs
       everything, so a dead mail server cannot 503 the bench.

       FORWARD MOVES ONLY (final review, 2026-10-11). An undo or a correction
       backwards — `ready` → `strung`, `picked_up` → `ready` — used to send
       "being strung" straight after "ready", or "your racket is ready" to
       someone already holding it. A backward move is bookkeeping, not news;
       the history still records it. */
    if (
      next.status !== job.status &&
      STRINGING_FLOW.indexOf(next.status) > STRINGING_FLOW.indexOf(job.status)
    ) {
      await notifyPlayerOfStage(next);
    }

    /* The ready email claimed above: sent after the job's own write, its
       outcome stamped over the claim, never able to fail the tap. */
    let readyStamp: WalkUpEmailStamp | null = null;
    if (claimsReadyEmail) {
      readyStamp = await emailWalkUp(scope, written, 'ready');
    }

    /* A stringer hears when a job becomes THEIRS. Their card shows only jobs
       assigned to them, so assignment is the moment a request is something
       they can act on (docs/plans/stringing-audit-fixes.md: the request push
       goes to admins; this is the stringer's half). Not on a self-claim, a
       re-save of the same assignee, or an unassign. Best-effort like the rest. */
    if (
      next.stringerId !== null &&
      next.stringerId !== job.stringerId &&
      next.stringerId !== actorId
    ) {
      await notifyStringerOfAssignment(next);
    }

    /* Same posture as the stage notice: awaited, best-effort, never able to
       fail the admin's action. Fired only when a proposal is genuinely NEW —
       re-saving a job with an unchanged pending edit must not re-ask. */
    if (next.pendingEdit && next.pendingEdit.proposedAt !== job.pendingEdit?.proposedAt) {
      await notifyPlayerOfPendingEdit(next);
    }

    const answered: StringingJob = readyStamp ? { ...next, walkUpEmails: { ...next.walkUpEmails, ready: readyStamp } } : next;
    /* A stringer who is not an admin gets THEIR projection back, never the
       raw job: the answer to a status tap or a Take it carried the price, the
       payment and the pending edit's figures, which `toStringerJob` exists to
       strip (code review, 2026-11-16). Their own queue's shape: the contact
       and, on a finished job, the invoice, as the invoice route answers. */
    return NextResponse.json({
      job: admin.authed ? answered : toStringerJob(answered, { contact: true }),
    });
  } catch (err) {
    console.error(`PATCH /api/stringing/jobs/${id} failed:`, err);
    return NextResponse.json({ error: 'write_failed' }, { status: 503 });
  }
}

/**
 * DELETE /api/stringing/jobs/[id] — destroy the record. Admin only.
 *
 * The FIRST destructive path in the stringing service, and the only one. Every
 * other write here is a correction; this is not recoverable.
 *
 * REACHABLE ONLY FROM THE ARCHIVE. A job that is not archived is refused with
 * 409 `not_archived`, which makes archiving the undo step: to delete something
 * you must first have taken it off the bench and looked at it there. That is
 * cheaper than a confirmation dialog and harder to do by accident.
 *
 * It does NOT refuse over money. Deleting a job with an outstanding balance
 * removes that line from the player's balance card, which is a real
 * consequence — but it is the admin's to make, so the UI names the figure that
 * will disappear and this route carries the seatbelt rather than the veto.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_STRINGING')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(`stringing-delete:${ip}`, DELETES_PER_HOUR, HOUR_MS)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const admin = await isAdminAuthedWithMember(req);
  if (!admin.authed) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  // An explicit flag, so a stray DELETE cannot destroy a record by accident.
  // The real confirmation is the two-step in the sheet; this is the seatbelt
  // behind it. Same shape as `DELETE /api/members/me`.
  if (body.confirm !== true) {
    return NextResponse.json({ error: 'confirmation_required' }, { status: 400 });
  }
  const memberId = typeof body.memberId === 'string' ? body.memberId.trim() : '';
  if (!memberId) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  try {
    const scope = groupScope(resolveGroupId(req));
    const job = await scope.read<StringingJob>('stringingJobs', id, memberId);
    if (!job) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    /**
     * RE-CHECK THE PREDICATE IN JS BEFORE DESTROYING ANYTHING.
     *
     * Both conditions are re-read off the document that actually came back,
     * rather than trusted from the request. The mock store ignores partition
     * keys and filters queries by parameter NAME rather than by SQL, so a
     * predicate that looks right can match far more than it should and still
     * pass every test — that is the `purgeMember` burn, which was type-clean
     * and deleted a row it had no business touching. On a delete, cheap
     * paranoia is the correct amount of paranoia.
     */
    if (job.id !== id || job.memberId !== memberId) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    if (typeof job.archivedAt !== 'string' || job.archivedAt.length === 0) {
      return NextResponse.json({ error: 'not_archived' }, { status: 409 });
    }

    // Its set stays used, and a PAID job's money stays earned: stock and
    // earnings are counted from jobs, so the job leaves a row behind BEFORE
    // it goes (a failed write stops the delete).
    if (leavesAUse(job)) await recordStringUse(scope, job);
    const removed = await scope.remove('stringingJobs', id, memberId);
    if (!removed) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    await mirrorStringingDeleted(scope, job);
    forgetShelfExtras(scope.groupId);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(`DELETE /api/stringing/jobs/${id} failed:`, err);
    return NextResponse.json({ error: 'delete_failed' }, { status: 503 });
  }
}
