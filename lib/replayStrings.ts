import type { CatalogItem, StringingJob } from './types';
import type { ReplayString } from './replaySeason';
import { vancouverYear } from './replaySeason';
import { compactKey, STRUNG_STATUSES, strungAtOf } from './stringStockMath';
import { splitSides } from './stringingSides';

/**
 * The strings of a member's season, one card each in the Replay's racket pack
 * (`docs/plans/season-wrapped.md`). PURE: the route reads the jobs, the bag's
 * current string and the catalog; this file only counts.
 *
 * - A job counts in the season its history first says `strung` (the stock
 *   count's own rule), and only once it reached that stage.
 * - A hybrid ("BG80 / Aerobite") is two strings, each with its own side's
 *   tension; a job with one string on both sides counts it once.
 * - A string is matched to the catalog only where its name names exactly ONE
 *   catalog string (brand and model, or model alone, spaces and punctuation
 *   ignored), never guessed; an unmatched string keeps its own name and no
 *   ratings.
 * - The string in the racket now comes first, even when it was strung
 *   elsewhere (no job, so `times` is 0); the rest by restrings, then the most
 *   recent.
 */

export const MAX_SEASON_STRINGS = 6;

type Job = Pick<StringingJob, 'status' | 'history' | 'stringLabel' | 'tensionMains' | 'tensionCrosses'> & {
  stringColor?: string | null;
  cancelledAt?: string | null;
};

export interface CurrentString {
  catalogId?: string | null;
  label: string;
  tensionLbs?: number | null;
}

/** Catalog strings by every name that points at exactly one of them. */
export function catalogStringIndex(catalog: Iterable<CatalogItem>): Map<string, CatalogItem> {
  const seen = new Map<string, CatalogItem | null>();
  const add = (key: string, row: CatalogItem) => {
    if (!key) return;
    const had = seen.get(key);
    seen.set(key, had === undefined || had?.id === row.id ? row : null);
  };
  for (const row of catalog) {
    add(compactKey(`${row.brand ?? ''} ${row.model ?? ''}`), row);
    add(compactKey(row.model ?? ''), row);
  }
  const out = new Map<string, CatalogItem>();
  for (const [k, v] of seen) if (v) out.set(k, v);
  return out;
}

function rating(row: CatalogItem | undefined, key: string): number | null {
  const v = Number(row?.attributes?.[key]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function ratingsOf(row: CatalogItem | undefined): ReplayString['ratings'] {
  return {
    repulsion: rating(row, 'repulsion'),
    control: rating(row, 'control'),
    durability: rating(row, 'durability'),
    sound: rating(row, 'hittingSound'),
  };
}

const later = (a: string | null, b: string | null) => (a && (!b || Date.parse(a) > Date.parse(b)) ? a : b);

export function seasonStrings(
  jobs: readonly Job[],
  season: number,
  current: CurrentString | null,
  catalog: { byId: ReadonlyMap<string, CatalogItem>; byName: ReadonlyMap<string, CatalogItem> },
): ReplayString[] {
  const rowFor = (label: string, id?: string | null) => (id ? catalog.byId.get(id) : undefined) ?? catalog.byName.get(compactKey(label));
  const keyOf = (label: string, row: CatalogItem | undefined) => (row ? `id:${row.id}` : `name:${compactKey(label)}`);

  const cards = new Map<string, ReplayString>();
  for (const job of jobs) {
    if (job.cancelledAt || !STRUNG_STATUSES.has(job.status)) continue;
    const at = strungAtOf(job);
    if (!at || vancouverYear(at) !== season || !job.stringLabel?.trim()) continue;
    const { mains, crosses, hybrid } = splitSides(job.stringLabel, job.stringColor);
    const sides = hybrid
      ? [{ string: mains.string, lbs: job.tensionMains }, { string: crosses.string, lbs: job.tensionCrosses }]
      : [{ string: mains.string, lbs: job.tensionMains }];
    for (const side of sides) {
      if (!side.string) continue;
      const row = rowFor(side.string);
      const key = keyOf(side.string, row);
      const lbs = typeof side.lbs === 'number' && side.lbs > 0 ? side.lbs : null;
      const had = cards.get(key);
      const newest = !had || later(at, had.lastStrungAt) === at;
      cards.set(key, {
        catalogId: row?.id ?? null,
        label: row ? `${row.brand} ${row.model}` : newest ? side.string : had!.label,
        tensionLbs: newest ? lbs : had!.tensionLbs,
        times: (had?.times ?? 0) + 1,
        lastStrungAt: newest ? at : had!.lastStrungAt,
        inRacket: false,
        ratings: ratingsOf(row),
      });
    }
  }

  let inRacket: ReplayString | null = null;
  if (current?.label?.trim()) {
    const row = rowFor(current.label, current.catalogId);
    const key = keyOf(current.label, row);
    const had = cards.get(key);
    cards.delete(key);
    inRacket = {
      catalogId: row?.id ?? current.catalogId ?? null,
      label: row ? `${row.brand} ${row.model}` : current.label.trim(),
      tensionLbs: typeof current.tensionLbs === 'number' ? current.tensionLbs : (had?.tensionLbs ?? null),
      times: had?.times ?? 0,
      lastStrungAt: had?.lastStrungAt ?? null,
      inRacket: true,
      ratings: ratingsOf(row),
    };
  }

  const rest = [...cards.values()].sort(
    (a, b) => b.times - a.times || (Date.parse(b.lastStrungAt ?? '') || 0) - (Date.parse(a.lastStrungAt ?? '') || 0),
  );
  return (inRacket ? [inRacket, ...rest] : rest).slice(0, MAX_SEASON_STRINGS);
}
