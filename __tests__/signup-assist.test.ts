import { describe, it, expect } from 'vitest';
import { missingRegulars, nudgeDue, openChoices, openedSession, type OpenedSession } from '@/lib/signupAssist';
import { withClubTz } from '@/lib/fmt';
import type { Session } from '@/lib/types';

/** When to open and whom to nudge: rules, not the model (docs/plans/organiser-assistant.md, jobs 2 and 3). */
const opened = (daysBefore: number, signedUp: number, waiting = 0): OpenedSession => ({
  courts: 2, spots: 12, signedUp, waiting, daysBefore, openedAt: withClubTz('2026-12-28', '18:00'),
});
const AT = withClubTz('2027-01-07', '20:00');

describe('openChoices', () => {
  it('is the usual number of days ahead, at the hour the last one opened', () => {
    expect(openChoices(AT, [opened(3, 12), opened(3, 12), opened(5, 12)])).toEqual([
      { daysBefore: 3, opensAt: withClubTz('2027-01-04', '18:00'), weekday: 'Monday' },
    ]);
  });
  it('weighs a day earlier when two of the last three had spots left', () => {
    expect(openChoices(AT, [opened(3, 8), opened(3, 9), opened(3, 12)]).map((c) => c.daysBefore)).toEqual([3, 4]);
    expect(openChoices(AT, [opened(3, 8), opened(3, 9, 3), opened(3, 12)]).map((c) => c.daysBefore)).toEqual([3]);
  });
  it('counts calendar days, whatever the hour', () => {
    const on = (day: string, time: string) => openedSession({ datetime: AT, signupOpenedAt: withClubTz(day, time) } as Session, { courts: 2, spots: 12, signedUp: 1, waiting: 0 })?.daysBefore;
    expect(on('2027-01-04', '07:30')).toBe(3);
    expect(on('2027-01-04', '23:30')).toBe(3);
    expect(on('2027-01-07', '09:00')).toBeUndefined();
  });
  it('says nothing without a pattern, and a session with no opening time is not one', () => {
    expect(openChoices(AT, [opened(3, 12)])).toEqual([]);
    expect(openedSession({ datetime: AT } as Session, { courts: 2, spots: 12, signedUp: 1, waiting: 0 })).toBeNull();
  });
});

describe('missingRegulars', () => {
  const roster = ['Lin', 'Viktor', 'Akane', 'Kento'].map((name) => ({ memberId: `m-${name}`, name }));
  const on = (name: string, o = {}) => ({ memberId: `m-${name}`, name, ...o });
  const past = [[on('Lin'), on('Viktor'), on('Akane')], [on('Lin'), on('Viktor'), on('Akane')], [on('Lin'), on('Viktor'), on('Akane')], [on('Lin'), on('Kento')]];

  it('is who played half the last sessions and has no row this week', () => {
    expect(missingRegulars(roster, past, [on('Lin')]).map((p) => p.name)).toEqual(['Viktor', 'Akane']);
  });
  it('leaves alone anyone who cancelled, waits, or was typed in by name', () => {
    const now = [on('Lin', { removed: true }), on('Viktor', { waitlisted: true }), { name: ' akane ' }];
    expect(missingRegulars(roster, past, now)).toEqual([]);
  });
  it('does not count waiting, cancelled or a guest spot as playing, nor two nights as a habit', () => {
    const odd = [[on('Lin', { waitlisted: true })], [on('Lin', { removed: true })], [on('Lin', { guestOf: 'm-Kento' })], [on('Lin')]];
    expect(missingRegulars(roster, odd, [])).toEqual([]);
    expect(missingRegulars(roster, [[on('Lin')], [on('Lin')]], [])).toEqual([]);
  });
  it('somebody off the roster is never on the list', () => {
    expect(missingRegulars([], past, [])).toEqual([]);
  });
});

describe('nudgeDue', () => {
  const now = Date.parse(withClubTz('2027-01-05', '12:00'));
  const s = { datetime: AT, deadline: withClubTz('2027-01-07', '12:00'), signupOpen: true, maxPlayers: 2, signupOpenedAt: withClubTz('2027-01-04', '10:00') };
  it('gives people a day first, unless the deadline is close', () => {
    expect(nudgeDue(s, [{}], now)).toBe(true);
    expect(nudgeDue({ ...s, signupOpenedAt: withClubTz('2027-01-05', '10:00') }, [{}], now)).toBe(false);
    expect(nudgeDue({ ...s, signupOpenedAt: withClubTz('2027-01-05', '10:00'), deadline: withClubTz('2027-01-06', '10:00') }, [{}], now)).toBe(true);
  });
  it('is never due when closed, full, past the deadline, or done already', () => {
    expect(nudgeDue({ ...s, signupOpen: false }, [{}], now)).toBe(false);
    expect(nudgeDue(s, [{}, {}], now)).toBe(false);
    expect(nudgeDue(s, [{}, { removed: true }], now)).toBe(true);
    expect(nudgeDue({ ...s, deadline: withClubTz('2027-01-05', '11:00') }, [{}], now)).toBe(false);
  });
  it('counts people waiting as taking the spots, except while a members-first window holds them back', () => {
    const rows = [{}, { waitlisted: true }];
    const windowed = { ...s, membersFirst: { daysBefore: 1, time: '20:00' } };
    expect(nudgeDue(s, rows, now)).toBe(false);
    expect(nudgeDue(windowed, rows, now)).toBe(true);
    expect(nudgeDue({ ...windowed, membersFirstReleasedAt: '2027-01-05T10:00:00Z' }, rows, now)).toBe(false);
  });
});
