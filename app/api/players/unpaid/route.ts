import { NextRequest, NextResponse } from 'next/server';
import { groupScope } from '@/lib/groupScope';
import { resolveGroupId } from '@/lib/groupContext';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { isAdminAuthedWithMember, nameOwnership } from '@/lib/auth';
import { resolveIdentity } from '@/lib/playerIdentity';
import { computeOwed } from '@/lib/owedBalance';
import { stringingTotal } from '@/lib/stringingBilling';
import { clubPayTo } from '@/lib/payTo';
import { clubTakesCards } from '@/lib/cardPay';
import { memberCardFee } from '@/lib/cardSurcharge';
import { readGroup } from '@/lib/groups';
import { memberMemo } from '@/lib/receiptTemplate';
import { readBillNote } from '@/lib/billNote';

export const dynamic = 'force-dynamic';

/**
 * GET /api/players/unpaid?name=<name>
 *
 * A player's own "what do I still owe" view, used by the Profile
 * outstanding-payments card and the Home balance card.
 *
 * OWNER-OR-ADMIN, and the admin is re-read on every call (see the handler).
 * This used to be public-by-name, justified in this comment as
 * "same posture as /api/stats/attendance" — but that posture was removed on
 * 2026-08-25 when attendance, insight and partners were all gated, so the
 * precedent it leaned on no longer exists. It is also the most sensitive of the
 * set: attendance is who turned up, this is what a named person OWES. Member
 * names are enumerable via GET /api/members, so a name is not a credential.
 *
 * Identity is resolved via `resolveIdentity` (memberId + name + aliases), NOT a
 * raw name match — so weeks signed up under a renamed member or an alias-linked
 * name are no longer dropped. The per-session owed decision is delegated to the
 * shared `classifyOwed`, so this card and the admin owed-audit always agree.
 *
 * There is NO lookback window: every archived session is considered. A session
 * owes when it's SETTLED with a frozen `owedAmount > 0`, or UNSETTLED+past with a
 * recorded cost (live per-person share). The active session never counts via the
 * live path (its bill isn't due yet); a settled debt on it does.
 */

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function GET(req: NextRequest) {
  // Rate limit before anything else (CLAUDE.md security #4).
  const ip = getClientIp(req);
  if (!checkRateLimit(`unpaid:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const name = req.nextUrl.searchParams.get('name')?.trim();
  // A missing name is a bad request, not a person who owes nothing. Returning
  // EMPTY at HTTP 200 made the two indistinguishable to the caller — the same
  // lying-empty-state that /api/stats/partners was fixed for.
  if (!name) {
    return NextResponse.json({ error: 'name_required' }, { status: 400 });
  }

  // Auth before DB (rule 3).
  const ownership = await nameOwnership(req, name);
  if (!ownership.allowed) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  // Someone asking about ANOTHER person got here on the admin cookie alone,
  // and `nameOwnership` reads only its signature. This is what a named member
  // owes (the same data F23 closed on `admin/owed-audit`), so that arm
  // re-reads the admin: a demoted or removed one kept reading everybody's
  // balance for the cookie's 30 days. A member asking about themselves never
  // reaches this, so Home's own read costs nothing more.
  if (ownership.selfMemberId === null && !(await isAdminAuthedWithMember(req)).authed) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  try {
    const scope = groupScope(resolveGroupId(req));
    // A member asking about THEMSELVES is resolved by the id their cookie
    // carries: one point read instead of a case-insensitive scan of every
    // member, on a route Home calls on every visit (performance audit,
    // 2026-10-19). An admin asking about someone else still goes by name.
    // By id, never by comparing the cookie's account name with the club name
    // asked about (`nameOwnership`): with groups on those differ for anyone
    // whose club renamed them, and match for someone else's same name.
    const self = ownership.selfMemberId;
    const identity = await resolveIdentity(self ? { memberId: self, name } : { name }, scope.groupId);
    // The name path always matched rows under the asked-for name; keep that
    // when the member's stored name differs from it (a rename since sign-in).
    identity.names.add(name.toLowerCase());

    // One owner for "what does this person owe" (lib/owedBalance.ts), shared
    // with the e-transfer matcher so a payment of exactly this total matches.
    const { sessions: unpaid, stringing } = await computeOwed(scope, identity);
    // Why the newest bill differs from the one before; written at settle, so this is two point reads.
    const noteRead = readBillNote(scope, unpaid);
    const sessionsOwed = round2(unpaid.reduce((sum, s) => sum + s.owedAmount, 0));
    const stringingOwed = stringingTotal(stringing);
    const totalOwed = round2(sessionsOwed + stringingOwed);
    // Only to someone who owes — see lib/payTo.ts for why this is the one place.
    const payTo = totalOwed > 0 ? await clubPayTo(scope.groupId) : null;
    // The memo to paste with it (docs/plans/payment-order.md): the club's
    // memo template filled in for this member and everything they owe, the
    // receipt's own rule (`memberMemo`). A weak clue for the inbox, never
    // proof (F18). A failed club read leaves the club's name out, never the memo.
    const memo = payTo
      ? memberMemo({
          template: payTo.memo,
          club: (await readGroup(scope.groupId).catch(() => undefined))?.name,
          name,
          dates: unpaid.map((s) => s.date),
          stringing: stringing.length > 0,
        })
      : null;
    // "Pay by card" (docs/plans/card-pay-prototype.md): offered only to someone
    // with a SETTLED session line or a finished stringing job, on a club whose
    // Stripe account can take cards. A failed read hides the button — an
    // optional way to pay, never the balance.
    const cardPayable = unpaid.some((s) => s.settled) || stringing.length > 0;
    const cardPay = cardPayable ? await clubTakesCards(scope.groupId).catch(() => false) : false;
    // The club's card fee on credit cards, so the button can say so BEFORE
    // anyone taps it (docs/plans/card-surcharge.md). Null = no fee.
    const cardFee = cardPay ? await memberCardFee(scope.groupId).catch(() => null) : null;

    return NextResponse.json({
      // `totalOwed` still means EVERYTHING owed, so existing callers that only
      // read it keep working and keep being right. The two halves are also
      // reported separately so the receipt can show its own subtotals without
      // re-deriving them and risking a total that disagrees with its lines.
      totalOwed,
      sessionsOwed,
      stringingOwed,
      sessionCount: unpaid.length,
      mostRecent: unpaid[0] ?? null,
      sessions: unpaid,
      stringing,
      // The template stays on the server: the member gets it filled in.
      payTo: payTo ? { name: payTo.name, email: payTo.email } : null,
      memo,
      cardPay,
      cardFee,
      billNote: await noteRead,
    });
  } catch (error) {
    console.error('GET /api/players/unpaid error:', error);
    return NextResponse.json({ error: 'Failed to load unpaid sessions' }, { status: 500 });
  }
}
