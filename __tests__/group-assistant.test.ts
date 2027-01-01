import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  resetMockStore, getStore, setupAdminPin, seedTestAdminMember, seedGroup, seedMembership, seedSession, seedPlayer,
  makeRequest, adminCookieValue, ADMIN_MEMBER_ID,
} from './helpers';
import { GET as nextGET } from '@/app/api/admin/assist/next-session/route';
import { GET as weekGET } from '@/app/api/admin/assist/week/route';

/**
 * Two clubs, one organiser (docs/plans/organiser-assistant.md): a suggestion is
 * read from the asking club's sessions only, and its answer is never the other
 * club's cached one.
 */
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
const says = (reply: unknown) => create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] });
const FLAG = 'NEXT_PUBLIC_FLAG_MULTI_GROUP';
let ip = 0;
const ask = (path: string, groupId: string) => makeRequest('GET', `http://localhost/api/admin/assist/${path}`, undefined, {
  Cookie: `admin_session=${adminCookieValue({ groupId })}`, 'X-Client-IP': `10.9.1.${++ip}`,
});

function seedClub(groupId: string, waiting: number) {
  seedGroup(groupId);
  seedMembership(groupId, ADMIN_MEMBER_ID, { name: `Admin ${groupId}`, role: 'owner' });
  for (const day of ['2026-01-01', '2026-01-08', '2026-01-15']) {
    const id = `${groupId}:session-${day}`;
    seedSession(id, { groupId, datetime: `${day}T20:00:00-08:00`, courts: 2, maxPlayers: 4 });
    for (let i = 0; i < 4 + waiting; i++) seedPlayer(id, `P${i}`, { groupId, waitlisted: i >= 4 });
  }
}

beforeEach(async () => {
  resetMockStore();
  setupAdminPin();
  await seedTestAdminMember();
  process.env[FLAG] = 'true';
  process.env.ANTHROPIC_API_KEY = 'test-key';
  create.mockReset();
  seedClub('club-a', 2);
  seedClub('club-b', 0);
});
afterEach(() => {
  delete process.env[FLAG];
  delete process.env.ANTHROPIC_API_KEY;
});

describe('the assistant, two clubs', () => {
  it('club A, left short of courts, gets a suggestion; club B, full but with nobody waiting, gets none', async () => {
    says({ courts: 3, reason: 'People were left waiting at all 3 of the last sessions.' });
    expect((await (await nextGET(ask('next-session', 'club-a'))).json()).suggestion).toMatchObject({ courts: 3, maxPlayers: 6 });
    expect(await (await nextGET(ask('next-session', 'club-b'))).json()).toEqual({ suggestion: null });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('the same facts in two clubs are two answers, each kept under its own club', async () => {
    const url = `week?facts=${encodeURIComponent(JSON.stringify({ paymentsToLookAt: 2, unpaidPlayers: 3 }))}`;
    says({ line: 'There are 2 payments to look at.' });
    expect(await (await weekGET(ask(url, 'club-a'))).json()).toEqual({ line: 'There are 2 payments to look at.' });
    says({ line: '3 players have not paid.' });
    expect(await (await weekGET(ask(url, 'club-b'))).json()).toEqual({ line: '3 players have not paid.' });
    const kept = (getStore().clubSettings as { id: string; groupId: string }[]).map((d) => [d.id, d.groupId]);
    expect(kept).toEqual([['club-a:assist-week', 'club-a'], ['club-b:assist-week', 'club-b']]);
  });
});
