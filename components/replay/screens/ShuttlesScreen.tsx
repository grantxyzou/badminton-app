'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { COURT_LENGTH_M, REPLAY_TZ } from '@/lib/replaySeason';
import Odometer from '../Odometer';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import s from './shuttles.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const SPRITE = `${BASE}/replay/shuttle-lie.png`;
const SPRITE_GOLD = `${BASE}/replay/shuttle-lie-gold.png`;

/* The pile's geometry, in board pixels (the design canvas's W5s). 26 to a row,
   and 36 rows fill the page from the floor up to the headline, so a club that
   went through more than 936 shuttles shows a full page, never a taller pile. */
const DX = 13.85;
const DY = 11.4;
const BW = 21;
const PER_ROW = 26;
const MAX_ROWS = 36;
const CAP = PER_ROW * MAX_ROWS;
const FLOOR = 640 - 16;
/** Each row drops as four clusters, a quarter row each: ~144 pieces, not 936. */
const SPLITS: ReadonlyArray<readonly [number, number]> = [[0, 7], [7, 13], [13, 20], [20, 26]];
const PAD = 4;
/** Canvas pixels per board pixel: sharp on a phone that scales the stage up. */
const K = 3;

/* The six-courts reference. */
const COURT_W = 50;
const COURT_H = 23;
const COURT_GAP = 2;
const LINE_X0 = 24;
const LINE_W = 312;
const MAX_COURTS = 12;

interface Shot {
  row: number;
  col: number;
  x: number;
  y: number;
  rot: number;
  flip: number;
  gold: boolean;
}
interface Cluster {
  shots: Shot[];
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** When it starts to fall, in seconds into the screen. */
  delay: number;
  /** How far above its spot it starts, and its tilt on the way down. */
  fy: number;
  r: number;
}

/** A small seeded random source, so the same year always piles the same way. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pileOf(total: number, goldCount: number): { clusters: Cluster[]; rows: number } {
  const rnd = seeded(total * 31 + goldCount);
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const gold = new Set<number>();
  while (gold.size < goldCount) gold.add(Math.floor(rnd() * total));
  const shots: Shot[] = [];
  for (let n = 0; n < total; n++) {
    const row = Math.floor(n / PER_ROW);
    const col = n % PER_ROW;
    shots.push({
      row,
      col,
      x: (col + (row % 2 ? 0.5 : 0)) * DX - 6 + between(-2.5, 2.5),
      y: FLOOR - row * DY - BW + between(-2.5, 2.5),
      rot: between(-35, 35),
      flip: rnd() < 0.5 ? -1 : 1,
      gold: gold.has(n),
    });
  }
  const rows = Math.ceil(total / PER_ROW);
  const clusters: Cluster[] = [];
  for (let row = 0; row < rows; row++) {
    for (const [a, b] of SPLITS) {
      const mem = shots.filter((t) => t.row === row && t.col >= a && t.col < b);
      if (mem.length === 0) continue;
      const x0 = Math.min(...mem.map((t) => t.x)) - PAD;
      const y0 = Math.min(...mem.map((t) => t.y)) - PAD;
      const w = Math.max(...mem.map((t) => t.x)) + BW + PAD - x0;
      const h = Math.max(...mem.map((t) => t.y)) + BW + PAD + 3 - y0;
      clusters.push({ shots: mem, x0, y0, w, h, delay: 0.25 + row * 0.07 + between(0, 0.22), fy: -(y0 + h + 40), r: between(-10, 10) });
    }
  }
  return { clusters, rows };
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** The sprite's own shape in black, for the shadow under each shuttle. */
function silhouette(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

function drawShot(ctx: CanvasRenderingContext2D, img: CanvasImageSource, cx: number, cy: number, t: Shot) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((t.rot * Math.PI) / 180);
  ctx.scale(t.flip, 1);
  ctx.drawImage(img, (-BW / 2) * K, (-BW / 2) * K, BW * K, BW * K);
  ctx.restore();
}

/**
 * Replay 5 · the club's year in shuttles (design canvas W5s). Grant,
 * 2026-12-06: "drop birds from top to fill up the page then do like a common
 * reference". So every shuttle falls and piles up, the member's share in gold,
 * and then the pile steps back for nose-to-tail metres and courts.
 *
 * The pile is drawn on canvases at runtime because its size is the club's
 * count; each quarter-row cluster is one small canvas that falls as one CSS
 * animation (the atlas design that stopped the board slowing a laptop), so the
 * story's hold-to-pause and reduced motion reach it like everything else.
 */
export default function ShuttlesScreen({ data }: ScreenProps) {
  const t = useTranslations('replay.shuttles');
  const locale = useLocale();
  const sh = data.shuttles;

  const total = sh ? Math.min(sh.shuttles, CAP) : 0;
  const goldCount = sh?.mine ? Math.min(total, Math.max(1, Math.round((sh.mine * total) / sh.shuttles))) : 0;
  const { clusters, rows } = useMemo(() => pileOf(total, goldCount), [total, goldCount]);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const glowRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([load(SPRITE), load(SPRITE_GOLD)])
      .then(([plain, goldImg]) => {
        if (!live) return;
        const shadow = silhouette(plain);
        clusters.forEach((c, i) => {
          const el = canvases.current[i];
          const ctx = el?.getContext('2d');
          if (!ctx) return;
          for (const shot of c.shots) {
            const cx = (shot.x + BW / 2 - c.x0) * K;
            const cy = (shot.y + BW / 2 - c.y0) * K;
            ctx.globalAlpha = 0.45;
            drawShot(ctx, shadow, cx, cy + 3 * K, shot);
            ctx.globalAlpha = 1;
            drawShot(ctx, shot.gold ? goldImg : plain, cx, cy, shot);
          }
        });
        // The gold shuttles' halo: a ring of warm light round each, never over it.
        const g = glowRef.current?.getContext('2d');
        if (g) {
          for (const c of clusters) {
            for (const shot of c.shots) {
              if (!shot.gold) continue;
              const cx = (shot.x + BW / 2) * 2;
              const cy = (shot.y + BW / 2) * 2;
              g.save();
              g.shadowColor = 'gold';
              g.shadowBlur = 14;
              g.translate(cx, cy);
              g.rotate((shot.rot * Math.PI) / 180);
              g.drawImage(goldImg, -BW, -BW, BW * 2, BW * 2);
              g.globalCompositeOperation = 'destination-out';
              g.shadowBlur = 0;
              g.drawImage(goldImg, -BW, -BW, BW * 2, BW * 2);
              g.restore();
            }
          }
        }
      })
      .catch(() => {
        /* Decorative: the numbers below say it all without the pile. */
      });
    return () => {
      live = false;
    };
  }, [clusters]);

  if (!sh) return <div className={`${base.yx} ${s.root}`} />;

  const land = 0.25 + (rows - 1) * 0.07 + 0.22 + 0.5;
  const ref = land + 1.3;
  const ms = (sec: number) => `${Math.round(sec * 1000)}ms`;

  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: REPLAY_TZ }).format(new Date(iso));

  // Courts, end to end: at most twelve drawn, each a little narrower when there are many.
  const courtsWhole = Math.round(sh.courts);
  const drawn = Math.min(MAX_COURTS, Math.max(1, Math.ceil(sh.courts)));
  const cw = Math.min(COURT_W, (LINE_W - (drawn - 1) * COURT_GAP) / drawn);
  const ch = (COURT_H * cw) / COURT_W;
  const lineEnd = LINE_X0 + Math.min(sh.courts, drawn) * (cw + COURT_GAP) - COURT_GAP;
  const mineEnd = sh.mineMetres ? LINE_X0 + Math.min(1, sh.mineMetres / COURT_LENGTH_M) * cw : null;

  return (
    <div className={`${base.yx} ${s.root}`}>
      <div
        className={s.pile}
        role="img"
        aria-label={
          sh.mine
            ? t('pileLabelMine', { count: sh.shuttles, mine: sh.mine })
            : t('pileLabel', { count: sh.shuttles })
        }
      >
        {clusters.map((c, i) => (
          <canvas
            key={i}
            ref={(el) => {
              canvases.current[i] = el;
            }}
            className={s.cluster}
            width={Math.ceil(c.w * K)}
            height={Math.ceil(c.h * K)}
            style={{
              left: `${c.x0}px`,
              top: `${c.y0}px`,
              width: `${c.w}px`,
              height: `${c.h}px`,
              ['--fy' as string]: `${Math.round(c.fy)}px`,
              ['--r' as string]: `${Math.round(c.r)}deg`,
              animationDelay: ms(c.delay),
            }}
          />
        ))}
      </div>
      {goldCount > 0 && (
        <canvas ref={glowRef} className={s.glow} width={720} height={1280} aria-hidden="true" style={{ animationDelay: ms(land) }} />
      )}
      <div className={s.floor} />
      <div className={s.headBg} />
      {sh.metres >= 1 && <div className={s.dim} style={{ animationDelay: ms(ref) }} />}

      <div className={s.head}>
        <div className={`${base.kicker} ${base.in}`} style={{ animationDelay: ms(0.1) }}>
          {t('kicker', { club: data.club })}
        </div>
        <div className={s.countRow} style={{ ['--roll' as string]: ms(land - 0.3) }}>
          <Odometer
            value={sh.shuttles}
            height={60}
            delayMs={300}
            foil
            className={`${base.disp} ${s.count}`}
          />
          <span className={`${base.disp} ${base.in} ${s.unit}`} style={{ animationDelay: ms(0.6) }}>
            {t('unit', { count: sh.shuttles })}
          </span>
        </div>
        <div className={`${s.sub} ${base.in}`} style={{ animationDelay: ms(0.8) }}>
          {sh.approx ? t('tubesAtLeast', { tubes: sh.tubes }) : t('tubes', { tubes: sh.tubes })}
        </div>
      </div>

      {sh.metres >= 1 && (
        <div className={s.ref} style={{ animationDelay: ms(ref + 0.15) }}>
          <div className={s.txt}>
            <div className={`${base.kicker} ${s.refKicker}`}>{t('refKicker')}</div>
            <div className={s.metresRow}>
              <Odometer value={sh.metres} height={56} delayMs={Math.round((ref + 0.3) * 1000)} foil className={`${base.disp} ${s.metres}`} />
              <span className={`${base.disp} ${s.unit}`}>{t('metresUnit', { metres: sh.metres })}</span>
            </div>
            {courtsWhole >= 1 && <div className={`${base.disp} ${s.courtsLine}`}>{t('courts', { courts: courtsWhole })}</div>}
          </div>
          <svg className={s.courts} viewBox="0 -10 360 44" aria-hidden="true">
            {Array.from({ length: drawn }, (_, k) => {
              const x0 = LINE_X0 + k * (cw + COURT_GAP);
              const inset = (3.5 * cw) / COURT_W;
              return (
                <g key={k} className={s.court} style={{ animationDelay: ms(ref + 0.35 + k * 0.12) }}>
                  <rect x={x0} y={0} width={cw} height={ch} rx={1} />
                  <line x1={x0 + cw / 2} y1={0} x2={x0 + cw / 2} y2={ch} className={s.net} />
                  <line x1={x0 + inset} y1={0} x2={x0 + inset} y2={ch} />
                  <line x1={x0 + cw - inset} y1={0} x2={x0 + cw - inset} y2={ch} />
                  <line x1={x0} y1={2} x2={x0 + cw} y2={2} />
                  <line x1={x0} y1={ch - 2} x2={x0 + cw} y2={ch - 2} />
                </g>
              );
            })}
            <line
              className={s.run}
              x1={LINE_X0}
              y1={ch / 2}
              x2={lineEnd}
              y2={ch / 2}
              pathLength={1}
              style={{ animationDelay: ms(ref + 1.1) }}
            />
            {mineEnd !== null && (
              <line
                className={s.mineRun}
                x1={LINE_X0}
                y1={ch / 2}
                x2={mineEnd}
                y2={ch / 2}
                pathLength={1}
                style={{ animationDelay: ms(ref + 2.5) }}
              />
            )}
            <text x={LINE_X0} y={-3} className={s.tick}>
              0
            </text>
            <text x={lineEnd} y={-3} className={s.tick} textAnchor="end">
              {t('tickEnd', { metres: sh.metres })}
            </text>
          </svg>
          {sh.mine && sh.mineMetres ? (
            <div className={`${s.txt} ${s.mine}`} style={{ animationDelay: ms(ref + 2.7) }}>
              {t('mine', { mine: sh.mine, metres: sh.mineMetres })}
            </div>
          ) : null}
          {(sh.busiest || sh.clubShuttle) && (
            <div className={`${s.txt} ${s.chips}`} style={{ animationDelay: ms(ref + 3.2) }}>
              {sh.busiest && (
                <span className={s.chip}>
                  <b>{t('busiest')}</b>
                  {t('busiestValue', { tubes: sh.busiest.tubes, date: date(sh.busiest.datetime) })}
                </span>
              )}
              {sh.clubShuttle && (
                <span className={s.chip}>
                  <b>{t('clubShuttle')}</b>
                  {sh.clubShuttle}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
