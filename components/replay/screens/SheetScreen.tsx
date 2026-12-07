'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';
import type { ScreenProps } from '../types';
import { firstName, sheetValues, type ReplayT } from '../shareCards';
import { PIN_SRC } from '../useReplayShare';
import { sizeStep } from '../fitSize';
import base from '../replay.module.css';
import s from './sheet.module.css';


/** How the pins sit for this many nights: bigger and fewer to a row while they fit. */
function pinLayout(nights: number): {
  cols: number;
  cell: number;
  pins: number;
  more: number;
} {
  if (nights <= 32) return { cols: 8, cell: 31, pins: nights, more: 0 };
  if (nights <= 50) return { cols: 10, cell: 26, pins: nights, more: 0 };
  if (nights <= 60) return { cols: 12, cell: 22, pins: nights, more: 0 };
  return { cols: 12, cell: 22, pins: 59, more: nights - 59 };
}



/**
 * Replay 6 · the season score sheet (design canvas W6), and the story's one
 * share. The sheet is the member's whole year on one card: their nights as
 * enamel shuttle pins (Grant loves the pins), their hours, their game, the
 * regulars who said yes to being named, their racket and string, and the next
 * night. A line with no data is left off, never written as a zero.
 *
 * "Share my year" is the story's share (`useReplayShare`), which every screen
 * has in its top bar; here it is the screen's main action instead. The picture
 * is drawn from the member's OWN lines only (`sheetCard` in `../shareCards.ts`):
 * the regulars' names stay in the app, because they agreed to be on this
 * member's story, not on whatever app it is posted to.
 */
export default function SheetScreen({ data, onShare, sharing }: ScreenProps) {
  const t = useTranslations('replay.sheet');
  const tr = useTranslations('replay') as unknown as ReplayT;
  const locale = useLocale();
  const { nights, day, hours, game, regulars, racket, str, strLabel, next } = sheetValues(data, tr, locale);
  const pins = pinLayout(nights);
  const { colRef, wrapRef, sheetRef, buttonRef, scale } = useFitAbove();

  const fields: { key: string; label: string; value: string; size: string }[] = [];
  if (hours)
    fields.push({
      key: 'hours',
      label: t('hours'),
      value: String(hours),
      size: s.handM,
    });
  if (regulars)
    fields.push({
      key: 'regulars',
      label: t('regulars'),
      value: regulars,
      size: s.handM,
    });
  if (racket)
    fields.push({
      key: 'racket',
      label: t('racket'),
      value: racket,
      size: [s.handS, s.handS, s.handXS][sizeStep(racket, 14, 22)],
    });
  if (str) fields.push({ key: 'string', label: strLabel, value: str, size: [s.handS, s.handS, s.handXS][sizeStep(str, 14, 22)] });

  return (
    <div className={`${base.yx} ${s.root}`}>
      {/* The head and the sheet stack, so a heading that wraps pushes the sheet down instead of hiding under it. */}
      <div className={s.col} ref={colRef}>
      <div className={s.head}>
        <div className={`${base.kicker} ${base.in} ${s.kicker}`}>{t('wrap', { name: firstName(data.name) })}</div>
        <div className={`${base.disp} ${base.in} ${s.title}`} style={{ animationDelay: '200ms' }}>
          {t('season', { season: String(data.season) })}
        </div>
      </div>

      <div className={s.wrap} ref={wrapRef}>
        <div className={s.sheet} ref={sheetRef} style={scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top center' } : undefined}>
          <div className={s.sheetHead}>
            <div style={{ minWidth: 0 }}>
              <div className={s.label}>{t('kicker', { club: data.club, day })}</div>
              <div className={`${base.disp} ${s.sheetTitle}`}>{t('heading')}</div>
            </div>
            <div className={`${base.disp} ${s.year}`}>{data.season}</div>
          </div>

          <div className={s.grid}>
            <div className={`${s.field} ${game ? '' : s.wide}`}>
              <div className={s.label}>{t('player')}</div>
              <div className={`${s.hand} ${[s.handL, s.handM, s.handS][sizeStep(data.name, 12, 20)]}`}>{data.name}</div>
            </div>
            {game && (
              <div className={s.field}>
                <div className={s.label}>{t('game')}</div>
                <div className={`${s.hand} ${s.handM}`}>{game}</div>
              </div>
            )}
          </div>

          {nights > 0 && (
            <div className={s.pins}>
              <div className={s.label}>{t('played', { day, count: nights })}</div>
              <div
                className={s.felt}
                role="img"
                aria-label={t('pinsLabel', { count: nights })}
                style={{
                  ['--cols' as string]: String(pins.cols),
                  ['--cell' as string]: `${pins.cell}px`,
                }}
              >
                {Array.from({ length: pins.pins }, (_, i) => (
                  <span key={i} className={s.cell}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a fixed decorative pin drawn many times; next/image adds nothing here */}
                    <img
                      src={PIN_SRC}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className={s.pin}
                      style={{
                        ['--r' as string]: `${((i * 37) % 29) - 14}deg`,
                        animationDelay: `${1700 + i * 70}ms`,
                      }}
                    />
                  </span>
                ))}
                {pins.more > 0 && (
                  <span className={s.cell}>
                    <span className={s.more}>{t('more', { count: pins.more })}</span>
                  </span>
                )}
              </div>
            </div>
          )}

          {fields.length > 0 && (
            <div className={s.grid}>
              {fields.map((f) => (
                <div key={f.key} className={s.field}>
                  <div className={s.label}>{f.label}</div>
                  <div className={`${s.hand} ${f.size}`}>{f.value}</div>
                </div>
              ))}
            </div>
          )}

          <div className={s.foot}>
            {next && (
              <div className={s.next}>
                <div className={s.label}>{t('next')}</div>
                <div className={`${base.disp} ${s.nextValue}`}>{next}</div>
              </div>
            )}

            <div
              className={s.seal}
              style={{
                animationDelay: `${Math.min(1700 + pins.pins * 70, 5200) + 400}ms`,
              }}
              aria-hidden="true"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- the brand bird at stamp size; next/image adds nothing here */}
              <img src={SHUTTLE_SRC} alt="" className={s.sealBird} draggable={false} />
              <span className={s.sealClub}>{data.club}</span>
              <span>{data.season}</span>
            </div>
          </div>
        </div>
      </div>
      </div>

      <button type="button" ref={buttonRef} className={`${base.btn} ${base.goldBtn}`} onClick={onShare} disabled={sharing} aria-busy={sharing}>
        <span className={`material-icons ${s.shareIcon}`} aria-hidden="true">
          ios_share
        </span>
        {t('share')}
      </button>

    </div>
  );
}

/**
 * A long name, racket or string makes the sheet taller than the room above
 * the share button. Rather than cut a word or hide the last row behind the
 * button, the whole sheet scales down until it fits, every word still on it.
 * Measured in layout pixels (offsetTop and offsetHeight ignore transforms),
 * again once the fonts have loaded, since they change the height.
 */
function useFitAbove() {
  const col = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const measure = () => {
      if (!col.current || !wrap.current || !sheet.current || !button.current) return;
      const top = col.current.offsetTop + wrap.current.offsetTop;
      const room = button.current.offsetTop - FIT_GAP - top;
      const height = sheet.current.offsetHeight;
      setScale(height > room && room > 0 ? room / height : 1);
    };
    measure();
    let live = true;
    document.fonts?.ready.then(() => live && measure()).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return { colRef: col, wrapRef: wrap, sheetRef: sheet, buttonRef: button, scale };
}

/** The space kept between the sheet's foot and the share button. */
const FIT_GAP = 10;
