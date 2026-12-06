import type { ReplayData } from '@/lib/replaySeason';

/**
 * One screen of BPM Replay. The story (`ReplayStory`) decides which screens a
 * member sees (`replayScreens`), and mounts only the current one, keyed, so
 * every screen's CSS timeline starts from zero each time it is shown.
 */
export type ScreenKey = 'start' | 'hours' | 'regulars' | 'racket' | 'shuttles' | 'court' | 'sheet' | 'ready';

export interface ScreenProps {
  data: ReplayData;
  /** Go on to the next screen (a screen's own button, or the start screen's tap). */
  onNext: () => void;
  /** Leave the story, e.g. for a button that opens another part of the app. */
  onClose: () => void;
  /** Leave the story and open a tab: Stringing for a racket, Stats for a check-in, Home for a sign-up. */
  onOpenTab: (tab: 'home' | 'stringing' | 'skills' | 'profile') => void;
  /** Share this screen's picture (the story's share button does the same). */
  onShare: () => void;
  /** True while a picture is being made or handed to the share sheet. */
  sharing: boolean;
}
