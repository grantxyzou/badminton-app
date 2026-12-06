import { describe, it, expect } from 'vitest';
import {
  replaySeasonFor,
  vancouverYear,
  seasonSessions,
  isOwnRow,
  hoursRead,
  usualWeekday,
  regularCandidates,
  clubShuttles,
  clubShuttleName,
  courtRead,
  type SeasonRow,
  type SeasonSession,
} from '@/lib/replaySeason';

// Thursdays in 2026, 7–9 PM Pacific.
const thu = (date: string, hours = 2): SeasonSession & { endDatetime: string } => ({
  id: `session-${date}`,
  datetime: `${date}T19:00:00-08:00`,
  endDatetime: `${date}T${19 + hours}:00:00-08:00`,
  tubes: null,
});

describe('the Replay weeks', () => {
  it('December shows this year', () => {
    expect(replaySeasonFor(new Date('2026-12-06T12:00:00-08:00'))).toBe(2026);
  });
  it('January shows last year', () => {
    expect(replaySeasonFor(new Date('2027-01-20T12:00:00-08:00'))).toBe(2026);
  });
  it('the rest of the year has no Replay', () => {
    expect(replaySeasonFor(new Date('2026-11-30T12:00:00-08:00'))).toBeNull();
    expect(replaySeasonFor(new Date('2027-02-01T12:00:00-08:00'))).toBeNull();
  });
  it('the boundary is Vancouver midnight, not UTC', () => {
    // 2026-12-01 03:00 UTC is still November 30 in Vancouver.
    expect(replaySeasonFor(new Date('2026-12-01T03:00:00Z'))).toBeNull();
    // A New Year's Eve session at 10 PM Pacific is already 2027 in UTC.
    expect(vancouverYear('2026-12-31T22:00:00-08:00')).toBe(2026);
  });
});

describe('the season', () => {
  it('keeps the year’s played nights, oldest first', () => {
    const now = new Date('2026-12-06T12:00:00-08:00');
    const got = seasonSessions<SeasonSession>(
      [thu('2026-12-10'), thu('2026-03-12'), thu('2025-12-18'), thu('2026-01-08'), { id: 'x', tubes: null }],
      2026,
      now,
    ).map((s) => s.id);
    expect(got).toEqual(['session-2026-01-08', 'session-2026-03-12']);
  });

  it('a row is mine by id; a legacy row by name; a guest row never', () => {
    expect(isOwnRow({ sessionId: 's', memberId: 'm1', name: 'Other' }, 'm1', 'Lin')).toBe(true);
    expect(isOwnRow({ sessionId: 's', memberId: 'm2', name: 'Lin' }, 'm1', 'Lin')).toBe(false);
    expect(isOwnRow({ sessionId: 's', name: ' lin ' }, 'm1', 'Lin')).toBe(true);
    expect(isOwnRow({ sessionId: 's', name: 'Lin', guestOf: 'm9' }, 'm1', 'Lin')).toBe(false);
  });
});

describe('hours on court', () => {
  it('turns hours into Vancouver ↔ New York round trips', () => {
    // 29 nights × 2 h = 58 h: five round trips of 11 h, 3 to spare.
    const nights = Array.from({ length: 29 }, (_, i) => thu(`2026-${String(1 + Math.floor(i / 4)).padStart(2, '0')}-${String(1 + (i % 4) * 7).padStart(2, '0')}`));
    const h = hoursRead(nights)!;
    expect(h.nights).toBe(29);
    expect(h.hours).toBe(58);
    expect(h.roundTrips).toBe(5);
    expect(h.spareHours).toBe(3);
    expect(h.legs).toBe(10);
  });

  it('a night with no end time counts as a night, not as hours', () => {
    const h = hoursRead([thu('2026-03-12'), { id: 'n', datetime: '2026-03-19T19:00:00-07:00', tubes: null }])!;
    expect(h.nights).toBe(2);
    expect(h.hours).toBe(2);
  });

  it('no nights is no screen', () => {
    expect(hoursRead([])).toBeNull();
  });

  it('finds the weekday the club plays on, in Vancouver', () => {
    // 2026-03-12 is a Thursday. 11:30 PM Pacific is Friday in UTC.
    expect(usualWeekday([{ datetime: '2026-03-12T23:30:00-07:00' }, { datetime: '2026-03-19T19:00:00-07:00' }])).toBe(4);
  });
});

describe('regulars', () => {
  const rows: SeasonRow[] = [
    { sessionId: 'a', memberId: 'me' },
    { sessionId: 'b', memberId: 'me' },
    { sessionId: 'c', memberId: 'me' },
    { sessionId: 'a', memberId: 'k', name: 'Kento' },
    { sessionId: 'b', memberId: 'k', name: 'Kento' },
    { sessionId: 'c', memberId: 'k', name: 'Kento' },
    { sessionId: 'a', memberId: 's', name: 'Sindhu' },
    { sessionId: 'b', memberId: 's', name: 'Sindhu', waitlisted: true },
    { sessionId: 'z', memberId: 's', name: 'Sindhu' },
    { sessionId: 'a', name: 'Alex', guestOf: 'me' },
    { sessionId: 'b', name: 'Legacy' },
  ];
  it('counts nights together, on court, by member id', () => {
    const got = regularCandidates(rows, new Set(['a', 'b', 'c']), 'me');
    expect(got).toEqual([
      { memberId: 'k', name: 'Kento', together: 3 },
      { memberId: 's', name: 'Sindhu', together: 1 },
    ]);
  });
});

describe('the club’s shuttles', () => {
  const sessions: SeasonSession[] = [
    { ...thu('2026-01-08'), tubes: 2 },
    { ...thu('2026-03-12'), tubes: 3 },
    { ...thu('2026-04-02'), tubes: null },
  ];
  const rows: SeasonRow[] = [
    ...Array.from({ length: 12 }, (_, i) => ({ sessionId: 'session-2026-01-08', memberId: `p${i}` })),
    ...Array.from({ length: 18 }, (_, i) => ({ sessionId: 'session-2026-03-12', memberId: `p${i}` })),
    { sessionId: 'session-2026-03-12', memberId: 'x', removed: true },
  ];

  it('totals tubes × 12, flags the unlogged nights, finds the busiest', () => {
    const got = clubShuttles(sessions, rows, new Set(['session-2026-01-08', 'session-2026-03-12']))!;
    expect(got.tubes).toBe(5);
    expect(got.shuttles).toBe(60);
    expect(got.approx).toBe(true);
    expect(got.busiest).toEqual({ tubes: 3, datetime: '2026-03-12T19:00:00-08:00' });
    // 24 ÷ 12 + 36 ÷ 18 = 4 shuttles, the member's share.
    expect(got.mine).toBe(4);
    // 240 minutes over 60 shuttles.
    expect(got.minutesPerShuttle).toBe(4);
    // 60 × 8.5 cm = 5.1 m.
    expect(got.metres).toBe(5);
  });

  it('no tubes logged all year is no screen', () => {
    expect(clubShuttles([{ ...thu('2026-01-08'), tubes: null }], [], new Set())).toBeNull();
  });

  it('the club’s shuttle is the most bought by name, this year', () => {
    expect(
      clubShuttleName(
        [
          { name: 'Victor Master No.3', tubes: 20, date: '2026-02-01' },
          { name: 'victor master no.3', tubes: 10, date: '2026-06-01' },
          { name: 'Yonex AS-30', tubes: 25, date: '2026-05-01' },
          { name: 'Yonex AS-30', tubes: 40, date: '2025-11-01' },
        ],
        2026,
      ),
    ).toBe('Victor Master No.3');
    expect(clubShuttleName([], 2026)).toBeNull();
  });
});

describe('your court', () => {
  const r = (skillKey: string, value: number) => ({ skillKey, value });
  it('reads the thirds from the check-in and names the strongest', () => {
    const got = courtRead([r('net_play', 4), r('serves_returns', 4), r('drives', 3), r('clears_lifts', 2), r('smashes', 3), r('drops', 2.5)], 'above')!;
    expect(got).toMatchObject({ front: 4, mid: 3, rear: 2.5, type: 'net', weakest: 'rear', betterThanTheyThink: true });
  });
  it('thirds within half a point make an all-court player, with no blind spot to point at', () => {
    const got = courtRead([r('net_play', 3), r('serves_returns', 3), r('drives', 3), r('clears_lifts', 3), r('smashes', 3), r('drops', 3)], null)!;
    expect(got.type).toBe('all');
    expect(got.weakest).toBeNull();
  });
  it('the "below" blind spot is never said', () => {
    expect(courtRead([r('net_play', 3), r('drives', 4), r('smashes', 2)], 'below')!.betterThanTheyThink).toBe(false);
  });
  it('a third nobody rated is no screen', () => {
    expect(courtRead([r('net_play', 4), r('drives', 3)], null)).toBeNull();
    expect(courtRead(null, null)).toBeNull();
  });
});
