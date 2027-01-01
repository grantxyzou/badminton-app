import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  resetMockStore, getStore, setupAdminPin, seedTestAdminMember, seedGroup, seedMembership, seedMember, seedSession, seedPlayer, seedDoc,
  makeRequest, adminCookieValue, memberCookieValue, ADMIN_MEMBER_ID,
} from './helpers';
import { GET } from '@/app/api/admin/assist/signups/route';
import { POST } from '@/app/api/admin/assist/nudge/route';
import { groupDocId } from '@/lib/groupScope';
import { withClubTz } from '@/lib/fmt';

/** The sign-up jobs over two clubs (docs/plans/organiser-assistant.md): what is sent to the model, and who a nudge reaches. */
const create = vi.fn();
const push = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
vi.mock('@/lib/push', async (orig) => ({ ...(await orig<typeof import('@/lib/push')>()), sendPushToMembers: (...a: unknown[]) => push(...a) }));

const says = (reply: unknown) => create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] });
const FLAG = 'NEXT_PUBLIC_FLAG_MULTI_GROUP';
const MSG = 'Thursday still has a few spots if you feel like playing.';
let ip = 0;
const headers = (cookie: string) => ({ Cookie: cookie, 'X-Client-IP': `10.9.2.${++ip}` });
const admin = (groupId: string) => `admin_session=${adminCookieValue({ groupId })}`;
const ask = async (groupId: string) => (await (await GET(makeRequest('GET', 'http://localhost/api/admin/assist/signups', undefined, headers(admin(groupId))))).json()).suggestion;
const send = (groupId: string, body: Record<string, unknown>, cookie = admin(groupId)) => POST(makeRequest('POST', 'http://localhost/api/admin/assist/nudge', { ...FOR(groupId), ...body }, headers(cookie)));
const FOR = (groupId: string) => ({ sessionId: `${groupId}:session-2027-01-07`, datetime: withClubTz('2027-01-07', '20:00') });
const session = (groupId: string) => (getStore().sessions as Record<string, unknown>[]).find((s) => s.id === `${groupId}:session-2027-01-07`)!;

/** Four played Thursdays and one to come; every `regulars` name played all four. */
function seedClub(groupId: string, regulars: string[], next: Record<string, unknown> = {}) {
  seedGroup(groupId);
  seedMembership(groupId, ADMIN_MEMBER_ID, { name: `Admin ${groupId}`, role: 'owner' });
  for (const n of regulars) {
    seedMember(n, { id: `m-${n}` });
    seedMembership(groupId, `m-${n}`, { name: n });
  }
  const row = (groupSession: string, name: string, memberId: string) => seedPlayer(groupSession, name, { groupId, memberId });
  for (const day of ['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31']) {
    const id = `${groupId}:session-${day}`;
    seedSession(id, { groupId, datetime: withClubTz(day, '20:00'), signupOpenedAt: new Date(Date.parse(withClubTz(day, '18:00')) - 3 * 86_400_000).toISOString(), maxPlayers: 12 });
    for (const n of regulars) row(id, n, `m-${n}`);
    row(id, 'The admin', ADMIN_MEMBER_ID);
  }
  const id = `${groupId}:session-2027-01-07`;
  seedSession(id, {
    groupId, datetime: withClubTz('2027-01-07', '20:00'), deadline: withClubTz('2027-01-07', '12:00'), maxPlayers: 12,
    signupOpen: true, signupOpenedAt: withClubTz('2027-01-04', '18:00'), ...next,
  });
  const pointer = groupDocId(groupId, 'active-session-pointer');
  seedDoc('sessions', { id: pointer, sessionId: pointer, groupId, activeSessionId: id });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(withClubTz('2027-01-06', '12:00')) });
  resetMockStore();
  setupAdminPin();
  await seedTestAdminMember();
  process.env[FLAG] = 'true';
  process.env.ANTHROPIC_API_KEY = 'test-key';
  create.mockReset();
  push.mockClear();
  seedClub('club-a', ['Lin', 'Viktor']);
  seedClub('club-b', ['Akane']);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env[FLAG];
  delete process.env.ANTHROPIC_API_KEY;
});

describe('nudging regulars', () => {
  it("offers this club's missing regulars, and tells the model no name", async () => {
    says({ message: MSG });
    const s = await ask('club-a');
    expect(s).toMatchObject({ kind: 'nudge', message: MSG });
    expect(s.people.map((p: { name: string }) => p.name).sort()).toEqual(['Lin', 'Viktor']);
    expect((await ask('club-b')).people.map((p: { name: string }) => p.name)).toEqual(['Akane']);
    expect(JSON.stringify(create.mock.calls)).not.toMatch(/Lin|Viktor|Akane|The admin/);
  });

  it('sends the approved words once, only to people shown who are still missing', async () => {
    seedPlayer('club-a:session-2027-01-07', 'Viktor', { groupId: 'club-a', memberId: 'm-Viktor' });
    const body = { text: 'Room on Thursday!', memberIds: ['m-Lin', 'm-Viktor', 'm-Akane'] };
    const res = await send('club-a', body);
    expect(await res.json()).toEqual({ sent: 1 });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toEqual(['m-Lin']);
    expect((push.mock.calls[0][1] as (l: string) => unknown)('en')).toMatchObject({ body: 'Room on Thursday!' });
    expect((getStore().insights as { type?: string; memberId: string; text?: string }[]).filter((d) => d.type === 'nudge').map((d) => [d.memberId, d.text])).toEqual([['m-Lin', 'Room on Thursday!']]);
    expect((await send('club-a', body)).status).toBe(409);
    expect(push).toHaveBeenCalledTimes(1);
    expect(await ask('club-a')).toBeNull();
  });

  it('a message written for another time or session is refused, and the nudge is not used up', async () => {
    const body = { text: 'Room on Thursday!', memberIds: ['m-Lin'] };
    for (const was of [{ datetime: withClubTz('2027-01-08', '20:00') }, { sessionId: 'club-a:session-2026-12-31' }]) {
      const res = await send('club-a', { ...body, ...was });
      expect([res.status, (await res.json()).error]).toEqual([409, 'changed']);
    }
    expect(push).not.toHaveBeenCalled();
    expect((await send('club-a', body)).status).toBe(200);
  });

  it('two taps at once send one', async () => {
    const body = { text: 'Room on Thursday!', memberIds: ['m-Akane'] };
    await Promise.all([send('club-b', body), send('club-b', body)]);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('inside a members-first window, asks only the members who can take a spot', async () => {
    Object.assign(session('club-a'), { membersFirst: { daysBefore: 1, time: '18:00' } });
    (getStore().memberships as { id: string; regular?: boolean }[]).find((m) => m.id === 'club-a:m-Lin')!.regular = true;
    says({ message: MSG });
    expect((await ask('club-a')).people.map((p: { name: string }) => p.name)).toEqual(['Lin']);
  });

  it('stays quiet at night, and refuses an empty list, no words or too many', async () => {
    const ok = { text: 'Room on Thursday!', memberIds: ['m-Lin'] };
    expect((await send('club-a', { ...ok, memberIds: [] })).status).toBe(409);
    expect((await send('club-a', { ...ok, text: ' ' })).status).toBe(400);
    expect((await send('club-a', { ...ok, text: 'x'.repeat(141) })).status).toBe(400);
    vi.setSystemTime(Date.parse(withClubTz('2027-01-06', '22:30')));
    expect(await ask('club-a')).toBeNull();
    expect((await send('club-a', ok)).status).toBe(409);
    expect(push).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('a player cannot send one', async () => {
    const res = await send('club-a', { text: 'hi', memberIds: ['m-Viktor'] }, `member_session=${memberCookieValue('Lin', 'm-Lin', 3600, 'club-a')}`);
    expect(res.status).toBe(401);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('when to open', () => {
  const closed = () => Object.assign(session('club-a'), { signupOpen: false, signupOpenedAt: undefined });

  it('suggests a time it worked out, for the reason the model gave', async () => {
    closed();
    says({ daysBefore: 4, reason: 'The last 3 sessions had spots left.' });
    expect(await ask('club-a')).toEqual({ kind: 'open', opensAt: withClubTz('2027-01-03', '18:00'), reason: 'The last 3 sessions had spots left.' });
    expect(session('club-a').signupOpen).toBe(false);
  });

  it('drops a day it was not offered, and leaves a list closed on purpose alone', async () => {
    closed();
    says({ daysBefore: 6, reason: 'Earlier is better.' });
    expect(await ask('club-a')).toBeNull();
    Object.assign(session('club-a'), { signupOpenedAt: withClubTz('2027-01-04', '18:00') });
    create.mockClear();
    expect(await ask('club-a')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
