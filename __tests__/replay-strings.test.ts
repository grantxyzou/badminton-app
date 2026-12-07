import { describe, expect, it } from 'vitest';
import catalogSeed from '../scripts/data/equipment-catalog.json';
import type { CatalogItem, StringingJob } from '@/lib/types';
import { catalogStringIndex, MAX_SEASON_STRINGS, seasonStrings } from '@/lib/replayStrings';
import type { ReplayData, ReplayRacket } from '@/lib/replaySeason';
import { deckStrings, EXTRA_CARD_MS, packSize, SCREEN_MS, screenMs } from '@/components/replay/screens';

/**
 * The Replay's racket pack: a card per string the member played this season
 * (docs/plans/season-wrapped.md; Grant, 2026-12-06: "Add more cards in the
 * card pack. Strings they used a string per card").
 */

const strings = (catalogSeed.items as unknown as CatalogItem[]).filter((i) => i.category === 'string');
const byId = new Map(strings.map((s) => [s.id, s]));
const catalog = { byId, byName: catalogStringIndex(strings) };

type Job = Parameters<typeof seasonStrings>[0][number];
const job = (stringLabel: string, strungAt: string | null, extra: Partial<StringingJob> & { stringColor?: string } = {}): Job => ({
  status: 'picked_up',
  stringLabel,
  tensionMains: 26,
  tensionCrosses: 26,
  history: strungAt ? [{ status: 'received', at: '2026-01-01T00:00:00Z', by: null }, { status: 'strung', at: strungAt, by: null }] : [],
  ...extra,
});

describe('seasonStrings', () => {
  it('one card per string, counted, newest tension, most restrung first', () => {
    const out = seasonStrings(
      [
        job('BG80', '2026-02-10T19:00:00-08:00', { tensionMains: 25, tensionCrosses: 25 }),
        job('Yonex BG80', '2026-06-10T19:00:00-07:00', { tensionMains: 27, tensionCrosses: 27 }),
        job('Exbolt 63', '2026-09-01T19:00:00-07:00'),
      ],
      2026,
      null,
      catalog,
    );
    expect(out.map((s) => [s.label, s.times, s.tensionLbs, s.catalogId])).toEqual([
      ['Yonex BG80', 2, 27, 'string-yx-bg80'],
      ['Yonex Exbolt 63', 1, 26, 'string-yx-ex63'],
    ]);
    expect(out[0].lastStrungAt).toBe('2026-06-10T19:00:00-07:00');
    expect(out[0].ratings.repulsion).toBeGreaterThan(0);
  });

  it('a hybrid is two strings, each at its own side’s tension', () => {
    const out = seasonStrings([job('BG80 / Aerobite', '2026-04-01T19:00:00-07:00', { tensionMains: 27, tensionCrosses: 29 })], 2026, null, catalog);
    expect(out.map((s) => [s.label, s.tensionLbs, s.times])).toEqual([
      ['Yonex BG80', 27, 1],
      ['Yonex Aerobite', 29, 1],
    ]);
  });

  it('only restrings strung this season count: not last year, not still waiting, not withdrawn', () => {
    const out = seasonStrings(
      [
        job('BG80', '2025-11-20T19:00:00-08:00'),
        job('Aerobite', null, { status: 'received' }),
        job('Exbolt 63', '2026-03-01T19:00:00-08:00', { cancelledAt: '2026-03-02T00:00:00Z' } as Partial<StringingJob>),
        job('BG66 Ultimax', '2026-03-01T19:00:00-08:00'),
      ],
      2026,
      null,
      catalog,
    );
    expect(out.map((s) => s.label)).toEqual(['Yonex BG66 Ultimax']);
  });

  it('the string in the racket now comes first, even with no restring this season', () => {
    const out = seasonStrings(
      [job('BG80', '2026-05-01T19:00:00-07:00'), job('BG80', '2026-06-01T19:00:00-07:00')],
      2026,
      { catalogId: 'string-yx-abite', label: 'Yonex Aerobite', tensionLbs: 28 },
      catalog,
    );
    expect(out.map((s) => [s.label, s.inRacket, s.times, s.tensionLbs])).toEqual([
      ['Yonex Aerobite', true, 0, 28],
      ['Yonex BG80', false, 2, 26],
    ]);
  });

  it('the string in the racket that was also restrung is one card, carrying its restrings', () => {
    const out = seasonStrings([job('BG80 · white', '2026-05-01T19:00:00-07:00')], 2026, { catalogId: 'string-yx-bg80', label: 'Yonex BG80' }, catalog);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ label: 'Yonex BG80', inRacket: true, times: 1, tensionLbs: 26 });
  });

  it('a string the catalog does not know keeps its own name and no ratings; nothing is guessed', () => {
    const out = seasonStrings([job('Mystery Poly 0.66', '2026-05-01T19:00:00-07:00')], 2026, null, catalog);
    expect(out[0]).toMatchObject({ label: 'Mystery Poly 0.66', catalogId: null });
    expect(Object.values(out[0].ratings).every((v) => v === null)).toBe(true);
  });

  it('a name two catalog strings share is not matched to either', () => {
    const twins = [
      { id: 'a', category: 'string', brand: 'Alpha', model: 'Pro 66' },
      { id: 'b', category: 'string', brand: 'Beta', model: 'Pro 66' },
    ] as unknown as CatalogItem[];
    const index = catalogStringIndex(twins);
    expect(index.has('pro66')).toBe(false);
    expect(index.get('alphapro66')?.id).toBe('a');
  });

  it(`the pack holds at most ${MAX_SEASON_STRINGS} strings`, () => {
    const labels = ['BG65', 'BG66', 'BG80', 'Aerobite', 'Exbolt 63', 'BG66 Ultimax', 'BG65 Titanium', 'BG66 Force'];
    const out = seasonStrings(labels.map((l, i) => job(l, `2026-0${(i % 9) + 1}-01T19:00:00-08:00`)), 2026, null, catalog);
    expect(out).toHaveLength(MAX_SEASON_STRINGS);
  });

  it('no strings and no string in the racket: no cards', () => {
    expect(seasonStrings([], 2026, null, catalog)).toEqual([]);
  });
});

const racket = (extra: Partial<ReplayRacket> = {}): ReplayRacket => ({
  catalogId: null, brand: 'Yonex', model: 'Nanoflare 1000Z', playStyle: null, balance: null, flex: null, weight: null,
  string: { catalogId: 'string-yx-bg80', label: 'Yonex BG80', tensionLbs: 26, ratings: { repulsion: 8, control: 7, durability: 6, sound: 9 } },
  strungThisSeason: 3, lastStrungAt: '2026-11-14T19:00:00-08:00',
  ...extra,
});
const s = (label: string) => ({ catalogId: null, label, tensionLbs: 26, times: 1, lastStrungAt: null, inRacket: false, ratings: { repulsion: null, control: null, durability: null, sound: null } });

describe('the pack on screen', () => {
  it('a response with no list still deals the string in the racket', () => {
    expect(deckStrings(racket()).map((x) => [x.label, x.times, x.inRacket])).toEqual([['Yonex BG80', 3, true]]);
    expect(deckStrings(racket({ string: null }))).toEqual([]);
  });

  it('the pack is the racket plus a card per string, or plus the card asking for one', () => {
    expect(packSize(racket({ strings: [s('A'), s('B'), s('C')] }))).toBe(4);
    expect(packSize(racket({ string: null }))).toBe(2);
  });

  it('the racket screen stays up longer for each card past two; the others do not move', () => {
    const data = { racket: racket({ strings: [s('A'), s('B'), s('C')] }) } as ReplayData;
    expect(screenMs('racket', data)).toBe(SCREEN_MS.racket! + 2 * EXTRA_CARD_MS);
    expect(screenMs('racket', { racket: racket() } as ReplayData)).toBe(SCREEN_MS.racket);
    expect(screenMs('hours', data)).toBe(SCREEN_MS.hours);
    expect(screenMs('sheet', data)).toBeNull();
  });
});
