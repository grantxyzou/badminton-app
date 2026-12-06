'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import ShuttleIcon from '@/components/ShuttleIcon';
import { useBodyScrollLock } from '@/components/BottomSheet/useBodyScrollLock';
import { useFocusTrap } from '@/components/BottomSheet/useFocusTrap';
import { recordEngagement } from '@/lib/engagement';
import type { ReplayData } from '@/lib/replaySeason';
import { replayScreens, screenMs, HANDS_ON } from './screens';
import { useReplayShare } from './useReplayShare';
import type { ScreenKey, ScreenProps } from './types';
import StartScreen from './screens/StartScreen';
import HoursScreen from './screens/HoursScreen';
import RegularsScreen from './screens/RegularsScreen';
import RacketScreen from './screens/RacketScreen';
import ShuttlesScreen from './screens/ShuttlesScreen';
import CourtScreen from './screens/CourtScreen';
import SheetScreen from './screens/SheetScreen';
import ReadyScreen from './screens/ReadyScreen';
import s from './replay.module.css';

const SCREENS: Record<ScreenKey, ComponentType<ScreenProps>> = {
  start: StartScreen,
  hours: HoursScreen,
  regulars: RegularsScreen,
  racket: RacketScreen,
  shuttles: ShuttlesScreen,
  court: CourtScreen,
  sheet: SheetScreen,
  ready: ReadyScreen,
};

/** The board every screen was drawn on; the stage is scaled to fit the phone. */
const STAGE_W = 360;
const STAGE_H = 640;
/** A press held this long pauses the story instead of tapping on. */
const HOLD_MS = 220;

/**
 * BPM Replay: one member's year as a story of tappable screens
 * (`docs/plans/season-wrapped.md`). Full screen, over everything, portalled to
 * `<body>` so no transformed ancestor can trap it.
 *
 * Like a story on a phone: the bar at the top shows where you are, a tap on the
 * right goes on, a tap on the left goes back, and holding pauses. Each timed
 * screen goes on by itself when its bar fills, which is the bar's own CSS
 * animation ending — so pausing the CSS pauses the clock too, with no second
 * timer to keep in step. Under reduced motion nothing moves by itself: every
 * screen waits for a tap, and its segment shows full.
 */
export default function ReplayStory({
  data,
  onClose,
  onOpenTab,
}: {
  data: ReplayData;
  onClose: () => void;
  onOpenTab: ScreenProps['onOpenTab'];
}) {
  const t = useTranslations('replay');
  const keys = useMemo(() => replayScreens(data), [data]);
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [scale, setScale] = useState(1);
  const reduced = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swallowClick = useRef(false);

  useBodyScrollLock(true);
  useFocusTrap(true, rootRef);
  const sharer = useReplayShare(data);
  const { prepare } = sharer;

  useEffect(() => {
    recordEngagement('wrapped_opened');
  }, []);

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    const onVis = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const next = useCallback(() => setAt((i) => Math.min(i + 1, keys.length - 1)), [keys.length]);
  const prev = useCallback(() => setAt((i) => Math.max(i - 1, 0)), []);
  const openTab = useCallback<ScreenProps['onOpenTab']>(
    (tab) => {
      onClose();
      onOpenTab(tab);
    },
    [onClose, onOpenTab],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, next, prev]);

  const key = keys[at];
  const ms = screenMs(key, data);
  const timed = ms !== null && !reduced;
  // Sharing holds the story still: the share sheet covers it, and the picture
  // is of the screen the member chose.
  const paused = held || hidden || sharer.busy || sharer.preview !== null;

  // Each screen's picture is drawn while it is on screen, ready for the tap.
  useEffect(() => {
    prepare(key);
  }, [key, prepare]);
  const shareThis = () => void sharer.share(key);
  const last = at === keys.length - 1;
  const handsOn = HANDS_ON.has(key);
  const Screen = SCREENS[key];

  // Hold to pause: a press that lasts past HOLD_MS pauses, and its release
  // resumes without counting as a tap.
  const press = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      setHeld(true);
      swallowClick.current = true;
    }, HOLD_MS);
  };
  const release = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setHeld(false);
  };
  const tap = (go: () => void) => () => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    go();
  };

  return createPortal(
    <div
      ref={rootRef}
      className={s.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={t('dialogLabel', { year: data.season })}
      style={{ ['--replay-scale' as string]: String(scale) }}
    >
      <div
        className={`${s.stage} ${paused ? s.paused : ''}`}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Screen
          key={key}
          data={data}
          onNext={next}
          onClose={onClose}
          onOpenTab={openTab}
          onShare={shareThis}
          sharing={sharer.busy}
        />

        <div className={s.bar} style={{ gridTemplateColumns: `repeat(${keys.length}, 1fr)` }} aria-hidden="true">
          {keys.map((k, i) => (
            <span key={k} className={`${s.seg} ${i < at ? s.segOn : ''}`}>
              {i === at &&
                (timed ? (
                  <b
                    key={`${k}-${at}`}
                    className={`${s.fill} ${s.fillRun}`}
                    style={{ ['--replay-ms' as string]: `${ms}ms` }}
                    onAnimationEnd={(e) => {
                      if (e.target === e.currentTarget) next();
                    }}
                  />
                ) : (
                  <b className={s.fill} />
                ))}
            </span>
          ))}
        </div>
        <div className={s.brand} aria-hidden="true">
          <ShuttleIcon size={14} />
          {t('brand')}
        </div>

        {key !== 'start' && (
          <button
            type="button"
            className={`${s.zone} ${s.zoneL} ${handsOn ? s.zoneEdge : ''}`}
            aria-label={t('previous')}
            onClick={tap(prev)}
          />
        )}
        {!last && key !== 'start' && (
          <button
            type="button"
            className={`${s.zone} ${s.zoneR} ${handsOn ? s.zoneEdge : ''}`}
            aria-label={t('next')}
            onClick={tap(next)}
          />
        )}
        {held && <div className={s.pause}>{t('paused')}</div>}

        {key !== 'sheet' && (
          <button
            type="button"
            className={s.shareTop}
            aria-label={t('share.label')}
            onClick={shareThis}
            disabled={sharer.busy}
            aria-busy={sharer.busy}
          >
            <span className="material-icons" aria-hidden="true">
              ios_share
            </span>
          </button>
        )}
        <button type="button" className={s.close} aria-label={t('close')} onClick={onClose}>
          <span className="material-icons" aria-hidden="true">
            close
          </span>
        </button>

        {sharer.failed && (
          <p className={s.shareError} role="alert">
            {t('share.error')}
          </p>
        )}
        {sharer.preview && (
          <div className={s.preview} role="dialog" aria-label={t('share.previewLabel')}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL the person presses and holds to save; next/image cannot serve it */}
            <img src={sharer.preview} alt={t('share.previewAlt', { year: data.season })} className={s.previewImg} />
            <p className={s.previewHint}>{t('share.previewHint')}</p>
            <button type="button" className={s.previewDone} onClick={sharer.closePreview}>
              {t('share.previewDone')}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return reduced;
}
