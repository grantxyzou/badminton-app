import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fmtShortDate, fmtSessionLabel, fmtFullDate, fmtDeadline, fmtTime, withClubTz, clubWallClock } from '@/lib/fmt';

// The admin console's dates and times read on the club's clock
// (America/Vancouver), not the device's. Thursday 7 PM Pacific is Friday
// 02:00 UTC, so on a device in UTC every helper used to land on the wrong day
// and hour. July, because tzdata 2026e keeps Vancouver on -07:00 all year from
// 2026 and older tzdata falls back to -08:00 in November: in July both agree,
// so the hour asserted here holds on any Node.
const THURSDAY_7PM = '2026-07-16T19:00:00-07:00';
// A bare calendar day (a shuttle purchase's `date`) must read as the day
// written, on any device and on the club's clock alike.
const PURCHASE_DAY = '2026-07-16';
// Newer ICU puts a narrow no-break space before AM/PM; compare as plain spaces.
const plain = (s: string) => s.replace(/\s/g, ' ');

describe.each(['UTC', 'Asia/Tokyo', 'America/Toronto', 'America/Vancouver'])('lib/fmt on a device in %s', (tz) => {
  let savedTz: string | undefined;
  beforeEach(() => {
    savedTz = process.env.TZ;
    process.env.TZ = tz;
  });
  afterEach(() => {
    if (savedTz === undefined) delete process.env.TZ;
    else process.env.TZ = savedTz;
  });

  it('a session moment reads in Vancouver time', () => {
    expect(fmtShortDate(THURSDAY_7PM)).toBe('Jul 16');
    expect(fmtSessionLabel(THURSDAY_7PM)).toBe('Thu, Jul 16');
    expect(fmtFullDate(THURSDAY_7PM)).toBe('Jul 16, 2026');
    expect(plain(fmtTime(THURSDAY_7PM))).toBe('7:00 PM');
    expect(plain(fmtDeadline(THURSDAY_7PM))).toBe('Thu 7:00 PM');
  });

  // The 2026-12-03 bug: the forms stamped the PHONE's offset, so 8 PM typed
  // in Toronto was saved as 8 PM Toronto and every screen showed 6 PM. A time
  // typed into the form is the club's time, wherever the phone is. December,
  // whatever this Node's tzdata says Vancouver's winter offset is: the
  // assertions read it back rather than naming it.
  it('a time typed into the form is saved as club time', () => {
    const saved = withClubTz('2026-12-10', '20:00');
    expect(saved).toMatch(/^2026-12-10T20:00:00[+-]\d{2}:\d{2}$/);
    expect(plain(fmtTime(saved))).toBe('8:00 PM');
    expect(fmtSessionLabel(saved)).toBe('Thu, Dec 10');
    expect(clubWallClock(saved)).toEqual({ date: '2026-12-10', time: '20:00' });
    // July: both old and new tzdata put Vancouver on -07:00.
    expect(withClubTz('2026-07-16', '19:00')).toBe(THURSDAY_7PM);
  });

  it('the form reads a stored moment on the club clock, not its own digits', () => {
    // What the Toronto save stored: the form now shows what every screen shows.
    expect(clubWallClock('2026-12-10T20:00:00-05:00').time).toBe('18:00');
    expect(clubWallClock(THURSDAY_7PM)).toEqual({ date: '2026-07-16', time: '19:00' });
    // Late evening Pacific is the next day in UTC; the form keeps the club's day.
    expect(clubWallClock('2026-07-17T05:30:00Z')).toEqual({ date: '2026-07-16', time: '22:30' });
  });

  it('a bare YYYY-MM-DD reads as the day written', () => {
    expect(fmtShortDate(PURCHASE_DAY)).toBe('Jul 16');
    expect(fmtSessionLabel(PURCHASE_DAY)).toBe('Thu, Jul 16');
    expect(fmtFullDate(PURCHASE_DAY)).toBe('Jul 16, 2026');
  });
});

describe('the zone override is real (or the tests above prove nothing)', () => {
  it('in UTC the session moment is on Friday', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      expect(new Date(THURSDAY_7PM).getDate()).toBe(17);
      expect(new Date(PURCHASE_DAY).toLocaleDateString('en-US', { timeZone: 'America/Vancouver', day: 'numeric' })).toBe('15');
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });
});

describe('withClubTz edges', () => {
  it("picks each day's own offset either side of a clock change", () => {
    // 2025-03-09 was spring-forward in Vancouver on every tzdata.
    expect(withClubTz('2025-03-08', '20:00')).toBe('2025-03-08T20:00:00-08:00');
    expect(withClubTz('2025-03-09', '20:00')).toBe('2025-03-09T20:00:00-07:00');
  });

  it("'' when an input is empty, the route's \"clear\"", () => {
    expect(withClubTz('', '20:00')).toBe('');
    expect(withClubTz('2026-12-10', '')).toBe('');
    expect(clubWallClock(undefined)).toEqual({ date: '', time: '' });
    expect(clubWallClock('')).toEqual({ date: '', time: '' });
  });

  it('input it cannot read carries no offset, so the session route refuses it', () => {
    expect(withClubTz('nonsense', '20:00')).toBe('nonsenseT20:00:00');
  });
});
