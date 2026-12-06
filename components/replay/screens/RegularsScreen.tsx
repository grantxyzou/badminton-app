'use client';

import { useTranslations } from 'next-intl';
import MemberAvatar from '@/components/primitives/MemberAvatar';
import type { Regular } from '@/lib/replaySeason';
import type { ScreenProps } from '../types';
import Odometer from '../Odometer';
import { weekdayKey } from './HoursScreen';
import base from '../replay.module.css';
import s from './regulars.module.css';

/** The court drawn in from the top of the floor, behind the cards. */
function Court() {
  return (
    <svg
      className={s.court}
      viewBox="0 0 480 460"
      preserveAspectRatio="none"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.5"
    >
      <rect x="20" y="10" width="440" height="440" />
      <line x1="20" y1="10" x2="460" y2="10" strokeWidth="9" />
      <line x1="48" y1="10" x2="48" y2="450" />
      <line x1="432" y1="10" x2="432" y2="450" />
      <line x1="20" y1="110" x2="460" y2="110" />
      <line x1="240" y1="110" x2="240" y2="450" />
      <line x1="20" y1="420" x2="460" y2="420" />
    </svg>
  );
}

/**
 * Screen 3 · Your regulars: the one or two people the member was on court with
 * most, each of whom said yes to being named (the route checks). With nobody
 * to name, the "add yours" side (X3).
 */
export default function RegularsScreen({ data }: ScreenProps) {
  const t = useTranslations('replay.regulars');
  const weekday = weekdayKey(data.hours?.weekday);
  const regulars = data.regulars.slice(0, 2);

  if (regulars.length === 0) {
    return (
      <div className={`${base.yx} ${s.root}`}>
        <Court />
        <div className={base.vig} />
        <div className={s.copy}>
          <div className={base.kicker}>{t('kicker')}</div>
          <div className={`${base.disp} ${s.emptyTitle}`}>{t('emptyTitle')}</div>
          <div className={s.emptyBody}>{t('emptyBody', { weekday })}</div>
        </div>
        {[s.ghostOne, s.ghostTwo].map((pos, i) => (
          <div
            key={i}
            className={`${s.ghost} ${pos} ${i === 0 ? s.slideL : s.slideR}`}
            style={{ animationDelay: i === 0 ? '800ms' : '1100ms' }}
            aria-hidden="true"
          >
            <i>?</i>
            <div className={s.lines}>
              <div className={s.bar1} style={{ width: i === 0 ? '70%' : '64%' }} />
              <div className={s.bar2} style={{ width: i === 0 ? '45%' : '40%' }} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const two = regulars.length === 2;
  return (
    <div className={`${base.yx} ${s.root}`}>
      <Court />
      <div className={base.vig} />
      <div className={s.copy}>
        <div className={`${base.kicker} ${base.in}`} style={{ animationDelay: '100ms' }}>
          {t('kicker')}
        </div>
        <div className={`${base.disp} ${s.head} ${base.in}`} style={{ animationDelay: '350ms' }}>
          {t('head', { count: regulars.length })}
        </div>
      </div>
      {regulars.map((r, i) => (
        <RegularCard
          key={r.memberId}
          regular={r}
          place={i}
          position={two ? (i === 0 ? s.first : s.second) : s.only}
          label={t('together', { count: r.together, weekday })}
          ariaLabel={t('cardLabel', { name: r.name, count: r.together, weekday })}
        />
      ))}
      <span className={s.heart} style={{ left: '318px', top: '226px', animationDelay: '3200ms' }} aria-hidden="true">
        ✦
      </span>
      <span className={s.heart} style={{ left: '20px', top: '340px', animationDelay: '4400ms' }} aria-hidden="true">
        ✦
      </span>
      <span className={s.heart} style={{ left: '326px', top: '456px', animationDelay: '5300ms' }} aria-hidden="true">
        ✦
      </span>
      <div className={`${s.foot} ${base.in}`} style={{ animationDelay: '3000ms' }}>
        {t('footAlone')}
        <br />
        <span className={s.gold}>{t('footGrow', { count: regulars.length })}</span>
      </div>
    </div>
  );
}

function RegularCard({
  regular,
  place,
  position,
  label,
  ariaLabel,
}: {
  regular: Regular;
  place: number;
  position: string;
  label: string;
  ariaLabel: string;
}) {
  // The second card comes in half a second after the first, from the other side.
  const at = place * 500;
  return (
    <div
      className={`${s.card} ${position} ${place === 0 ? s.slideL : s.slideR}`}
      style={{ animationDelay: `${1100 + at}ms` }}
      role="group"
      aria-label={ariaLabel}
    >
      <div className={`${s.av} ${place === 0 ? s.avGold : s.avSilver} ${s.pop}`} style={{ animationDelay: `${1500 + at}ms` }} aria-hidden="true">
        <span className={`${s.face} ${s.bob}`} style={{ animationDelay: place === 0 ? '0ms' : '-1400ms' }}>
          <MemberAvatar name={regular.name} size={66} />
        </span>
        <span className={`${s.medal} ${place === 0 ? s.medalGold : s.medalSilver} ${s.coin}`} style={{ animationDelay: `${2000 + at}ms` }}>
          {place + 1}
        </span>
      </div>
      <div className={s.body} aria-hidden="true">
        <div className={`${base.disp} ${s.name}`}>{regular.name}</div>
        <div className={s.countRow}>
          <Odometer value={regular.together} height={37} delayMs={1700 + at} foil className={`${base.disp} ${s.num}`} />
          <span className={s.sub}>{label}</span>
        </div>
      </div>
      <div className={s.shine} />
    </div>
  );
}
