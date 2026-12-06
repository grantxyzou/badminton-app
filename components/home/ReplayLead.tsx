'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { isFlagOn } from '@/lib/flags';
import { sharedFetch } from '@/lib/sharedRead';
import { replaySeasonFor, type ReplayData } from '@/lib/replaySeason';
import { useRevealReady } from '@/components/primitives/Reveal';
import type { Tab } from '@/components/HomeShell';
import SkillLeadCard from './SkillLeadCard';
import s from './replayCard.module.css';

/** The story is its own chunk: nobody downloads it until they open their Replay. */
const ReplayStory = dynamic(() => import('@/components/replay/ReplayStory'), { ssr: false });

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
/** The detailed 3D shuttle, the Replay's own; the brand icon stays the launch bird. */
const BIRD_SRC = `${BASE}/replay/bird.webp`;
/** The card's progress row: one short segment per screen of the story it opens. */
const SEGMENTS = 7;
const SEG_FIRST_MS = 600;
const SEG_STEP_MS = 350;

type State = { kind: 'off' } | { kind: 'loading' } | { kind: 'ready'; replay: ReplayData };

/**
 * The skill lead's slot on Home, which BPM Replay borrows during the Replay
 * weeks (`docs/plans/season-wrapped.md`, entry B on the design canvas: "Replace
 * the progress card that's above the payment card"). Outside December and
 * January, with the flag off, or for a member with no night this season, it is
 * the skill lead exactly as before, and it never reads `/api/replay` outside
 * the weeks at all.
 *
 * A Replay read that fails falls back to the skill lead too: the Replay is an
 * invitation, and its absence claims nothing about the member.
 */
export default function ReplayLead({
  name,
  club,
  onOpenSkills,
  onTabChange,
}: {
  name: string;
  club: string;
  onOpenSkills: () => void;
  onTabChange?: (tab: Tab) => void;
}) {
  const inSeason = isFlagOn('NEXT_PUBLIC_FLAG_REPLAY') && replaySeasonFor(new Date()) !== null;
  const [state, setState] = useState<State>(inSeason ? { kind: 'loading' } : { kind: 'off' });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!inSeason) return;
    let live = true;
    sharedFetch('/api/replay')
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { replay?: ReplayData | null }) : null;
        if (!live) return;
        setState(body?.replay ? { kind: 'ready', replay: body.replay } : { kind: 'off' });
      })
      .catch(() => {
        if (live) setState({ kind: 'off' });
      });
    return () => {
      live = false;
    };
  }, [inSeason, name]);

  if (state.kind === 'loading') return <Pending />;
  if (state.kind === 'off') return <SkillLeadCard name={name} club={club} onOpen={onOpenSkills} />;
  return (
    <>
      <ReplayCard replay={state.replay} onOpen={() => setOpen(true)} />
      {open && (
        <ReplayStory data={state.replay} onClose={() => setOpen(false)} onOpenTab={(tab) => onTabChange?.(tab)} />
      )}
    </>
  );
}

/** Holds the slot's skeleton while the season is read. */
function Pending() {
  useRevealReady(false);
  return null;
}

function ReplayCard({ replay, onOpen }: { replay: ReplayData; onOpen: () => void }) {
  const t = useTranslations('replay.card');
  useRevealReady(true);
  const hours = replay.hours;
  const nights = hours ? t('nights', { nights: hours.nights, weekday: String(hours.weekday ?? 'other') }) : null;
  const hoursLine = hours && hours.hours > 0 ? t('hours', { hours: hours.hours }) : null;
  const sub = [nights, hoursLine].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      className={s.card}
      onClick={onOpen}
      aria-label={t('aria', { year: replay.season, summary: sub })}
    >
      <span className={s.sheen} aria-hidden="true" />
      <CourtLines />
      <span className={s.shadow} aria-hidden="true" />
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed decorative image; next/image adds nothing here */}
      <img className={s.bird} src={BIRD_SRC} alt="" aria-hidden="true" draggable={false} />
      <span className={s.txt} aria-hidden="true">
        <span className={s.kick}>{t('kicker', { year: replay.season })}</span>
        <span className={s.head}>
          {t('title')}
          <br />
          <span className={s.foil}>{t('titleFoil')}</span>
        </span>
        {sub && <span className={s.sub}>{sub}</span>}
      </span>
      <span className={s.bar} aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, k) => (
          <i key={k} style={{ ['--seg-delay' as string]: `${SEG_FIRST_MS + k * SEG_STEP_MS}ms` }} />
        ))}
      </span>
      <span className={s.watch} aria-hidden="true">
        {t('watch')} ›
      </span>
    </button>
  );
}

/** A court seen low from behind the baseline, faint, under the shuttle. */
function CourtLines() {
  return (
    <svg className={s.court} viewBox="0 0 260 150" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <g className={s.courtInk}>
        <rect x="4" y="4" width="252" height="142" />
        <line x1="4" y1="75" x2="256" y2="75" strokeWidth="4" />
        <line x1="130" y1="4" x2="130" y2="146" />
        <line x1="4" y1="52" x2="256" y2="52" />
        <line x1="4" y1="98" x2="256" y2="98" />
        <line x1="20" y1="4" x2="20" y2="146" />
        <line x1="240" y1="4" x2="240" y2="146" />
      </g>
    </svg>
  );
}
