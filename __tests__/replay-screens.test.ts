import { describe, it, expect } from 'vitest';
import { replayScreens, needsReady, SCREEN_MS } from '@/components/replay/screens';
import type { ReplayData } from '@/lib/replaySeason';

const full: ReplayData = {
  season: 2026,
  club: 'BPM Core',
  name: 'Lin',
  hours: { nights: 31, weekday: 4, hours: 58, roundTrips: 5, spareHours: 3, legs: 10 },
  regulars: [{ memberId: 'k', name: 'Kento', together: 24 }],
  racket: {
    catalogId: 'r1', brand: 'Yonex', model: 'Nanoflare 1000Z', playStyle: 'speed', balance: 'head-light', flex: 'extra stiff', weight: '4U',
    string: { catalogId: 's1', label: 'Yonex BG80', tensionLbs: 26, ratings: { repulsion: 8, control: 7, durability: 6, sound: 9 } },
    strungThisSeason: 3, lastStrungAt: '2026-11-14T19:00:00-08:00',
  },
  shuttles: {
    shuttles: 936, tubes: 78, approx: false, minutesPerShuttle: 4, busiest: { tubes: 3, datetime: '2026-03-12T19:00:00-08:00' },
    mine: 56, metres: 80, courts: 6, mineMetres: 5, clubShuttle: 'Victor Master No.3',
  },
  court: { front: 4, mid: 3, rear: 2.5, type: 'net', weakest: 'rear', betterThanTheyThink: true },
  next: { datetime: '2027-01-07T19:00:00-08:00', signupOpen: true },
};

describe('which screens a member sees', () => {
  it('a full year: the seven screens, no checklist', () => {
    expect(replayScreens(full)).toEqual(['start', 'hours', 'regulars', 'racket', 'shuttles', 'court', 'sheet']);
    expect(needsReady(full)).toBe(false);
  });

  it('no tubes logged: the shuttles screen is left out, not shown at zero', () => {
    expect(replayScreens({ ...full, shuttles: null })).not.toContain('shuttles');
  });

  it('something to set up for next year closes the story with the checklist', () => {
    expect(replayScreens({ ...full, racket: null }).at(-1)).toBe('ready');
    expect(replayScreens({ ...full, racket: { ...full.racket!, string: null } }).at(-1)).toBe('ready');
    expect(replayScreens({ ...full, court: null }).at(-1)).toBe('ready');
  });

  it('only the start and the ends wait for a tap', () => {
    const waits = Object.entries(SCREEN_MS).filter(([, ms]) => ms === null).map(([k]) => k);
    expect(waits.sort()).toEqual(['ready', 'sheet', 'start']);
  });
});
