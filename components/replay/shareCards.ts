import type { ReplayData } from '@/lib/replaySeason';
import { REPLAY_TZ } from '@/lib/replaySeason';
import type { ReplayFactContent, ReplayShareContent, ReplayShareRow } from '@/lib/replayShareCanvas';
import type { ScreenKey } from './types';
import { deckStrings } from './screens';

/**
 * The words of every Replay share picture (docs/plans/season-wrapped.md): one
 * per screen, from the screen's own copy, so the picture says what the screen
 * said. Each builder is handed the `replay` namespace's translator.
 *
 * Two rules the pictures keep, because a picture leaves the app for wherever
 * it is posted:
 * - **No other member's name.** The regulars agreed to be shown to this
 *   member in the app, not on their story; their picture keeps the nights and
 *   leaves the names out.
 * - **Nothing a member did not do.** The court picture carries the three zone
 *   scores and the player type, never "your blind spot".
 *
 * A screen with nothing of the member's on it (the start, "make next year
 * yours", a screen still showing "add yours") shares the season score sheet.
 */

/** The `replay` namespace's translator, as next-intl hands it over. */
export type ReplayT = ((key: string, values?: Record<string, string | number | Date>) => string) & {
  raw: (key: string) => unknown;
};

/** The ICU select keys the copy uses for a weekday, 0 = Sunday. */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const dayKey = (weekday: number | null | undefined): string =>
  weekday === null || weekday === undefined ? 'other' : (DAYS[weekday] ?? 'other');

/** The first word of a name: a score sheet is written in first names. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** The hours screen's sentence: flights from Vancouver to New York. */
export function flightLine(t: ReplayT, h: { roundTrips: number; legs: number }): string {
  if (h.roundTrips >= 1) return t('hours.flightRoundTrips', { count: h.roundTrips });
  if (h.legs >= 1) return t('hours.flightOneWay');
  return t('hours.flightPart');
}

/** The season score sheet's lines, read the same way by the sheet and its picture. */
export function sheetValues(data: ReplayData, t: ReplayT, locale: string) {
  const nights = data.hours?.nights ?? 0;
  const day = dayKey(data.hours?.weekday);
  const hours = data.hours && data.hours.hours > 0 ? data.hours.hours : null;
  const game = data.court ? t(`court.type.${data.court.type}`) : null;
  const regulars = data.regulars.length > 0 ? data.regulars.map((r) => firstName(r.name)).join(' & ') : null;
  const racket = data.racket?.model ?? null;
  const s = data.racket?.string ?? null;
  const str = s ? (s.tensionLbs ? t('sheet.stringValue', { string: s.label, lbs: s.tensionLbs }) : s.label) : null;
  const strLabel = s?.tensionLbs ? t('sheet.string') : t('sheet.stringOnly');
  let next: string | null = null;
  if (data.next) {
    const d = new Date(data.next.datetime);
    const date = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: REPLAY_TZ }).format(d);
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: REPLAY_TZ })
      .format(d)
      .replace(/:00(?=\D|$)/, '');
    next = t('sheet.nextValue', { date, time });
  }
  return { nights, day, hours, game, regulars, racket, str, strLabel, next };
}

/** The season score sheet as a picture: the member's own lines only, never a regular's name. */
export function sheetCard(data: ReplayData, t: ReplayT, locale: string): ReplayShareContent {
  const v = sheetValues(data, t, locale);
  const rows: ReplayShareRow[] = [];
  if (v.hours) rows.push({ label: t('sheet.hours'), value: String(v.hours) });
  if (v.game) rows.push({ label: t('sheet.game'), value: v.game });
  if (v.racket) rows.push({ label: t('sheet.racket'), value: v.racket });
  if (v.str) rows.push({ label: v.strLabel, value: v.str });
  return {
    brand: t('sheet.shareBrand'),
    kicker: t('sheet.kicker', { club: data.club, day: v.day }),
    title: t('sheet.shareTitle', { name: firstName(data.name), season: String(data.season) }),
    heading: t('sheet.heading'),
    pinsLabel: t('sheet.played', { day: v.day, count: v.nights }),
    pins: v.nights,
    rows,
    seal: [data.club, String(data.season)],
  };
}

/**
 * Copy whose only markup is a line break (`<br></br>`, e.g. `hours.unit`) as
 * plain lines for the canvas. Only that tag is read; the text is drawn on a
 * canvas, never put into HTML.
 */
function plain(t: ReplayT, key: string): string {
  const raw = t.raw(key);
  return typeof raw === 'string' ? raw.split('<br></br>').join('\n') : '';
}

/** Joins a line break with a space between words, and with nothing between CJK characters. */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, (_m, i: number, all: string) =>
    /[\u3000-\u9fff]/.test(all[i - 1] ?? '') || /[\u3000-\u9fff]/.test(all[i + _m.length] ?? '') ? '' : ' ',
  );
}

/**
 * The picture for one screen, or `null` when that screen shares the season
 * score sheet instead (nothing of the member's own on it).
 */
export function factCard(key: ScreenKey, data: ReplayData, t: ReplayT, locale: string): ReplayFactContent | null {
  const brand = t('sheet.shareBrand');
  const foot = t('share.foot', { name: firstName(data.name), club: data.club, season: String(data.season) });
  const num = (n: number) => new Intl.NumberFormat(locale).format(n);
  const weekday = dayKey(data.hours?.weekday);

  switch (key) {
    case 'hours': {
      const h = data.hours;
      if (!h || h.hours <= 0) return null;
      return {
        brand,
        foot,
        kicker: t('hours.kicker', { weekday, nights: h.nights, club: data.club }),
        lead: t('hours.played'),
        figure: { value: num(h.hours), unit: oneLine(plain(t, 'hours.unit')) },
        line: flightLine(t, h),
      };
    }
    case 'regulars': {
      const regs = data.regulars;
      if (regs.length === 0) return null;
      const most = Math.max(...regs.map((r) => r.together));
      return {
        brand,
        foot,
        kicker: t('regulars.kicker'),
        figure: { value: num(most), unit: t('regulars.together', { weekday, count: most }) },
        line: t('regulars.footAlone'),
        note: t('regulars.footGrow', { count: regs.length }),
      };
    }
    case 'racket': {
      const r = data.racket;
      if (!r) return null;
      const rows: ReplayShareRow[] = [];
      const strings = deckStrings(r);
      if (strings.length > 1) {
        // The whole pack: a row per string, what it was strung like this year.
        for (const s of strings.slice(0, 4)) {
          const value =
            s.times > 0
              ? t('share.strungThisYear', { n: s.times })
              : s.tensionLbs
                ? `${s.tensionLbs} ${t('racket.lbs')}`
                : t('share.inRacket');
          rows.push({ label: s.label, value });
        }
      } else if (strings.length === 1) {
        const s = strings[0];
        rows.push({ label: t('racket.strungWith'), value: s.label });
        if (s.tensionLbs) rows.push({ label: t('racket.tension'), value: `${s.tensionLbs} ${t('racket.lbs')}` });
        if (s.times > 0) rows.push({ label: t('racket.strung'), value: t('share.strungThisYear', { n: s.times }) });
      }
      return {
        brand,
        foot,
        kicker: t('racket.kicker'),
        headline: t('racket.modelLine', { model: r.model }),
        rows,
        note: t('racket.solidChoice'),
      };
    }
    case 'shuttles': {
      const sh = data.shuttles;
      if (!sh) return null;
      const rows: ReplayShareRow[] = [];
      if (sh.metres > 0) rows.push({ label: t('shuttles.refKicker'), value: t('shuttles.tickEnd', { metres: sh.metres }) });
      return {
        brand,
        foot,
        kicker: t('shuttles.kicker', { club: data.club }),
        figure: { value: num(sh.shuttles), unit: t('shuttles.unit', { count: sh.shuttles }) },
        line: sh.approx ? t('shuttles.tubesAtLeast', { tubes: sh.tubes }) : t('shuttles.tubes', { tubes: sh.tubes }),
        rows,
        note: sh.mine && sh.mineMetres ? t('shuttles.mine', { mine: sh.mine, metres: sh.mineMetres }) : undefined,
      };
    }
    case 'court': {
      const c = data.court;
      if (!c) return null;
      const zone = (z: 'front' | 'mid' | 'rear') => `${t(`court.zone.${z}`)} · ${t(`court.zoneShot.${z}`)}`;
      return {
        brand,
        foot,
        kicker: t('court.kicker'),
        lead: t('court.lead', { name: firstName(data.name), type: c.type }),
        headline: t(`court.type.${c.type}`),
        rows: [
          { label: zone('front'), value: c.front.toFixed(1) },
          { label: zone('mid'), value: c.mid.toFixed(1) },
          { label: zone('rear'), value: c.rear.toFixed(1) },
        ],
        note: c.betterThanTheyThink ? t('court.betterGold') : undefined,
      };
    }
    default:
      return null;
  }
}
