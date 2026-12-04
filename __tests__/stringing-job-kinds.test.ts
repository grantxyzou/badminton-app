import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { POST as postJob, toPlayerJob } from '@/app/api/stringing/jobs/route';
import { PATCH as patchJob, DELETE as deleteJob } from '@/app/api/stringing/jobs/[id]/route';
import { GET as earningsGET } from '@/app/api/stringing/earnings/route';
import { discountCents, noChargeOf } from '@/lib/stringingCharge';
import { listPriceCents } from '@/lib/stringingListPrice';
import { isBillable } from '@/lib/stringingBilling';
import type { LedgerEntry, StringingJob } from '@/lib/types';
import { resetMockStore, getStore, seedMember, seedDoc, makeAdminRequest, makeRequest, memberCookieValue, setupAdminPin, seedTestAdminMember } from './helpers';

/**
 * JOB KINDS (docs/plans/stringing-job-kinds.md; Grant, 2026-12-04, on eleven
 * of his first seventeen jobs: "they were offered free", "Some are discounted",
 * "Some are for my own rackets"). A job is paid, given away (`noCharge:
 * 'free'`) or the stringer's own racket (`'mine'`); a paid job remembers the
 * shelf's price of the day (`listCents`), so a lower price is a discount.
 */

const BASE = 'http://localhost:3000/api';
let lin: { id: string };
const at = new Date(Date.now() - 2 * 86_400_000).toISOString();
const jobs = () => (getStore()['stringingJobs'] ?? []) as StringingJob[];
const job = (id = 'job-1') => jobs().find((j) => j.id === id)!;
const ledger = () => ((getStore()['ledger'] ?? []) as LedgerEntry[]).filter((e) => e.ref?.id === 'job-1');
const bench = (body: Record<string, unknown>, id = 'job-1') =>
  patchJob(makeAdminRequest('PATCH', `${BASE}/stringing/jobs/${id}`, { memberId: lin.id, ...body }), { params: Promise.resolve({ id }) } as never);
const create = (body: Record<string, unknown>) =>
  postJob(makeAdminRequest('POST', `${BASE}/stringing/jobs`, {
    memberId: lin.id, memberName: 'Lin', racketLabel: 'Astrox 88D', stringLabel: 'BG80', tensionMains: 24, tensionCrosses: 26, ...body,
  }));
const seedJob = (o: Partial<StringingJob> = {}) => seedDoc('stringingJobs', {
  id: 'job-1', groupId: 'bpm', memberId: lin.id, memberName: 'Lin', jobNo: 'J-0001', racketLabel: 'Astrox', stringLabel: 'BG80',
  status: 'picked_up', priceCents: null, paidAt: null, tensionMains: 24, tensionCrosses: 26, createdAt: at, updatedAt: at,
  stringerId: null, stringerName: null, archivedAt: null, pendingEdit: null, acceptedAt: null, sessionId: null,
  history: [{ status: 'strung', at, by: null }, { status: 'ready', at, by: null }, { status: 'picked_up', at, by: null }], ...o,
});

beforeEach(async () => {
  resetMockStore();
  setupAdminPin();
  process.env.NEXT_PUBLIC_FLAG_STRINGING = 'true';
  process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR = 'true';
  await seedTestAdminMember();
  lin = seedMember('Lin');
  seedDoc('clubSettings', {
    id: 'stringing-strings', groupId: 'bpm', strings: ['BG80', 'BG65'], links: {}, prices: { BG80: 2000, BG65: 1800 }, updatedAt: '', updatedBy: null,
  });
  seedDoc('clubSettings', { id: 'stringing-pricing', groupId: 'bpm', ownStringCents: 1000 });
  seedDoc('clubSettings', {
    id: 'sp-0000000000000bbb', groupId: 'bpm', kind: 'stringPurchase', label: 'BG80', unit: 'reel', units: 1, metresPerUnit: 200,
    totalCostCents: 20000, date: '2026-10-01', createdAt: '2026-10-01T00:00:00Z', createdBy: 'x',
  });
});
afterEach(() => {
  for (const k of ['NEXT_PUBLIC_FLAG_STRINGING', 'NEXT_PUBLIC_FLAG_LEDGER_MIRROR']) delete process.env[k];
});

describe('the rule', () => {
  it('a price always wins, and only the two marks count', () => {
    expect(noChargeOf({ priceCents: null, noCharge: 'free' })).toBe('free');
    expect(noChargeOf({ priceCents: 0, noCharge: 'mine' })).toBe('mine');
    expect(noChargeOf({ priceCents: 2000, noCharge: 'free' })).toBeNull();
    expect(noChargeOf({ priceCents: null })).toBeNull();
    expect(noChargeOf({ priceCents: null, noCharge: 'gift' as never })).toBeNull();
  });

  it('a discount is a paid price under the shelf price recorded with it', () => {
    expect(discountCents({ priceCents: 1200, listCents: 2000 })).toBe(800);
    expect(discountCents({ priceCents: 2500, listCents: 2000 })).toBe(0);
    expect(discountCents({ priceCents: 1200 })).toBe(0);
    expect(discountCents({ priceCents: null, listCents: 2000 })).toBe(0);
  });

  it('reads the shelf price: the string, the own-string rate, the dearer side of a hybrid', async () => {
    expect(await listPriceCents('bpm', { stringLabel: 'bg80' })).toBe(2000);
    expect(await listPriceCents('bpm', { stringLabel: 'Whatever', ownString: true })).toBe(1000);
    expect(await listPriceCents('bpm', { stringLabel: 'BG65 / BG80' })).toBe(2000);
    // One side the shelf does not price: no list price, so no discount is claimed.
    expect(await listPriceCents('bpm', { stringLabel: 'BG80 / Aerobite' })).toBeNull();
    expect(await listPriceCents('bpm', { stringLabel: 'Aerobite' })).toBeNull();
    expect(await listPriceCents('other', { stringLabel: 'BG80' })).toBeNull();
  });
});

describe('POST /api/stringing/jobs', () => {
  it('makes a free job with no price, and the player is told it is free', async () => {
    const res = await create({ noCharge: 'free' });
    expect(res.status).toBe(201);
    const made = jobs()[0];
    expect(made).toMatchObject({ noCharge: 'free', priceCents: null });
    expect(made).not.toHaveProperty('listCents');
    expect(toPlayerJob(made)).toMatchObject({ quote: null, free: true, amountDue: null });
    expect(isBillable({ ...made, status: 'picked_up' })).toBe(false);
  });

  it('records the shelf price beside a discounted one', async () => {
    expect((await create({ priceCents: 1200 })).status).toBe(201);
    expect(jobs()[0]).toMatchObject({ priceCents: 1200, listCents: 2000 });
    expect(toPlayerJob(jobs()[0])).not.toHaveProperty('free');
    // The player is never shown the list price or the discount.
    expect(toPlayerJob(jobs()[0])).not.toHaveProperty('listCents');
  });

  it('refuses a mark with a price, and a mark it does not know', async () => {
    expect((await create({ noCharge: 'mine', priceCents: 2000 })).status).toBe(400);
    expect((await create({ noCharge: 'gift' })).status).toBe(400);
    expect(jobs()).toHaveLength(0);
  });
});

describe('PATCH /api/stringing/jobs/[id]', () => {
  it('marks a not-priced job free, then back', async () => {
    seedJob();
    expect((await bench({ noCharge: 'free' })).status).toBe(200);
    expect(job()).toMatchObject({ noCharge: 'free', priceCents: null });
    expect((await bench({ noCharge: null })).status).toBe(200);
    expect(job()).not.toHaveProperty('noCharge');
  });

  it('making a priced, unpaid job free takes its price and its charge with it', async () => {
    seedJob({ status: 'ready', priceCents: 3000 });
    // Touch it once so the ledger holds the charge the job owes.
    expect((await bench({ status: 'picked_up' })).status).toBe(200);
    expect(ledger().filter((e) => e.kind === 'charge')).toHaveLength(1);
    expect((await bench({ noCharge: 'mine' })).status).toBe(200);
    expect(job()).toMatchObject({ noCharge: 'mine', priceCents: null });
    expect(job()).not.toHaveProperty('listCents');
    expect(isBillable(job())).toBe(false);
    // The charge is reversed, never left standing against nobody.
    const net = ledger().filter((e) => e.account === 'member_owed').reduce((n, e) => n + e.amountCents, 0);
    expect(net).toBe(0);
  });

  it('never makes a PAID job free underneath its payment', async () => {
    seedJob({ priceCents: 3000, paidAt: at, paidVia: 'manual' });
    const res = await bench({ noCharge: 'free' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('job_paid');
    expect(job()).toMatchObject({ priceCents: 3000, paidAt: at });
  });

  it('a price makes a marked job a paid one, with the shelf price beside it', async () => {
    seedJob({ noCharge: 'free' });
    expect((await bench({ priceCents: 1200, paid: true })).status).toBe(200);
    const j = job();
    expect(j).toMatchObject({ priceCents: 1200, listCents: 2000, paidVia: 'manual' });
    expect(j).not.toHaveProperty('noCharge');
    expect(typeof j.paidAt).toBe('string');
    // Paid in one move: the ledger holds the charge and the payment, netting to nothing owed.
    const net = ledger().filter((e) => e.account === 'member_owed').reduce((n, e) => n + e.amountCents, 0);
    expect(net).toBe(0);
    expect(ledger().some((e) => e.kind === 'payment')).toBe(true);
  });

  it('refuses a mark and a price in one body, and a mark it does not know', async () => {
    seedJob();
    expect((await bench({ noCharge: 'free', priceCents: 1500 })).status).toBe(400);
    expect((await bench({ noCharge: 'gift' })).status).toBe(400);
    expect(job()).not.toHaveProperty('noCharge');
  });

  it('a stringer who is not an admin cannot mark a job', async () => {
    seedJob();
    const kento = seedMember('Kento', { canString: true });
    const res = await patchJob(
      makeRequest('PATCH', `${BASE}/stringing/jobs/job-1`, { memberId: lin.id, noCharge: 'free' }, { Cookie: `member_session=${memberCookieValue('Kento', kento.id)}` }),
      { params: Promise.resolve({ id: 'job-1' }) } as never,
    );
    expect([401, 403]).toContain(res.status);
    expect(job()).not.toHaveProperty('noCharge');
  });
});

describe('the security review of this change (2026-12-04)', () => {
  it('a job made free after its invoice went out is never chased', async () => {
    const { runInvoiceReminders } = await import('@/lib/stringingInvoiceRemind');
    const sent = new Date(Date.now() - 4 * 86_400_000).toISOString();
    seedJob({ status: 'ready', priceCents: 3000, billOn: 'invoice', invoice: { no: 'INV-0001', amountCents: 3000, sentAt: sent, lastSentAt: sent, sentBy: 'x' } as never });
    // The control: the same invoice on a job that still owes IS chased.
    seedJob({ id: 'job-owes', jobNo: 'J-0002', status: 'ready', priceCents: 3000, billOn: 'invoice', invoice: { no: 'INV-0002', amountCents: 3000, sentAt: sent, lastSentAt: sent, sentBy: 'x' } as never });
    expect((await bench({ noCharge: 'free' })).status).toBe(200);
    await runInvoiceReminders('bpm', Date.now());
    expect(job('job-owes').invoice).toHaveProperty('playerRemindedAt');
    expect(job().invoice).not.toHaveProperty('playerRemindedAt');
  });

  it('a job ticked paid with no price can still be sorted free, and the tick goes with it', async () => {
    seedJob({ paidAt: at, paidVia: 'manual' });
    expect((await bench({ noCharge: 'mine' })).status).toBe(200);
    expect(job()).toMatchObject({ noCharge: 'mine', priceCents: null, paidAt: null });
    expect(ledger()).toEqual([]);
  });

  it('a job ticked paid with no price takes its first price, and the ledger gets the charge and the payment', async () => {
    seedJob({ paidAt: at, paidVia: 'manual' });
    expect((await bench({ priceCents: 1200, paid: true })).status).toBe(200);
    expect(job()).toMatchObject({ priceCents: 1200, paidAt: at });
    expect(ledger().map((e) => e.kind).sort()).toEqual(['charge', 'payment']);
    expect(ledger().reduce((n, e) => n + e.amountCents, 0)).toBe(0);
  });

  it('a job stored at $0 is sorted Paid in one move, with no ask', async () => {
    seedJob({ priceCents: 0 });
    expect((await bench({ priceCents: 1200, paid: true })).status).toBe(200);
    expect(job()).toMatchObject({ priceCents: 1200, paidVia: 'manual' });
  });

  it('a new price on a job the player was told is free still needs their answer', async () => {
    seedJob({ status: 'ready', noCharge: 'free' });
    const res = await bench({ priceCents: 3000 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('confirm_required');
    expect(job()).toMatchObject({ noCharge: 'free', priceCents: null });
  });

  it('a walk-up’s applied price takes the mark off', async () => {
    seedDoc('stringingJobs', {
      id: 'job-w', groupId: 'bpm', memberId: '~walkup:0123456789abcdef', walkUp: true, memberName: 'Tai', jobNo: 'J-0002', racketLabel: 'Astrox', stringLabel: 'BG80',
      status: 'received', priceCents: null, noCharge: 'free', paidAt: null, tensionMains: 24, tensionCrosses: 26, createdAt: at, updatedAt: at,
      stringerId: null, stringerName: null, archivedAt: null, pendingEdit: null, acceptedAt: null, sessionId: null, history: [],
    });
    const res = await patchJob(
      makeAdminRequest('PATCH', `${BASE}/stringing/jobs/job-w`, { memberId: '~walkup:0123456789abcdef', propose: { priceCents: 3000, stringLabel: 'BG80', tensionMains: 24, tensionCrosses: 26, reason: 'agreed at the counter' } }),
      { params: Promise.resolve({ id: 'job-w' }) } as never,
    );
    expect(res.status).toBe(200);
    expect(job('job-w')).toMatchObject({ priceCents: 3000 });
    expect(job('job-w')).not.toHaveProperty('noCharge');
  });

  it('a deleted discounted job keeps its discount, and a deleted free own-string job stays given away', async () => {
    const months = async () => (await (await earningsGET(makeAdminRequest('GET', `${BASE}/stringing/earnings`))).json()).months as Array<{ discountCents: number; free: { jobs: number; sets: number } }>;
    seedJob({ archivedAt: at, priceCents: 1200, listCents: 2000, paidAt: at, paidVia: 'manual' });
    seedJob({ id: 'job-2', jobNo: 'J-0002', archivedAt: at, ownString: true, noCharge: 'free' });
    for (const id of ['job-1', 'job-2']) {
      const res = await deleteJob(makeAdminRequest('DELETE', `${BASE}/stringing/jobs/${id}`, { memberId: lin.id, confirm: true }), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(200);
    }
    const ms = await months();
    expect(ms.reduce((n, m) => n + m.discountCents, 0)).toBe(800);
    expect(ms.reduce((n, m) => n + m.free.jobs, 0)).toBe(1);
    // The player's own string: given away, and no set off the shelf.
    expect(ms.reduce((n, m) => n + m.free.sets, 0)).toBe(0);
  });
});

describe('Earnings, end to end', () => {
  const months = async () => (await (await earningsGET(makeAdminRequest('GET', `${BASE}/stringing/earnings`))).json()).months as Array<Record<string, never>>;
  const sum = (ms: Array<Record<string, never>>, f: (m: Record<string, never>) => number) => ms.reduce((n, m) => n + f(m), 0);

  it('a not-priced job is listed to sort; sorted free, it moves to given away and stays there when deleted', async () => {
    seedJob({ archivedAt: at });
    let ms = await months();
    expect(sum(ms, (m) => m.unpricedJobs)).toBe(1);
    expect(ms.flatMap((m) => m.unpriced as never[])).toEqual([expect.objectContaining({ jobId: 'job-1', memberId: lin.id, who: 'Lin', string: 'BG80' })]);
    expect(sum(ms, (m) => m.stringCostCents)).toBe(1000);

    expect((await bench({ noCharge: 'free' })).status).toBe(200);
    ms = await months();
    expect(sum(ms, (m) => m.unpricedJobs)).toBe(0);
    expect(sum(ms, (m) => m.jobs)).toBe(0);
    expect(sum(ms, (m) => m.stringCostCents)).toBe(0);
    expect(sum(ms, (m) => (m.free as { costCents: number }).costCents)).toBe(1000);

    const del = await deleteJob(makeAdminRequest('DELETE', `${BASE}/stringing/jobs/job-1`, { memberId: lin.id, confirm: true }), { params: Promise.resolve({ id: 'job-1' }) });
    expect(del.status).toBe(200);
    ms = await months();
    expect(sum(ms, (m) => (m.free as { jobs: number }).jobs)).toBe(1);
    expect(sum(ms, (m) => (m.free as { costCents: number }).costCents)).toBe(1000);
  });

  it('a discounted paid job is paid work, with the discount said', async () => {
    seedJob({ priceCents: 1200, listCents: 2000, paidAt: at, paidVia: 'manual' });
    const ms = await months();
    expect(sum(ms, (m) => m.workCents)).toBe(1200);
    expect(sum(ms, (m) => m.discountCents)).toBe(800);
    expect(sum(ms, (m) => m.discountJobs)).toBe(1);
  });
});
