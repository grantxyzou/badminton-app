'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { racketSrc } from '@/lib/racketLook';
import { stringPackSrc } from '@/lib/stringPackSrc';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';
import type { ReplayRacket, ReplayString } from '@/lib/replaySeason';
import { sizeStep } from '../fitSize';
import { deckStrings } from '../screens';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import local from './racket.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
/** The detailed 3D shuttle, the one in the pack's holo window. */
const BIRD_SRC = `${BASE}/replay/bird.webp`;

/** Catalog values → message slugs. A value the catalog adds later shows as written. */
const BALANCE: Record<string, string> = { 'Head-heavy': 'headHeavy', Even: 'even', 'Head-light': 'headLight' };
const FLEX: Record<string, string> = {
  Stiff: 'stiff',
  Medium: 'medium',
  Flexible: 'flexible',
  'Extra Stiff': 'extraStiff',
  'Extra stiff': 'extraStiff',
  'Medium-Stiff': 'mediumStiff',
};
const STYLE: Record<string, string> = { Power: 'power', Control: 'control', Speed: 'speed', 'All-round': 'allRound' };

/** Drifting gold motes over the black: board pixels and a start offset each. */
const DUST: ReadonlyArray<[number, number, number]> = [
  [40, 560, 0], [96, 600, 1.3], [150, 580, 2.6], [212, 610, 0.7], [268, 570, 3.4],
  [318, 600, 1.9], [70, 470, 4.2], [300, 480, 5.1], [186, 500, 6],
];

type Phase = 'sealed' | 'open';
type T = ReturnType<typeof useTranslations>;
type Label = (map: Record<string, string>, group: 'balance' | 'flex' | 'style', value: string | null) => string | null;
type Card = { kind: 'racket' } | { kind: 'string'; s: ReplayString } | { kind: 'ask' };

/** A drag this far across the card deals the next card (left) or the last one back (right). */
const SWIPE_PX = 36;

/**
 * Screen 4: the member's racket and strings as a pack of trading cards
 * (boards W4, W4b, X4, X4b; Grant, 2026-12-06: "Add more cards in the card
 * pack. Strings they used a string per card").
 *
 * With a racket and a string the pack opens SEALED: a tap tears it open and
 * the racket card rises, the string cards fanned behind it, one for every
 * string played this season (`lib/replayStrings.ts`), the one in the racket
 * now first. A tap deals the next card; a swipe goes either way. With a
 * racket and no string the second card asks for one, and the pack opens on
 * it. With no racket there is no pack: a ghost card asks for one. The story's
 * tap zones are thin edges here (`HANDS_ON`), so the middle is this screen's.
 */
export default function RacketScreen({ data, onOpenTab }: ScreenProps) {
  const t = useTranslations('replay.racket');
  const locale = useLocale();
  const racket = data.racket;
  const strings = racket ? deckStrings(racket) : [];
  const cards: Card[] = racket ? [{ kind: 'racket' }, ...(strings.length > 0 ? strings.map((s) => ({ kind: 'string' as const, s })) : [{ kind: 'ask' as const }])] : [];
  const n = cards.length;
  const [phase, setPhase] = useState<Phase>(strings.length > 0 ? 'sealed' : 'open');
  // X4b opens on the card asking for the string.
  const [top, setTop] = useState(strings.length > 0 ? 0 : 1);
  /** The card just dealt off the top, which plays its way to the back. */
  const [dealt, setDealt] = useState<number | null>(null);
  const swipe = useRef<{ x: number; swallow: boolean }>({ x: 0, swallow: false });

  const deal = (step: 1 | -1) => {
    if (n < 2) return;
    setDealt(step === 1 ? top : null);
    setTop((i) => (i + step + n) % n);
  };

  const label: Label = (map, group, value) => {
    if (!value) return null;
    const slug = map[value];
    return slug ? t(`values.${group}.${slug}`) : value;
  };

  const sealed = phase === 'sealed';
  const rootCls = [base.yx, local.root, sealed ? local.sealed : '', strings.length > 0 && !sealed ? local.opened : '']
    .filter(Boolean)
    .join(' ');

  const dust = DUST.map(([x, y, d], i) => (
    <span
      key={i}
      className={local.dust}
      style={{ ['--x' as string]: `${x}px`, ['--y' as string]: `${y}px`, ['--d' as string]: `${d}s` }}
    />
  ));

  const hint = sealed
    ? t('hintSealed')
    : top === n - 1
      ? t('hintAgain')
      : top === 0
        ? strings.length > 0
          ? t('hintStrings', { count: strings.length })
          : t('hintNext')
        : t('hintNext');

  return (
    <div className={rootCls}>
      <div className={local.rays} aria-hidden="true" />
      <div aria-hidden="true">{dust}</div>
      <div className={local.grain} aria-hidden="true" />

      {!racket ? (
        <NoRacket t={t} onAdd={() => onOpenTab('skills')} />
      ) : (
        <>
          <div className={local.head}>
            <div className={base.kicker}>{t('kicker')}</div>
            {sealed ? (
              <div className={`${base.disp} ${local.title}`}>
                <span>{t('sealedLine1', { count: n })}</span>
                <span>{t('sealedLine2')}</span>
              </div>
            ) : (
              <div className={`${base.disp} ${local.title} ${TITLE_SIZE[sizeStep(racket.model, 16, 24)]} ${strings.length > 0 ? local.titleIn : ''}`}>
                <span>{t('modelLine', { model: racket.model })}</span>
                <span>{t('solidChoice')}</span>
              </div>
            )}
          </div>

          <p className="sr-only">{summary(t, racket, strings, data.club, locale)}</p>

          <div
            role="button"
            className={local.stage}
            aria-label={t('cardOf', { n: top + 1, total: n })}
            aria-hidden={sealed || undefined}
            tabIndex={sealed ? -1 : 0}
            onPointerDown={(e) => {
              swipe.current = { x: e.clientX, swallow: false };
            }}
            onPointerUp={(e) => {
              const dx = e.clientX - swipe.current.x;
              if (Math.abs(dx) < SWIPE_PX) return;
              swipe.current.swallow = true;
              deal(dx < 0 ? 1 : -1);
            }}
            onClick={() => {
              if (swipe.current.swallow) {
                swipe.current.swallow = false;
                return;
              }
              deal(1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                deal(1);
              }
            }}
          >
            <div className={local.float} aria-hidden="true">
              {cards.map((card, i) => {
                const pos = (i - top + n) % n;
                return (
                  <div
                    key={card.kind === 'string' ? `s-${i}` : card.kind}
                    className={`${local.deal} ${i === dealt ? local.dealt : ''}`}
                    data-pos={Math.min(pos, 3)}
                    style={{ zIndex: n - pos }}
                    onAnimationEnd={(e) => {
                      if (e.target === e.currentTarget) setDealt((d) => (d === i ? null : d));
                    }}
                  >
                    {card.kind === 'racket' ? (
                      <CardFront t={t} racket={racket} label={label} />
                    ) : card.kind === 'string' ? (
                      <StringCard t={t} s={card.s} club={data.club} locale={locale} />
                    ) : (
                      <AskCard t={t} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {strings.length > 0 && sealed && (
            <button type="button" className={local.pack} aria-label={t('openPack')} onClick={() => setPhase('open')}>
              <Pack t={t} name={data.name} club={data.club} season={data.season} count={n} />
            </button>
          )}
          {strings.length > 0 && <div className={local.flash} aria-hidden="true" />}

          <div className={local.hint} aria-hidden="true">
            {!sealed && n > 1 && (
              <span className={local.pips}>
                {cards.map((_, i) => (
                  <i key={i} className={i === top ? local.pipOn : undefined} />
                ))}
              </span>
            )}
            {hint}
          </div>

          {!racket.string && (
            <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={() => onOpenTab('skills')}>
              {t('addString')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** The no-racket side, X4: a ghost card and the one button. */
function NoRacket({ t, onAdd }: { t: T; onAdd: () => void }) {
  return (
    <>
      <div className={local.head}>
        <div className={base.kicker}>{t('kicker')}</div>
        <div className={`${base.disp} ${local.title}`}>
          <span>{t('addYoursLine1')}</span>
          <span>{t('addYoursLine2')}</span>
        </div>
      </div>
      <div className={`${local.stage} ${local.stageStatic}`}>
        <div className={local.float}>
          <div className={local.inner}>
            <div className={`${local.face} ${local.ghostFace}`}>
              <div className={`${local.in} ${local.ghostIn}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- decorative art on a fixed-size story stage; next/image adds nothing here */}
                <img src={racketSrc(null)} alt="" aria-hidden="true" className={local.ghostRacket} draggable={false} />
                <div className={local.ghostNote}>
                  <div className={`${base.disp} ${local.ghostTitle}`}>{t('ghostTitle')}</div>
                  <div className={local.ghostBody}>{t('ghostBody')}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={onAdd}>
        {t('addRacket')}
      </button>
    </>
  );
}

function CardFront({ t, racket: r, label: lab }: { t: T; racket: ReplayRacket; label: Label }) {
  const specs = [
    { key: 'balance', head: t('specBalance'), value: lab(BALANCE, 'balance', r.balance) },
    { key: 'flex', head: t('specFlex'), value: lab(FLEX, 'flex', r.flex) },
    { key: 'weight', head: t('specWeight'), value: r.weight },
  ].filter((s): s is { key: string; head: string; value: string } => Boolean(s.value));
  const style = lab(STYLE, 'style', r.playStyle);
  return (
    <div className={local.face}>
      <div className={`${local.in} ${local.frontIn}`}>
        <div className={`${local.dots} ${local.dotsFront}`} />
        <div className={local.holo} />
        <div className={local.glow} />
        <div className={local.top}>
          <div>
            {r.brand && <div className={local.make}>{r.brand}</div>}
            <div className={`${base.disp} ${local.model} ${MODEL_SIZE[sizeStep(r.model, 14, 22)]}`}>{r.model}</div>
          </div>
          {style && <span className={local.chip}>{style}</span>}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative art on a fixed-size story stage; next/image adds nothing here */}
        <img src={racketSrc(r.catalogId)} alt="" className={local.racket} draggable={false} />
        <div className={local.sheen} />
        {specs.length > 0 && (
          <div className={local.specs} style={{ ['--cols' as string]: String(specs.length) }}>
            {specs.map((s) => (
              <div key={s.key} className={local.spec}>
                <div className={local.specLabel}>{s.head}</div>
                <div className={local.specValue}>{s.value}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** One string the member played this season, as a card of its own. */
function StringCard({ t, s, club, locale: loc }: { t: T; s: ReplayString; club: string; locale: string }) {
  const pack = stringPackSrc(s.catalogId);
  const all: Array<{ key: string; name: string; v: number | null }> = [
    { key: 'repulsion', name: t('ratingRepulsion'), v: s.ratings.repulsion },
    { key: 'control', name: t('ratingControl'), v: s.ratings.control },
    { key: 'durability', name: t('ratingDurability'), v: s.ratings.durability },
    { key: 'sound', name: t('ratingSound'), v: s.ratings.sound },
  ];
  const meters = all.filter((m): m is { key: string; name: string; v: number } => typeof m.v === 'number');
  return (
    <div className={local.face}>
      <div className={`${local.in} ${local.backIn}`}>
        <div className={local.dots} />
        <div className={local.holo} style={{ ['--holo' as string]: '0.3' }} />
        <div className={local.backTop}>
          <div className={local.label}>{s.inRacket ? t('strungWith') : t('alsoStrung')}</div>
          <div className={`${base.disp} ${local.model} ${MODEL_SIZE[sizeStep(s.label, 16, 24)]}`}>{s.label}</div>
        </div>
        <div className={local.packGlow} />
        {pack ? (
          // eslint-disable-next-line @next/next/no-img-element -- decorative art on a fixed-size story stage; next/image adds nothing here
          <img src={pack} alt="" className={local.packet} draggable={false} />
        ) : (
          <div className={local.packetBlank}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the brand bird, as ShuttleIcon draws it */}
            <img src={SHUTTLE_SRC} alt="" draggable={false} />
          </div>
        )}
        <div className={local.figures}>
          {s.tensionLbs !== null && (
            <>
              <div className={local.label}>{t('tension')}</div>
              <div className={`${base.disp} ${local.tension}`}>
                <span className={local.gold}>{s.tensionLbs}</span>
                <span className={local.lbs}> {t('lbs')}</span>
              </div>
            </>
          )}
          {s.times > 0 && (
            <>
              <div className={`${local.label} ${s.tensionLbs !== null ? local.figureGap : ''}`}>{t('strung')}</div>
              <div className={`${base.disp} ${local.times}`}>{t('times', { n: s.times })}</div>
              <div className={local.thisYear}>{t('thisYear')}</div>
            </>
          )}
        </div>
        {/* From the card's foot up: a long "last strung" line lifts the meters rather than covering them. */}
        <div className={local.lower}>
        {meters.length > 0 && (
          <div className={local.meters}>
            {meters.map(({ key, name, v }) => (
              <div key={key} className={local.meterRow}>
                <span>{name}</span>
                <div className={local.meter}>
                  <b style={{ ['--v' as string]: String(v) }} />
                </div>
                <span>{v}</span>
              </div>
            ))}
          </div>
        )}
        {s.lastStrungAt && (
          <p className={local.lastStrung}>
            <span>{t('lastStrung')}</span> {t('lastStrungAt', { date: shortDate(s.lastStrungAt, loc), club })}
          </p>
        )}
        </div>
        <div className={local.sheen} />
      </div>
    </div>
  );
}

/** The card asking for a string, when the racket has none yet. */
function AskCard({ t }: { t: T }) {
  return (
    <div className={local.face}>
      <div className={`${local.in} ${local.backIn}`}>
        <div className={local.dots} />
        <div className={local.holo} style={{ ['--holo' as string]: '0.25' }} />
        <div className={local.backTop}>
          <div className={local.label}>{t('strungWith')}</div>
          <div className={`${base.disp} ${local.model}`}>{t('yourString')}</div>
        </div>
        <div className={local.plus}>+</div>
        <div className={local.sheen} />
        <div className={local.emptyNote}>
          <div className={`${base.disp} ${local.emptyTitle}`}>{t('noStringTitle')}</div>
          <div className={local.emptyBody}>{t('noStringBody')}</div>
        </div>
      </div>
    </div>
  );
}

function Pack({ t, name, club, season, count }: { t: T; name: string; club: string; season: number; count: number }) {
  return (
    <span aria-hidden="true">
      <span className={local.pbody}>
        <span className={`${local.foil} ${local.foilBody}`} />
        <span className={local.crinkle} />
        <span className={local.pillow} />
        <span className={`${local.seam} ${local.seamL}`} />
        <span className={`${local.seam} ${local.seamR}`} />
        <span className={local.psheenClip}>
          <span className={local.psheen} />
        </span>
        <span className={local.frame} />
        <span className={`${local.corner} ${local.cTL}`} />
        <span className={`${local.corner} ${local.cTR}`} />
        <span className={`${local.corner} ${local.cBL}`} />
        <span className={`${local.corner} ${local.cBR}`} />
        <span className={local.packHead}>
          <span className={local.packBrand}>{t('packBrand')}</span>
          <span className={`${base.disp} ${local.gold} ${local.packYear}`}>{season}</span>
        </span>
        <span className={local.pwin}>
          {/* eslint-disable-next-line @next/next/no-img-element -- decorative art on a fixed-size story stage; next/image adds nothing here */}
          <img src={BIRD_SRC} alt="" draggable={false} />
        </span>
        <span className={local.packFoot}>
          <span className={`${base.disp} ${local.packName}`}>{t('packName', { name })}</span>
          <span className={local.ribbon}>{t('packRibbon')}</span>
        </span>
        <span className={local.small}>{t('packSmall', { count, club, season })}</span>
        <span className={`${local.crimp} ${local.crimpBottom}`} />
        <ZigBottom />
      </span>
      <span className={local.ptop}>
        <ZigTop />
        <span className={local.ptopClip}>
          <span className={local.foil} />
          <span className={local.crinkle} />
          <span className={local.pillow} />
          <span className={`${local.crimp} ${local.crimpTop}`} />
          <span className={local.tearLabel}>{t('tearToOpen')}</span>
          <span className={local.tearLine} />
          <span className={local.notch} />
        </span>
      </span>
    </span>
  );
}


/** The pack in words, for a screen reader: the faces themselves are art. */
function summary(t: T, r: ReplayRacket, strings: readonly ReplayString[], club: string, locale: string): string {
  const parts = [t('srRacket', { racket: [r.brand, r.model].filter(Boolean).join(' ') })];
  if (strings.length > 1) parts.push(t('srCards', { count: strings.length + 1 }));
  for (const s of strings) {
    parts.push(s.tensionLbs !== null ? t('srStringTension', { string: s.label, tension: s.tensionLbs }) : t('srString', { string: s.label }));
    if (s.times > 0) parts.push(t('srTimes', { n: s.times }));
    if (s.lastStrungAt) parts.push(t('srLast', { date: shortDate(s.lastStrungAt, locale), club }));
  }
  return parts.join(' ');
}

/** A long name steps down a size (fitSize.ts): index 0 is the full size. */
const TITLE_SIZE = ['', local.titleM, local.titleS] as const;
const MODEL_SIZE = ['', local.modelM, local.modelS] as const;

function shortDate(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'America/Vancouver' }).format(d);
}

const ZIG_TOP_D =
  'M0 12 L0 5' + Array.from({ length: 19 }, (_, i) => ` L${i * 12 + 6} 0 L${i * 12 + 12} 5`).join('') + ' L228 12 Z';
const ZIG_BOTTOM_D =
  'M0 0 L0 7' + Array.from({ length: 19 }, (_, i) => ` L${i * 12 + 6} 12 L${i * 12 + 12} 7`).join('') + ' L228 0 Z';

function ZigTop() {
  return (
    <svg className={local.zigTop} width="228" height="12" viewBox="0 0 228 12" preserveAspectRatio="none" aria-hidden="true">
      <path d={ZIG_TOP_D} fill="currentColor" />
    </svg>
  );
}

function ZigBottom() {
  return (
    <svg className={local.zigBottom} width="228" height="12" viewBox="0 0 228 12" preserveAspectRatio="none" aria-hidden="true">
      <path d={ZIG_BOTTOM_D} fill="currentColor" />
    </svg>
  );
}
