import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { POST as postJob, toPlayerJob } from '@/app/api/stringing/jobs/route';
import { PATCH as patchJob } from '@/app/api/stringing/jobs/[id]/route';
import { sidesColour, sidesLabel, splitSides, jobSides } from '@/lib/stringingSides';
import { benchColours, parseShelf } from '@/lib/stringShelf';
import { STRING_PALETTE } from '@/lib/stringPalette';
import { summarizeStringStock } from '@/lib/stringStock';
import type { StringingJob, StringPurchase } from '@/lib/types';
import { resetMockStore, getStore, seedMember, seedDoc, makeAdminRequest, makeRequest, memberCookieValue, setupAdminPin, seedTestAdminMember } from './helpers';

/**
 * Picking the strings and the colour (docs/plans/stringing-string-pickers.md;
 * Grant, 2026-12-04: "I have no clear way to pick and select the string for
 * main and cross", "Player can't pick the colour and I can't specify them
 * either"). A hybrid is still stored as "mains / crosses" and a colour as its
 * English name; what changed is that both are picked, not typed.
 */

describe('one stored label and one stored colour, from two sides', () => {
  it('joins a hybrid the way the shelf reads it, and leaves one string alone', () => {
    expect(sidesLabel('BG80', 'BG65')).toBe('BG80 / BG65');
    expect(sidesLabel(' BG80 ', '')).toBe('BG80');
    expect(sidesLabel('BG80', null)).toBe('BG80');
    expect(sidesLabel('BG80', 'bg80')).toBe('BG80');
    // It round-trips through the one reader.
    const sides = splitSides(sidesLabel('BG80', 'BG65'), sidesColour('Yellow', 'White'));
    expect(sides).toMatchObject({ hybrid: true, mains: { string: 'BG80', colour: 'yellow' }, crosses: { string: 'BG65', colour: 'white' } });
  });

  it('joins two colours as a set, and keeps one colour as one', () => {
    expect(sidesColour('Yellow', 'White')).toBe('Yellow / White');
    expect(sidesColour('Yellow', 'Yellow')).toBe('Yellow');
    expect(sidesColour('Yellow', '')).toBe('Yellow');
    expect(sidesColour('', 'White')).toBe('White');
    expect(sidesColour('', '')).toBe('');
  });

  it('a picked hybrid takes half a set of each string, each from its own colour', () => {
    const buy = (label: string, color: string): StringPurchase => ({
      id: `sp-${label}`, kind: 'stringPurchase', label, unit: 'reel', units: 1, metresPerUnit: 200, totalCostCents: 20000,
      date: '2026-10-01', createdAt: '2026-10-01T00:00:00Z', createdBy: 'a', color: color as never,
    });
    const stock = summarizeStringStock({
      offered: ['BG80', 'BG65'], links: {}, catalog: new Map(), purchases: [buy('BG80', 'yellow'), buy('BG65', 'white')],
      jobs: [{ id: 'h', stringLabel: sidesLabel('BG80', 'BG65'), stringColor: sidesColour('Yellow', 'White'), status: 'picked_up', strungAt: '2026-11-10T03:00:00Z' }],
    });
    const line = (l: string) => stock.lines.find((x) => x.label === l)!;
    expect(line('BG80').usedSets).toBe(0.5);
    expect(line('BG65').usedSets).toBe(0.5);
    expect(line('BG80').byColour.find((c) => c.color === 'yellow')?.usedSets).toBe(0.5);
    expect(line('BG65').byColour.find((c) => c.color === 'white')?.usedSets).toBe(0.5);
    expect(jobSides({ stringLabel: 'BG80 / BG65', stringColor: 'Yellow / White', tensionMains: 24, tensionCrosses: 26 })).toMatchObject({
      customStrings: true, mains: { string: 'BG80', colour: 'yellow' }, crosses: { string: 'BG65', colour: 'white' },
    });
  });
});

describe('the colours the bench may record', () => {
  const shelf = parseShelf({ strings: ['BG80', 'BG65'], colours: { BG80: ['white', 'yellow'] } });

  it('are the club’s reel colours for the string when it has set them', () => {
    expect(benchColours(shelf, 'bg80').map((c) => c.name)).toEqual(['White', 'Yellow']);
  });

  it('are the whole palette otherwise: a string with none set, one not on the shelf, or no shelf at all', () => {
    expect(benchColours(shelf, 'BG65')).toHaveLength(STRING_PALETTE.length);
    expect(benchColours(shelf, 'Aerobite')).toHaveLength(STRING_PALETTE.length);
    expect(benchColours(null, 'BG80')).toHaveLength(STRING_PALETTE.length);
    expect(benchColours(null, 'BG80').every((c) => c.name && c.fill)).toBe(true);
  });
});

describe('the bench says the colour', () => {
  const BASE = 'http://localhost:3000/api';
  let lin: { id: string };
  const jobs = () => (getStore()['stringingJobs'] ?? []) as StringingJob[];
  const create = (body: Record<string, unknown>) =>
    postJob(makeAdminRequest('POST', `${BASE}/stringing/jobs`, {
      memberId: lin.id, memberName: 'Lin', racketLabel: 'Astrox 88D', stringLabel: 'BG80', tensionMains: 24, tensionCrosses: 26, ...body,
    }));
  const bench = (body: Record<string, unknown>) =>
    patchJob(makeAdminRequest('PATCH', `${BASE}/stringing/jobs/job-1`, { memberId: lin.id, ...body }), { params: Promise.resolve({ id: 'job-1' }) } as never);
  const seedJob = (o: Partial<StringingJob> = {}) => seedDoc('stringingJobs', {
    id: 'job-1', groupId: 'bpm', memberId: lin.id, memberName: 'Lin', jobNo: 'J-0001', racketLabel: 'Astrox', stringLabel: 'BG80',
    status: 'received', priceCents: 3000, paidAt: null, tensionMains: 24, tensionCrosses: 26, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
    stringerId: null, stringerName: null, archivedAt: null, pendingEdit: null, acceptedAt: null, sessionId: null, history: [], ...o,
  });

  beforeEach(async () => {
    resetMockStore();
    setupAdminPin();
    process.env.NEXT_PUBLIC_FLAG_STRINGING = 'true';
    await seedTestAdminMember();
    lin = seedMember('Lin');
  });
  afterEach(() => { delete process.env.NEXT_PUBLIC_FLAG_STRINGING; });

  it('a new job carries its colour, and a hybrid its two', async () => {
    expect((await create({ stringColor: ' White ' })).status).toBe(201);
    expect((await create({ stringLabel: 'BG80 / BG65', stringColor: 'Yellow / White' })).status).toBe(201);
    expect(jobs().map((j) => [j.stringLabel, j.stringColor])).toEqual([['BG80', 'White'], ['BG80 / BG65', 'Yellow / White']]);
    // The player sees it, as they see one they asked for.
    expect(toPlayerJob(jobs()[0])).toMatchObject({ stringColor: 'White' });
  });

  it('no colour is no field, the player’s own string names none, and a silly one is refused', async () => {
    expect((await create({ stringColor: '  ' })).status).toBe(201);
    expect((await create({ stringColor: 'White', ownString: true })).status).toBe(201);
    expect(jobs().every((j) => !('stringColor' in j))).toBe(true);
    expect((await create({ stringColor: 'x'.repeat(65) })).status).toBe(400);
    expect((await create({ stringColor: 7 })).status).toBe(400);
    expect(jobs()).toHaveLength(2);
  });

  it('the job page sets, changes and clears it, and the price is untouched', async () => {
    seedJob();
    expect((await bench({ stringColor: 'Yellow' })).status).toBe(200);
    expect(jobs()[0]).toMatchObject({ stringColor: 'Yellow', priceCents: 3000 });
    expect((await bench({ stringColor: 'White' })).status).toBe(200);
    expect(jobs()[0].stringColor).toBe('White');
    expect((await bench({ stringColor: null })).status).toBe(200);
    expect(jobs()[0]).not.toHaveProperty('stringColor');
    expect((await bench({ stringColor: 'x'.repeat(65) })).status).toBe(400);
  });

  it('a stringer who is not an admin cannot change it', async () => {
    seedJob();
    const kento = seedMember('Kento', { canString: true });
    const res = await patchJob(
      makeRequest('PATCH', `${BASE}/stringing/jobs/job-1`, { memberId: lin.id, stringColor: 'Red' }, { Cookie: `member_session=${memberCookieValue('Kento', kento.id)}` }),
      { params: Promise.resolve({ id: 'job-1' }) } as never,
    );
    expect([401, 403]).toContain(res.status);
    expect(jobs()[0]).not.toHaveProperty('stringColor');
  });
});
