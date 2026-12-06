'use client';

import { useLocale, useTranslations } from 'next-intl';
import { REPLAY_TZ } from '@/lib/replaySeason';
import type { ScreenProps } from '../types';
import base from '../replay.module.css';
import s from './ready.module.css';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const PIN_SRC = `${BASE}/replay/pin.webp`;
/** The ICU select keys the copy uses for a weekday, 0 = Sunday. */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

type Todo = 'racket' | 'string' | 'skills';
const ICON: Record<Todo, string> = { racket: 'sports_tennis', string: 'grid_4x4', skills: 'bar_chart' };

/**
 * Replay 7 · ready for next year (design canvas X6), the story's last screen.
 * It lists only what this member's Replay was missing — a racket, a string, a
 * skill check-in — each one tap from the place it is filled in (the Equipment
 * register and the check-in both live in the Stats tab, `'skills'`). Then the
 * next night: where their first pin of next season comes from, and, while
 * sign-ups are open, the way onto its list.
 */
export default function ReadyScreen({ data, onOpenTab }: ScreenProps) {
  const t = useTranslations('replay.ready');
  const locale = useLocale();
  const year = String(data.season + 1);
  const weekday = data.hours?.weekday ?? null;
  const day = weekday === null ? 'other' : DAYS[weekday] ?? 'other';

  const todos: Todo[] = [];
  if (!data.racket) todos.push('racket');
  else if (!data.racket.string) todos.push('string');
  if (!data.court) todos.push('skills');

  const nextDate = data.next
    ? new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: REPLAY_TZ }).format(
        new Date(data.next.datetime),
      )
    : null;
  const canSignUp = !!data.next?.signupOpen;

  return (
    <div className={`${base.yx} ${s.root}`}>
      <div className={s.head}>
        <div className={`${base.kicker} ${base.in}`}>{t('kicker', { day })}</div>
        <div className={`${base.disp} ${base.in} ${s.title}`} style={{ animationDelay: '150ms' }}>
          {t('title', { name: data.name })}
        </div>
        <p className={`${base.in} ${s.body}`} style={{ animationDelay: '300ms' }}>
          {todos.length > 0 ? t('body', { year }) : t('bodyDone', { year })}
        </p>
      </div>

      {todos.length > 0 ? (
        <div className={s.list}>
          {todos.map((todo, i) => (
            <button
              key={todo}
              type="button"
              className={`${s.item} ${base.in}`}
              style={{ animationDelay: `${600 + i * 150}ms` }}
              onClick={() => onOpenTab('skills')}
            >
              <span className={`material-icons ${s.icon}`} aria-hidden="true">
                {ICON[todo]}
              </span>
              <span className={s.text}>
                <span className={s.itemTitle}>{t(`todo.${todo}.title`)}</span>
                <span className={s.itemSub}>{t(`todo.${todo}.sub`)}</span>
              </span>
              <span className={s.cta} aria-hidden="true">
                {t(`todo.${todo}.cta`)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className={`${s.allSet} ${base.in}`} style={{ animationDelay: '600ms' }}>
          <span className={`material-icons ${s.allSetIcon}`} aria-hidden="true">
            check
          </span>
          {t('allSet', { year })}
        </div>
      )}

      {nextDate && (
        <p
          className={`${s.pinLine} ${canSignUp ? '' : s.pinLineLow} ${base.in}`}
          style={{ animationDelay: `${700 + todos.length * 150}ms` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- the decorative enamel pin beside the line; next/image adds nothing here */}
          <img src={PIN_SRC} alt="" aria-hidden="true" draggable={false} className={s.pin} />
          {t('pinLine', { date: nextDate })}
        </p>
      )}

      {canSignUp && nextDate && (
        <button type="button" className={`${base.btn} ${base.goldBtn}`} onClick={() => onOpenTab('home')}>
          <span className={`material-icons ${s.btnIcon}`} aria-hidden="true">
            event
          </span>
          {t('signUp', { date: nextDate })}
        </button>
      )}
    </div>
  );
}
