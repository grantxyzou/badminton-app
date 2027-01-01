'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { fmtSessionLabel as fmtDate, fmtDeadline, fmtMoney, fmtTime } from '@/lib/fmt';
import { shareSignup } from '@/lib/signupShare';
import { shareTextOrCopy } from '@/lib/shareText';
import { formatRosterText } from '@/lib/rosterText';
import { signupPath } from '@/lib/inviteLink';
import { useCurrentGroup } from '@/lib/useCurrentGroup';
import { useClubRun } from '@/lib/useClubRun';
import { courtLine } from '@/lib/clubRun';
import { membersFirstOpen, membersFirstUntil } from '@/lib/membersFirst';
import { useOnline } from '@/lib/useOnline';
import SignupAssist from './SignupAssist';
import AddGuestSheet, { type GuestHost } from './AddGuestSheet';
import type { SettledSnapshot, BirdUsage } from '@/lib/types';
import { sessionCostTotals } from '@/lib/sessionCost';
import CardSkeleton from '@/components/primitives/CardSkeleton';
import CardHeader from '@/components/primitives/CardHeader';
import Switch from '@/components/primitives/Switch';
import { BottomSheet, BottomSheetHeader, BottomSheetBody, BottomSheetFooter } from '@/components/BottomSheet';
import StateCard, { StateLink, PreviewRow } from '@/components/primitives/StateCard';
import { sharedFetch } from '@/lib/sharedRead';
import { useRevealReady } from '@/components/primitives/Reveal';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

interface Session {
  id: string;
  title?: string;
  locationName?: string;
  datetime?: string;
  deadline?: string;
  courts?: number;
  maxPlayers?: number;
  signupOpen?: boolean;
  costPerCourt?: number;
  birdUsage?: BirdUsage;
  birdUsages?: BirdUsage[];
  settled?: SettledSnapshot;
  membersFirst?: { daysBefore: number; time: string };
  membersFirstReleasedAt?: string;
}

interface Player {
  id: string;
  name: string;
  timestamp?: string;
  removed?: boolean;
  waitlisted?: boolean;
  heldForUnpaid?: boolean;
  waitingForMembers?: boolean;
  memberId?: string;
  guestOf?: string;
  guestName?: string;
}

interface NextSessionCardProps {
  refreshKey?: number;
  onEdit?: () => void;
  onAdvance?: () => void;
  /** Opens the receipt sheet in group mode — the "share cost breakdown
   *  to the group chat" action. Belongs alongside session details since
   *  it's about the session, not about whose payment has come in. */
  onShareCost?: () => void;
  /** Fired after a settle/unsettle succeeds. The parent bumps its shared
   *  refresh key so sibling cards (esp. PaymentsCard, which reads the frozen
   *  per-person + owed amounts) reload instead of showing the pre-change
   *  snapshot. Without it, unsettling here leaves the Payments card showing a
   *  stale "$X each". */
  onChanged?: () => void;
}

function fmtCountdown(deadline: string | undefined): string | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return 'closed';
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days >= 2) return `${days} days`;
  if (hours >= 1) return `${hours}h`;
  const mins = Math.max(1, Math.floor(ms / 60_000));
  return `${mins}m`;
}

export default function NextSessionCard({ refreshKey = 0, onEdit, onAdvance, onShareCost, onChanged }: NextSessionCardProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [activeCount, setActiveCount] = useState<number>(0);
  const [waitlistCount, setWaitlistCount] = useState<number>(0);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const loadedRef = useRef(false);
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  // Advancing archives the week and is hard to reverse; a single stray tap
  // (it used to sit next to "Edit details") shouldn't trigger it.
  const [confirmingAdvance, setConfirmingAdvance] = useState(false);
  // `null` until the first copy, so the label fades only when it CHANGES —
  // never on the console's first paint (the motion system's Appear).
  const [shareCopied, setShareCopied] = useState<boolean | null>(null);
  const [listCopied, setListCopied] = useState<boolean | null>(null);
  const { group } = useCurrentGroup();
  // A club that collects money outside the app has no bill to finalize or
  // share (lib/clubRun.ts). Hidden only on a known answer.
  const { run, known: runKnown } = useClubRun();
  const moneyOff = runKnown && run.money === 'off';
  const [togglingSignup, setTogglingSignup] = useState(false);
  // "Let the waitlist in now" (docs/plans/members-first-window.md): a tap,
  // then a confirm, as retiring the club link is.
  const [confirmingLetIn, setConfirmingLetIn] = useState(false);
  const [lettingIn, setLettingIn] = useState(false);
  const [letInError, setLetInError] = useState('');
  const online = useOnline();
  // "Add a guest" for a member (docs/plans/six-feathers-guests.md, Q4).
  const [addingGuest, setAddingGuest] = useState(false);

  // Build a ready-to-paste sign-up invite and share it (native share sheet on
  // mobile, clipboard fallback elsewhere). Lets the admin blast "sign-up is
  // open, here's the link" to the group chat without hand-writing it.
  const shareSignupLink = useCallback(async () => {
    if (typeof window === 'undefined') return;
    // Through `lib/signupShare.ts` rather than a hand-rolled `navigator.share`.
    // The old version never marked the external excursion, so iOS evicting the
    // PWA while its share sheet was open returned the admin to Home mid-task —
    // CLAUDE.md's rule that any new `navigator.share` must mark, missed here.
    // It also said the club name out loud. The link is the plain app address:
    // invites are one-time now, so a newcomer gets their own from the Invite
    // card rather than from this message.
    const outcome = await shareSignup({
      groupName: group?.name,
      datetime: session?.datetime,
    });
    if (outcome === 'copied') {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 1500);
    }
  }, [session?.datetime, group?.name]);

  // The week's list as chat text (lib/rosterText.ts): a club that runs its
  // week in a group chat posts this instead of a hand-edited copy, so the chat
  // stays the broadcast and the app stays the one list.
  const shareList = useCallback(async () => {
    if (typeof window === 'undefined' || !session) return;
    // The sign-up link (lib/inviteLink.ts), so a member tapping it in the chat
    // lands in the app on this week's session.
    const link = `${window.location.origin}${signupPath(BASE)}`;
    const outcome = await shareTextOrCopy({
      title: group?.name ?? 'Sign-up list',
      text: formatRosterText({
        groupName: group?.name,
        datetime: session.datetime,
        courts: session.courts,
        maxPlayers: session.maxPlayers,
        players,
        link,
      }),
      url: link,
    });
    if (outcome === 'copied') {
      setListCopied(true);
      setTimeout(() => setListCopied(false), 1500);
    }
  }, [session, players, group?.name]);

  const load = useCallback(async () => {
    // Skeleton on the first load only: a save or cover used to blink this
    // whole surface back to a skeleton (and resize the page) before showing
    // the change it made. A refetch that fails still sets loadError, which
    // replaces the stale content with the error card.
    if (!loadedRef.current) setLoading(true);
    try {
      // PaymentsCard and the dash tiles read the same endpoints on the same
      // mount; one request each while in flight (lib/sharedRead.ts).
      const [sessionRes, playersRes] = await Promise.all([
        sharedFetch('/api/session'),
        sharedFetch('/api/players'),
      ]);
      /**
       * A non-ok response is NOT "there is no session" and NOT "nobody signed
       * up". Both used to be coerced to exactly that — `sessionRes.ok ? … :
       * null` rendered a confident "No active session." on a dropped packet,
       * and `playersRes.ok ? … : []` reported activeCount 0 / waitlist 0 as
       * fact. An admin reading that on a Thursday would reasonably conclude
       * nobody is coming.
       */
      // A club with NO session yet is not a failed read. A brand-new club
      // (multi-group) has no pointer, so `GET /api/session` answers 404
      // `no_active_session` and `/api/players` the same — the first thing
      // its organiser saw after "Done" was two red "Couldn't load" cards for
      // a club that was simply empty. The body is checked, not just the
      // status, so a missing route is still a failure.
      if (sessionRes.status === 404) {
        const body = (await sessionRes.json().catch(() => null)) as { error?: string } | null;
        if (body?.error === 'no_active_session') {
          setSession(null);
          setActiveCount(0);
          setWaitlistCount(0);
          setPlayers([]);
          setLoadError(false);
          loadedRef.current = true;
          return;
        }
      }
      if (!sessionRes.ok || !playersRes.ok) throw new Error('next session load failed');
      const s = (await sessionRes.json()) as Session;
      const rows = (await playersRes.json()) as Player[];
      setSession(s);
      setPlayers(rows);
      setActiveCount(rows.filter((p) => !p.removed && !p.waitlisted).length);
      setWaitlistCount(rows.filter((p) => !p.removed && p.waitlisted).length);
      setLoadError(false);
      loadedRef.current = true;
    } catch {
      setSession(null);
      loadedRef.current = false;
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // "Send the bill" — single action that locks the math AND opens the
  // share sheet. Mirrors the social act ("I told the group what they
  // owe"); the lock is invisible plumbing. If sharing happens later
  // (admin presses again to share to a different chat), only the
  // share-sheet step runs.
  const sendBill = useCallback(async () => {
    // Guardrail: finalizing while sign-ups are still open freezes the split at
    // the current headcount — anyone who signs up later won't change what's
    // owed. This is the #1 way an admin ends up with a stale per-person amount
    // (settle early at 9 players → everyone locked at that rate even when 11
    // eventually play). Warn before locking.
    if (session?.signupOpen === true) {
      const ok = confirm(
        `Sign-ups are still open — finalizing now locks the split at ${activeCount} player${activeCount === 1 ? '' : 's'}. Anyone who signs up later won't change what everyone owes.\n\nClose sign-ups (or wait until after the session) first if the roster isn't final.\n\nFinalize anyway?`,
      );
      if (!ok) return;
    }
    setSettleError(null);
    setSettling(true);
    try {
      const res = await fetch(`${BASE}/api/session/settle`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSettleError(data?.error ?? `Couldn't send the bill (HTTP ${res.status}).`);
        return;
      }
      await load();
      onChanged?.();
      onShareCost?.();
    } catch {
      setSettleError("Couldn't reach server. Try again.");
    } finally {
      setSettling(false);
    }
  }, [load, onChanged, onShareCost, session?.signupOpen, activeCount]);

  const editBill = useCallback(async () => {
    if (!confirm("Edit the bill? This clears what each person owes. Anyone who already paid keeps their payment: if the new bill is lower, the club keeps the difference; if it's higher, they owe the rest.")) return;
    setSettleError(null);
    setSettling(true);
    try {
      const res = await fetch(`${BASE}/api/session/settle`, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; names?: string[] };
        // A paid row's money is real and its bill is about to go: the server
        // refuses until those people are un-ticked (docs/plans/money-audit.md, gap 2).
        if (data?.error === 'bill_has_payments') {
          const names = (data.names ?? []).join(', ');
          setSettleError(
            names
              ? `${names} ${data.names!.length === 1 ? 'is' : 'are'} marked paid. Un-tick them in Payments first, edit the bill, then tick them again at the new amount.`
              : 'Someone is marked paid. Un-tick them in Payments first, then edit the bill.',
          );
          return;
        }
        setSettleError(data?.error ?? `Couldn't edit the bill (HTTP ${res.status}).`);
        return;
      }
      await load();
      onChanged?.();
    } catch {
      setSettleError("Couldn't reach server. Try again.");
    } finally {
      setSettling(false);
    }
  }, [load, onChanged]);

  // Open/close sign-ups in place — optimistic flip + rollback on failure.
  // `PUT /api/session` is a read-merge and only targets the active session,
  // which is exactly what this card always shows. Mirrors PaymentsCard's
  // togglePaid pattern.
  const toggleSignup = useCallback(async () => {
    if (!session || togglingSignup) return;
    const next = !(session.signupOpen === true);
    setSettleError(null);
    setTogglingSignup(true);
    setSession((s) => (s ? { ...s, signupOpen: next } : s));
    try {
      const res = await fetch(`${BASE}/api/session`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signupOpen: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
      // The "Sign-ups closed" card at the top of Admin goes with the switch.
      onChanged?.();
    } catch {
      setSession((s) => (s ? { ...s, signupOpen: !next } : s));
      setSettleError("Couldn't update sign-ups. Try again.");
    } finally {
      setTogglingSignup(false);
    }
  }, [session, togglingSignup, onChanged]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  // The console's RevealSlot holds this place on first load.
  useRevealReady(!loading);
  if (loading) return <CardSkeleton height={180} />;
  if (loadError) {
    // "We could not ask" and "there is no session" look identical and mean
    // opposite things. This is the screen where believing the wrong one costs
    // somebody their evening.
    return (
      <StateCard
        tone="danger"
        icon="event"
        title="Next session"
        message={
          <>
            Couldn&apos;t load this week. <StateLink onClick={() => void load()}>Try again</StateLink>
          </>
        }
      >
        <span className="state-line" style={{ width: '38%', height: 'var(--space-5)' }} />
        <PreviewRow width="52%" value="— / —" />
        <span className="state-bar" />
      </StateCard>
    );
  }
  if (!session) {
    // No session yet — a new club's first screen. Same words as Home's
    // `firstSession` card, and the one action that gets them out of it, not a
    // dimmed "No active session." that reads as something being wrong.
    return (
      <section className="glass-card p-4 space-y-3" aria-label="Next session">
        <CardHeader icon="event" title="Next session" subtitle="No session yet" />
        <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--text-secondary)' }}>
          Set your first night and people can start signing up.
        </p>
        {onAdvance && (
          <button type="button" onClick={onAdvance} className="cc-btn cc-btn-primary cc-btn-lg" style={{ width: '100%' }}>
            Set your first session
          </button>
        )}
      </section>
    );
  }

  const cap = session.maxPlayers ?? 0;
  // How close the waitlist is to another court (docs/plans/waitlist-court-line.md).
  // The admin is the one who books it; null when a court can't be worked out.
  // During a members-first window people wait with spots free, and a court's
  // worth of them is not a reason to book another until the session fills.
  const windowRunning = membersFirstOpen(session, new Date().getTime());
  const courtInfo = runKnown && !(windowRunning && activeCount < cap) ? courtLine(session, run, players) : null;
  const capacityPct = cap > 0 ? Math.min(100, Math.round((activeCount / cap) * 100)) : 0;
  const countdown = fmtCountdown(session.deadline);
  const open = session.signupOpen === true;
  const isSettled = !!session.settled;
  // The active roster no longer matches what was frozen at finalize time — the
  // per-person split is now stale. Gated on activeCount > 0 so a failed player
  // load (0) can't false-alarm. `playerNames.length` is the raw active count
  // captured at settle, the apples-to-apples comparison to `activeCount`.
  const settledRosterSize = session.settled?.playerNames?.length;
  const rosterChanged =
    isSettled && activeCount > 0 && typeof settledRosterSize === 'number' && settledRosterSize !== activeCount;
  // The cost inputs changed after finalizing. A finalized bill is frozen, so
  // editing court/bird cost does NOT update what people owe — the Payments card
  // keeps showing the frozen per-person until the admin unsettles. This is the
  // single most confusing footgun (admin edits the cost, saves, and the amount
  // "won't change"). Surface it explicitly.
  const frozenTotal = session.settled?.totalCost;
  const liveTotal = sessionCostTotals({
    costPerCourt: session.costPerCourt ?? 0,
    courts: session.courts ?? 0,
    birdUsage: session.birdUsage,
    birdUsages: session.birdUsages,
  }).totalCost;
  const costChanged =
    isSettled && typeof frozenTotal === 'number' && Math.abs(liveTotal - frozenTotal) > 0.01;
  const staleBill = rosterChanged || costChanged;
  // Members first: only while it is still running. Once it ends the next
  // visit lets the waitlist in on its own, and the card goes back to normal.
  const windowEnd = windowRunning ? membersFirstUntil(session) : null;
  // Who can bring a guest: members on this week's list, in or waiting, not
  // held for unpaid sessions. Offered only on a known club run with guests on.
  const guestCap = runKnown ? run.guests : 0;
  const live = players.filter((p) => !p.removed);
  const guestHosts: GuestHost[] = live
    .filter((p) => !p.guestOf && typeof p.memberId === 'string' && p.memberId && !p.heldForUnpaid)
    .map((p) => ({ memberId: p.memberId!, name: p.name, guests: live.filter((g) => g.guestOf === p.memberId).length }));
  const canAddGuest = guestCap > 0 && !isSettled && guestHosts.some((h) => h.guests < guestCap);
  const waitingForWindow = players.filter((p) => !p.removed && p.waitlisted && p.waitingForMembers).length;

  async function letWaitlistIn() {
    setLettingIn(true);
    setLetInError('');
    try {
      const res = await fetch(`${BASE}/api/session/members-first`, { method: 'POST' });
      if (!res.ok) { setLetInError('Couldn’t let the waitlist in. Try again.'); return; }
      setConfirmingLetIn(false);
      await load();
      onChanged?.();
    } catch {
      setLetInError('Couldn’t let the waitlist in. Try again.');
    } finally {
      setLettingIn(false);
    }
  }

  return (
    <section className="glass-card p-4 space-y-3 motion-fade" aria-label="Next session">
      {/* Redesigned 2026-10-20 (the onboarding canvas, board 6d): the week's
          facts first — what, when, where — then two tiles (headcount,
          deadline), a LABELLED switch for sign-ups, the two things to tap, and
          the end-of-night pair as a quiet footer. The old header put the
          toggle beside the date as a bare "Signup open" pill, which read as a
          status chip, not a control. */}
      <header className="flex items-start justify-between gap-3">
        <div style={{ minWidth: 0 }}>
          <p className="section-label-muted" style={{ margin: 0, fontSize: 'var(--fs-2xs)' }}>
            {session.title ?? 'Session'}
          </p>
          {/* The bare hero heading takes .bpm-h2 (the inner-content reference's
              rule for a card's one headline), never an inline size. */}
          <h3 className="bpm-h2" style={{ margin: 0 }}>
            {fmtDate(session.datetime)} · {fmtTime(session.datetime)}
          </h3>
          {session.locationName && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>{session.locationName}</p>
          )}
        </div>
        {isSettled && (
          <span
            className="cc-pill cc-pill-purple flex-shrink-0"
            title={`Bill sent — ${fmtMoney(session.settled?.costPerPerson ?? 0)} each`}
          >
            Sent · {fmtMoney(session.settled?.costPerPerson ?? 0)}
          </span>
        )}
      </header>

      <div className="grid grid-cols-2 gap-2">
        <div className="cc-tile cc-tile-static">
          <span className="fs-xs" style={{ color: 'var(--text-muted)' }}>Signed up</span>
          <span
            key={activeCount}
            className="animate-count-tick"
            style={{ fontFamily: 'var(--font-mono), ui-monospace, monospace', fontSize: 'var(--fs-stat)', fontWeight: 700, lineHeight: 1, color: 'var(--text-primary)' }}
          >
            {activeCount}
            <span className="fs-base" style={{ fontWeight: 500, color: 'var(--text-muted)' }}> / {cap}</span>
          </span>
          <div className="h-1.5 rounded-full overflow-hidden cc-progress-track">
            {/* The Fill recipe: the bar travels to its value by scaleX, so a
                sign-up moves a transform, not the layout, and the travel shows
                how much changed. */}
            <div
              className="h-full w-full motion-fill"
              style={{
                transform: `scaleX(${capacityPct / 100})`,
                background: capacityPct >= 100 ? 'var(--sev-crit-text)' : capacityPct >= 80 ? 'var(--sev-med-text)' : 'var(--sev-good-text)',
              }}
            />
          </div>
          {waitlistCount > 0 && (
            <span className="fs-xs" style={{ color: 'var(--text-muted)' }}>
              +{waitlistCount} waitlist
              {courtInfo && courtInfo.waiting > 0 && (courtInfo.more > 0 ? ` · ${courtInfo.more} more fills a court` : " · a court's worth")}
            </span>
          )}
        </div>
        <div className="cc-tile cc-tile-static">
          <span className="fs-xs" style={{ color: 'var(--text-muted)' }}>Deadline</span>
          <span className="fs-md" style={{ fontWeight: 600, lineHeight: 1.2, color: 'var(--text-primary)' }}>
            {fmtDeadline(session.deadline)}
          </span>
          {countdown && (
            <span className="fs-sm" style={{ color: countdown === 'closed' ? 'var(--text-muted)' : 'var(--text-secondary)' }}>
              {countdown === 'closed' ? 'Passed' : `${countdown} left`}
            </span>
          )}
        </div>
      </div>

      {/* One setting, two places: this switch and the one on Edit details both
          write `signupOpen` through PUT /api/session, and the first flip to
          open is what pushes the roster (the route de-dupes on
          `signupOpenNotifiedAt`). Labelled, so it reads as the control it is. */}
      <div
        className="cc-mini-card flex items-center justify-between"
        style={{ gap: 'var(--space-4)', padding: 'var(--space-3) var(--space-4)' }}
      >
        <div style={{ minWidth: 0 }}>
          {/* Keyed so the words crossfade with the switch — this decides
              whether players can join, so it should be seen to change. */}
          <div key={open ? 'open' : 'closed'} className="motion-fade">
            <p className="fs-md" style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>
              {open ? 'Sign-ups open' : 'Sign-ups closed'}
            </p>
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
              {open ? 'Players can join now. The roster was notified.' : 'Open to let players in and notify the roster.'}
            </p>
          </div>
        </div>
        <Switch checked={open} onChange={() => void toggleSignup()} ariaLabel="Sign-ups open" disabled={togglingSignup} />
      </div>
      <SignupAssist sessionId={session.id} open={open} />

      {windowEnd && (
        <div className="cc-mini-card flex flex-col gap-3 motion-fade" style={{ padding: 'var(--space-3) var(--space-4)' }}>
          <div>
            <p className="fs-md" style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>
              Members first until {fmtDate(windowEnd)} · {fmtTime(windowEnd)}
            </p>
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
              {waitingForWindow === 0
                ? 'Nobody is waiting for it yet. After it, the waitlist moves up in sign-up order.'
                : waitingForWindow === 1
                  ? '1 person is waiting for it. After it, the waitlist moves up in sign-up order.'
                  : `${waitingForWindow} people are waiting for it. After it, the waitlist moves up in sign-up order.`}
            </p>
          </div>
          {!confirmingLetIn ? (
            <button
              type="button"
              className="cc-btn cc-btn-ghost"
              onClick={() => { setLetInError(''); setConfirmingLetIn(true); }}
              disabled={!online}
            >
              Let the waitlist in now
            </button>
          ) : (
            /* Two choices side by side, as in the bench's confirmations. */
            <div className="motion-fade flex flex-col gap-3">
              <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Members lose first pick for this session: the waitlist moves up now, and anyone who signs up after gets a spot while there’s room.
              </p>
              <div className="flex gap-3">
                <button type="button" className="cc-btn cc-btn-ghost" style={{ flex: 1 }} onClick={() => setConfirmingLetIn(false)}>
                  Not yet
                </button>
                <button
                  type="button"
                  className="cc-btn cc-btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => void letWaitlistIn()}
                  disabled={lettingIn || !online}
                >
                  {lettingIn ? 'Letting in…' : 'Let them in'}
                </button>
              </div>
            </div>
          )}
          {letInError && <p className="field-error" role="alert">{letInError}</p>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {/* Post-settle: re-share the frozen bill. Settling itself lives in the
            footer "Finalize cost" action, beside Advance. */}
        {isSettled && onShareCost && !moneyOff ? (
          <button type="button" onClick={onShareCost} className="cc-btn cc-btn-primary">
            <span className="material-icons fs-lg align-middle">share</span>
            Share again — {fmtMoney(session.settled?.costPerPerson ?? 0)} each
          </button>
        ) : null}
        <button
          type="button"
          onClick={shareSignupLink}
          className={isSettled && onShareCost && !moneyOff ? 'cc-btn cc-btn-secondary' : 'cc-btn cc-btn-primary'}
          title="Copy/share a sign-up invite link for the group chat."
        >
          <span className="material-icons fs-lg align-middle">share</span>
          <span key={String(shareCopied)} className={shareCopied === null ? undefined : 'motion-fade'}>{shareCopied ? 'Copied ✓' : 'Share sign-up'}</span>
        </button>
        <button
          type="button"
          onClick={shareList}
          className="cc-btn cc-btn-secondary"
          title="Copy/share this week's numbered list for the group chat."
        >
          <span className="material-icons fs-lg align-middle">format_list_numbered</span>
          <span key={String(listCopied)} className={listCopied === null ? undefined : 'motion-fade'}>{listCopied ? 'Copied ✓' : 'Copy list'}</span>
        </button>
        {onEdit && (
          <button type="button" onClick={onEdit} className="cc-btn cc-btn-secondary">
            Edit details
          </button>
        )}
        {canAddGuest && (
          <button type="button" onClick={() => setAddingGuest(true)} className="cc-btn cc-btn-secondary" disabled={!online}>
            <span className="material-icons fs-lg align-middle">person_add</span>
            Add a guest
          </button>
        )}
        {isSettled && !moneyOff && (
          <button
            type="button"
            onClick={editBill}
            disabled={settling}
            className="cc-btn cc-btn-ghost fs-sm"
            title="Made a typo? Clears the bill so you can re-send. Paid checkmarks stay."
          >
            {settling ? 'Editing…' : 'Edit bill'}
          </button>
        )}
      </div>

      {/* End-of-night actions live apart from the action row: finalize the
          cost, then start next week. Both ghost-weight and centred — the
          week's decisions are above; these close it out. Advance keeps its
          confirm sheet since it's hard to reverse (a stray tap must not
          archive the week). */}
      {((!isSettled && !moneyOff) || onAdvance) && (
        <div
          className="flex justify-center items-center flex-wrap"
          style={{ gap: 'var(--space-1)', paddingTop: 'var(--space-3)' }}
        >
          {!isSettled && !moneyOff && (
            <button
              type="button"
              onClick={sendBill}
              disabled={settling}
              className="cc-btn cc-btn-ghost fs-sm"
              title="Locks tonight's cost and opens the share sheet for the group chat."
            >
              {settling ? 'Finalizing…' : 'Finalize cost'}
            </button>
          )}
          {!isSettled && !moneyOff && onAdvance && (
            <span className="fs-sm" style={{ color: 'var(--text-muted)' }} aria-hidden="true">·</span>
          )}
          {onAdvance && (
            <button
              type="button"
              onClick={() => setConfirmingAdvance(true)}
              className="cc-btn cc-btn-ghost fs-sm"
            >
              Advance to next week
            </button>
          )}
        </div>
      )}

      {staleBill && (
        <p
          role="status"
          className="fs-sm"
          style={{ color: 'var(--amber)', margin: '0', display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)' }}
        >
          <span className="material-icons" style={{ fontSize: 'var(--icon-sm)', flexShrink: 0 }} aria-hidden="true">warning</span>
          <span>
            {costChanged ? (
              <>
                This bill is locked at {fmtMoney(session.settled?.costPerPerson ?? 0)} each. The cost changed since you finalized (${liveTotal.toFixed(2)} now vs ${frozenTotal?.toFixed(2)} when sent) — editing the cost doesn&rsquo;t update a bill that&rsquo;s already out. Tap &ldquo;Edit bill&rdquo; to unfreeze, then Finalize again.
              </>
            ) : (
              <>
                Roster changed since you finalized ({activeCount} now vs {settledRosterSize} when sent) — the split is stale. Tap &ldquo;Edit bill&rdquo; to recompute.
              </>
            )}
          </span>
        </p>
      )}

      {settleError && (
        <p role="alert" className="field-error">
          {settleError}
        </p>
      )}

      {/* Advance confirm — a bottom sheet (was an inline two-step confirm). */}
      <AddGuestSheet
        open={addingGuest}
        onClose={() => setAddingGuest(false)}
        hosts={guestHosts}
        cap={guestCap}
        onAdded={() => { void load(); onChanged?.(); }}
      />

      {onAdvance && (
        <BottomSheet
          open={confirmingAdvance}
          onClose={() => setConfirmingAdvance(false)}
          ariaLabel="Advance to next week"
        >
          <BottomSheetHeader>
            <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 600 }}>Advance to next week</span>
            <button
              type="button"
              onClick={() => setConfirmingAdvance(false)}
              aria-label="Close"
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <span className="material-icons" style={{ fontSize: 'var(--fs-stat)' }}>close</span>
            </button>
          </BottomSheetHeader>
          <BottomSheetBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
              <p style={{ fontSize: 'var(--fs-base)', color: 'var(--text-secondary)', margin: '0', lineHeight: 1.5 }}>
                Can&apos;t go back to the previous week once you advance.
              </p>
            </div>
          </BottomSheetBody>
          <BottomSheetFooter>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-3)' }}>
              <button type="button" onClick={() => setConfirmingAdvance(false)} className="cc-btn cc-btn-ghost">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { setConfirmingAdvance(false); onAdvance(); }}
                className="cc-btn cc-btn-danger"
              >
                Confirm advance →
              </button>
            </div>
          </BottomSheetFooter>
        </BottomSheet>
      )}
    </section>
  );
}
