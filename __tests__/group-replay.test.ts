import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  resetMockStore,
  seedDoc,
  setupAdminPin,
  seedMember,
  seedGroup,
  seedMembership,
  seedSession,
  seedPlayer,
  makeRequest,
  memberCookieValue,
} from './helpers';
import { GET } from '@/app/api/replay/route';
import type { ReplayData } from '@/lib/replaySeason';

/**
 * BPM Replay's season read (`app/api/replay/route.ts`).
 *
 * Two clubs, neither BPM, and ONE person on both rosters under the same name:
 * her id and her name match rows in both, so only the group separates them.
 * Each club's numbers differ, so a leak shows as a value, not a count.
 */
const A = 'club-a';
const B = 'club-b';
const ANA = 'm-ana';
const FLAGS = ['NEXT_PUBLIC_FLAG_REPLAY', 'NEXT_PUBLIC_FLAG_MULTI_GROUP'] as const;
const saved: Record<string, string | undefined> = {};

function night(groupId: string, date: string, extra: Record<string, unknown> = {}) {
  const id = `${groupId}:session-${date}`;
  seedSession(id, {
    groupId,
    datetime: `${date}T19:00:00-08:00`,
    endDatetime: `${date}T21:00:00-08:00`,
    ...extra,
  });
  return id;
}

async function replayFor(groupId: string): Promise<{ status: number; replay: ReplayData | null }> {
  const cookie = `member_session=${memberCookieValue('Ana', ANA, undefined, groupId)}`;
  const res = await GET(makeRequest('GET', 'http://localhost/api/replay', undefined, { Cookie: cookie }));
  const body = await res.json();
  return { status: res.status, replay: body.replay ?? null };
}

beforeEach(() => {
  resetMockStore();
  setupAdminPin();
  for (const f of FLAGS) {
    saved[f] = process.env[f];
    process.env[f] = 'true';
  }
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-06T12:00:00-08:00'));

  seedGroup(A, { name: 'Alpha Club' });
  seedGroup(B, { name: 'Beta Club' });
  seedMember('Ana', { id: ANA });
  seedMembership(A, ANA, { name: 'Ana' });
  seedMembership(B, ANA, { name: 'Ana' });

  // Club A: three nights, Ana at all three with Kento (who said yes to being named)
  // and Sindhu (who did not). Two tubes a night.
  seedMember('Kento', { id: 'm-kento', statsPrivacy: { clubComparison: true, promptedAt: '2026-06-01T00:00:00Z' } });
  seedMember('Sindhu', { id: 'm-sindhu', statsPrivacy: { clubComparison: false, promptedAt: '2026-06-01T00:00:00Z' } });
  seedMembership(A, 'm-kento', { name: 'Kento' });
  seedMembership(A, 'm-sindhu', { name: 'Sindhu' });
  for (const d of ['2026-03-05', '2026-03-12', '2026-03-19']) {
    const id = night(A, d, { birdUsages: [{ purchaseId: 'pool', purchaseName: 'Shuttles', tubes: 2, costPerTube: 30, totalBirdCost: 60 }] });
    seedPlayer(id, 'Ana', { memberId: ANA, groupId: A });
    seedPlayer(id, 'Kento', { memberId: 'm-kento', groupId: A });
    seedPlayer(id, 'Sindhu', { memberId: 'm-sindhu', groupId: A });
  }
  seedDoc('birds', { id: 'p-a', groupId: A, name: 'Victor Master No.3', tubes: 30, totalCost: 900, costPerTube: 30, date: '2026-02-01' });

  // Club B: one night, five tubes, and a night LAST year that must not count.
  const b = night(B, '2026-05-07', { birdUsages: [{ purchaseId: 'pool', purchaseName: 'Shuttles', tubes: 5, costPerTube: 30, totalBirdCost: 150 }] });
  seedPlayer(b, 'Ana', { memberId: ANA, groupId: B });
  const old = night(B, '2025-05-08');
  seedPlayer(old, 'Ana', { memberId: ANA, groupId: B });
});

afterEach(() => {
  vi.useRealTimers();
  for (const f of FLAGS) {
    if (saved[f] === undefined) delete process.env[f];
    else process.env[f] = saved[f];
  }
});

describe('GET /api/replay', () => {
  it('club A sees club A’s year, and none of club B’s', async () => {
    const { status, replay } = await replayFor(A);
    expect(status).toBe(200);
    expect(replay).not.toBeNull();
    expect(replay!.club).toBe('Alpha Club');
    expect(replay!.season).toBe(2026);
    expect(replay!.hours).toMatchObject({ nights: 3, hours: 6 });
    expect(replay!.shuttles).toMatchObject({ tubes: 6, shuttles: 72, clubShuttle: 'Victor Master No.3' });
  });

  it('club B sees club B’s year, and only this year', async () => {
    const { replay } = await replayFor(B);
    expect(replay!.club).toBe('Beta Club');
    expect(replay!.hours).toMatchObject({ nights: 1, hours: 2 });
    expect(replay!.shuttles).toMatchObject({ tubes: 5, clubShuttle: null });
    expect(replay!.regulars).toEqual([]);
  });

  it('names only regulars who said yes to club comparison', async () => {
    const { replay } = await replayFor(A);
    expect(replay!.regulars).toEqual([{ memberId: 'm-kento', name: 'Kento', together: 3 }]);
  });

  it('carries no money: no cost field anywhere in the answer', async () => {
    const { replay } = await replayFor(A);
    expect(JSON.stringify(replay)).not.toMatch(/cost|price|paid|owed|\$/i);
  });

  it('outside the Replay weeks there is no Replay', async () => {
    vi.setSystemTime(new Date('2026-08-01T12:00:00-07:00'));
    const { status, replay } = await replayFor(A);
    expect(status).toBe(200);
    expect(replay).toBeNull();
  });

  it('a member with no night played this season has no Replay', async () => {
    seedMember('Viktor', { id: 'm-viktor' });
    seedMembership(A, 'm-viktor', { name: 'Viktor' });
    const cookie = `member_session=${memberCookieValue('Viktor', 'm-viktor', undefined, A)}`;
    const res = await GET(makeRequest('GET', 'http://localhost/api/replay', undefined, { Cookie: cookie }));
    expect((await res.json()).replay).toBeNull();
  });

  it('the racket pack holds a card per string this club strung for her, the bag’s string first', async () => {
    seedDoc('playerGear', {
      id: `gear-${ANA}`,
      memberId: ANA,
      items: [
        { id: 'r1', catalogId: null, category: 'racket', label: 'Nanoflare 1000Z' },
        { id: 's1', catalogId: 'string-yx-abite', category: 'string', label: 'Yonex Aerobite', tensionLbs: 28 },
      ],
    });
    const strung = (at: string) => [{ status: 'strung', at, by: null }];
    const jobBase = { memberId: ANA, memberName: 'Ana', status: 'picked_up', racketLabel: 'Nanoflare 1000Z', tensionMains: 26, tensionCrosses: 26 };
    seedDoc('stringingJobs', { ...jobBase, id: 'ja1', groupId: A, jobNo: 'J-0001', stringLabel: 'BG80', history: strung('2026-04-01T19:00:00-07:00') });
    seedDoc('stringingJobs', { ...jobBase, id: 'ja2', groupId: A, jobNo: 'J-0002', stringLabel: 'BG80', history: strung('2026-08-01T19:00:00-07:00') });
    seedDoc('stringingJobs', { ...jobBase, id: 'jb1', groupId: B, jobNo: 'J-0001', stringLabel: 'Exbolt 63', history: strung('2026-05-01T19:00:00-07:00') });

    const a = (await replayFor(A)).replay!;
    expect(a.racket?.strings?.map((s) => [s.label, s.inRacket, s.times])).toEqual([
      ['Yonex Aerobite', true, 0],
      ['Yonex BG80', false, 2],
    ]);
    const b = (await replayFor(B)).replay!;
    expect(b.racket?.strings?.map((s) => [s.label, s.times])).toEqual([
      ['Yonex Aerobite', 0],
      ['Yonex Exbolt 63', 1],
    ]);
  });

  it('flag off: 404', async () => {
    process.env.NEXT_PUBLIC_FLAG_REPLAY = 'false';
    const { status } = await replayFor(A);
    expect(status).toBe(404);
  });

  it('signed out: 401', async () => {
    const res = await GET(makeRequest('GET', 'http://localhost/api/replay'));
    expect(res.status).toBe(401);
  });
});
