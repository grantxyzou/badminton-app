import { describe, it, expect } from 'vitest';
import { weekSignal } from '@/lib/weekSignal';
import { withClubTz } from '@/lib/fmt';

/** The week's one chore (docs/plans/attention-cards.md, step 2). A Thursday 8 PM session. */
const START = withClubTz('2027-01-14', '20:00');
const session = (over = {}) => ({
  datetime: START,
  endDatetime: withClubTz('2027-01-14', '22:00'),
  deadline: withClubTz('2027-01-13', '20:00'),
  maxPlayers: 12,
  signupOpen: true,
  ...over,
});
const at = (iso: string) => Date.parse(iso);
const before = (hours: number) => at(START) - hours * 3_600_000;
const people = (n: number, over = {}) => Array.from({ length: n }, () => ({ ...over }));
const snap = (hours: number) => ({ prevSnapshot: { courtCount: 2, costPerCourt: 0, maxPlayers: 12, deadlineOffsetHours: -24, signupOpensOffsetHours: hours } });

describe('sign-ups still closed', () => {
  const closed = (over = {}) => session({ signupOpen: false, ...over });
  const kind = (s: object, now: number) => weekSignal(s, [], [], now)?.kind ?? null;

  it('speaks once past the time they opened last week, not before', () => {
    expect(kind(closed(snap(96)), before(97))).toBeNull();
    expect(kind(closed(snap(96)), before(95))).toBe('closed');
  });
  it('with no recorded opening, three days before; a late week never makes it under a day', () => {
    expect(kind(closed(), before(73))).toBeNull();
    expect(kind(closed(snap(0)), before(71))).toBe('closed');
    expect(kind(closed({ ...snap(3), deadline: '' }), before(23))).toBe('closed');
  });
  it('opened and closed again is a decision, and after the deadline there is nothing to open', () => {
    expect(kind(closed({ signupOpenedAt: '2027-01-10T20:00:00Z' }), before(48))).toBeNull();
    expect(kind(closed(), before(20))).toBeNull();
  });
});

describe('few sign-ups near the deadline', () => {
  const near = before(30); // 6 hours before the deadline
  it('half or fewer, inside the last day before it', () => {
    expect(weekSignal(session(), people(6), [], near)).toEqual({ kind: 'few', signedUp: 6, spots: 12, hoursLeft: 6 });
    expect(weekSignal(session(), people(7), [], near)).toBeNull();
    expect(weekSignal(session(), people(2), [], before(49))).toBeNull();
    expect(weekSignal(session(), people(2), [], before(23))).toBeNull();
  });
  it('counts people waiting as wanting in, and never the ones who left', () => {
    expect(weekSignal(session(), [...people(3), ...people(8, { waitlisted: true })], [], near)).toBeNull();
    expect(weekSignal(session(), [...people(3), ...people(9, { removed: true })], [], near)).toMatchObject({ signedUp: 3 });
  });
  it('gives sign-ups that just opened time to fill', () => {
    const openedFor = (h: number) => session({ signupOpenedAt: new Date(near - h * 3_600_000).toISOString() });
    expect(weekSignal(openedFor(1), [], [], near)).toBeNull();
    expect(weekSignal(openedFor(7), [], [], near)).toMatchObject({ kind: 'few' });
  });
  it('an absent signupOpen reads as open, and no deadline means the start', () => {
    expect(weekSignal(session({ signupOpen: undefined, deadline: '' }), [], [], before(5))).toMatchObject({ kind: 'few', hoursLeft: 5 });
  });
});

describe('no next session', () => {
  const on = (day: string, skip: string[] = [], over = {}) => weekSignal(session(over), [], skip, at(withClubTz(`2027-01-${day}`, '09:00')));
  it('not on the night, then counts club days', () => {
    expect(weekSignal(session(), [], [], at(withClubTz('2027-01-14', '23:30')))).toBeNull();
    expect(on('15')).toEqual({ kind: 'no_next', days: 1 });
    expect(on('18', [], { endDatetime: undefined })).toEqual({ kind: 'no_next', days: 4 });
  });
  it('waits out a week off, then asks for the one after', () => {
    expect(on('18', ['2027-01-21'])).toBeNull();
    expect(on('20', ['2027-01-21'])).toBeNull();
    expect(on('21', ['2027-01-21'])).toEqual({ kind: 'no_next', days: 7 });
    expect(on('27', ['2027-01-21', '2027-01-28'])).toBeNull();
  });
});

it('says nothing with no session, no date, or while one is being played', () => {
  expect(weekSignal(null, [], [], before(1))).toBeNull();
  expect(weekSignal({}, [], [], before(1))).toBeNull();
  expect(weekSignal(session(), [], [], at(withClubTz('2027-01-14', '21:00')))).toBeNull();
});
