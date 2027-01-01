import { NextRequest, NextResponse } from 'next/server';
import { getActiveSessionId } from '@/lib/cosmos';
import { groupScope } from '@/lib/groupScope';
import { resolveGroupId, noActiveSession } from '@/lib/groupContext';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { costSplit, isResplitCovered } from '@/lib/sessionCost';
import { ACTIVE_PLAYERS_WHERE } from '@/lib/capacity';
import { mirrorSettle, mirrorUnsettle } from '@/lib/ledgerMirror';
import { writeBillNote } from '@/lib/billNote';
import type { Player, Session, SettledSnapshot } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Resolve which session id this request targets. Admins may override via
 * `?sessionId=` to settle a session that was already archived (e.g. they
 * advanced before remembering to settle). Falls back to the active pointer.
 */
async function resolveTargetSessionId(req: NextRequest): Promise<string | null> {
  const params = req.nextUrl.searchParams;
  const override = params.get('sessionId');
  if (override) return override;
  return await getActiveSessionId(resolveGroupId(req));
}

/**
 * POST /api/session/settle — freeze the receipt for a session.
 *
 * Computes cost-per-person from the session's current cost inputs and active
 * roster, then writes:
 *   - `session.settled` — the frozen snapshot
 *   - `session.signupOpen = false` — prevent late signups changing the math
 *   - `player.owedAmount` + `player.settledAt` on each billed player
 *
 * Idempotent guard: refuses if `session.settled` already exists, unless the
 * body says `{ resettle: true }`.
 *
 * RE-SETTLE IS ONE STEP, AND IT KEEPS WHO WAS BILLED (audit, 2026-11-05). A
 * cover on a frozen bill used to run DELETE then POST from the browser, and
 * the POST billed only the rows still on the list. So the Cover sheet's
 * "Cover & remove" (meant: the club eats their share) and "Remove without
 * covering" (meant: they still owe it) both did the same third thing: the
 * person dropped out of the split, their share landed on everyone else, and
 * their own debt was wiped. A re-settle now bills everyone the frozen bill
 * billed, removed or not; a removed row is still in the split, covered or
 * owing as its row says. And it refuses — before touching anything — when
 * the new split would change what someone has ALREADY PAID: a paid row
 * re-stamped at a new amount keeps `paid: true` over a figure nobody paid,
 * which is how a re-split after payments under-collected silently. A manual
 * unsettle (DELETE) still forgets the bill, for a settle that was wrong.
 */
export async function POST(req: NextRequest) {
  if (!(await isAdminAuthedWithMember(req)).authed) return unauthorized();

  try {
    const sessionId = await resolveTargetSessionId(req);
    if (!sessionId) return noActiveSession();
    const scope = groupScope(resolveGroupId(req));
    const body = (await req.json().catch(() => null)) as { resettle?: unknown } | null;
    const resettle = body?.resettle === true;

    const session = await scope.read<Session>('sessions', sessionId, sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }
    if (session.settled && !resettle) {
      return NextResponse.json(
        { error: 'Session already settled. Unsettle first to recompute.' },
        { status: 409 },
      );
    }

    const activePlayers = await scope.query<Player>('players', {
      where: ACTIVE_PLAYERS_WHERE,
      params: [{ name: '@sessionId', value: sessionId }],
      partitionKey: sessionId,
    });
    // On a re-settle, everyone the frozen bill billed stays in it, removed or
    // not (see above). Waitlisted rows never played.
    const billed = session.settled ? await settledRows(scope, sessionId) : [];
    const billedIds = new Set(billed.map((p) => p.id));
    const byId = new Map<string, Player>();
    for (const p of [...activePlayers, ...billed]) if (p.waitlisted !== true) byId.set(p.id, p);
    const participants = [...byId.values()];

    if (participants.length === 0) {
      return NextResponse.json(
        { error: 'No active players to settle.' },
        { status: 400 },
      );
    }

    // The one cover-aware split (lib/sessionCost.ts `costSplit`); settle
    // freezes what it returns, so every later reader takes the snapshot. A
    // billed row that has since been removed is still a participant here.
    const split = costSplit(
      session,
      participants.map((p) => (billedIds.has(p.id) && p.removed === true ? { ...p, removed: false } : p)),
    );
    const { courtTotal, birdTotal, totalCost, denominator, costPerPerson, coveredTotal, organiserFee } = split;

    if (totalCost <= 0) {
      return NextResponse.json(
        { error: 'Total cost is zero — set court cost or bird usage before settling.' },
        { status: 400 },
      );
    }
    if (denominator <= 0) {
      return NextResponse.json(
        { error: 'Everyone is covered — nobody left to split the cost across.' },
        { status: 400 },
      );
    }

    const owedOf = (p: Player) => (isResplitCovered(p) ? 0 : costPerPerson);
    const paidChanges = participants.filter((p) => p.paid === true && (p.owedAmount ?? 0) !== owedOf(p));
    if (resettle && paidChanges.length > 0) {
      return NextResponse.json(
        { error: 'paid_would_change', names: paidChanges.map((p) => p.name) },
        { status: 409 },
      );
    }

    if (session.settled) {
      // Thaw the frozen bill in the same request, now that it is safe to.
      await clearSettlement(scope, session, billed);
    }

    const at = new Date().toISOString();

    const snapshot: SettledSnapshot = {
      at,
      costPerPerson,
      totalCost,
      courtTotal,
      birdTotal,
      // Denominator the per-person amount was divided by (payers + absorb-covered).
      playerCount: denominator,
      playerNames: participants.map((p) => p.name),
      ...(coveredTotal > 0 ? { coveredTotal } : {}),
      ...(organiserFee > 0 ? { organiserFee } : {}),
    };

    // Stamp session first. If player updates fail, admin can unsettle & retry.
    const { settled: _prev, ...unsettledSession } = session;
    const updatedSession: Session = {
      ...unsettledSession,
      settled: snapshot,
      signupOpen: false,
    };
    await scope.upsert('sessions', updatedSession);

    // Stamp each billed player with their frozen owed amount.
    // Cosmos: same partition (sessionId), so failures here are unusual; we
    // still loop one-at-a-time for mock-store compatibility. If any single
    // upsert throws, partial state is recoverable via DELETE then POST.
    const stampedPlayers: Array<Pick<Player, 'id' | 'name' | 'owedAmount' | 'settledAt'>> = [];
    const stampedRows: Player[] = [];
    for (const player of participants) {
      // resplit-covered players owe nothing (their share went to the payers);
      // absorb-covered players carry the per-person figure too so the ledger
      // can total what the admin absorbed — they're just flagged writtenOff so
      // it's never collected.
      const owed = owedOf(player);
      // Under the etag (money guard, 2026-11-18): a payment landing on this
      // row while the settle runs must not be overwritten by the copy read a
      // moment ago. A lost race re-reads the row and stamps it again.
      const updated = await replaceRow(scope, player, (row) => {
        // What was received (docs/plans/paid-amount.md): a row ticked paid at
        // the estimate records the whole bill now; a row a short transfer was
        // assigned to is paid once the money covers the frozen bill, else owes
        // the rest.
        const received = typeof row.paidAmount === 'number' ? row.paidAmount : undefined;
        return {
          ...row,
          owedAmount: owed,
          settledAt: at,
          ...(row.paid === true && received === undefined && owed > 0 ? { paidAmount: owed } : {}),
          // What came in decides: covers the bill → paid (anything above it is
          // kept as club income, `overpaidEntry`); short of it → owes the rest.
          ...(received !== undefined && owed > 0 ? { paid: received >= owed } : {}),
        };
      });
      if (!updated) continue; // deleted while the settle ran: nothing to bill
      stampedPlayers.push({
        id: player.id,
        name: player.name,
        owedAmount: owed,
        settledAt: at,
      });
      stampedRows.push(updated);
    }

    // The ledger mirror (docs/plans/payments.md, Phase 2): a charge per row
    // and the court cost, after the rows are saved; never fails the settle.
    await mirrorSettle(scope, updatedSession, snapshot, stampedRows);
    // Why this share differs from the last one. Not waited for: it asks a model, and never throws.
    void writeBillNote(scope.groupId, updatedSession);

    return NextResponse.json({
      sessionId,
      settled: snapshot,
      players: stampedPlayers,
    });
  } catch (error) {
    console.error('POST /api/session/settle error:', error);
    return NextResponse.json({ error: 'Failed to settle session' }, { status: 500 });
  }
}

/** Every row the frozen bill stamped (removed ones included). */
async function settledRows(scope: ReturnType<typeof groupScope>, sessionId: string): Promise<Player[]> {
  return scope.query<Player>('players', {
    where: 'c.sessionId = @sessionId AND IS_DEFINED(c.settledAt)',
    params: [{ name: '@sessionId', value: sessionId }],
    partitionKey: sessionId,
  });
}

/** Clear the frozen amounts off `rows` and the snapshot off the session, and void the mirror. */
/**
 * Write one row under the etag, re-reading and re-deciding on a lost race,
 * so a payment that lands mid-settle is kept rather than overwritten by a
 * stale copy (money guard, 2026-11-18; the same rule gap 3 put on the paid
 * tap). `null` when the row is gone. Throws past three lost races: the
 * settle answers 500 and the organiser runs it again, which is safe.
 */
async function replaceRow(scope: ReturnType<typeof groupScope>, row: Player, change: (row: Player) => Player): Promise<Player | null> {
  let current: Player | undefined = row;
  for (let attempt = 0; attempt < 3 && current; attempt++) {
    const written = await scope.replace<Player>('players', change(current), current.sessionId);
    if (written) return written;
    current = await scope.read<Player>('players', row.id, row.sessionId);
  }
  if (!current) return null;
  throw new Error(`settle: row ${row.id} kept changing`);
}

async function clearSettlement(scope: ReturnType<typeof groupScope>, session: Session, rows: Player[]): Promise<void> {
  for (const player of rows) {
    await replaceRow(scope, player, (row) => {
      const next = { ...row } as Player & { owedAmount?: number; settledAt?: string };
      // A row paid in full before `paidAmount` existed: write down what it
      // received before its bill is cleared, or the re-settle cannot know.
      if (row.paid === true && typeof row.paidAmount !== 'number' && typeof row.owedAmount === 'number') next.paidAmount = row.owedAmount;
      delete next.owedAmount;
      delete next.settledAt;
      return next;
    });
  }
  const nextSession = { ...session } as Session & { settled?: SettledSnapshot };
  delete nextSession.settled;
  await scope.upsert('sessions', nextSession);
  // Mirror: void every charge, cover and the court cost the settle wrote.
  await mirrorUnsettle(scope, session, rows);
}

/**
 * DELETE /api/session/settle — clear the frozen receipt ("Edit the bill").
 *
 * Removes `session.settled` and clears each player's `owedAmount` /
 * `settledAt` for that session. Preserves `player.paid` because a paid
 * checkbox represents an independently-meaningful event ("I received
 * payment from this person") that survives a typo'd settle.
 *
 * REFUSED WHILE ANYONE IS MARKED PAID (docs/plans/money-audit.md, gap 2,
 * 2026-11-16). A paid row's payment is real money and stays in the ledger,
 * but the charge it paid is voided here — so the ledger held a payment with
 * nothing under it until the next settle, and that settle, a plain POST,
 * never ran the `paid_would_change` check: a row that paid $30 was re-stamped
 * "paid $45" and the $15 was never collected or shown. The organiser
 * un-ticks those people first (which voids their payment properly), edits,
 * settles, and ticks them again at the right amount. 409 `bill_has_payments`
 * with the names, before anything is touched.
 */
export async function DELETE(req: NextRequest) {
  if (!(await isAdminAuthedWithMember(req)).authed) return unauthorized();

  try {
    const sessionId = await resolveTargetSessionId(req);
    if (!sessionId) return noActiveSession();
    const scope = groupScope(resolveGroupId(req));

    const session = await scope.read<Session>('sessions', sessionId, sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }
    if (!session.settled) {
      return NextResponse.json({ error: 'Session is not settled.' }, { status: 404 });
    }

    // Allowed with people paid (Grant, 2026-11-18). Each paid row keeps what
    // it RECEIVED (`paidAmount`), and the re-settle decides: a lower bill
    // leaves it paid and the club keeps the difference as income; a higher
    // one leaves it owing the rest. Until 2026-11-18 this answered 409
    // `bill_has_payments` (money audit gap 2), because the re-settle could only
    // stamp the new amount over `paid: true`.
    const rows = await settledRows(scope, sessionId);
    await clearSettlement(scope, session, rows);

    return NextResponse.json({ sessionId, unsettled: true });
  } catch (error) {
    console.error('DELETE /api/session/settle error:', error);
    return NextResponse.json({ error: 'Failed to unsettle session' }, { status: 500 });
  }
}
