import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as weekGET } from '@/app/api/admin/assist/week/route';
import { GET as nextGET } from '@/app/api/admin/assist/next-session/route';
import { groundedSentence } from '@/lib/assistant';
import { CLUB_AI_DAILY, takeClubAiCall } from '@/lib/aiBudget';
import { resetMockStore, makeAdminRequest, setupAdminPin, seedTestAdminMember, seedSession, seedPlayer, getStore } from './helpers';

/** The organiser's assistant: what reaches the model, and what it may say back (docs/plans/organiser-assistant.md). */
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
const says = (reply: unknown, stop = 'end_turn') => create.mockResolvedValue({ stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(reply) }] });

const FACTS = { session: { weekday: 'Thursday', signedUp: 12, spots: 12, waiting: 0 }, shuttles: { tubesLeft: 2, advice: 'now' } };
const weekUrl = (facts: unknown = FACTS) => `http://localhost/api/admin/assist/week?facts=${encodeURIComponent(JSON.stringify(facts))}`;
const line = async (facts?: unknown) => (await (await weekGET(makeAdminRequest('GET', weekUrl(facts)))).json()).line;
const next = async () => (await nextGET(makeAdminRequest('GET', 'http://localhost/api/admin/assist/next-session'))).json();

beforeEach(async () => {
  resetMockStore();
  setupAdminPin();
  await seedTestAdminMember();
  create.mockReset();
  process.env.ANTHROPIC_API_KEY = 'test-key';
});
afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
});

describe('the week line', () => {
  it('answers a grounded sentence, and asks once for the same facts', async () => {
    says({ line: 'Thursday is full and you have 2 tubes left.' });
    expect(await line()).toBe('Thursday is full and you have 2 tubes left.');
    expect(await line()).toBe('Thursday is full and you have 2 tubes left.');
    expect(create).toHaveBeenCalledTimes(1);
    await line({ ...FACTS, paymentsToLookAt: 1 });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('drops a sentence with a number nobody gave it, and does not ask again at once', async () => {
    says({ line: 'Thursday is full and you have 5 tubes left.' });
    expect(await line()).toBeNull();
    expect(await line()).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each(['refusal', 'max_tokens', 'schema_enforcement_failed'])('a reply that stopped with %s is no answer', async (stop) => {
    says({ line: 'Thursday is full.' }, stop);
    expect(await line()).toBeNull();
  });

  it('with no key or a failed call, the line is just absent', async () => {
    create.mockRejectedValue(new Error('overloaded'));
    expect(await line()).toBeNull();
    says({ line: 'Thursday is full.' });
    expect(await line(), 'a failed call is not remembered').toBe('Thursday is full.');
    delete process.env.ANTHROPIC_API_KEY;
    expect(await line({ ...FACTS, unpaidPlayers: 3 })).toBeNull();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('refuses anyone who is not an admin before spending a call', async () => {
    const res = await weekGET(new NextRequest(weekUrl(), { headers: { 'X-Client-IP': '203.0.113.9' } }));
    expect(res.status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('the court suggestion', () => {
  const played = (day: string, signedUp: number, waiting: number) => {
    const id = `session-${day}`;
    seedSession(id, { datetime: `${day}T20:00:00-08:00`, courts: 2, maxPlayers: 4 });
    for (let i = 0; i < signedUp + waiting; i++) seedPlayer(id, `Lin ${i}`, { waitlisted: i >= signedUp });
    seedPlayer(id, 'Viktor', { removed: true });
  };

  it('suggests a court with its reason, sending counts and never a name', async () => {
    played('2026-01-01', 4, 2); played('2026-01-08', 4, 0); played('2026-01-15', 4, 1);
    says({ courts: 3, reason: 'People were left waiting at 2 of the last 3 sessions.' });
    expect(await next()).toEqual({ suggestion: { courts: 3, maxPlayers: 6, reason: 'People were left waiting at 2 of the last 3 sessions.' } });
    const sent = JSON.stringify(create.mock.calls[0]);
    expect(sent).toContain('sessionsWithPeopleWaiting');
    expect(sent).not.toMatch(/Lin|Viktor/);
    expect(getStore().clubSettings).toHaveLength(1);
  });

  it('never asks when there is nothing to weigh, and never passes on a number it was not offered', async () => {
    played('2026-01-01', 4, 0); played('2026-01-08', 4, 0); played('2026-01-15', 4, 1);
    expect(await next()).toEqual({ suggestion: null });
    expect(create).not.toHaveBeenCalled();
    played('2026-01-22', 4, 1);
    says({ courts: 10, reason: 'People were left waiting.' });
    expect(await next()).toEqual({ suggestion: null });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('keeping the courts as they are is no suggestion', async () => {
    played('2026-01-01', 4, 1); played('2026-01-08', 4, 1); played('2026-01-15', 4, 1);
    says({ courts: 2, reason: 'Only a few people were left waiting.' });
    expect(await next()).toEqual({ suggestion: null });
  });
});

describe('groundedSentence', () => {
  it('refuses money, invented numbers in words, and the wrong day', () => {
    const facts = { weekday: 'Thursday', tubes: 2 };
    expect(groundedSentence('Thursday is on and two tubes are left.', facts, 80)).toBeTruthy();
    for (const bad of ['You owe $2.', 'Three tubes are left.', 'Friday is full.', '', 42, 'x'.repeat(81)]) {
      expect(groundedSentence(bad, facts, 80), String(bad)).toBeNull();
    }
  });
});

// Last on purpose: the allowance is in memory, and this spends the day's.
describe('the allowance', () => {
  it('once spent, the line is absent and the model is not called', async () => {
    for (let i = 0; i < CLUB_AI_DAILY.assistant; i++) takeClubAiCall('bpm', 'assistant');
    says({ line: 'Thursday is full.' });
    expect(await line()).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
