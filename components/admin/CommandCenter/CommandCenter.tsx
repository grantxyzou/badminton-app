'use client';

import { useState, useCallback, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useAdminNeedsYou } from '@/lib/useAdminNeedsYou';
import TopBar from '../../primitives/TopBar';
import AnomalyFeed from './AnomalyFeed';
import { isFlagOn } from '@/lib/flags';
import AccessRequestsCard from './AccessRequestsCard';
import NextSessionCard from './NextSessionCard';
import PaymentsCard from './PaymentsCard';
import SessionListCard from './SessionListCard';
import NeedsYouCards from './NeedsYouCards';
import ProfileEyebrow from '@/components/primitives/ProfileEyebrow';
import SettingsList, { type SettingsRow } from '@/components/profile/SettingsList';
import PlayerProfileSheet from './PlayerProfileSheet';
import ReceiptSheet from './ReceiptSheet';
import type { AdminView } from '../types';
import type { ReceiptInput } from '@/lib/receiptTemplate';
import { buildReceiptInput } from '@/lib/buildReceiptInput';
import { RevealGroup, RevealSlot } from '@/components/primitives/Reveal';
import CardSkeleton, { CONSOLE_HEIGHTS } from '@/components/primitives/CardSkeleton';
import { sharedFetch } from '@/lib/sharedRead';
import { useClubRun } from '@/lib/useClubRun';
import { useCurrentGroup } from '@/lib/useCurrentGroup';
import { CLUB_STYLES } from '@/lib/clubRun';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export interface OpenReceiptOpts {
  mode: 'group' | 'individual';
  playerName?: string;
}

interface CommandCenterProps {
  refreshKey: number;
  setView: (v: AdminView) => void;
  /** Open the Roster on its Dormant filter. */
  onOpenDormant?: () => void;
  /** Exit the Admin tab back to Profile (Admin is reached from Profile). */
  onExit: () => void;
  /** The page open on a foldable's right page beside the console: its row is
   *  marked open. Absent on one screen. */
  openView?: AdminView;
}

/**
 * The new admin landing surface — a stack of cards that surfaces state
 * across every admin domain (session, payments, birds, roster) so the
 * organizer can confirm "everything looks right" in 30 seconds.
 */
export default function CommandCenter({ refreshKey, setView, onExit, onOpenDormant, openView }: CommandCenterProps) {
  const pageT = useTranslations('pages.admin');
  const [localRefresh, setLocalRefresh] = useState(0);
  // "This week" shows ONE card at a time: the session, or Payments.
  const [weekView, setWeekView] = useState<'session' | 'payments'>('session');
  const composedRefresh = refreshKey + localRefresh;

  /* What needs somebody (lib/useAdminNeedsYou.ts): the cards at the top, and
     the numbers on the menu's Birds, Roster and Stringing bench rows. */
  const signals = useAdminNeedsYou(true, composedRefresh);
  /* The bench row's count: requests nobody has taken, jobs past their date.
     `null` while unknown — the row never says "0 waiting" off a dead fetch
     (audit 2026-10-11, finding 04). */
  const benchCount = signals.stringing;
  const stringingOn = isFlagOn('NEXT_PUBLIC_FLAG_STRINGING');
  // Gift cards are an ORGANISER's (Grant, 2026-11-10): the route answers an
  // admin who is not one with organiser_only, so the row waits for the rank
  // rather than open a screen that refuses every read. Groups off, every admin
  // is an organiser.
  const { group: currentGroup } = useCurrentGroup();
  const giftCardsOn = !isFlagOn('NEXT_PUBLIC_FLAG_MULTI_GROUP') || currentGroup?.role === 'owner';
  // How this club runs (lib/clubRun.ts). Money surfaces hide only on a KNOWN
  // "off": while the club is still being read they render as they always did.
  const { run, known: runKnown } = useClubRun();
  const moneyOff = runKnown && run.money === 'off';
  const styleLabel = run.style === 'custom' ? 'Custom' : CLUB_STYLES[run.style].label;
  // The bench row needs the deployment flag AND the club's own switch
  // (docs/plans/stringing-add-on.md); it hides only on a KNOWN "off".
  const benchOn = stringingOn && !(runKnown && run.stringing === 'off');
  // Release notes are the deployment's, written by the operator alone (the
  // route refuses anyone else). Hidden until the answer says so: a row that
  // opens a screen whose every save is refused is worse than no row.
  const [operator, setOperator] = useState(false);
  useEffect(() => {
    let cancelled = false;
    sharedFetch('/api/admin')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { operator?: boolean } | null) => { if (!cancelled) setOperator(d?.operator === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const benchTrailing =
    benchCount && benchCount.waiting + benchCount.late > 0
      ? [
          benchCount.waiting > 0 ? `${benchCount.waiting} waiting` : null,
          benchCount.late > 0 ? `${benchCount.late} late` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  /* The two cards that used to sit in the body — Sign-in readiness above
     "This week", the e-transfer inbox between the session and Payments — are
     menu rows now (Grant, 2026-10-21: "should be moved into menu items").
     Each row carries the one number the card was there for, read the same
     way the card read it; `null` while unknown, so a dead fetch never says
     "0 locked out" or hides "2 waiting". */
  const [lockedOut, setLockedOut] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/admin/sign-in-readiness`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { cannotSignIn?: string[] } | null) => {
        if (!cancelled && d && Array.isArray(d.cannotSignIn)) setLockedOut(d.cannotSignIn.length);
      })
      .catch(() => {
        /* the row still opens the page; it just carries no count */
      });
    return () => {
      cancelled = true;
    };
  }, [composedRefresh]);
  const [inbox, setInbox] = useState<{ configured: boolean; waiting: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    // The count form: the full inbox also reads every member's balance for its
    // previews, which this row never shows (2026-10-25: the slowest request on
    // a first open of Admin).
    // Shared with Needs you, which counts the same queue (lib/sharedRead.ts).
    sharedFetch('/api/admin/payments?count=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; waiting?: number } | null) => {
        if (!cancelled && d && typeof d.configured === 'boolean' && typeof d.waiting === 'number') {
          setInbox({ configured: d.configured, waiting: d.waiting });
        }
      })
      .catch(() => {
        /* no count; the page itself reports a failed read */
      });
    return () => {
      cancelled = true;
    };
  }, [composedRefresh]);
  const lockedTrailing = lockedOut && lockedOut > 0 ? `${lockedOut} locked out` : undefined;
  // Something waiting for a person wins over "Set up": a card payment Stripe
  // sent that could not be applied (lib/cardPay.ts) waits in the same queue
  // whether or not the Gmail script was ever set up, and "Set up" over it
  // read as "nothing here" (seen on the mock store, 2026-11-16).
  const inboxTrailing = inbox
    ? inbox.waiting > 0
      ? `${inbox.waiting} waiting`
      : !inbox.configured
        ? 'Set up'
        : undefined
    : undefined;

  const [profileMemberId, setProfileMemberId] = useState<string | null>(null);
  const [profileMemberName, setProfileMemberName] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);

  // Receipt state lifted to CommandCenter so both NextSession (group share)
  // and Payments (per-player nudge) can trigger the same sheet.
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptMode, setReceiptMode] = useState<'group' | 'individual'>('group');
  const [receiptPlayer, setReceiptPlayer] = useState<string | null>(null);
  const [receiptInput, setReceiptInput] = useState<ReceiptInput | null>(null);
  const [receiptError, setReceiptError] = useState('');

  function openPlayer(memberId: string, name?: string) {
    setProfileMemberId(memberId);
    setProfileMemberName(name ?? null);
    setProfileOpen(true);
  }

  const openReceipt = useCallback(async (opts: OpenReceiptOpts) => {
    setReceiptError('');
    setReceiptMode(opts.mode);
    setReceiptPlayer(opts.playerName ?? null);
    setReceiptOpen(true);

    // Fetch the latest data each time so the receipt reflects current state.
    try {
      const [sessionRes, playersRes, settingsRes] = await Promise.all([
        fetch(`${BASE}/api/session`, { cache: 'no-store' }),
        fetch(`${BASE}/api/players`, { cache: 'no-store' }),
        fetch(`${BASE}/api/admin/settings`, { cache: 'no-store' }),
      ]);
      const session = sessionRes.ok ? await sessionRes.json() : null;
      const players = playersRes.ok ? (await playersRes.json()) as Array<{ name: string; removed?: boolean; waitlisted?: boolean; writtenOff?: boolean; coverMode?: 'absorb' | 'resplit' }> : [];
      const settings = settingsRes.ok ? (await settingsRes.json()) as { eTransferRecipient?: { name: string; email: string; memo?: string } | null } : null;

      const recipient = session?.eTransferRecipient ?? settings?.eTransferRecipient ?? null;
      if (!recipient || !session?.datetime) {
        setReceiptError('Set an e-transfer recipient first (Admin → E-transfer recipient) before sharing.');
        setReceiptInput(null);
        return;
      }

      // `buildReceiptInput` is the single resolver (CLAUDE.md): snapshot-first
      // for a settled session (removed-after-settle players still appear with
      // what they owe), cover-aware recompute for an unsettled one. This used
      // to be a fourth hand-rolled copy that ignored a resplit cover and drew
      // a $0 receipt for a session with no cost; the resolver says so instead.
      const built = buildReceiptInput(session, players, recipient);
      if (!built.input) {
        setReceiptError(built.error ?? 'Failed to load receipt data.');
        setReceiptInput(null);
        return;
      }
      setReceiptInput(built.input);
    } catch {
      setReceiptError('Failed to load receipt data.');
      setReceiptInput(null);
    }
  }, []);

  /* Everything there is to open, grouped. Birds and Roster were the "At a
     glance" tiles until 2027-01-01; they carry the number the tile did. The
     bench leads Club with its count — the one row with work waiting behind it
     (audit 2026-10-11). */
  const roster = signals.breakdown?.roster;
  const birds = signals.breakdown?.birds;
  const groups: Array<{ title: string; rows: SettingsRow[] }> = [
    {
      title: 'People',
      rows: [
        { icon: 'group', label: 'Roster', meta: roster ? `${roster.active} of ${roster.total} active` : undefined, onClick: () => setView('members'), selected: openView === 'members' },
        { icon: 'link', label: 'Club link', onClick: () => setView('invite'), selected: openView === 'invite' },
        // Who has no PIN, password or Google yet; the count is the work.
        { icon: 'key', label: 'Sign-in readiness', meta: lockedTrailing, accent: !!lockedTrailing, onClick: () => setView('sign-in-readiness'), selected: openView === 'sign-in-readiness' },
      ],
    },
    {
      title: 'Money',
      // A club that collects money outside the app has none of these to keep;
      // turning money back on is on "How your club runs".
      rows: moneyOff ? [] : [
        { icon: 'receipt_long', label: 'Ledger', onClick: () => setView('ledger'), selected: openView === 'ledger' },
        // The inbox, reminders, the unpaid hold and the ledger check.
        { icon: 'receipt_long', label: 'E-transfers', meta: inboxTrailing, accent: (inbox?.waiting ?? 0) > 0, onClick: () => setView('etransfers'), selected: openView === 'etransfers' },
        ...(giftCardsOn ? [{ icon: 'payments', label: 'Credit codes', onClick: () => setView('gift-cards'), selected: openView === 'gift-cards' }] : []),
        { icon: 'payments', label: 'E-transfer recipient', onClick: () => setView('etransfer'), selected: openView === 'etransfer' },
      ],
    },
    {
      title: 'Club',
      rows: [
        { icon: 'tune', label: 'How your club runs', meta: runKnown ? styleLabel : undefined, onClick: () => setView('club-run'), selected: openView === 'club-run' },
        ...(benchOn
          ? [{ icon: 'sports_tennis', label: 'Stringing bench', meta: benchTrailing, accent: !!benchTrailing, onClick: () => setView('stringing'), selected: openView === 'stringing' }]
          : []),
        { icon: 'inventory_2', label: 'Birds', meta: birds ? `${birds.stock} left` : undefined, onClick: () => setView('birds'), selected: openView === 'birds' },
        { icon: 'campaign', label: 'Announcements', onClick: () => setView('announcements'), selected: openView === 'announcements' },
        { icon: 'groups', label: 'Club name', onClick: () => setView('club-name'), selected: openView === 'club-name' },
        { icon: 'calendar_today', label: 'Skip dates', onClick: () => setView('skip-dates'), selected: openView === 'skip-dates' },
        { icon: 'schedule', label: 'Late cancellations', onClick: () => setView('late-cancel'), selected: openView === 'late-cancel' },
        // Guests are a rule of How your club runs (docs/plans/six-feathers-guests.md).
        { icon: 'person_add', label: 'Guests', onClick: () => setView('club-run') },
      ],
    },
    {
      title: 'More',
      rows: [
        // Club totals: who plays, how fast sessions fill, who comes back.
        { icon: 'bar_chart', label: 'Metrics', onClick: () => setView('metrics'), selected: openView === 'metrics' },
        ...(operator ? [{ icon: 'bolt', label: 'Release notes', onClick: () => setView('releases'), selected: openView === 'releases' }] : []),
        // Rackets members typed in by name: the models the catalog is missing.
        { icon: 'sports_tennis', label: 'Missing from the catalog', onClick: () => setView('catalog-gaps'), selected: openView === 'catalog-gaps' },
      ],
    },
  ];

  return (
    <div className="space-y-5 w-full">
      {/* Admin is reached from Profile, so it's a sub-page: TopBar with a back
          affordance (no crumb — "ADMIN" over an "Admin" title is redundant). */}
      <TopBar title={pageT('title')} onBack={onExit} backLabel="Back to profile" />

      {/* Toasts float over the page (`.toast-stack` is fixed) and hold no place
          in it, so they sit outside the cascade below. */}
      <AnomalyFeed refreshKey={composedRefresh} />

      {/* LOADING CASCADE (docs/plans/loading-cascade.md): every card holds its
          place from the first frame. The usually-empty cards (requests,
          readiness) reserve no space; the cards below one wait for it, but
          only briefly (SPACELESS_WAIT_MS) — the settings list, last and
          static, is never more than that far away. A flex gap so a closed
          slot leaves none. */}
      <div className="flex flex-col gap-5">
      <RevealGroup>
      {/* WHAT NEEDS SOMEBODY, first (docs/plans/attention-cards.md): people
          waiting to be let in, then a card per thing to act on. It was two
          sections, the always-there "At a glance" tiles over a "Needs you"
          list, until Birds read twice on one screen (Grant, 2027-01-01). */}
      <RevealSlot canBeEmpty placeholder={null}>
        <AccessRequestsCard refreshKey={composedRefresh} />
      </RevealSlot>
      {/* Holds its place: space-less, it arrived ~1.5s into a cold open ABOVE
          "This week" and shoved it down (Grant's phone recording, 2026-10-28). */}
      <RevealSlot
        canBeEmpty
        placeholder={
          <div className="flex flex-col gap-2" aria-hidden="true">
            <div className="shimmer-line rounded-lg" style={{ height: CONSOLE_HEIGHTS.needsYouEyebrow, width: '22%' }} />
            <div className="cc-dgrid">
              <CardSkeleton height={CONSOLE_HEIGHTS.tile} />
              <CardSkeleton height={CONSOLE_HEIGHTS.tile} />
            </div>
          </div>
        }
      >
        <NeedsYouCards
          signals={signals}
          onRetry={() => setLocalRefresh((n) => n + 1)}
          onCreateSession={() => setView('advance')}
          onOpenSession={() => {
            setWeekView('session');
            requestAnimationFrame(() => document.getElementById('cc-session')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
          }}
          onOpenInbox={() => setView('etransfers')}
          onOpenPayments={() => {
            setWeekView('payments');
            requestAnimationFrame(() => document.getElementById('cc-payments')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
          }}
          onOpenBirds={() => setView('birds')}
          onOpenDormant={() => (onOpenDormant ? onOpenDormant() : setView('members'))}
          onOpenBench={() => setView('stringing')}
        />
      </RevealSlot>

      {/* THIS WEEK: the session and its money, the screen's main job — ONE
          card at a time behind a Session · Payments toggle (Grant,
          2026-11-04: "to save vertical space"; a side-scrolling rail was
          tried first and stood as tall as the taller card). Both stay
          mounted, so switching reads nothing; the one not showing is
          `hidden`. With money off there is no toggle: the session, then the
          week's list without money (SessionListCard,
          docs/plans/money-off-session-list.md), because Payments was the
          only admin list of who signed up. */}
      <div className="cc-week-head">
        <ProfileEyebrow>This week</ProfileEyebrow>
        {!moneyOff && (
          <div className="segment-control flex cc-week-toggle" role="tablist" aria-label="This week">
            {(['session', 'payments'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={weekView === v}
                onClick={() => setWeekView(v)}
                className={`flex-1 fs-sm rounded-full ${weekView === v ? 'segment-tab-active' : 'segment-tab-inactive'}`}
              >
                {v === 'session' ? 'Session' : 'Payments'}
              </button>
            ))}
          </div>
        )}
      </div>
      <div id="cc-session" hidden={weekView !== 'session'} style={{ scrollMarginTop: 'var(--space-9)' }}>
      <RevealSlot placeholder={<CardSkeleton height={CONSOLE_HEIGHTS.nextSession} />}>
      <NextSessionCard
        refreshKey={composedRefresh}
        onEdit={() => setView('session-details')}
        onAdvance={() => setView('advance')}
        onShareCost={() => openReceipt({ mode: 'group' })}
        onChanged={() => setLocalRefresh((n) => n + 1)}
      />
      </RevealSlot>
      </div>
      {moneyOff && (
        <RevealSlot canBeEmpty placeholder={<CardSkeleton height={CONSOLE_HEIGHTS.sessionList} />}>
          <SessionListCard refreshKey={composedRefresh} run={run} onChanged={() => setLocalRefresh((n) => n + 1)} />
        </RevealSlot>
      )}
      {!moneyOff && (
        <div hidden={weekView !== 'payments'}>
        <RevealSlot placeholder={<CardSkeleton height={CONSOLE_HEIGHTS.payments} />}>
          <div id="cc-payments" style={{ scrollMarginTop: 'var(--space-9)' }}>
            <PaymentsCard refreshKey={composedRefresh} onOpenPlayer={openPlayer} />
          </div>
        </RevealSlot>
        </div>
      )}

      {/* EVERYTHING ELSE, grouped by what it is FOR, as list rows. It was one
          nine-row list mixing the bench, weekly settings, the books, analytics
          and catalog upkeep, with the invite and gift cards as full cards
          between. A grid of tiles three to a row was tried on 2026-11-04 to
          shorten the page and reverted the same day: it drew sixteen doors
          as cards, so nothing told a thing to read from a thing to open
          (Grant: "Why are all of them cards?"), and the inner-tile material
          sat on the page ground, where DESIGN.md §9 does not allow it.
          Static, so ready at once — but slotted, so it shows only after the
          cards above it, which would otherwise push it down as they arrive. */}
      <RevealSlot ready placeholder={<CardSkeleton height={CONSOLE_HEIGHTS.settings} />}>
        <div className="flex flex-col gap-2">
          {groups.filter((g) => g.rows.length > 0).map((g) => (
            <section key={g.title} aria-label={g.title} className="flex flex-col gap-2">
              <ProfileEyebrow>{g.title}</ProfileEyebrow>
              <SettingsList rows={g.rows} />
            </section>
          ))}
        </div>
      </RevealSlot>
      </RevealGroup>
      </div>

      <PlayerProfileSheet
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        memberId={profileMemberId}
        initialName={profileMemberName ?? undefined}
      />

      <ReceiptSheet
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        input={receiptInput}
        error={receiptError}
        initialMode={receiptMode}
        initialPlayerName={receiptPlayer ?? undefined}
      />

      <button type="button" hidden onClick={() => setLocalRefresh((n) => n + 1)} />
    </div>
  );
}
