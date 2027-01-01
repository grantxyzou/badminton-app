/** The club's rows behind `lib/signupAssist.ts`, read once for both assist routes. Server only. */
import { getActiveSessionId } from './cosmos';
import { groupDocId, groupScope } from './groupScope';
import { membersFirstOpen } from './membersFirst';
import { ensureClubSettings } from './stringingShop';
import { rosterMembers } from './roster';
import { sessionIsOver } from './weekSignal';
import { isDaytime } from './paymentsDaily';
import { LOOKBACK_SESSIONS, missingRegulars, nudgeDue, type RosterPerson } from './signupAssist';
import type { Player, Session } from './types';

export async function sessionRows(groupId: string, sessionId: string): Promise<Player[]> {
  const rows = await groupScope(groupId).query<Player>('players', {
    where: 'c.sessionId = @sessionId',
    params: [{ name: '@sessionId', value: sessionId }],
    partitionKey: sessionId,
  });
  return rows.filter((p) => p.sessionId === sessionId);
}

export async function activeSession(groupId: string): Promise<Session | undefined> {
  const id = await getActiveSessionId(groupId);
  return id ? groupScope(groupId).read<Session>('sessions', id, id) : undefined;
}

/** The last played sessions, newest first. The JS sort and slice stay: the mock store ignores ORDER BY and LIMIT. */
export async function playedSessions(groupId: string, now: number): Promise<Session[]> {
  const limit = LOOKBACK_SESSIONS + 2;
  return (await groupScope(groupId).query<Session>('sessions', { orderBy: 'c.id DESC', limit }))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, limit)
    .filter((s) => sessionIsOver(s, now))
    .slice(0, LOOKBACK_SESSIONS);
}

/**
 * The session last nudged, one doc per club in `clubSettings`. Not a field on
 * the session: other routes write that whole doc back from an earlier read,
 * and a lost stamp here would be a second message.
 */
interface NudgedDoc {
  id: string;
  kind: 'nudged';
  sessionId: string;
  at: string;
}

const nudgedId = (groupId: string) => groupDocId(groupId, 'nudged');

async function readNudged(groupId: string): Promise<NudgedDoc | undefined> {
  await ensureClubSettings();
  const doc = await groupScope(groupId).read<NudgedDoc>('clubSettings', nudgedId(groupId));
  return doc?.kind === 'nudged' ? doc : undefined;
}

/** Take this session's one nudge, or learn that somebody has. `last` is the plan's own read: its etag decides a tie. */
export async function claimNudge(groupId: string, plan: NudgePlan, now: number): Promise<boolean> {
  const scope = groupScope(groupId);
  const doc: NudgedDoc = { ...plan.last, id: nudgedId(groupId), kind: 'nudged', sessionId: plan.session.id, at: new Date(now).toISOString() };
  if (plan.last) return (await scope.replace<NudgedDoc>('clubSettings', doc)) !== undefined;
  try {
    await scope.create<NudgedDoc>('clubSettings', doc);
    return true;
  } catch (err) {
    if ((err as { code?: number })?.code === 409) return false;
    throw err;
  }
}

export interface NudgePlan {
  session: Session;
  last: NudgedDoc | undefined;
  people: RosterPerson[];
  signedUp: number;
}

/**
 * Who a nudge would go to right now, or `null` when there is nobody to ask or
 * it is not the time. The list and the send both read it, so the screen cannot
 * offer a name the send would refuse. Never the organiser asking, and never at
 * night: it buzzes phones.
 */
export async function nudgePlan(groupId: string, callerId: string, now: number): Promise<NudgePlan | null> {
  if (!isDaytime(now)) return null;
  const session = await activeSession(groupId);
  if (!session) return null;
  const last = await readNudged(groupId);
  if (last?.sessionId === session.id) return null;
  const current = await sessionRows(groupId, session.id);
  if (!nudgeDue(session, current, now)) return null;
  const played = (await playedSessions(groupId, now)).filter((s) => s.id !== session.id);
  const [past, roster] = await Promise.all([
    Promise.all(played.map((s) => sessionRows(groupId, s.id))),
    rosterMembers(groupId),
  ]);
  // Inside a members-first window only its members get a spot (`POST /api/players`);
  // anyone else would be invited onto the waitlist.
  const window = membersFirstOpen(session, now);
  const people = missingRegulars(
    roster.filter((e) => e.member.id !== callerId && (!window || e.membership?.regular === true)).map((e) => ({ memberId: e.member.id, name: e.member.name })),
    past,
    current,
  );
  return people.length > 0 ? { session, last, people, signedUp: current.filter((p) => !p.removed && !p.waitlisted).length } : null;
}
