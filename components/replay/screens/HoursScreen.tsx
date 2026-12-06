'use client';

import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { REPLAY_TZ } from '@/lib/replaySeason';
import type { ScreenProps } from '../types';
import Odometer from '../Odometer';
import base from '../replay.module.css';
import s from './hours.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/** Weekday keys for the copy's ICU select, Sunday first like `Date.getDay()`. */
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export function weekdayKey(day: number | null | undefined): string {
  return typeof day === 'number' ? (WEEKDAYS[day] ?? 'none') : 'none';
}

/**
 * Great-circle flights from Vancouver to New York and back over the globe's
 * camera (the design canvas's `arcs-nyc.json`, every fourth point kept):
 * out, back, out, back… each pair a little higher, so ten legs read as ten.
 */
const ARCS = [
  'M129.9 145.6 L134.4 145.3 L139.0 145.1 L143.6 145.1 L148.3 145.1 L153.1 145.3 L157.9 145.6 L162.8 146.0 L167.7 146.6 L172.6 147.3 L177.6 148.2 L182.6 149.1 L187.6 150.3 L192.6 151.5 L197.5 152.9 L202.4 154.4 L207.3 156.1 L212.1 157.8 L216.8 159.7 L221.5 161.6 L226.0 163.6 L230.5 165.7 L234.9 167.8 L236.0 168.4',
  'M236.0 168.4 L231.9 165.8 L227.6 163.3 L223.2 160.8 L218.7 158.4 L214.0 156.2 L209.2 154.0 L204.3 152.1 L199.3 150.2 L194.3 148.6 L189.1 147.2 L184.0 145.9 L178.8 144.9 L173.7 144.1 L168.6 143.5 L163.5 143.1 L158.5 142.9 L153.7 142.9 L148.9 143.1 L144.2 143.5 L139.7 144.0 L135.3 144.6 L131.0 145.4 L129.9 145.6',
  'M129.9 145.6 L134.0 144.3 L138.2 143.1 L142.6 142.1 L147.1 141.2 L151.9 140.6 L156.7 140.2 L161.8 140.0 L166.9 140.1 L172.2 140.5 L177.5 141.2 L182.8 142.2 L188.1 143.4 L193.4 144.9 L198.6 146.7 L203.7 148.7 L208.7 151.0 L213.6 153.4 L218.2 156.1 L222.7 158.8 L227.0 161.7 L231.1 164.6 L235.1 167.6 L236.0 168.4',
  'M236.0 168.4 L232.4 165.0 L228.5 161.6 L224.4 158.3 L220.1 155.0 L215.5 152.0 L210.7 149.1 L205.7 146.5 L200.5 144.2 L195.2 142.1 L189.7 140.4 L184.3 139.0 L178.8 137.9 L173.3 137.2 L167.9 136.9 L162.6 136.9 L157.4 137.3 L152.5 138.0 L147.7 138.9 L143.1 140.2 L138.8 141.7 L134.7 143.3 L130.9 145.1 L129.9 145.6',
  'M129.9 145.6 L133.5 143.2 L137.4 141.0 L141.5 139.0 L145.9 137.3 L150.6 135.8 L155.6 134.7 L160.8 134.0 L166.2 133.6 L171.7 133.7 L177.3 134.2 L183.0 135.2 L188.6 136.5 L194.2 138.3 L199.7 140.5 L205.0 143.1 L210.2 145.9 L215.0 149.1 L219.7 152.5 L224.0 156.1 L228.0 159.8 L231.8 163.6 L235.2 167.4 L236.0 168.4',
  'M236.0 168.4 L232.9 164.1 L229.4 159.9 L225.6 155.7 L221.5 151.7 L217.0 147.8 L212.1 144.2 L207.0 141.0 L201.6 138.1 L196.1 135.6 L190.3 133.5 L184.5 132.0 L178.7 130.9 L172.9 130.4 L167.2 130.3 L161.7 130.7 L156.3 131.7 L151.3 133.0 L146.5 134.8 L142.1 136.9 L138.0 139.3 L134.2 142.0 L130.8 144.8 L129.9 145.6',
  'M129.9 145.6 L133.1 142.2 L136.6 138.9 L140.5 136.0 L144.8 133.3 L149.4 131.1 L154.5 129.2 L159.8 127.9 L165.4 127.1 L171.2 126.9 L177.1 127.2 L183.1 128.2 L189.1 129.7 L195.0 131.7 L200.8 134.3 L206.3 137.4 L211.6 140.9 L216.5 144.7 L221.1 148.9 L225.3 153.3 L229.0 157.9 L232.4 162.5 L235.3 167.2 L236.0 168.4',
  'M236.0 168.4 L233.4 163.3 L230.4 158.2 L226.8 153.1 L222.9 148.3 L218.4 143.6 L213.6 139.3 L208.4 135.4 L202.8 132.0 L196.9 129.1 L190.9 126.7 L184.8 125.0 L178.6 123.9 L172.5 123.5 L166.5 123.7 L160.7 124.6 L155.2 126.0 L150.1 128.1 L145.3 130.6 L141.0 133.6 L137.1 137.0 L133.6 140.7 L130.6 144.6 L129.9 145.6',
  'M129.9 145.6 L132.6 141.1 L135.8 136.9 L139.4 132.9 L143.6 129.4 L148.2 126.3 L153.3 123.8 L158.8 121.9 L164.6 120.6 L170.7 120.1 L177.0 120.3 L183.3 121.2 L189.6 122.8 L195.9 125.1 L201.9 128.1 L207.6 131.7 L213.0 135.8 L218.0 140.4 L222.5 145.3 L226.5 150.5 L230.0 155.9 L233.0 161.5 L235.5 167.0 L236.0 168.4',
  'M236.0 168.4 L233.9 162.4 L231.3 156.5 L228.1 150.6 L224.3 144.9 L219.9 139.5 L215.1 134.4 L209.7 129.9 L203.9 125.9 L197.8 122.6 L191.5 119.9 L185.0 118.0 L178.5 116.9 L172.1 116.6 L165.8 117.1 L159.8 118.4 L154.1 120.4 L148.9 123.1 L144.1 126.5 L139.9 130.4 L136.2 134.7 L133.1 139.4 L130.5 144.3 L129.9 145.6',
];
const YVR = [129.9, 145.6] as const;
const NYC = [236.0, 168.4] as const;

/** When the globe's first flight takes off, and how long each leg takes, in ms (matches the CSS). */
const FIRST_LEG_MS = 4400;
const LEG_MS = 450;

/** A fixed sky: the same stars every time, so the screen reads as a place. */
function stars(): { left: number; top: number; delay: number; big: boolean }[] {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  return Array.from({ length: 46 }, () => ({
    left: 6 + Math.round(rand() * 348),
    top: 30 + Math.round(rand() * 300),
    delay: -Math.round(rand() * 3400),
    big: rand() < 0.2,
  }));
}

const SKY = stars();

/**
 * Screen 2 · Hours on court, as flights from Vancouver to New York and back.
 * A member whose nights carried no end time has nights but no hours: they get
 * the "add yours" side (X2) instead of a zero.
 */
export default function HoursScreen({ data, onOpenTab }: ScreenProps) {
  const t = useTranslations('replay.hours');
  const locale = useLocale();
  const gid = useId().replace(/:/g, '');
  const h = data.hours;
  const weekday = weekdayKey(h?.weekday);

  const starField = SKY.map((st, i) => (
    <span
      key={i}
      className={`${s.star} ${st.big ? s.starBig : ''}`}
      style={{ left: `${st.left}px`, top: `${st.top}px`, animationDelay: `${st.delay}ms` }}
      aria-hidden="true"
    />
  ));

  if (!h || h.hours <= 0) {
    const next = data.next?.signupOpen ? data.next : null;
    const nextLabel = next
      ? new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: REPLAY_TZ }).format(new Date(next.datetime))
      : null;
    return (
      <div className={`${base.yx} ${s.root}`}>
        {starField}
        <div className={base.vig} />
        <div className={s.copy}>
          <div className={base.kicker}>{t('emptyKicker')}</div>
          <div className={`${base.disp} ${s.emptyTitle}`}>{t('emptyTitle')}</div>
          <div className={s.emptyBody}>{t('emptyBody', { weekday })}</div>
        </div>
        <div className={s.globe}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a fixed picture on a scaled stage; next/image adds nothing here */}
          <img className={s.ghost} src={`${BASE}/replay/globe-ghost.webp`} alt={t('emptyGlobeLabel')} draggable={false} />
          <span className={s.pin} style={{ left: '248px', top: '140px' }} aria-hidden="true">
            {t('from')}
          </span>
        </div>
        {next && nextLabel && (
          <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={() => onOpenTab('home')}>
            {t('signUp', { date: nextLabel })}
          </button>
        )}
      </div>
    );
  }

  const arcs = ARCS.slice(0, Math.min(Math.max(h.legs, 1), ARCS.length));
  const landed = FIRST_LEG_MS + arcs.length * LEG_MS;
  // The sentence lands as the last flight does (8.2 s for ten legs, as designed).
  const flightAt = Math.max(5200, landed - 700);
  const flight =
    h.roundTrips >= 1
      ? t('flightRoundTrips', { count: h.roundTrips })
      : h.legs >= 1
        ? t('flightOneWay')
        : t('flightPart');

  return (
    <div className={`${base.yx} ${s.root}`}>
      {starField}
      <div className={base.vig} />
      <div className={s.copy}>
        <div className={`${base.kicker} ${s.fade}`} style={{ animationDelay: '100ms' }}>
          {t('kicker', { nights: h.nights, weekday, club: data.club })}
        </div>
        <div className={`${base.disp} ${s.played} ${s.fade}`} style={{ animationDelay: '1300ms' }}>
          {t('played')}
        </div>
        <div className={s.numRow}>
          <div className={`${base.disp} ${s.num} ${s.fadeQuick}`} style={{ animationDelay: '1600ms' }}>
            <Odometer value={h.hours} height={92} delayMs={1600} foil />
          </div>
          <div className={`${base.disp} ${s.unit} ${s.fade}`} style={{ animationDelay: '3500ms' }}>
            {t.rich('unit', { br: () => <br /> })}
          </div>
        </div>
        <div className={`${base.disp} ${s.flight} ${s.fade}`} style={{ animationDelay: `${flightAt}ms` }}>
          {flight}
        </div>
      </div>

      <div
        className={`${s.globe} ${s.fade}`}
        style={{ animationDelay: '3900ms' }}
        role="img"
        aria-label={t('globeLabel', { count: arcs.length })}
      >
        <div className={s.stack}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a fixed picture on a scaled stage; next/image adds nothing here */}
          <img src={`${BASE}/replay/globe.webp`} alt="" draggable={false} />
          {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
          <img className={s.clouds} src={`${BASE}/replay/globe-clouds.webp`} alt="" draggable={false} />
          <svg className={s.loop} viewBox="0 0 360 360" aria-hidden="true">
            <defs>
              <linearGradient id={`${gid}f`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className={s.fus0} />
                <stop offset=".55" className={s.fus1} />
                <stop offset="1" className={s.fus2} />
              </linearGradient>
              <linearGradient id={`${gid}w`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" className={s.wng0} />
                <stop offset="1" className={s.wng1} />
              </linearGradient>
            </defs>
            {arcs.map((d, i) => (
              <g key={i}>
                <path
                  className={s.glow}
                  d={d}
                  pathLength={1}
                  style={{ animationDelay: `${FIRST_LEG_MS + i * LEG_MS}ms`, opacity: 0.18 + i * 0.03 }}
                />
                <path
                  className={s.line}
                  d={d}
                  pathLength={1}
                  style={{ animationDelay: `${FIRST_LEG_MS + i * LEG_MS}ms`, opacity: 0.45 + i * 0.055 }}
                />
              </g>
            ))}
          </svg>
          {arcs.map((d, i) => (
            <span
              key={i}
              className={s.jet}
              style={{ offsetPath: `path('${d}')`, animationDelay: `${FIRST_LEG_MS + i * LEG_MS}ms` }}
              aria-hidden="true"
            >
              <Jet gid={gid} />
            </span>
          ))}
          <span className={s.dot} style={{ left: `${YVR[0]}px`, top: `${YVR[1]}px`, animationDelay: '4300ms' }} aria-hidden="true" />
          <span
            className={s.dot}
            style={{ left: `${NYC[0]}px`, top: `${NYC[1]}px`, animationDelay: `${FIRST_LEG_MS + LEG_MS - 50}ms` }}
            aria-hidden="true"
          />
          <span
            className={`${s.pin} ${s.pinPop}`}
            style={{ left: `${Math.round(YVR[0] - 22)}px`, top: `${Math.round(YVR[1] - 36)}px`, animationDelay: '4200ms' }}
            aria-hidden="true"
          >
            {t('from')}
          </span>
          <span
            className={`${s.pin} ${s.pinPop}`}
            style={{ left: `${Math.round(NYC[0] - 20)}px`, top: `${Math.round(NYC[1] + 12)}px`, animationDelay: `${FIRST_LEG_MS + LEG_MS}ms` }}
            aria-hidden="true"
          >
            {t('to')}
          </span>
        </div>
      </div>
    </div>
  );
}

/** A small jet, nose to the right; `offset-rotate: auto` turns it along its flight. */
function Jet({ gid }: { gid: string }) {
  return (
    <svg viewBox="0 0 26 26" width="26" height="26" aria-hidden="true">
      <path d="M12.5 12 L8 2.2 L10.2 2.2 L16 11.6 Z M12.5 14 L8 23.8 L10.2 23.8 L16 14.4 Z" fill={`url(#${gid}w)`} />
      <path d="M3.6 12.2 L1.6 7.6 L2.9 7.6 L5.6 12 Z M3.6 13.8 L1.6 18.4 L2.9 18.4 L5.6 14 Z" fill={`url(#${gid}w)`} />
      <rect x="10.2" y="6.4" width="3.4" height="1.7" rx=".8" className={s.engine} />
      <rect x="10.2" y="17.9" width="3.4" height="1.7" rx=".8" className={s.engine} />
      <path
        d="M2.4 13 C2.4 11.9 3.3 11.6 4.4 11.6 L20.5 11.6 C23 11.6 24.6 12.3 25 13 C24.6 13.7 23 14.4 20.5 14.4 L4.4 14.4 C3.3 14.4 2.4 14.1 2.4 13 Z"
        fill={`url(#${gid}f)`}
      />
      <path d="M21.6 12.1 L23.4 12.4 L23.4 13 L21.6 12.9 Z" className={s.window} />
      <line x1="5" y1="13" x2="20" y2="13" className={s.stripe} strokeWidth=".5" opacity=".8" />
    </svg>
  );
}
