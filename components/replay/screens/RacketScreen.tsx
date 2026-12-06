'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { racketSrc } from '@/lib/racketLook';
import { stringPackSrc } from '@/lib/stringPackSrc';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';
import type { ReplayRacket } from '@/lib/replaySeason';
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

/**
 * Screen 4: the member's racket as a trading card (boards W4, W4b, X4, X4b).
 *
 * With a racket and a string it opens SEALED: the card is in a foil pack, a tap
 * tears it open and the card rises; a tap on the card flips it to the string
 * on its back. With a racket and no string the card shows its back, asking for
 * the string. With no racket there is no pack: a ghost card asks for one. The
 * story's tap zones are thin edges here (`HANDS_ON`), so the middle is this
 * screen's.
 */
export default function RacketScreen({ data, onOpenTab }: ScreenProps) {
  const t = useTranslations('replay.racket');
  const locale = useLocale();
  const racket = data.racket;
  const hasString = Boolean(racket?.string);
  const [phase, setPhase] = useState<Phase>(racket && hasString ? 'sealed' : 'open');
  // X4b opens on the back, where the string goes.
  const [flipped, setFlipped] = useState(Boolean(racket) && !hasString);

  const label: Label = (map, group, value) => {
    if (!value) return null;
    const slug = map[value];
    return slug ? t(`values.${group}.${slug}`) : value;
  };

  const sealed = phase === 'sealed';
  const rootCls = [base.yx, local.root, sealed ? local.sealed : '', racket && hasString && !sealed ? local.opened : '', flipped ? local.flipped : '']
    .filter(Boolean)
    .join(' ');

  const dust = DUST.map(([x, y, d], i) => (
    <span
      key={i}
      className={local.dust}
      style={{ ['--x' as string]: `${x}px`, ['--y' as string]: `${y}px`, ['--d' as string]: `${d}s` }}
    />
  ));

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
                <span>{t('sealedLine1')}</span>
                <span>{t('sealedLine2')}</span>
              </div>
            ) : (
              <div className={`${base.disp} ${local.title} ${hasString ? local.titleIn : ''}`}>
                <span>{t('modelLine', { model: racket.model })}</span>
                <span>{t('solidChoice')}</span>
              </div>
            )}
          </div>

          <p className="sr-only">{summary(t, racket, data.club, locale)}</p>

          <div
            role="button"
            className={local.stage}
            aria-label={flipped ? t('flipToFront') : t('flipToBack')}
            aria-hidden={sealed || undefined}
            tabIndex={sealed ? -1 : 0}
            onClick={() => setFlipped((f) => !f)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setFlipped((f) => !f);
              }
            }}
          >
            <div className={local.float} aria-hidden="true">
              <div className={local.inner}>
                <CardFront t={t} racket={racket} label={label} />
                {racket.string ? (
                  <CardBack t={t} racket={racket} club={data.club} locale={locale} />
                ) : (
                  <CardBackNoString t={t} />
                )}
              </div>
            </div>
          </div>

          {racket.string && sealed && (
            <button type="button" className={local.pack} aria-label={t('openPack')} onClick={() => setPhase('open')}>
              <Pack t={t} name={data.name} club={data.club} season={data.season} />
            </button>
          )}
          {racket.string && <div className={local.flash} aria-hidden="true" />}

          <div className={local.hint} aria-hidden="true">
            {sealed ? (
              t('hintSealed')
            ) : (
              <>
                <FlipIcon />
                {!hasString ? t('hintBack') : flipped ? t('hintFlipBack') : t('hintFlip')}
              </>
            )}
          </div>

          {!hasString && (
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
            <div className={`${base.disp} ${local.model}`}>{r.model}</div>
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

function CardBack({ t, racket: r, club, locale: loc }: { t: T; racket: ReplayRacket; club: string; locale: string }) {
  const str = r.string!;
  const pack = stringPackSrc(str.catalogId);
  const all: Array<{ key: string; name: string; v: number | null }> = [
    { key: 'repulsion', name: t('ratingRepulsion'), v: str.ratings.repulsion },
    { key: 'control', name: t('ratingControl'), v: str.ratings.control },
    { key: 'durability', name: t('ratingDurability'), v: str.ratings.durability },
    { key: 'sound', name: t('ratingSound'), v: str.ratings.sound },
  ];
  const meters = all.filter((m): m is { key: string; name: string; v: number } => typeof m.v === 'number');
  return (
    <div className={`${local.face} ${local.back}`}>
      <div className={`${local.in} ${local.backIn}`}>
        <div className={local.dots} />
        <div className={local.holo} style={{ ['--holo' as string]: '0.3' }} />
        <div className={local.backTop}>
          <div className={local.label}>{t('strungWith')}</div>
          <div className={`${base.disp} ${local.model}`}>{str.label}</div>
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
          {str.tensionLbs !== null && (
            <>
              <div className={local.label}>{t('tension')}</div>
              <div className={`${base.disp} ${local.tension}`}>
                <span className={local.gold}>{str.tensionLbs}</span>
                <span className={local.lbs}> {t('lbs')}</span>
              </div>
            </>
          )}
          {r.strungThisSeason > 0 && (
            <>
              <div className={`${local.label} ${str.tensionLbs !== null ? local.figureGap : ''}`}>{t('strung')}</div>
              <div className={`${base.disp} ${local.times}`}>{t('times', { n: r.strungThisSeason })}</div>
              <div className={local.thisYear}>{t('thisYear')}</div>
            </>
          )}
        </div>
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
        <div className={local.sheen} />
        {r.lastStrungAt && (
          <div className={local.lastStrung}>
            <span>{t('lastStrung')}</span>
            <span>{t('lastStrungAt', { date: shortDate(r.lastStrungAt, loc), club })}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function CardBackNoString({ t }: { t: T }) {
  return (
    <div className={`${local.face} ${local.back}`}>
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

function Pack({ t, name, club, season }: { t: T; name: string; club: string; season: number }) {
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
        <span className={local.small}>{t('packSmall', { club, season })}</span>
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


/** The card in words, for a screen reader: the faces themselves are art. */
function summary(
  t: T,
  r: ReplayRacket,
  club: string,
  locale: string,
): string {
  const parts = [t('srRacket', { racket: [r.brand, r.model].filter(Boolean).join(' ') })];
  if (r.string) {
    parts.push(
      r.string.tensionLbs !== null
        ? t('srStringTension', { string: r.string.label, tension: r.string.tensionLbs })
        : t('srString', { string: r.string.label }),
    );
    if (r.strungThisSeason > 0) parts.push(t('srTimes', { n: r.strungThisSeason }));
    if (r.lastStrungAt) parts.push(t('srLast', { date: shortDate(r.lastStrungAt, locale), club }));
  }
  return parts.join(' ');
}

function shortDate(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'America/Vancouver' }).format(d);
}

function FlipIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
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
