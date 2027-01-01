'use client';

import ProfileEyebrow from '@/components/primitives/ProfileEyebrow';
import StateCard, { StateLink } from '@/components/primitives/StateCard';
import { useRevealReady } from '@/components/primitives/Reveal';
import type { AdminNeedsYou } from '@/lib/useAdminNeedsYou';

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
 * "Nothing needs you" is a CLAIM, so it is made only when every check came
 * back and nobody is waiting to be let in. A check that failed says so beside
 * the cards that did load.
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

export default function NeedsYouCards({
  signals,
  requestsWaiting,
  onRetry,
  onOpenInbox,
  onOpenPayments,
  onOpenBirds,
  onOpenBench,
  onOpenDormant,
}: {
  signals: AdminNeedsYou;
  /** People asking to be let in, whose own card sits above this; `null` unknown. */
  requestsWaiting: number | null;
  onRetry: () => void;
  onOpenInbox: () => void;
  onOpenPayments: () => void;
  onOpenBirds: () => void;
  onOpenBench: () => void;
  onOpenDormant: () => void;
}) {
  const { breakdown, stringing, incomplete, refused } = signals;
  const { inbox = null, unpaid = null, birds = null, dormant = null } = breakdown ?? {};
  const cards: Card[] = [];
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
  // Somebody is waiting above, or might be: their card speaks for itself.
  const silent = quiet && requestsWaiting !== 0;
  useRevealReady(breakdown !== null, silent);
  if (!breakdown || silent) return null;

  return (
    <section aria-label="Needs you" className="flex flex-col gap-2">
      <ProfileEyebrow>Needs you</ProfileEyebrow>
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
      {quiet && (
        <p className="fs-md" style={{ margin: 0, paddingLeft: 'var(--space-1)', color: 'var(--text-secondary)' }}>Nothing needs you right now.</p>
      )}
      {incomplete && (
        <StateCard
          tone={refused ? 'warn' : 'danger'}
          icon="warning"
          title={cards.length > 0 ? 'There may be more' : 'Needs you'}
          message={refused
            ? <>Session expired. <StateLink onClick={() => window.location.reload()}>Reload</StateLink></>
            : <>Couldn&apos;t check everything. <StateLink onClick={onRetry}>Try again</StateLink></>}
        />
      )}
    </section>
  );
}
