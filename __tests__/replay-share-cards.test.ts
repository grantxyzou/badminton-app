import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import en from '@/messages/en.json';
import zh from '@/messages/zh-CN.json';
import { brandMessages, deepMerge } from '@/lib/messageTree';
import type { ReplayData } from '@/lib/replaySeason';
import { factCard, sheetCard, type ReplayT } from '@/components/replay/shareCards';

/**
 * The words on the Replay's share pictures (docs/plans/season-wrapped.md).
 * A picture leaves the app for wherever it is posted, so the two privacy
 * rules are held here: no other member's name, nothing a member did not do.
 */

const full: ReplayData = {
  season: 2026,
  club: 'BPM Core',
  name: 'Lin Dan',
  hours: { nights: 31, weekday: 4, hours: 58, roundTrips: 5, spareHours: 3, legs: 10 },
  regulars: [
    { memberId: 'k', name: 'Kento Momota', together: 24 },
    { memberId: 'v', name: 'Viktor Axelsen', together: 19 },
  ],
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

const tFor = (locale: 'en' | 'zh-CN') => {
  const messages = brandMessages(locale === 'en' ? en : deepMerge(en, zh)) as typeof en;
  return createTranslator({ locale, messages, namespace: 'replay' }) as unknown as ReplayT;
};

const words = (card: object | null) => JSON.stringify(card);

describe.each(['en', 'zh-CN'] as const)('Replay share pictures (%s)', (locale) => {
  const t = tFor(locale);

  it('every screen with the member’s own data has its own picture', () => {
    for (const key of ['hours', 'regulars', 'racket', 'shuttles', 'court'] as const) {
      expect(factCard(key, full, t, locale), key).not.toBeNull();
    }
  });

  it('the start, the sheet and the checklist share the season sheet instead', () => {
    for (const key of ['start', 'sheet', 'ready'] as const) expect(factCard(key, full, t, locale)).toBeNull();
  });

  it('no picture carries a regular’s name, the season sheet included', () => {
    const all = [
      ...(['hours', 'regulars', 'racket', 'shuttles', 'court'] as const).map((k) => words(factCard(k, full, t, locale))),
      words(sheetCard(full, t, locale)),
    ].join(' ');
    for (const name of ['Kento', 'Momota', 'Viktor', 'Axelsen']) expect(all).not.toContain(name);
  });

  it('the court picture never names a blind spot', () => {
    const court = words(factCard('court', full, t, locale));
    expect(court).not.toContain(t('court.blindSpot'));
    expect(court.toLowerCase()).not.toContain('blind');
  });

  it('a screen with nothing to show has no picture of its own, never a zero', () => {
    expect(factCard('hours', { ...full, hours: { ...full.hours!, hours: 0 } }, t, locale)).toBeNull();
    expect(factCard('regulars', { ...full, regulars: [] }, t, locale)).toBeNull();
    expect(factCard('racket', { ...full, racket: null }, t, locale)).toBeNull();
    expect(factCard('shuttles', { ...full, shuttles: null }, t, locale)).toBeNull();
    expect(factCard('court', { ...full, court: null }, t, locale)).toBeNull();
  });

  it('every picture is signed with the first name only, and no key path leaks', () => {
    for (const key of ['hours', 'regulars', 'racket', 'shuttles', 'court'] as const) {
      const card = factCard(key, full, t, locale)!;
      expect(card.foot).toBe('Lin · BPM Core · 2026');
      expect(words(card)).not.toMatch(/replay\.|%APP_SHORT%/);
    }
    expect(sheetCard(full, t, locale).title).not.toContain('Lin Dan');
  });
});

describe('the racket picture with several strings', () => {
  const t = tFor('en');
  const str = (label: string, extra: object = {}) => ({ catalogId: null, label, tensionLbs: 26, times: 2, lastStrungAt: null, inRacket: false, ratings: { repulsion: null, control: null, durability: null, sound: null }, ...extra });
  it('has a row per string, the one in the racket first, at most four', () => {
    const racket = { ...full.racket!, strings: [str('Yonex Aerobite', { inRacket: true, times: 0, tensionLbs: 28 }), str('Yonex BG80'), str('A'), str('B'), str('C')] };
    const rows = factCard('racket', { ...full, racket }, t, 'en')!.rows!;
    expect(rows.map((r) => r.label)).toEqual(['Yonex Aerobite', 'Yonex BG80', 'A', 'B']);
    expect(words(rows)).not.toMatch(/replay\./);
  });
});

describe('Chinese wording', () => {
  const t = tFor('zh-CN');
  it('the hours unit joins without a space, and the strung count reads in Chinese order', () => {
    expect(factCard('hours', full, t, 'zh-CN')!.figure!.unit).toBe('小时的球');
    const rows = factCard('racket', full, t, 'zh-CN')!.rows!;
    expect(rows.at(-1)!.value).toBe('今年 3 次');
  });
});
