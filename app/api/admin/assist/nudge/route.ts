import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveGroupId } from '@/lib/groupContext';
import { recordNotices } from '@/lib/notices';
import { sendPushToMembers } from '@/lib/push';
import { buildNudgePayload } from '@/lib/pushMessages';
import { NUDGE_MAX } from '@/lib/signupAssist';
import { claimNudge, nudgePlan } from '@/lib/signupAssistRead';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/assist/nudge `{ text, memberIds, sessionId, datetime }`: send
 * the message the organiser read and approved, once per session
 * (docs/plans/organiser-assistant.md, job 3).
 *
 * Who it goes to is worked out again here and narrowed to the people the
 * organiser was shown, so somebody who signed up in between is left alone and
 * nobody unseen is added. `sessionId` and `datetime` are what the message was
 * written for: a session moved or replaced since is refused, or Friday's
 * players would be told Thursday. The stamp is taken before the send, so two
 * taps send one nudge.
 */
export async function POST(req: NextRequest) {
  if (!checkRateLimit(`assist-nudge:${getClientIp(req)}`, 10, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const admin = await isAdminAuthedWithMember(req);
  if (!admin.authed) return unauthorized();

  const body = (await req.json().catch(() => null)) as { text?: unknown; memberIds?: unknown; sessionId?: unknown; datetime?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > NUDGE_MAX) return NextResponse.json({ error: 'bad_text' }, { status: 400 });
  const shown = new Set(Array.isArray(body?.memberIds) ? body.memberIds : []);

  try {
    const groupId = resolveGroupId(req);
    const now = Date.now();
    const plan = await nudgePlan(groupId, admin.memberId, now);
    const ids = (plan?.people ?? []).map((p) => p.memberId).filter((id) => shown.has(id));
    if (!plan || ids.length === 0) return NextResponse.json({ error: 'nobody_to_nudge' }, { status: 409 });
    if (body?.sessionId !== plan.session.id || body.datetime !== plan.session.datetime) {
      return NextResponse.json({ error: 'changed' }, { status: 409 });
    }
    if (!(await claimNudge(groupId, plan, now))) return NextResponse.json({ error: 'nobody_to_nudge' }, { status: 409 });

    await recordNotices(groupId, ids, { type: 'nudge', text });
    await sendPushToMembers(ids, (locale) => buildNudgePayload(plan.session, text, locale));
    return NextResponse.json({ sent: ids.length });
  } catch (error) {
    console.error('POST admin/assist/nudge error:', error);
    return NextResponse.json({ error: 'send_failed' }, { status: 500 });
  }
}
