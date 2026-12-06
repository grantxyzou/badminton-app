'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import type { CourtZone } from '@/lib/replaySeason';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import s from './court.module.css';

/* The half court, top-down, 300 × 330 (net at y = 0, back line at y = 330),
   cut in thirds; where each third's score stands once the floor is tilted. */
const ZONES: ReadonlyArray<{ key: CourtZone; y0: number; y1: number; top: number }> = [
  { key: 'front', y0: 0, y1: 97, top: 242 },
  { key: 'mid', y0: 97, y1: 220, top: 311 },
  { key: 'rear', y0: 220, y1: 330, top: 401 },
];
/** The ring round the weakest third, inside its lines. */
const BLIND: Record<CourtZone, { y: number; h: number }> = {
  front: { y: 6, h: 85 },
  mid: { y: 103, h: 111 },
  rear: { y: 226, h: 98 },
};
/** Where the "blind spot" tag sits under each third's score. */
const TAG_TOP: Record<CourtZone, number> = { front: 278, mid: 347, rear: 472 };

/** How brightly a third glows for its score (1–5). */
function heat(score: number): number {
  return Math.min(0.85, Math.max(0.12, (score - 2) / 2.6));
}

/**
 * Replay 5 · your court (design canvas W5; X5 when there is no check-in). The
 * member's own skill check-in, folded into the court's three thirds
 * (`courtRead` in lib/replaySeason.ts): the strongest third names their game,
 * the weakest is ringed, and only the "above" blind spot is ever said — that
 * their logged games rate them higher than they rate themselves.
 */
export default function CourtScreen({ data, onOpenTab }: ScreenProps) {
  const t = useTranslations('replay.court');
  const court = data.court;
  const ids = useId().replace(/:/g, '');

  if (!court) {
    return (
      <div className={`${base.yx} ${s.root}`}>
        <div className={s.head}>
          <div className={base.kicker}>{t('askKicker')}</div>
          <div className={`${base.disp} ${s.lead}`}>{t('askLead', { name: data.name })}</div>
          <div className={`${base.disp} ${s.typeQuiet}`}>{t('askRule')}</div>
        </div>
        <div className={`${s.scene} ${s.sceneQuiet}`} role="img" aria-label={t('askCourtLabel')}>
          <div className={s.floor}>
            <CourtSvg ids={ids} />
            <div className={s.net}>
              <i className={`${s.post} ${s.postL}`} />
              <i className={`${s.post} ${s.postR}`} />
            </div>
          </div>
        </div>
        <div className={s.ask2}>
          <div className={`${base.disp} ${s.askHead}`}>{t('askHead')}</div>
          <div className={s.askBody}>{t('askBody', { year: String(data.season + 1) })}</div>
        </div>
        <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={() => onOpenTab('skills')}>
          {t('askButton')}
        </button>
      </div>
    );
  }

  const score: Record<CourtZone, number> = { front: court.front, mid: court.mid, rear: court.rear };
  const weakest = court.weakest;
  const label = t('courtLabel', {
    name: data.name,
    front: score.front.toFixed(1),
    mid: score.mid.toFixed(1),
    rear: score.rear.toFixed(1),
  });

  return (
    <div className={`${base.yx} ${s.root}`}>
      <div className={s.head}>
        <div className={`${base.kicker} ${base.in}`} style={{ animationDelay: '100ms' }}>
          {t('kicker')}
        </div>
        <div className={`${base.disp} ${base.in} ${s.lead}`} style={{ animationDelay: '2700ms' }}>
          {t('lead', { name: data.name, type: court.type })}
        </div>
        <div className={`${base.disp} ${base.in} ${s.type}`} style={{ animationDelay: '2900ms' }}>
          <span className={base.foil}>{t(`type.${court.type}`)}</span>
        </div>
      </div>

      <div className={s.scene} role="img" aria-label={label}>
        <div className={s.floor}>
          <CourtSvg ids={ids} score={score} weakest={weakest} />
          <div className={s.net}>
            <i className={`${s.post} ${s.postL}`} />
            <i className={`${s.post} ${s.postR}`} />
          </div>
        </div>
      </div>

      {ZONES.map((z, i) => (
        <span
          key={z.key}
          className={`${s.dot} ${z.key === weakest ? s.dotLow : ''}`}
          style={{ top: `${z.top}px`, animationDelay: `${1600 + i * 500}ms` }}
          aria-hidden="true"
        >
          {score[z.key].toFixed(1)}
        </span>
      ))}
      {ZONES.map((z, i) => (
        <span
          key={z.key}
          className={`${s.zoneLabel} ${base.in}`}
          style={{ top: `${z.top}px`, animationDelay: `${1800 + i * 500}ms` }}
          aria-hidden="true"
        >
          <b>{t(`zone.${z.key}`)}</b> {t(`zoneShot.${z.key}`)}
        </span>
      ))}
      {weakest && (
        <div className={s.tag} style={{ top: `${TAG_TOP[weakest]}px` }} aria-hidden="true">
          {t('blindSpot')}
        </div>
      )}

      {court.betterThanTheyThink && (
        <div className={`${s.foot} ${base.in}`} style={{ animationDelay: '4200ms' }}>
          <div className={`${base.disp} ${s.footLine}`}>{t('betterLine')}</div>
          <div className={s.footGold}>{t('betterGold')}</div>
        </div>
      )}
    </div>
  );
}

/** The court itself: mat, vinyl grain, seams, heat per third, taped lines, and the ring. */
function CourtSvg({
  ids,
  score,
  weakest,
}: {
  ids: string;
  score?: Record<CourtZone, number>;
  weakest?: CourtZone | null;
}) {
  const mat = `mat-${ids}`;
  const vin = `vin-${ids}`;
  const shade = `shade-${ids}`;
  const tape = `tape-${ids}`;
  const lines = (
    <>
      <rect x="2" y="2" width="296" height="326" />
      <line x1="25" y1="0" x2="25" y2="330" />
      <line x1="275" y1="0" x2="275" y2="330" />
      <line x1="0" y1="97" x2="300" y2="97" />
      <line x1="0" y1="292" x2="300" y2="292" />
      <line x1="150" y1="97" x2="150" y2="330" />
    </>
  );
  return (
    <svg className={s.svg} viewBox="0 0 300 330" width="300" height="330" aria-hidden="true">
      <defs>
        <linearGradient id={mat} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={s.matTop} />
          <stop offset="1" className={s.matBottom} />
        </linearGradient>
        <pattern id={vin} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r=".7" className={s.vinLight} />
          <circle cx="3" cy="3" r=".6" className={s.vinDark} />
        </pattern>
        <linearGradient id={shade} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={s.shadeTop} />
          <stop offset="1" className={s.shadeBottom} />
        </linearGradient>
        <pattern id={tape} width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" className={s.tapeA} />
          <rect width="3" height="3" className={s.tapeB} />
          <rect x="3" y="3" width="3" height="3" className={s.tapeC} />
        </pattern>
      </defs>
      <rect width="300" height="330" fill={`url(#${mat})`} />
      <rect width="300" height="330" fill={`url(#${vin})`} />
      <g strokeWidth="1">
        <line x1="62" y1="0" x2="62" y2="330" className={s.seamDark} />
        <line x1="63" y1="0" x2="63" y2="330" className={s.seamLight} />
        <line x1="238" y1="0" x2="238" y2="330" className={s.seamDark} />
        <line x1="239" y1="0" x2="239" y2="330" className={s.seamLight} />
      </g>
      {ZONES.map((z, i) =>
        score ? (
          <rect
            key={z.key}
            className={s.heat}
            x="0"
            y={z.y0}
            width="300"
            height={z.y1 - z.y0}
            style={{ ['--h' as string]: String(heat(score[z.key])), animationDelay: `${1300 + i * 500}ms` }}
          />
        ) : (
          <text key={z.key} x="150" y={Math.round((z.y0 + z.y1) / 2 + 14)} className={s.ask}>
            ?
          </text>
        ),
      )}
      <rect width="300" height="22" fill={`url(#${shade})`} />
      <g className={s.linesShadow} transform="translate(.6,1)">
        {lines}
      </g>
      <g className={s.lines} stroke={`url(#${tape})`}>
        {lines}
      </g>
      {weakest && <rect className={s.blind} x="6" y={BLIND[weakest].y} width="288" height={BLIND[weakest].h} rx="6" />}
    </svg>
  );
}
