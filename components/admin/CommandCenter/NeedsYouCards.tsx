'use client';

import { useEffect, useState } from 'react';
import AIBadge from '@/components/primitives/AIBadge';
import ProfileEyebrow from '@/components/primitives/ProfileEyebrow';
import { StateLink } from '@/components/primitives/StateCard';
import { useRevealReady } from '@/components/primitives/Reveal';
import type { AdminNeedsYou } from '@/lib/useAdminNeedsYou';
import type { WeekSignal } from '@/lib/weekSignal';
import { weekFacts } from '@/lib/weekLine';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/**
 * THE TOP OF ADMIN: one card per thing that needs somebody, and no card for a
 * thing that does not (docs/plans/attention-cards.md). It replaced two
 * sections that said the same thing twice — the "At a glance" tiles (Birds and
 * Roster, always there) above a "Needs you" list (Grant, 2027-01-01, on
 * "Birds 2" over "Birds: reorder now": "These 2 are the same thing"). Birds
 * and Roster are menu rows now, so both still open on a quiet week.
 *
 * RULES decide that a card exists and what its number is
 * (`lib/useAdminNeedsYou.ts`, the same signals Profile counts).
 *
 * With nothing to act on there is NO SECTION, heading included (Grant,
 * 2027-01-01, on a "Nothing needs you right now." line: "Dont show"). That
 * silence has to be trustworthy, so a check that failed says so, beside the
 * cards that did load.
 */
interface Card {
  key: string;
  icon: string;
  title: string;
  big: number;
  small: string;
  tone?: 'alert' | 'warn';
  onClick: () => void;
}

function shuttlesLeft(stock: number, weeks: number | null): string {
  if (stock <= 0) return 'none left';
  if (weeks === null) return 'tubes on hand';
  if (weeks < 1) return 'less than a week left';
  const whole = Math.floor(weeks);
  return `about ${whole} ${whole === 1 ? 'week' : 'weeks'} left`;
}

const plural = (n: number, one: string) => (n === 1 ? one : `${one}s`);

/** The week's card, without where it goes. Hours under two days, then days. */
function weekCard(week: WeekSignal): Omit<Card, 'onClick'> {
  switch (week.kind) {
    case 'no_next':
      return { key: 'week', icon: 'event', title: 'No next session', big: week.days, small: `${plural(week.days, 'day')} since the last one` };
    case 'closed': {
      const hours = Math.max(1, Math.floor(week.hoursToStart));
      const inDays = hours >= 48;
      const big = inDays ? Math.floor(hours / 24) : hours;
      return { key: 'week', icon: 'how_to_reg', title: 'Sign-ups closed', big, small: `${plural(big, inDays ? 'day' : 'hour')} to the session`, tone: 'warn' };
    }
    case 'few': {
      const hours = Math.floor(week.hoursLeft);
      const left = hours < 1 ? 'closes within the hour' : `closes in ${hours} ${plural(hours, 'hour')}`;
      return { key: 'week', icon: 'group_add', title: 'Few sign-ups', big: week.signedUp, small: `of ${week.spots} in, ${left}`, tone: 'warn' };
    }
  }
}

/**
 * The cards in one sentence, written by the assistant
 * (docs/plans/organiser-assistant.md). `undefined` while it is being asked,
 * `null` when there is none: no facts worth joining, or no answer. An extra
 * over the cards, which stand without it, so a failure says nothing.
 */
function useWeekLine(signals: AdminNeedsYou): string | null | undefined {
  const facts = weekFacts(signals);
  const ask = facts && JSON.stringify(facts);
  const [got, setGot] = useState<{ ask: string; line: string | null } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let cancelled = false;
    fetch(`${BASE}/api/admin/assist/week?facts=${encodeURIComponent(ask)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { line?: unknown } | null) => (typeof d?.line === 'string' ? d.line : null))
      .catch(() => null)
      .then((line) => { if (!cancelled) setGot({ ask, line }); });
    return () => { cancelled = true; };
  }, [ask]);
  if (!ask) return null;
  return got?.ask === ask ? got.line : undefined;
}

export default function NeedsYouCards({
  signals,
  onRetry,
  onOpenSession,
  onCreateSession,
  onOpenInbox,
  onOpenPayments,
  onOpenBirds,
  onOpenBench,
  onOpenDormant,
}: {
  signals: AdminNeedsYou;
  onRetry: () => void;
  onOpenSession: () => void;
  onCreateSession: () => void;
  onOpenInbox: () => void;
  onOpenPayments: () => void;
  onOpenBirds: () => void;
  onOpenBench: () => void;
  onOpenDormant: () => void;
}) {
  const line = useWeekLine(signals);
  const { breakdown, stringing, incomplete, refused } = signals;
  const { inbox = null, unpaid = null, birds = null, dormant = null, week = null } = breakdown ?? {};
  const cards: Card[] = [];
  if (week) cards.push({ ...weekCard(week), onClick: week.kind === 'no_next' ? onCreateSession : onOpenSession });
  if (inbox) cards.push({ key: 'inbox', icon: 'receipt_long', title: 'Payments', big: inbox, small: 'to look at', onClick: onOpenInbox });
  if (unpaid) cards.push({ key: 'unpaid', icon: 'payments', title: 'Unpaid', big: unpaid, small: 'this session', onClick: onOpenPayments });
  if (birds && (birds.reorder === 'now' || birds.reorder === 'soon')) {
    const now = birds.reorder === 'now';
    cards.push({
      key: 'birds',
      icon: 'inventory_2',
      title: now ? 'Birds: reorder now' : 'Birds: reorder soon',
      big: birds.stock,
      small: shuttlesLeft(birds.stock, birds.weeksLeft),
      tone: now ? 'alert' : 'warn',
      onClick: onOpenBirds,
    });
  }
  if (stringing && stringing.waiting + stringing.late > 0) {
    const parts = [stringing.waiting > 0 ? `${stringing.waiting} waiting` : null, stringing.late > 0 ? `${stringing.late} late` : null].filter(Boolean);
    cards.push({ key: 'bench', icon: 'sports_tennis', title: 'Stringing bench', big: stringing.waiting + stringing.late, small: parts.join(' · '), onClick: onOpenBench });
  }
  if (dormant) cards.push({ key: 'dormant', icon: 'group', title: 'Dormant', big: dormant, small: dormant === 1 ? 'member' : 'members', onClick: onOpenDormant });

  const quiet = cards.length === 0 && !incomplete;
  useRevealReady(breakdown !== null, quiet);
  if (!breakdown || quiet) return null;

  return (
    <section aria-label="Needs you" className="flex flex-col gap-2">
      {/* The app picked these, by rule: the label says so and never "AI
          generated" (the owner's call, recorded in `AIBadge`). */}
      <div className="flex items-baseline gap-2">
        <ProfileEyebrow>Needs you</ProfileEyebrow>
        {cards.length > 0 && <AIBadge label={line ? 'Cards picked out by the app, summary written by AI' : 'Picked out by the app'}>AI</AIBadge>}
      </div>
      {line !== null && (
        <p className="fs-md" style={{ margin: '0 var(--space-1)', color: 'var(--text-primary)' }}>
          {line ?? <span className="shimmer-line" aria-hidden="true" style={{ display: 'inline-block', width: '70%', height: '1em', verticalAlign: 'middle' }} />}
        </p>
      )}
      {cards.length > 0 && (
        <div className="cc-dgrid">
          {cards.map((c) => (
            <button key={c.key} type="button" className={c.tone ? `cc-dcard ${c.tone}` : 'cc-dcard'} style={{ textAlign: 'left' }} onClick={c.onClick}>
              <span className="htitle">
                <span className="material-icons" aria-hidden="true">{c.icon}</span>
                {c.title}
              </span>
              <span className="big">{c.big}</span>
              <span className="small">{c.small}</span>
            </button>
          ))}
        </div>
      )}
      {incomplete && (
        // One line, not a card: it is a footnote to the cards above it (Grant,
        // 2027-01-01, on a red card twice the height of its one sentence).
        <p className="fs-sm" data-tone={refused ? 'warn' : 'danger'} role="alert" style={{ margin: '0 var(--space-1)', color: 'var(--text-secondary)' }}>
          {refused
            ? <>Session expired. <StateLink onClick={() => window.location.reload()}>Reload</StateLink></>
            : <>Couldn&apos;t check everything. <StateLink onClick={onRetry}>Try again</StateLink></>}
        </p>
      )}
    </section>
  );
}
