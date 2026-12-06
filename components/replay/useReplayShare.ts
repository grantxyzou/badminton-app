'use client';

import { useCallback, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';
import { recordEngagement } from '@/lib/engagement';
import type { ReplayData } from '@/lib/replaySeason';
import { drawReplayFact, drawReplayShare } from '@/lib/replayShareCanvas';
import { shareOrSaveImage } from '@/lib/shareImage';
import { factCard, sheetCard, type ReplayT } from './shareCards';
import type { ScreenKey } from './types';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
export const PIN_SRC = `${BASE}/replay/pin.webp`;
const REPLAY_SHUTTLE_SRC = `${BASE}/replay/bird.webp`;

function load(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Share from any Replay screen: the story's share button, and the score
 * sheet's own "Share my year". The screen's picture is drawn when the screen
 * opens (`prepare`; `shareCards.ts` decides the words, `lib/replayShareCanvas.ts`
 * draws them),
 * then handed to the share sheet; where the phone has no way to save a file
 * (iOS outside the share sheet) the picture is shown to press and hold.
 * A share that reached the share sheet or a download counts as
 * `wrapped_shared`; a dismissed one counts as nothing.
 */
export function useReplayShare(data: ReplayData) {
  const t = useTranslations('replay') as unknown as ReplayT;
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  /** Pictures drawn ahead, per screen, so a tap goes straight to the share sheet. */
  const drawn = useRef(new Map<ScreenKey, Promise<HTMLCanvasElement>>());

  const draw = useCallback(
    async (key: ScreenKey): Promise<HTMLCanvasElement> => {
      const fact = factCard(key, data, t, locale);
      const [bird, pin, shuttle] = await Promise.all([
        load(SHUTTLE_SRC),
        fact ? Promise.resolve(null) : load(PIN_SRC),
        fact ? load(REPLAY_SHUTTLE_SRC) : Promise.resolve(null),
      ]);
      try {
        await document.fonts?.ready;
      } catch {
        /* the fallback faces will do */
      }
      const canvas = document.createElement('canvas');
      if (fact) drawReplayFact(canvas, fact, { bird, shuttle });
      else drawReplayShare(canvas, sheetCard(data, t, locale), { pin, bird });
      return canvas;
    },
    [data, t, locale],
  );

  /**
   * Draws a screen's picture before it is asked for. iOS lets a page open the
   * share sheet only straight after a tap, and loading images and fonts on the
   * tap can use that moment up.
   */
  const prepare = useCallback(
    (key: ScreenKey) => {
      if (drawn.current.has(key)) return;
      const p = draw(key);
      p.catch(() => drawn.current.delete(key));
      drawn.current.set(key, p);
    },
    [draw],
  );

  const share = useCallback(
    async (key: ScreenKey) => {
      if (busy) return;
      setBusy(true);
      setFailed(false);
      try {
        prepare(key);
        const canvas = await drawn.current.get(key)!;
        const name = factCard(key, data, t, locale) ? key : 'season';
        const outcome = await shareOrSaveImage(canvas, `bpm-replay-${data.season}-${name}.png`);
        if (outcome.kind === 'shared' || outcome.kind === 'downloaded') {
          void recordEngagement('wrapped_shared');
        } else if (outcome.kind === 'manual-save') {
          setPreview(canvas.toDataURL('image/png'));
        } else if (outcome.kind === 'error') {
          setFailed(true);
        }
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    },
    [busy, prepare, data, t, locale],
  );

  return { prepare, share, busy, failed, preview, closePreview: () => setPreview(null) };
}
