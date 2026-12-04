/**
 * The weekly-report key (docs/plans/usage-metrics.md).
 *
 * GET  — whether one exists, when it was made and last used, and whether THIS
 *        admin may mint it (`canMint`). Never the key.
 * POST — mint (or rotate) it. The plaintext is in THIS response and nowhere
 *        else; rotating stops the old key at once, which is the point when a
 *        key has leaked.
 *
 * AN ORGANISER'S (Grant, 2026-12-04: "organizer only"). The key reads the
 * club's money totals (`stringEarnings`, the ledger-backed payments block), and
 * nothing rotates it when an admin is demoted or removed, so a key an admin
 * kept would keep reading them. Only an organiser mints it, in every club;
 * BPM's is also the operator's alone (below). With groups off every admin is
 * an organiser (`docs/roles.md`).
 */
import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveGroupId } from '@/lib/groupContext';
import { mintReportsKey, readReportsAccess } from '@/lib/reportsAccess';
import { isOperatorAdmin } from '@/lib/operator';
import { BPM_GROUP_ID } from '@/lib/groupScope';

export const dynamic = 'force-dynamic';

/** The one rule for who mints: an organiser, and for BPM also the operator. */
function canMintKey(auth: { organiser: boolean; memberId: string; groupId: string }): boolean {
  return auth.organiser && (auth.groupId !== BPM_GROUP_ID || isOperatorAdmin(auth));
}

export async function GET(req: NextRequest) {
  if (!checkRateLimit(`admin-reports-key-get:${getClientIp(req)}`, 60, 60 * 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  // A fresh check: `canMint` is a verdict about a rank, which the cookie alone
  // would keep answering for a demoted organiser.
  const auth = await isAdminAuthedWithMember(req);
  if (!auth.authed) return unauthorized();
  try {
    const doc = await readReportsAccess(resolveGroupId(req));
    return NextResponse.json({
      configured: !!doc?.keyHash,
      keyCreatedAt: doc?.keyCreatedAt ?? null,
      lastUsedAt: doc?.lastUsedAt ?? null,
      canMint: canMintKey(auth),
    });
  } catch (err) {
    console.error('GET /api/admin/reports/key failed', err);
    return NextResponse.json({ error: 'read_failed' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  if (!checkRateLimit(`admin-reports-key:${getClientIp(req)}`, 10, 60 * 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const auth = await isAdminAuthedWithMember(req);
  if (!auth.authed) return unauthorized();
  // An admin who is not an organiser is refused first: the rank is the rule
  // in every club, and BPM's operator rule below is on top of it.
  if (!auth.organiser) return NextResponse.json({ error: 'organiser_only' }, { status: 403 });
  // BPM's key also opens the deployment-wide problem reports
  // (`GET /api/reports/feedback`), written by members of EVERY club, so it is
  // the operator's to mint, a person and not a club (Claude Security F26,
  // 2026-11-17). Another club's key reads only that club's totals.
  if (auth.groupId === BPM_GROUP_ID && !isOperatorAdmin(auth)) {
    return NextResponse.json({ error: 'operator_only' }, { status: 403 });
  }
  try {
    const key = await mintReportsKey(auth.groupId);
    return NextResponse.json({ key }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('POST /api/admin/reports/key failed', err);
    return NextResponse.json({ error: 'mint_failed' }, { status: 500 });
  }
}
