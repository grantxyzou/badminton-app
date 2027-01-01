import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  resetMockStore, getStore, setupAdminPin, seedTestAdminMember, seedGroup, seedMembership, seedMember, seedSession, seedPlayer, seedDoc,
  makeRequest, adminCookieValue, memberCookieValue, ADMIN_MEMBER_ID,
} from './helpers';
import { GET } from '@/app/api/admin/assist/payer/route';

/** Who an unknown e-transfer might be from, over two clubs (docs/plans/organiser-assistant.md, job 6). The one job that sends names. */
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
const says = (reply: unknown) => create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] });
const FLAG = 'NEXT_PUBLIC_FLAG_MULTI_GROUP';
let ip = 0;
const ask = (groupId: string, paymentId = `${groupId}:etx:1`, cookie = `admin_session=${adminCookieValue({ groupId })}`) =>
  GET(makeRequest('GET', `http://localhost/api/admin/assist/payer?paymentId=${encodeURIComponent(paymentId)}`, undefined, { Cookie: cookie, 'X-Client-IP': `10.9.3.${++ip}` }));
const facts = () => JSON.parse((create.mock.calls[0][0] as { messages: { content: string }[] }).messages[0].content);
const payment = (groupId: string, over = {}) =>
  seedDoc('payments', {
    id: `${groupId}:etx:1`, groupId, source: 'etransfer', senderName: 'JONATHAN SMITH', amountCents: 1200, memo: 'secret memo', subject: 's',
    receivedAt: '2027-01-01T00:00:00Z', authenticated: true, status: 'review', reason: 'unknown_sender', allocations: [], createdAt: '2027-01-01T00:00:00Z', ...over,
  });

function club(groupId: string, owing: string[], clear: string[] = []) {
  seedGroup(groupId);
  seedMembership(groupId, ADMIN_MEMBER_ID, { name: `Admin ${groupId}`, role: 'owner' });
  const s = `${groupId}:session-2026-12-31`;
  seedSession(s, { groupId, datetime: '2026-12-31T20:00:00-07:00', settled: { at: '2027-01-01T05:00:00Z', costPerPerson: 12, totalCost: 24, courtTotal: 24, birdTotal: 0, playerCount: 2, playerNames: [] } });
  for (const n of [...owing, ...clear]) {
    seedMember(n, { id: `m-${n}` });
    seedMembership(groupId, `m-${n}`, { name: n });
    seedPlayer(s, n, { groupId, id: `row-${n}`, memberId: `m-${n}`, owedAmount: 12, settledAt: '2027-01-01T05:00:00Z', paid: clear.includes(n) });
  }
}

beforeEach(async () => {
  resetMockStore();
  setupAdminPin();
  await seedTestAdminMember();
  process.env[FLAG] = 'true';
  process.env.ANTHROPIC_API_KEY = 'test-key';
  create.mockReset();
  club('club-a', ['Jon', 'Viktor', 'Known'], ['Paid']);
  club('club-b', ['Akane']);
  seedDoc('clubSettings', { id: 'club-a:alias-1', groupId: 'club-a', kind: 'alias', appName: 'Known', etransferName: 'K NOWN', memberId: 'm-Known' });
  payment('club-a');
});
afterEach(() => {
  delete process.env[FLAG];
  delete process.env.ANTHROPIC_API_KEY;
});

describe('GET /api/admin/assist/payer', () => {
  it("sends the bank name and this club's unmatched debtors, and nothing else", async () => {
    says({ who: 'p1', why: 'short_form' });
    const { suggestion } = await (await ask('club-a')).json();
    expect(suggestion).toEqual({ name: 'Jon', why: 'short_form', amountFits: true, refs: ['row-Jon'] });
    expect(facts()).toEqual({ bankName: 'JONATHAN SMITH', people: [{ label: 'p1', name: 'Jon' }, { label: 'p2', name: 'Viktor' }] });
  });

  it('marks nobody paid and remembers nobody', async () => {
    says({ who: 'p1', why: 'short_form' });
    const before = JSON.stringify([getStore().players, getStore().payments]);
    await ask('club-a');
    expect(JSON.stringify([getStore().players, getStore().payments])).toBe(before);
    expect((getStore().clubSettings as { kind: string }[]).filter((d) => d.kind === 'alias')).toHaveLength(1);
    // The cached answer holds a label, never a name.
    expect(JSON.stringify((getStore().clubSettings as { kind: string }[]).filter((d) => d.kind === 'assist'))).not.toMatch(/Jon|JONATHAN/);
  });

  it('two payments open side by side each keep their answer', async () => {
    payment('club-a', { id: 'club-a:etx:2', senderName: 'V K' });
    says({ who: 'p1', why: 'short_form' });
    for (const id of ['club-a:etx:1', 'club-a:etx:2', 'club-a:etx:1', 'club-a:etx:2']) await ask('club-a', id);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('"none", an unknown label and an unknown reason are all no suggestion', async () => {
    for (const reply of [{ who: 'none', why: 'spelling' }, { who: 'p9', why: 'spelling' }, { who: 'p1', why: 'Jon told me' }]) {
      (getStore().clubSettings as { kind: string }[]).splice(1);
      says(reply);
      expect((await (await ask('club-a')).json()).suggestion).toBeNull();
    }
  });

  it('says when the amount does not fit', async () => {
    Object.assign((getStore().payments as object[])[0], { amountCents: 500 });
    says({ who: 'p1', why: 'short_form' });
    expect((await (await ask('club-a')).json()).suggestion).toMatchObject({ name: 'Jon', amountFits: false, refs: [] });
  });

  it('asks nothing for an unverified email, a known reason, or another club’s payment', async () => {
    payment('club-b', { authenticated: false });
    expect((await (await ask('club-b')).json()).suggestion).toBeNull();
    expect((await (await ask('club-b', 'club-a:etx:1')).json()).suggestion).toBeNull();
    Object.assign((getStore().payments as object[])[0], { reason: 'amount_mismatch' });
    expect((await (await ask('club-a')).json()).suggestion).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('is an admin’s alone', async () => {
    expect((await ask('club-a', undefined, `member_session=${memberCookieValue('Jon', 'm-Jon', 3600, 'club-a')}`)).status).toBe(401);
  });
});
