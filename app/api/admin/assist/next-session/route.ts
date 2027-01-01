import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveGroupId } from '@/lib/groupContext';
import { groupScope } from '@/lib/groupScope';
import { readGroup } from '@/lib/groups';
import { clubRunOf } from '@/lib/clubRun';
import { askAssistant, groundedSentence } from '@/lib/assistant';
import { courtChoices, spotsFor, PATTERN_SESSIONS, type PastSession } from '@/lib/nextSession';
import { sessionIsOver } from '@/lib/weekSignal';
import type { Player, Session } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_REASON = 130;
/** Enough to find three played ones past the session still to come. */
const READ_SESSIONS = PATTERN_SESSIONS + 2;

/**
 * GET /api/admin/assist/next-session: whether next week wants a court more or
 * fewer (docs/plans/organiser-assistant.md). `lib/nextSession.ts` decides which
 * numbers are worth weighing, and with only one there is no question to ask.
 * The answer is a suggestion: nothing changes until the admin taps it.
 */
export async function GET(req: NextRequest) {
  if (!checkRateLimit(`assist:${getClientIp(req)}`, 30, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  if (!(await isAdminAuthedWithMember(req)).authed) return unauthorized();

  try {
    const groupId = resolveGroupId(req);
    const scope = groupScope(groupId);
    const now = Date.now();
    // The JS sort and slice stay: the mock store ignores ORDER BY and LIMIT.
    const played = (await scope.query<Session>('sessions', { orderBy: 'c.id DESC', limit: READ_SESSIONS }))
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, READ_SESSIONS)
      .filter((s) => sessionIsOver(s, now) && s.courts > 0 && s.maxPlayers > 0)
      .slice(0, PATTERN_SESSIONS);
    const past: PastSession[] = await Promise.all(played.map(async (s) => {
      const rows = (await scope.query<Player>('players', {
        where: 'c.sessionId = @sessionId',
        params: [{ name: '@sessionId', value: s.id }],
        partitionKey: s.id,
      })).filter((p) => p.sessionId === s.id && !p.removed);
      const waiting = rows.filter((p) => p.waitlisted).length;
      return { courts: s.courts, spots: s.maxPlayers, signedUp: rows.length - waiting, waiting };
    }));

    const choices = courtChoices(past);
    if (choices.length < 2) return NextResponse.json({ suggestion: null });

    // The counts a reason may quote are worked out here, not by the model.
    const facts = {
      lastSessionsNewestFirst: past,
      sessionsCounted: past.length,
      sessionsWithPeopleWaiting: past.filter((s) => s.waiting > 0).length,
      courtsNow: choices[0],
      courtsToChooseFrom: choices,
    };
    const picked = await askAssistant<{ courts: number; reason: string }>({
      groupId,
      job: 'next-session',
      instructions: `Choose how many courts to book next week from courtsToChooseFrom. Change from courtsNow only when the last sessions clearly support it. Then give the reason in one sentence of at most 100 characters, about what happened. Example: "People were left waiting at 2 of the last 3 sessions."`,
      facts,
      schema: {
        type: 'object',
        properties: { courts: { type: 'integer', enum: choices }, reason: { type: 'string' } },
        required: ['courts', 'reason'],
        additionalProperties: false,
      },
      check: (reply) => {
        const r = (reply ?? {}) as { courts?: unknown; reason?: unknown };
        const reason = groundedSentence(r.reason, facts, MAX_REASON);
        return reason && typeof r.courts === 'number' && choices.includes(r.courts) ? { courts: r.courts, reason } : null;
      },
    });
    if (!picked || picked.courts === choices[0]) return NextResponse.json({ suggestion: null });

    const run = clubRunOf((await readGroup(groupId))?.settings);
    return NextResponse.json({ suggestion: { ...picked, maxPlayers: spotsFor(picked.courts, past[0], run) } });
  } catch (error) {
    console.error('GET admin/assist/next-session error:', error);
    return NextResponse.json({ error: 'read_failed' }, { status: 503 });
  }
}
