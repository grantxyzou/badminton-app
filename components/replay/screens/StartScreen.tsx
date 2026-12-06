'use client';

import { useTranslations } from 'next-intl';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import s from './start.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/**
 * Screen 1 · Start: the title and the shuttle flying in, waiting for a tap.
 * The whole screen is one button (the shell draws no tap zones here).
 */
export default function StartScreen({ data, onNext }: ScreenProps) {
  const t = useTranslations('replay.start');
  return (
    <div className={`${base.yx} ${s.root}`}>
      <svg
        className={s.court}
        viewBox="0 0 440 360"
        preserveAspectRatio="none"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
      >
        <rect x="10" y="10" width="420" height="340" />
        <line x1="10" y1="180" x2="430" y2="180" strokeWidth="5" />
        <line x1="36" y1="10" x2="36" y2="350" />
        <line x1="404" y1="10" x2="404" y2="350" />
        <line x1="10" y1="128" x2="430" y2="128" />
        <line x1="10" y1="232" x2="430" y2="232" />
        <line x1="220" y1="10" x2="220" y2="128" />
        <line x1="220" y1="232" x2="220" y2="350" />
        <line x1="10" y1="34" x2="430" y2="34" />
        <line x1="10" y1="326" x2="430" y2="326" />
      </svg>
      <div className={base.vig} />
      <div className={s.title}>
        <div className={`${base.disp} ${s.big}`}>
          <span className={s.cream}>{t('titleTop')}</span>
          <br />
          <span className={base.foil}>{t('titleBottom')}</span>
        </div>
        <div className={s.rule} />
      </div>
      <span className={s.spark} style={{ left: '300px', top: '96px', animationDelay: '300ms' }} aria-hidden="true" />
      <span className={`${s.spark} ${s.sparkSm}`} style={{ left: '318px', top: '212px', animationDelay: '1100ms' }} aria-hidden="true" />
      <span className={`${s.spark} ${s.sparkMd}`} style={{ left: '40px', top: '300px', animationDelay: '1800ms' }} aria-hidden="true" />
      <div className={s.art} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed animated picture on a scaled stage; next/image adds nothing here */}
        <img className={s.fly} src={`${BASE}/replay/fly.webp`} alt="" draggable={false} />
      </div>
      <div className={s.tap} aria-hidden="true">
        <b />
        {t('tap')}
      </div>
      <button type="button" className={s.go} onClick={onNext} aria-label={t('startLabel', { year: data.season })} />
    </div>
  );
}
