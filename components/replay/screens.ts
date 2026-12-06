import type { ReplayData } from '@/lib/replaySeason';
import type { ScreenKey } from './types';

/**
 * How long each screen plays before the story moves on, in ms. `null` waits
 * for a tap: the start screen, and the two that end the story. The numbers are
 * the design canvas's (docs/plans/season-wrapped.md), long enough for each
 * screen's own timeline to finish and be read.
 */
export const SCREEN_MS: Record<ScreenKey, number | null> = {
  start: null,
  hours: 11000,
  regulars: 8000,
  racket: 16000,
  shuttles: 13000,
  court: 12000,
  sheet: null,
  ready: null,
};

/**
 * Screens a member works with by hand (the racket's pack and card). The story
 * keeps only thin edges for back and on, so a tap in the middle belongs to the
 * screen.
 */
export const HANDS_ON: ReadonlySet<ScreenKey> = new Set<ScreenKey>(['racket']);

/** True when the member has something to set up before next season. */
export function needsReady(data: ReplayData): boolean {
  return !data.racket || !data.racket.string || !data.court;
}

/**
 * The screens this member sees, in order. A screen with nothing to show is
 * left out (the club's shuttles, when no tubes were logged). The racket,
 * regulars, hours and court screens each carry an "add yours" side, as
 * designed, so they always show; "Make next year's Replay yours" closes the
 * story only for a member with something left to set up.
 */
export function replayScreens(data: ReplayData): ScreenKey[] {
  const out: ScreenKey[] = ['start', 'hours', 'regulars', 'racket'];
  if (data.shuttles) out.push('shuttles');
  out.push('court', 'sheet');
  if (needsReady(data)) out.push('ready');
  return out;
}
