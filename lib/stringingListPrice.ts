/**
 * The shelf's price for a job's string, read on the server when a price is
 * written (docs/plans/stringing-job-kinds.md), so a discount is measured
 * against the price of THAT day and stays put when the shelf's prices change.
 *
 * The player's own string is priced by the club's "own string" rate; a hybrid
 * by the dearer of its two strings (the price the bench form starts at). No
 * price on the shelf is `null`, and so is a failed read: a discount that
 * cannot be measured is not shown, never guessed. Never throws.
 */
import { readOfferedStringsWithLinks } from './stringingStrings';
import { readPricingDoc } from './stringingPricing';
import { splitSides } from './stringingSides';
import type { StringingJob } from './types';

export async function listPriceCents(groupId: string, job: Pick<StringingJob, 'stringLabel' | 'ownString'>): Promise<number | null> {
  try {
    if (job.ownString === true) return (await readPricingDoc(groupId))?.ownStringCents ?? null;
    const offered = await readOfferedStringsWithLinks(groupId);
    if (!offered) return null;
    const byLower = new Map(offered.strings.map((s) => [s.toLowerCase(), offered.prices[s] ?? null]));
    const priceOf = (label: string): number | null => byLower.get(label.trim().toLowerCase()) ?? null;
    const whole = priceOf(job.stringLabel);
    if (whole !== null) return whole;
    const sides = splitSides(job.stringLabel, null);
    if (!sides.hybrid) return priceOf(sides.mains.string);
    const both = [priceOf(sides.mains.string), priceOf(sides.crosses.string)];
    // Both strings must be priced: half a price is not the hybrid's.
    return both[0] !== null && both[1] !== null ? Math.max(both[0], both[1]) : null;
  } catch (err) {
    console.error('[stringing] list price read failed:', err);
    return null;
  }
}

/** The job with the shelf's price recorded beside its own, or without one when the shelf has none. */
export async function withListPrice<T extends Pick<StringingJob, 'stringLabel' | 'ownString' | 'priceCents' | 'listCents'>>(groupId: string, job: T): Promise<T> {
  const next = { ...job };
  delete next.listCents;
  if (typeof job.priceCents !== 'number' || job.priceCents <= 0) return next;
  const list = await listPriceCents(groupId, job);
  return list !== null && list > 0 ? { ...next, listCents: list } : next;
}
