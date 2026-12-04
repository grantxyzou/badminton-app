/**
 * What kind of job this is for money (docs/plans/stringing-job-kinds.md):
 * paid, given away, or the stringer's own racket. Pure and client-safe, so the
 * bench, the player's card and Earnings read one rule.
 *
 * Until 2026-12-04 a job had a price or it did not, and "$0" and "not priced
 * yet" were the same thing: eleven of Grant's first seventeen jobs were free
 * restrings for friends or his own rackets, and Earnings called every one of
 * them "not priced" and read as a loss.
 */
import type { StringingJob } from './types';

export type NoCharge = NonNullable<StringingJob['noCharge']>;

export const isNoCharge = (v: unknown): v is NoCharge => v === 'free' || v === 'mine';

/** The job carries a real price: a number above zero. `$0` and no price are the same thing, as everywhere money is read. */
export const hasPrice = (job: Pick<StringingJob, 'priceCents'>): boolean => typeof job.priceCents === 'number' && job.priceCents > 0;

/**
 * Why the job carries no charge, or `null` for a paid job and for one nobody
 * has priced yet. A price always wins: a job that carries one is a paid job
 * whatever else it says.
 */
export function noChargeOf(job: Pick<StringingJob, 'priceCents' | 'noCharge'>): NoCharge | null {
  return !hasPrice(job) && isNoCharge(job.noCharge) ? job.noCharge : null;
}

/**
 * What was taken off the shelf's price, in cents: a paid job whose price is
 * under the shelf price recorded with it. Zero for a job with no list price
 * (every job from before `listCents`), a full-price job and a dearer one.
 */
export function discountCents(job: Pick<StringingJob, 'priceCents' | 'listCents'>): number {
  if (!hasPrice(job) || typeof job.listCents !== 'number') return 0;
  return Math.max(0, job.listCents - (job.priceCents as number));
}
