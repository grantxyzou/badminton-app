import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { resetMockStore, getStore, seedSession, seedPlayer, seedPointer, seedMember, setupAdminPin, seedTestAdminMember, makeRequest, makeAdminRequest, memberCookieValue } from './helpers';
import { POST as settle, DELETE as unsettle } from '@/app/api/session/settle/route';
import { GET as unpaid } from '@/app/api/players/unpaid/route';
import { billChange } from '@/lib/billNote';
import type { Session } from '@/lib/types';

/** Why this week's share differs (docs/plans/organiser-assistant.md, job 5): the app finds the cause, the model words it once. */
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
const says = (reply: unknown) => create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] });

interface Shape { courts?: number; price?: number; tubes?: number; tubePrice?: number; people?: number; covered?: number; fee?: number }
function bill({ courts = 2, price = 30, tubes = 2, tubePrice = 30, people = 12, covered = 0, fee = 0 }: Shape): Session {
  const courtTotal = courts * price;
  const birdTotal = tubes * tubePrice;
  return {
    courts,
    costPerCourt: price,
    birdUsages: tubes ? [{ purchaseId: 'pool', purchaseName: 'x', tubes, costPerTube: tubePrice, totalBirdCost: birdTotal }] : [],
    settled: {
      at: 'x', courtTotal, birdTotal, totalCost: courtTotal + birdTotal, playerCount: people - covered,
      playerNames: Array.from({ length: people }, (_, i) => `p${i}`), organiserFee: fee,
      costPerPerson: Math.round(((courtTotal + birdTotal) / (people - covered) + fee) * 100) / 100,
    },
  } as unknown as Session;
}

describe('billChange', () => {
  it('names a covered player, with no amount in the facts', () => {
    expect(billChange(bill({ covered: 1 }), bill({}))).toEqual({
      deltaCents: 91,
      reasons: [{ what: 'players whose share was spread over the others', before: 0, now: 1 }],
    });
  });
  it('puts the bigger cause first, and never offers one that pushed the other way', () => {
    const up = billChange(bill({ people: 8, tubes: 3, courts: 1 }), bill({}))!;
    expect(up.deltaCents).toBe(500);
    expect(up.reasons.map((r) => r.what)).toEqual(['players who came', 'tubes of shuttles used']);
    const down = billChange(bill({ people: 15, tubes: 3 }), bill({ people: 10 }))!;
    expect(down.reasons).toEqual([{ what: 'players who came', before: 10, now: 15 }]);
  });
  it('a price is only up or down', () => {
    expect(billChange(bill({ price: 36 }), bill({}))!.reasons).toEqual([{ what: 'price of a court', went: 'up' }]);
    expect(billChange(bill({ fee: 1 }), bill({}))!.reasons).toEqual([{ what: "organiser's fee", went: 'up' }]);
  });
  it('a week with no shuttles at all is the tubes, not their price', () => {
    expect(billChange(bill({ tubes: 0 }), bill({}))!.reasons).toEqual([{ what: 'tubes of shuttles used', before: 2, now: 0 }]);
    expect(billChange(bill({}), bill({ tubes: 0 }))!.reasons).toEqual([{ what: 'tubes of shuttles used', before: 0, now: 2 }]);
  });
  it('explains nothing when a tube was added after the bill froze', () => {
    const edited = bill({});
    edited.birdUsages![0] = { ...edited.birdUsages![0], tubes: 3, totalBirdCost: 90 };
    expect(billChange(bill({ people: 10 }), edited)).toBeNull();
  });
  it('says nothing when the share did not move', () => {
    expect(billChange(bill({}), bill({}))).toBeNull();
  });
});

describe('from settle to the balance', () => {
  const S1 = 'session-2026-12-24';
  const S2 = 'session-2026-12-31';
  const WORDS = { en: '2 players came, down from 3.', zh: '这次来了 2 人，之前是 3 人。' };
  const settleIt = async (id: string) => expect((await settle(makeAdminRequest('POST', `http://localhost/api/session/settle?sessionId=${id}`, {}))).status).toBe(200);
  const note = async (name = 'Lin', id = 'm-lin') =>
    (await (await unpaid(makeRequest('GET', `http://localhost/api/players/unpaid?name=${name}`, undefined, { Cookie: `member_session=${memberCookieValue(name, id)}` }))).json()).billNote;
  const written = () => vi.waitFor(() => expect((getStore().clubSettings as { kind?: string }[]).some((d) => d.kind === 'billNote')).toBe(true));

  beforeEach(async () => {
    resetMockStore();
    setupAdminPin();
    await seedTestAdminMember();
    process.env.ANTHROPIC_API_KEY = 'test-key';
    create.mockReset();
    seedMember('Lin', { id: 'm-lin' });
    for (const [id, names] of [[S1, ['Lin', 'Viktor', 'Akane']], [S2, ['Lin', 'Viktor']]] as const) {
      seedSession(id, { datetime: `${id.slice(8)}T20:00:00-07:00`, courts: 2, costPerCourt: 30 });
      for (const n of names) seedPlayer(id, n, n === 'Lin' ? { memberId: 'm-lin' } : {});
    }
    seedPointer('session-2027-01-07');
  });
  afterEach(() => { delete process.env.ANTHROPIC_API_KEY; });

  it('is written once at settle, without names or amounts, and read with no model call', async () => {
    says(WORDS);
    await settleIt(S1);
    expect(create).not.toHaveBeenCalled(); // nothing before it to compare with
    await settleIt(S2);
    await written();
    expect(await note()).toEqual({ sessionId: S2, deltaCents: 1000, since: '2026-12-24T20:00:00-07:00', ...WORDS });
    expect(create).toHaveBeenCalledTimes(1);
    const sent = create.mock.calls[0][0] as { messages: { content: string }[] };
    expect(sent.messages[0].content).toBe(JSON.stringify({ shareWent: 'up', reasonsBiggestFirst: [{ what: 'players who came', before: 3, now: 2 }] }));
  });

  it('goes when the bill it explained is edited', async () => {
    says(WORDS);
    await settleIt(S1);
    await settleIt(S2);
    await written();
    await unsettle(makeAdminRequest('DELETE', `http://localhost/api/session/settle?sessionId=${S2}`));
    expect(await note()).toBeNull();
  });

  it('goes when the bill it was compared with is edited', async () => {
    says(WORDS);
    await settleIt(S1);
    await settleIt(S2);
    await written();
    await new Promise((r) => setTimeout(r, 5)); // a later freeze than the first
    await settle(makeAdminRequest('POST', `http://localhost/api/session/settle?sessionId=${S1}`, { resettle: true }));
    expect(await note()).toBeNull();
  });

  it('a number it was not given, in either language, stores nothing', async () => {
    await settleIt(S1);
    for (const bad of [{ ...WORDS, en: '5 players shared the cost.' }, { ...WORDS, zh: '这次两人分摊。' }]) {
      says(bad);
      create.mockClear();
      (getStore().clubSettings as unknown[] | undefined)?.splice(0);
      await settle(makeAdminRequest('POST', `http://localhost/api/session/settle?sessionId=${S2}`, { resettle: true }));
      await vi.waitFor(() => expect((getStore().clubSettings as { kind?: string }[] | undefined)?.some((d) => d.kind === 'assist')).toBe(true));
      await new Promise((r) => setTimeout(r, 10));
      expect(await note()).toBeNull();
    }
  });

  it('a failing model never touches the settle', async () => {
    create.mockRejectedValue(new Error('down'));
    await settleIt(S1);
    await settleIt(S2);
    expect(await note()).toBeNull();
  });
});
