'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';
import { recordEngagement } from '@/lib/engagement';
import { REPLAY_TZ } from '@/lib/replaySeason';
import { shareOrSaveImage } from '@/lib/shareImage';
import { drawReplayShare, type ReplayShareRow } from '@/lib/replayShareCanvas';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import s from './sheet.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const PIN_SRC = `${BASE}/replay/pin.webp`;
/** The ICU select keys the copy uses for a weekday, 0 = Sunday. */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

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

function load(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** The first word of a name: a score sheet is written in first names. */
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * Replay 6 · the season score sheet (design canvas W6), and the story's one
 * share. The sheet is the member's whole year on one card: their nights as
 * enamel shuttle pins (Grant loves the pins), their hours, their game, the
 * regulars who said yes to being named, their racket and string, and the next
 * night. A line with no data is left off, never written as a zero.
 *
 * "Share my year" hands a picture to the share sheet. The picture is drawn
 * from the member's OWN lines only (lib/replayShareCanvas.ts): the regulars'
 * names stay in the app, because they agreed to be on this member's story, not
 * on whatever app it is posted to. It is drawn as soon as the screen opens, so
 * the tap goes straight to the share sheet while the browser still counts it as
 * a tap.
 */
export default function SheetScreen({ data }: ScreenProps) {
  const t = useTranslations('replay.sheet');
  const tc = useTranslations('replay.court');
  const locale = useLocale();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  const nights = data.hours?.nights ?? 0;
  const weekday = data.hours?.weekday ?? null;
  const day = weekday === null ? 'other' : (DAYS[weekday] ?? 'other');
  const hours = data.hours && data.hours.hours > 0 ? data.hours.hours : null;
  const game = data.court ? tc(`type.${data.court.type}`) : null;
  const regulars = data.regulars.length > 0 ? data.regulars.map((r) => firstName(r.name)).join(' & ') : null;
  const racket = data.racket?.model ?? null;
  const str = data.racket?.string
    ? data.racket.string.tensionLbs
      ? t('stringValue', {
          string: data.racket.string.label,
          lbs: data.racket.string.tensionLbs,
        })
      : data.racket.string.label
    : null;
  const strLabel = data.racket?.string?.tensionLbs ? t('string') : t('stringOnly');
  const next = data.next
    ? (() => {
        const d = new Date(data.next.datetime);
        const date = new Intl.DateTimeFormat(locale, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          timeZone: REPLAY_TZ,
        }).format(d);
        const time = new Intl.DateTimeFormat(locale, {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: REPLAY_TZ,
        })
          .format(d)
          .replace(/:00(?=\D|$)/, '');
        return t('nextValue', { date, time });
      })()
    : null;
  const pins = pinLayout(nights);

  /** The picture's facts: the member's own, never another member's name. */
  const shareRows = useCallback((): ReplayShareRow[] => {
    const rows: ReplayShareRow[] = [];
    if (hours) rows.push({ label: t('hours'), value: String(hours) });
    if (game) rows.push({ label: t('game'), value: game });
    if (racket) rows.push({ label: t('racket'), value: racket });
    if (str) rows.push({ label: strLabel, value: str });
    return rows;
  }, [t, hours, game, racket, str, strLabel]);

  const render = useCallback(async (): Promise<HTMLCanvasElement> => {
    const [pin, bird] = await Promise.all([load(PIN_SRC), load(SHUTTLE_SRC)]);
    try {
      await document.fonts?.ready;
    } catch {
      /* the fallback faces will do */
    }
    const canvas = document.createElement('canvas');
    drawReplayShare(
      canvas,
      {
        brand: t('shareBrand'),
        kicker: t('kicker', { club: data.club, day }),
        title: t('shareTitle', {
          name: data.name,
          season: String(data.season),
        }),
        heading: t('heading'),
        pinsLabel: t('played', { day, count: nights }),
        pins: nights,
        rows: shareRows(),
        seal: [data.club, String(data.season)],
      },
      { pin, bird },
    );
    return canvas;
  }, [t, data.club, data.name, data.season, day, nights, shareRows]);

  useEffect(() => {
    let live = true;
    render()
      .then((c) => {
        if (live) canvasRef.current = c;
      })
      .catch(() => {
        /* drawn again on the tap */
      });
    return () => {
      live = false;
    };
  }, [render]);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const canvas = canvasRef.current ?? (await render());
      canvasRef.current = canvas;
      const outcome = await shareOrSaveImage(canvas, `bpm-replay-${data.season}.png`);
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
  };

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
      size: s.handS,
    });
  if (str) fields.push({ key: 'string', label: strLabel, value: str, size: s.handS });

  return (
    <div className={`${base.yx} ${s.root}`}>
      <div className={s.head}>
        <div className={`${base.kicker} ${base.in}`}>{t('wrap', { name: data.name })}</div>
        <div className={`${base.disp} ${base.in} ${s.title}`} style={{ animationDelay: '200ms' }}>
          {t('season', { season: String(data.season) })}
        </div>
      </div>

      <div className={s.wrap}>
        <div className={s.sheet}>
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
              <div className={`${s.hand} ${s.handL}`}>{data.name}</div>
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

      {failed && (
        <p className={s.error} role="alert">
          {t('shareError')}
        </p>
      )}
      <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={share} disabled={busy} aria-busy={busy}>
        <span className={`material-icons ${s.shareIcon}`} aria-hidden="true">
          ios_share
        </span>
        {t('share')}
      </button>

      {preview && (
        <div className={s.preview} role="dialog" aria-label={t('previewLabel')}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL the person presses and holds to save; next/image cannot serve it */}
          <img
            src={preview}
            alt={t('previewAlt', {
              name: data.name,
              season: String(data.season),
            })}
            className={s.previewImg}
          />
          <p className={s.previewHint}>{t('previewHint')}</p>
          <button type="button" className={s.previewDone} onClick={() => setPreview(null)}>
            {t('previewDone')}
          </button>
        </div>
      )}
    </div>
  );
}
