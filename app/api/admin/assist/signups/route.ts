import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveGroupId } from '@/lib/groupContext';
import { askAssistant, groundedSentence } from '@/lib/assistant';
import { VOICE_PERSONA } from '@/lib/aiPersona';
import { clubWallClock } from '@/lib/fmt';
import { weekdayOf } from '@/lib/weekLine';
import { NUDGE_MAX, openChoices, openedSession, type OpenedSession } from '@/lib/signupAssist';
import { activeSession, nudgePlan, playedSessions, sessionRows } from '@/lib/signupAssistRead';
import type { Session } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_REASON = 130;

/** When to open, for a session whose sign-ups never have. The facts hold no clock, so an answer stays good all week. */
async function openSuggestion(groupId: string, session: Session, now: number) {
  const played = (await playedSessions(groupId, now)).filter((s) => s.id !== session.id && s.signupOpenedAt);
  const opened = (await Promise.all(played.slice(0, 3).map(async (s) => {
    const rows = (await sessionRows(groupId, s.id)).filter((p) => !p.removed);
    const waiting = rows.filter((p) => p.waitlisted).length;
    return openedSession(s, { courts: s.courts, spots: s.maxPlayers, signedUp: rows.length - waiting, waiting });
  }))).filter((o): o is OpenedSession => o !== null);

  const choices = openChoices(session.datetime, opened);
  if (choices.length === 0) return null;
  const facts = {
    sessionWeekday: weekdayOf(clubWallClock(session.datetime).date),
    usualDaysBefore: choices[0].daysBefore,
    choices: choices.map(({ daysBefore, weekday }) => ({ daysBefore, weekday })),
    sessionsCounted: opened.length,
    sessionsWithSpotsLeft: opened.filter((o) => o.signedUp + o.waiting < o.spots).length,
    lastSessionsNewestFirst: opened.map(({ daysBefore, spots, signedUp, waiting }) => ({ openedDaysBefore: daysBefore, spots, signedUp, waiting })),
  };
  const days = choices.map((c) => c.daysBefore);
  const picked = await askAssistant<{ daysBefore: number; reason: string }>({
    groupId,
    job: 'open-signups',
    instructions: `Choose how many days before the session to open sign-ups, from choices. Move from usualDaysBefore only when the last sessions clearly support it. Then give the reason in one sentence of at most 100 characters, about what happened. Example: "You usually open 3 days before, and the last 2 sessions filled up."`,
    facts,
    schema: {
      type: 'object',
      properties: { daysBefore: { type: 'integer', enum: days }, reason: { type: 'string' } },
      required: ['daysBefore', 'reason'],
      additionalProperties: false,
    },
    check: (reply) => {
      const r = (reply ?? {}) as { daysBefore?: unknown; reason?: unknown };
      const reason = groundedSentence(r.reason, facts, MAX_REASON);
      return reason && typeof r.daysBefore === 'number' && days.includes(r.daysBefore) ? { daysBefore: r.daysBefore, reason } : null;
    },
  });
  const choice = picked && choices.find((c) => c.daysBefore === picked.daysBefore);
  return picked && choice ? { kind: 'open' as const, opensAt: choice.opensAt, reason: picked.reason } : null;
}

async function nudgeSuggestion(groupId: string, callerId: string, now: number) {
  const plan = await nudgePlan(groupId, callerId, now);
  if (!plan) return null;
  // No head counts: the list moves while the organiser reads the draft.
  const facts = {
    sessionWeekday: weekdayOf(clubWallClock(plan.session.datetime).date),
    spotsLeft: plan.signedUp * 2 <= plan.session.maxPlayers ? 'plenty' : 'a few',
  };
  const message = await askAssistant<string>({
    groupId,
    job: 'nudge',
    instructions: `${VOICE_PERSONA}\n\nWrite a phone notification of at most 110 characters to players who often come and have not signed up for this session yet. Say it is open and that there are spots, and leave the choice to them. Do not mention how often they play. Example: "Thursday still has a few spots if you feel like playing."`,
    facts,
    schema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false },
    check: (reply) => groundedSentence((reply as { message?: unknown } | null)?.message, facts, NUDGE_MAX),
  });
  return message ? { kind: 'nudge' as const, sessionId: plan.session.id, datetime: plan.session.datetime, people: plan.people, message } : null;
}

/**
 * GET /api/admin/assist/signups: the one thing the assistant has to say about
 * this week's sign-ups (docs/plans/organiser-assistant.md, jobs 2 and 3). Not
 * opened yet: when to. Open with regulars missing: who, and a drafted message.
 * The model is sent weekdays and counts; the names go to the admin only.
 */
export async function GET(req: NextRequest) {
  if (!checkRateLimit(`assist:${getClientIp(req)}`, 30, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const admin = await isAdminAuthedWithMember(req);
  if (!admin.authed) return unauthorized();

  try {
    const groupId = resolveGroupId(req);
    const now = Date.now();
    const session = await activeSession(groupId);
    const start = Date.parse(session?.datetime ?? '');
    if (!session || !(start > now)) return NextResponse.json({ suggestion: null });
    if (session.signupOpen !== false) return NextResponse.json({ suggestion: await nudgeSuggestion(groupId, admin.memberId, now) });
    // Opened and closed again is a decision, not a chore.
    return NextResponse.json({ suggestion: session.signupOpenedAt ? null : await openSuggestion(groupId, session, now) });
  } catch (error) {
    console.error('GET admin/assist/signups error:', error);
    return NextResponse.json({ error: 'read_failed' }, { status: 503 });
  }
}
