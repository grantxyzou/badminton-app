import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resetMockStore, getStore, seedDoc, seedGroup, seedMember, seedMembership, seedSession, makeRequest } from './helpers';

/**
 * Organiser alerts (docs/plans/organiser-pager.md, slice 1): a payment in
 * review and shuttles running low reach the club's organisers, once, in the
 * day, with words that name no person and no amount.
 */

const sent = vi.hoisted(() => [] as Array<{ ids: string[]; payload: { title: string; body: string; url?: string; tag?: string } }>);
vi.mock('@/lib/push', () => ({
  sendPushToMembers: vi.fn(async (ids: string[], payload: { title: string; body: string }) => {
    sent.push({ ids: [...ids], payload });
    return { sent: ids.length, failed: 0, removed: 0 };
  }),
}));

import { alertPaymentReview, runShuttleAlert, PAYMENT_REVIEW_QUIET_MS } from '@/lib/organiserAlerts';
import { POST as inbound } from '@/app/api/payments/etransfer/route';
import { mintPaymentsKey } from '@/lib/paymentsInbox';
import { runTick, TICK_JOBS } from '@/lib/tick';

const FLAG = 'NEXT_PUBLIC_FLAG_ORGANISER_ALERTS';
/** 2 p.m. in Vancouver, and 3 a.m. the next morning. */
const DAY = Date.parse('2026-10-08T14:00:00-07:00');
const NIGHT = Date.parse('2026-10-09T03:00:00-07:00');
const HOUR = 60 * 60 * 1000;

const notices = (type: string) =>
  ((getStore()['insights'] ?? []) as Array<Record<string, unknown>>).filter((r) => r.kind === 'notice' && r.type === type);
const alertsDoc = () =>
  ((getStore()['clubSettings'] ?? []) as Array<Record<string, unknown>>).find((r) => r.kind === 'organiserAlerts');

let owner: { id: string };
let admin: { id: string };
let player: { id: string };

/** Ten tubes bought, and `used` tubes a week over the last four sessions. */
function seedShuttles(bought: number, usedPerSession: number) {
  seedDoc('birds', { id: 'p1', date: '2026-08-01', tubes: bought, totalCost: bought * 30, costPerTube: 30, groupId: 'bpm' });
  for (let i = 1; i <= 4; i += 1) {
    const at = new Date(DAY - i * 7 * 24 * HOUR).toISOString();
    seedSession(`session-w${i}`, { datetime: at, birdUsages: [{ purchaseId: 'pool', tubes: usedPerSession, costPerTube: 30, totalBirdCost: usedPerSession * 30 }] });
  }
}

beforeEach(() => {
  resetMockStore();
  sent.length = 0;
  process.env[FLAG] = 'true';
  seedGroup('bpm', { name: 'BPM Core' });
  owner = seedMember('Viktor');
  admin = seedMember('Carolina');
  player = seedMember('Akane');
  seedMembership('bpm', owner.id, { name: 'Viktor', role: 'owner' });
  seedMembership('bpm', admin.id, { name: 'Carolina', role: 'admin' });
  seedMembership('bpm', player.id, { name: 'Akane' });
});

afterEach(() => {
  delete process.env[FLAG];
});

describe('alertPaymentReview', () => {
  it('tells the organisers, and only them, with a push and a notice', async () => {
    await alertPaymentReview('bpm', DAY);
    expect(notices('payment_review').map((n) => n.memberId)).toEqual([owner.id]);
    expect(sent).toHaveLength(1);
    expect(sent[0].ids).toEqual([owner.id]);
    expect(sent[0].payload.url).toMatch(/\/\?tab=admin&view=etransfers$/);
    // Told apart from a member's own push on a lock screen.
    expect(sent[0].payload.title).toMatch(/^Organiser: /);
    expect(sent[0].payload.tag).toBe('payment-review');
  });

  it('names no person and no amount (the lock-screen rule)', async () => {
    await alertPaymentReview('bpm', DAY);
    const words = `${sent[0].payload.title} ${sent[0].payload.body}`;
    expect(words).not.toMatch(/\d|\$/);
    expect(words).not.toMatch(/Viktor|Carolina|Akane/);
    const row = notices('payment_review')[0];
    // The notice is the type and nothing else: no name, text or count rides along.
    for (const field of ['memberName', 'text', 'count', 'club']) expect(row).not.toHaveProperty(field);
  });

  it('sends one alert for every review inside the hour, and a new one after it', async () => {
    await alertPaymentReview('bpm', DAY);
    await alertPaymentReview('bpm', DAY + 5 * 60 * 1000);
    await alertPaymentReview('bpm', DAY + PAYMENT_REVIEW_QUIET_MS - 1);
    expect(sent).toHaveLength(1);
    expect(notices('payment_review')).toHaveLength(1);
    await alertPaymentReview('bpm', DAY + PAYMENT_REVIEW_QUIET_MS);
    expect(sent).toHaveLength(2);
    expect(notices('payment_review')).toHaveLength(2);
  });

  it('at night writes the notice and sends no push', async () => {
    await alertPaymentReview('bpm', NIGHT);
    expect(notices('payment_review')).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it('does nothing with the flag off', async () => {
    delete process.env[FLAG];
    await alertPaymentReview('bpm', DAY);
    expect(notices('payment_review')).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(alertsDoc()).toBeUndefined();
  });

  it('never throws, even when the club cannot be read', async () => {
    const groups = await import('@/lib/groups');
    const spy = vi.spyOn(groups, 'listOrganisers').mockRejectedValueOnce(new Error('boom'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(alertPaymentReview('bpm', DAY)).resolves.toBeUndefined();
    spy.mockRestore();
    quiet.mockRestore();
  });

  it('leaves another kind of doc under its id alone', async () => {
    seedDoc('clubSettings', { id: 'organiser-alerts', kind: 'somethingElse', groupId: 'bpm', keep: true });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await alertPaymentReview('bpm', DAY);
    quiet.mockRestore();
    const row = ((getStore()['clubSettings'] ?? []) as Array<Record<string, unknown>>).find((r) => r.id === 'organiser-alerts');
    expect(row).toMatchObject({ kind: 'somethingElse', keep: true });
    expect(sent).toHaveLength(0);
  });
});

describe('a forwarded e-transfer nobody can match', () => {
  const email = (id: string) => ({
    messageId: `<${id}@interac>`,
    from: '"Interac e-Transfer" <notify@payments.interac.ca>',
    subject: 'INTERAC e-Transfer: Somebody Unknown sent you money.',
    body: 'Hi,\nSomebody Unknown has sent you $12.00 (CAD).',
    date: '2026-10-03T12:00:00Z',
    authResults: 'mx.google.com; dkim=pass header.i=@payments.interac.ca; spf=pass; dmarc=pass header.from=payments.interac.ca',
  });

  it('files the review row and alerts the organisers once, not again for the same email', async () => {
    const key = await mintPaymentsKey('bpm');
    const post = (id: string) => inbound(makeRequest('POST', 'http://localhost:3000/api/payments/etransfer', email(id), { 'x-payments-key': key }));
    const first = await post('a');
    expect(await first.json()).toMatchObject({ status: 'review', duplicate: false });
    expect(notices('payment_review')).toHaveLength(1);
    const again = await post('a');
    expect(await again.json()).toMatchObject({ duplicate: true });
    expect(notices('payment_review')).toHaveLength(1);
  });

  it('files an unauthenticated email for review and alerts nobody', async () => {
    const key = await mintPaymentsKey('bpm');
    const res = await inbound(makeRequest('POST', 'http://localhost:3000/api/payments/etransfer', { ...email('forged'), authResults: 'mx.google.com; dkim=fail; spf=fail; dmarc=fail' }, { 'x-payments-key': key }));
    expect(await res.json()).toMatchObject({ status: 'review', duplicate: false });
    expect(notices('payment_review')).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});

describe('runShuttleAlert', () => {
  it('alerts once when the club is under two weeks of shuttles, and not on the next tick', async () => {
    seedShuttles(9, 2); // 9 − 8 used = 1 tube, at 2 a week
    expect(await runShuttleAlert('bpm', DAY)).toEqual({ alerted: 1, cleared: 0 });
    expect(notices('shuttles_low').map((n) => n.memberId)).toEqual([owner.id]);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.tag).toBe('shuttles-low');
    expect(await runShuttleAlert('bpm', DAY + HOUR)).toEqual({ alerted: 0, cleared: 0 });
    expect(sent).toHaveLength(1);
  });

  it('alerts again only after the club has been back above the line', async () => {
    seedShuttles(9, 2);
    await runShuttleAlert('bpm', DAY);
    seedDoc('birds', { id: 'p2', date: '2026-10-08', tubes: 20, totalCost: 600, costPerTube: 30, groupId: 'bpm' });
    expect(await runShuttleAlert('bpm', DAY + HOUR)).toEqual({ alerted: 0, cleared: 1 });
    expect(alertsDoc()?.shuttlesLowAt).toBeUndefined();
    // A stock-take writes most of it off: low again.
    seedDoc('birds', { id: 'a1', type: 'adjustment', date: '2026-10-08', delta: -20, groupId: 'bpm' });
    expect(await runShuttleAlert('bpm', DAY + 2 * HOUR)).toEqual({ alerted: 1, cleared: 0 });
    expect(sent).toHaveLength(2);
  });

  it('waits for the day: nothing at night, then the alert', async () => {
    seedShuttles(9, 2);
    expect(await runShuttleAlert('bpm', NIGHT)).toEqual({ alerted: 0, cleared: 0 });
    expect(notices('shuttles_low')).toHaveLength(0);
    expect(alertsDoc()).toBeUndefined();
    expect(await runShuttleAlert('bpm', NIGHT + 8 * HOUR)).toEqual({ alerted: 1, cleared: 0 });
  });

  it('says nothing with plenty of stock, or with no usage to measure against', async () => {
    seedShuttles(40, 2);
    expect(await runShuttleAlert('bpm', DAY)).toEqual({ alerted: 0, cleared: 0 });
    resetMockStore();
    seedMembership('bpm', owner.id, { name: 'Viktor', role: 'owner' });
    expect(await runShuttleAlert('bpm', DAY)).toEqual({ alerted: 0, cleared: 0 });
    expect(sent).toHaveLength(0);
  });

  it('does nothing with the flag off', async () => {
    delete process.env[FLAG];
    seedShuttles(9, 2);
    expect(await runShuttleAlert('bpm', DAY)).toEqual({ alerted: 0, cleared: 0 });
    expect(sent).toHaveLength(0);
  });

  it('is on the hourly tick', async () => {
    expect(TICK_JOBS.map((j) => j.name)).toContain('shuttleAlert');
    seedShuttles(9, 2);
    const run = await runTick(DAY, TICK_JOBS.filter((j) => j.name === 'shuttleAlert'), []);
    expect(run.jobs.shuttleAlert.totals.alerted).toBe(1);
  });
});
