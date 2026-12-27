import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Session } from '@/lib/types';

/**
 * The seeded week names its venue in the field Home reads. Until 2026-12-27
 * the seed wrote `locationVenue`, a field no screen or type knows, so the
 * mock's Location tile showed an address with no place name above it.
 */
const g = global as typeof globalThis & {
  _mockStore?: Record<string, unknown[]>;
  _devScenarioSeeded?: boolean;
};

describe('SEED_DEV_SCENARIO=fresh-thursday — the venue', () => {
  beforeAll(async () => {
    delete process.env.COSMOS_CONNECTION_STRING;
    process.env.SEED_DEV_SCENARIO = 'fresh-thursday';
    g._mockStore = {};
    g._devScenarioSeeded = false;
    const { getContainer } = await import('../lib/cosmos');
    getContainer('sessions');
  });

  afterAll(() => {
    delete process.env.SEED_DEV_SCENARIO;
    g._devScenarioSeeded = false;
    g._mockStore = {};
  });

  it('is in locationName, with its address', () => {
    const sessions = g._mockStore!['sessions'] as Session[];
    const week = sessions.find((s) => s.title === 'Thursday Badminton')!;
    expect(week.locationName).toBe("Wing's Badminton");
    expect(week.locationAddress).toBe('11820 Horseshoe Way, Richmond');
    expect('locationVenue' in week).toBe(false);
  });
});
