'use client';
import { useEffect, useState } from 'react';
import { syncAppBadge, owedBadgeCount } from '@/lib/appBadge';
import { noteOwedForShortcuts } from '@/lib/appShortcuts';
import { BALANCE_EVENT, announceBalanceChanged } from '@/lib/balanceRefresh';
import { hasNativePlugin, isNative } from '@/lib/native';
import CardPaySheet from './payments/CardPaySheet';
import EtransferCopy from './payments/EtransferCopy';
import BillNoteLine from './payments/BillNoteLine';
import type { BillNote } from '@/lib/billNote';
import { creditWouldPay } from './profile/useBalance';
import { useTranslations, useFormatter } from 'next-intl';
import ErrorState from './primitives/ErrorState';
import EmptyState from './primitives/EmptyState';
import CardHeader from './primitives/CardHeader';
import { useOnline } from '@/lib/useOnline';
import Collapse from './primitives/Collapse';
import { useRevealReady } from './primitives/Reveal';
import { useTabReturn } from '@/lib/tabActivity';
import { sharedFetch } from '@/lib/sharedRead';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
/** Card networks the club's Stripe account accepts in Canada, as acceptance marks. */
const CARD_MARKS = ['visa', 'mastercard'] as const;

/** The card's reads, named once: Home primes them before the card mounts. */
export const unpaidPath = (name: string) => `/api/players/unpaid?name=${encodeURIComponent(name)}`;
export const CREDIT_PATH = '/api/credit';
const DAY_SHORT = { weekday: 'short', month: 'short', day: 'numeric' } as const;

interface UnpaidSession {
  sessionId: string;
  /** The row this line is for — two lines share a session when one is a guest's. */
  playerId?: string;
  /** A plus-one's share on the host's balance (docs/plans/plus-one.md). */
  guestName?: string;
  date: string;
  owedAmount: number;
  /** A frozen bill part-paid: received so far, and the whole bill (`owedAmount` is what is left). */
  paidAmount?: number;
  billedAmount?: number;
  /** The bill is frozen — only these count toward the icon's badge. */
  settled?: boolean;
  /** The member said they paid — not counted on the badge. */
  selfReported?: boolean;
}

interface StringingCharge {
  jobId: string;
  jobNo: string;
  racketLabel: string;
  amount: number;
  at: string;
}

interface UnpaidData {
  /** EVERYTHING owed — sessions plus stringing. */
  totalOwed: number;
  sessionCount: number;
  mostRecent: UnpaidSession | null;
  sessions: UnpaidSession[];
  /** Absent on a response from before stringing billing existed. */
  stringing?: StringingCharge[];
  sessionsOwed?: number;
  stringingOwed?: number;
  /** Where to send it — the club's recipient, only on a response that owes. */
  payTo?: { name: string; email: string } | null;
  /** The memo to paste with the e-transfer, filled in for this member (docs/plans/payment-order.md). */
  memo?: string | null;
  /** The club takes cards and something here is settled (docs/plans/card-pay-prototype.md). */
  cardPay?: boolean;
  /** The club's card fee on credit cards, when it charges one (docs/plans/card-surcharge.md). */
  cardFee?: { bps: number } | null;
  /** Why the newest bill differs from the one before (docs/plans/organiser-assistant.md). */
  billNote?: BillNote | null;
}

function fmtMoney(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

interface Props {
  name: string;
  /**
   * `profile` (default): renders nothing when the player owes nothing — keeps
   * the Profile tab uncluttered. `home`: occupies the slot the cost estimate
   * used to hold, so it shows a positive "all paid up" state instead of a gap,
   * and pads tighter so it sits smaller than the sign-up card below it.
   */
  variant?: 'profile' | 'home';
  /**
   * Where "Sign in" goes when this device has no session for the name. Home
   * passes a jump to Profile; Profile, which IS where you sign in, passes
   * nothing and keeps the sentence alone.
   */
  onSignIn?: () => void;
  /**
   * Home only: "See details" opens Profile → Account balance, the detailed
   * view of this card from the same read (spec §4).
   */
  onDetails?: () => void;
  /**
   * Home only: "Redeem a gift card" opens Profile → Gift cards & credit
   * (spec Q2, Grant 2026-11-12: "do Q2 now"). The credit already shows on
   * this card, so redeeming sits beside the money. Shown while store credit
   * is on.
   */
  onRedeem?: () => void;
}

/**
 * "What do I still owe" surface, shared by Profile and Home so the two can
 * never disagree. Reads like a short invoice: one line per unpaid session
 * (date + amount), a total, and where to send it. Settled sessions use their
 * frozen amount; unsettled past sessions use a computed share (see
 * /api/players/unpaid). Legible-fail: a load error shows an explicit pill,
 * never a silent "you owe nothing". On `home`, a brief pre-load gap is
 * preferred over flashing "paid up" before the first response.
 */
export default function UnpaidSessionsCard({ name, variant = 'profile', onSignIn, onDetails, onRedeem }: Props) {
  const t = useTranslations('profile.unpaid');
  const tBal = useTranslations('home.balance');
  const tPay = useTranslations('home.payment');
  const format = useFormatter();
  const [data, setData] = useState<UnpaidData | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Must sit with the other hooks: it was below an early return, which is a
  // rules-of-hooks violation and broke the component outright.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState(false);
  // A refusal is not an unknown failure: /api/players/unpaid is owner-or-admin
  // gated, so a device whose 30-day member_session expired while
  // badminton_identity persists gets a 403. "Couldn't load — refresh to retry"
  // would be a false instruction; refreshing never fixes it.
  const [forbidden, setForbidden] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  // Back on this tab after a while: an admin may have marked a line paid, or
  // a session settled. Re-read quietly; the figure stays while it does.
  useTabReturn(() => setRefreshNonce((n) => n + 1));
  const isHome = variant === 'home';

  const online = useOnline();
  // "I've sent it" (docs/plans/payments.md): a claim, not a payment — the
  // e-transfer itself is what the inbox marks paid. Remembered per mount only;
  // the admin sees the tag on their side.
  const [sent, setSent] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');

  // Store credit (docs/plans/payments.md): the balance, and "Pay with
  // credit", which pays the oldest lines it covers IN FULL. Shown only when
  // there is credit — a "$0 credit" line would be clutter on every Home.
  const tCredit = useTranslations('home.credit');
  const [creditCents, setCreditCents] = useState<number | null>(null);
  const [spend, setSpend] = useState<'idle' | 'busy' | 'notEnough' | 'error'>('idle');
  const [card, setCard] = useState<'idle' | 'busy' | 'error'>('idle');
  const [cardForm, setCardForm] = useState(false);
  // "Pay by Interac e-Transfer" opens to the copy rows (docs/plans/payment-order.md).
  const [etransferOpen, setEtransferOpen] = useState(false);
  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    sharedFetch(CREDIT_PATH)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { balanceCents?: number } | null) => {
        // A failed read shows no credit line — the balance card's job is what
        // is OWED, and that has its own error state above.
        if (!cancelled) setCreditCents(typeof d?.balanceCents === 'number' ? d.balanceCents : null);
      })
      .catch(() => {
        if (!cancelled) setCreditCents(null);
      });
    return () => {
      cancelled = true;
    };
  }, [name, refreshNonce]);
  async function payWithCredit() {
    setSpend('busy');
    try {
      const res = await fetch(`${BASE}/api/credit/spend`, { method: 'POST' });
      if (res.status === 409) {
        setSpend('notEnough');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setSpend('idle');
      setRefreshNonce((n) => n + 1);
    } catch {
      setSpend('error');
    }
  }
  const hasCredit = (creditCents ?? 0) > 0;
  // What "Pay with credit" would use, by the server's own walk: whole frozen
  // lines first, then a part of a session (docs/plans/partial-credit.md).
  // Short of everything frozen, the button says how much it will use.
  const creditUse = hasCredit && data ? creditWouldPay(data, creditCents ?? 0) : 0;
  const frozenCents = data
    ? data.sessions.filter((s) => s.settled).reduce((sum, s) => sum + Math.round(s.owedAmount * 100), 0) +
      (data.stringing ?? []).reduce((sum, j) => sum + Math.round(j.amount * 100), 0)
    : 0;
  // Stripe-hosted Checkout on the club's own account. Nothing is marked paid
  // here: the rows change when Stripe's signed webhook says the money arrived.
  //
  // In the store apps the page opens in the system browser sheet over the app
  // (SFSafariViewController / Custom Tabs), as sign-in does. Navigating the
  // WebView to Stripe handed it to Safari instead, and Stripe's return then
  // opened the website there, not the app. The sheet's /pay/done page sends
  // the person home through `bpm://pay/return`; NativeBridge closes the sheet
  // and dispatches `bpm:resume`, as closing the sheet by hand does.
  async function payByCard() {
    // With a card fee, the in-app form: only it can tell credit from debit
    // before the charge and show the fee first (docs/plans/card-surcharge.md).
    if (data?.cardFee) {
      setCardForm(true);
      return;
    }
    setCard('busy');
    const inSheet = isNative() && hasNativePlugin('Browser') !== false;
    try {
      const res = await fetch(`${BASE}/api/payments/card/checkout`, {
        method: 'POST',
        ...(inSheet ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ native: true }) } : {}),
      });
      const body = (await res.json().catch(() => null)) as { url?: string } | null;
      if (!res.ok || !body?.url) throw new Error(String(res.status));
      if (!inSheet) {
        window.location.assign(body.url);
        return;
      }
      // Back from the sheet: re-read what is owed now, and again a moment
      // later, because the webhook that marks the lines paid can land a few
      // seconds after Stripe's page says done.
      const onBack = () => {
        announceBalanceChanged();
        window.setTimeout(announceBalanceChanged, 4000);
      };
      window.addEventListener('bpm:resume', onBack, { once: true });
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: body.url, presentationStyle: 'popover' });
      setCard('idle');
    } catch {
      setCard('error');
    }
  }
  async function sayPaid() {
    setSent('busy');
    try {
      const res = await fetch(`${BASE}/api/payments/self-report`, { method: 'POST' });
      setSent(res.ok ? 'done' : 'error');
    } catch {
      setSent('error');
    }
  }

  useEffect(() => {
    // name is always the signed-in identity (non-empty) when this renders.
    if (!name) return;
    let cancelled = false;
    sharedFetch(unpaidPath(name))
      .then(async (r) => {
        if (r.status === 403) return { forbidden: true as const };
        if (!r.ok) throw new Error(`unpaid fetch ${r.status}`);
        return { forbidden: false as const, data: (await r.json()) as UnpaidData };
      })
      .then((res) => {
        if (cancelled) return;
        if (res.forbidden) {
          setData(null);
          setForbidden(true);
          setLoadError(false);
        } else {
          setData(res.data);
          setForbidden(false);
          setLoadError(false);
          // The icon's badge and the long-press menu read this same answer —
          // only a read that SUCCEEDED, never an error (unknown is not zero).
          void syncAppBadge(owedBadgeCount(res.data));
          noteOwedForShortcuts(res.data.totalOwed);
        }
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('unpaid fetch failed:', err);
        setData(null);
        setForbidden(false);
        setLoaded(true);
        setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [name, refreshNonce]);

  /* Re-read when something else in the app has changed what is owed — today
     that is a player accepting a stringing price. Without it, accepting $34
     leaves this card showing $30 until a manual refresh, and the two halves of
     the same screen disagree about the same racket. */
  useEffect(() => {
    const onChanged = () => setRefreshNonce((n) => n + 1);
    window.addEventListener(BALANCE_EVENT, onChanged);
    return () => window.removeEventListener(BALANCE_EVENT, onChanged);
  }, []);

  const owesNothing = !loadError && !forbidden && (!data || data.totalOwed <= 0);

  // On Home a RevealSlot holds this card's place with a skeleton and reveals
  // it in order (loading cascade). Profile has no slot; this is a no-op there.
  useRevealReady(loaded || loadError || forbidden);

  // Profile: render nothing while loading or when nothing is owed (no clutter).
  if (!isHome && owesNothing) return null;
  // Home: avoid a "paid up" flash before the first response lands.
  if (isHome && !loaded && !loadError && !forbidden) return null;

  const showPaidUp = isHome && owesNothing;
  /* Collapsed by default when there is nothing owed. A card whose entire content
     is "you're all paid up" does not need a card's worth of Home every week; a
     card that says you owe money does. Errors stay OPEN whatever the balance —
     a collapsed error is a hidden error, the same failure as a lying empty state.

     `openOverride` is null until the user touches it, so the default keeps
     tracking the data: pay the balance off and the card closes itself. */
  const collapsible = isHome && !forbidden && !loadError;
  const open = openOverride ?? !owesNothing;
  const title = isHome ? tBal('title') : t('title');
  const titleColor = showPaidUp ? 'var(--accent)' : 'var(--sev-warn)';
  const lineItems = data?.sessions ?? [];
  const stringingItems = data?.stringing ?? [];
  /* Group headings appear only when there is something to tell apart. A player
     who has only ever owed for sessions keeps the plain list they already know;
     adding "Badminton" above a single group would be chrome that explains
     nothing. */
  const grouped = lineItems.length > 0 && stringingItems.length > 0;

  /* Routed through <CardHeader compact> rather than hand-rolled, so this and
     the stringing card beside it cannot drift again — they had already reached
     three different icon sizes, weights and colours between them while both
     claiming to "introduce themselves the same way".

     Sentence case and neutral, not an uppercase accent label: on Home the
     accent is reserved for the primary button, the one link and the active
     tab, and a label that never changes was spending it. */
  const header = (
    <CardHeader
      compact
      icon="receipt_long"
      title={title}
      /* `undefined`, not an empty span, when there is nothing to trail with:
         CardHeader treats any node as trailing content and switches to a
         space-between row for it, so an empty one would silently change the
         layout of the non-collapsible (Profile) variant. */
      badge={
        collapsible ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            {/* The figure only while COLLAPSED. Expanded, the Total row two
                lines below says the same number — and a card that states its
                total twice reads like it is not sure. Collapsed it is the only
                reason to open the card, so it stays. */}
            {!open && (
              <span
                className="fs-md motion-fade"
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontWeight: 600,
                  color: showPaidUp ? 'var(--text-secondary)' : titleColor,
                }}
              >
                {fmtMoney(data?.totalOwed ?? 0)}
              </span>
            )}
            {/* One glyph that turns, not two that swap. */}
            <span
              className="material-icons icon-sm motion-chevron"
              data-open={open ? 'true' : 'false'}
              aria-hidden="true"
              style={{ color: 'var(--text-muted)' }}
            >
              expand_more
            </span>
          </span>
        ) : undefined
      }
    />
  );

  /* What you owe, first (the canvas, Balance option A, 2026-11-17; Grant:
     "This card should display: outstanding balance priority"). The total in
     the data face, amber while anything is owed; credit is a chip beside it,
     a fact about the account rather than an empty state. Home only. */
  const owedNow = data?.totalOwed ?? 0;
  const amountBlock = (
    <div className="balance-amount" data-testid="balance-amount">
      <span style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-05)' }}>
        <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>{tBal('youOwe')}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          <span className="balance-amount-figure" style={{ color: owedNow > 0 ? 'var(--sev-warn)' : 'var(--text-primary)' }}>
            {fmtMoney(owedNow)}
          </span>
          {owedNow <= 0 && (
            <span className="material-icons icon-md" role="img" aria-label={tBal('paidUp')} style={{ color: 'var(--accent)' }}>check_circle</span>
          )}
        </span>
      </span>
      {hasCredit && (
        <span className="credit-chip" data-testid="credit-chip">
          <span className="material-icons icon-sm" aria-hidden="true">savings</span>
          {tBal('creditChip', { amount: fmtMoney((creditCents ?? 0) / 100) })}
        </span>
      )}
    </div>
  );

  // Closed means absent (Collapse unmounts it), so nothing inside is
  // mounted while the card is shut.
  const body = (
    <>

    {/* Signed out is not a failure, so it is not red: nothing went wrong, this
        device just is not allowed to ask. Muted copy and a ghost button to
        where you sign in. A real load failure keeps the red — and gets a
        button, because "refresh to retry" was an instruction with no
        control attached. */}
    {forbidden ? (
      <EmptyState
        action={onSignIn ? (
          <button type="button" className="cc-btn cc-btn-ghost" onClick={onSignIn}>
            {tBal('signIn')}
          </button>
        ) : undefined}
      >
        {onSignIn ? tBal('signedOut') : t('signInAgain')}
      </EmptyState>
    ) : loadError ? (
      <ErrorState
        message={t('loadError')}
        action={
          <button type="button" className="cc-btn cc-btn-ghost" onClick={() => setRefreshNonce((n) => n + 1)}>
            {tBal('retry')}
          </button>
        }
      />
    ) : showPaidUp ? (
      amountBlock
    ) : (
      data && (
        <>
          {isHome && amountBlock}
          {/* Sessions — one line per unpaid week, no dividers between rows. */}
          {lineItems.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {grouped && (
                <p className="fs-2xs" style={{ margin: '0', color: 'var(--text-muted)' }}>
                  {tBal('groupSessions')}
                </p>
              )}
              {lineItems.map((s) => (
                <div key={s.playerId ?? s.sessionId} className="flex flex-col gap-1">
                <div
                  style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-3)' }}
                >
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)' }}>
                    {format.dateTime(new Date(s.date), DAY_SHORT)}
                    {s.guestName ? ` · ${tBal('guestLine', { name: s.guestName })}` : ''}
                    {s.paidAmount && s.billedAmount ? ` · ${tBal('paidOf', { paid: fmtMoney(s.paidAmount), billed: fmtMoney(s.billedAmount) })}` : ''}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-md, 14px)', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                    {fmtMoney(s.owedAmount)}
                  </span>
                </div>
                {data.billNote?.sessionId === s.sessionId && !s.guestName && <BillNoteLine note={data.billNote} />}
                </div>
              ))}
            </div>
          )}

          {/* Stringing — a racket that is finished and priced. Never a job
              still on the bench, and never a band: you cannot pay a range,
              so a line here is always an exact figure. See
              lib/stringingBilling.ts. */}
          {stringingItems.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {grouped && (
                <p className="fs-2xs" style={{ margin: '0', color: 'var(--text-muted)' }}>
                  {tBal('groupStringing')}
                </p>
              )}
              {stringingItems.map((j) => (
                <div
                  key={j.jobId}
                  style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-3)' }}
                >
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-muted)', minWidth: 0 }}>
                    {j.racketLabel}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-md, 14px)', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                    {fmtMoney(j.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Total — single hairline rule above, invoice-style. Not on Home,
              where the amount above the lines is the total. */}
          {!isHome && (
          <div
            style={{
              borderTop: '1px solid var(--inner-card-border)',
              paddingTop: 'var(--space-4)',
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: 'var(--space-3)',
            }}
          >
            <span style={{ fontSize: 'var(--fs-md, 14px)', fontWeight: 600, color: 'var(--text-primary)' }}>
              {(isHome ? tBal : t)('total')}
            </span>
            <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 'var(--fs-md, 14px)', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
              {fmtMoney(data.totalOwed)}
            </span>
          </div>
          )}

          {hasCredit && data.totalOwed > 0 && creditUse > 0 && (
            <div className="flex flex-col gap-2">
              {/* On Home the chip above already says how much credit there is. */}
              {!isHome && (
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>{tCredit('label')}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-md, 14px)', color: 'var(--text-primary)' }}>
                    {fmtMoney((creditCents ?? 0) / 100)}
                  </span>
                </div>
              )}
              <button type="button" className={isHome ? 'balance-action balance-action--accent' : 'btn-ghost'} disabled={!online || spend === 'busy'} onClick={() => void payWithCredit()}>
                {creditUse < frozenCents ? tCredit('use', { amount: fmtMoney(creditUse / 100) }) : tCredit('pay')}
              </button>
              {spend === 'notEnough' && (
                <p className="fs-sm" role="status" style={{ margin: '0', color: 'var(--text-muted)' }}>{tCredit('notEnough')}</p>
              )}
              {spend === 'error' && <p className="field-error" role="alert">{tCredit('error')}</p>}
            </div>
          )}
          {/* The ways to pay, in Grant's order (docs/plans/payment-order.md):
              credit above, then e-transfer, which costs the club nothing,
              then the card. E-transfer is one button that opens to the
              copy rows and "I've sent it", so the rows no longer fill the
              card above the other ways. */}
          {(() => {
            // The server's answer first; the build-time env only for a
            // response from before `payTo` existed.
            const email = data.payTo?.email ?? (data.payTo === undefined ? process.env.NEXT_PUBLIC_ETRANSFER_EMAIL || null : null);
            const sentIt = (
              sent === 'done' ? (
                <p className="fs-sm motion-fade" role="status" style={{ margin: '0', color: 'var(--text-secondary)' }}>
                  {tPay('sentItDone')}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <button type="button" className="btn-ghost" disabled={!online || sent === 'busy'} onClick={() => void sayPaid()}>
                    {tPay('sentIt')}
                  </button>
                  {sent === 'error' && <p className="field-error" role="alert">{tPay('sentItError')}</p>}
                </div>
              )
            );
            if (data.totalOwed <= 0) return null;
            // No address set: there is nothing to copy, but a member who paid
            // by the receipt in the group chat can still say so.
            if (!email) return sentIt || null;
            return (
              <div className="flex flex-col">
                <button
                  type="button"
                  className="btn-ghost pay-method-btn"
                  aria-expanded={etransferOpen}
                  onClick={() => setEtransferOpen((v) => !v)}
                  data-testid="etransfer-toggle"
                >
                  <span>{tPay('etransfer')}</span>
                  <span className="material-icons icon-md motion-chevron" aria-hidden="true">expand_more</span>
                </button>
                <Collapse open={etransferOpen} spaceAbove="var(--space-3)">
                  <div className="flex flex-col gap-3">
                    <EtransferCopy email={email} name={data.payTo?.name} memo={data.memo} />
                    {sentIt}
                  </div>
                </Collapse>
              </div>
            );
          })()}
          {data.cardPay === true && data.totalOwed > 0 && (() => {
            const feePct = data.cardFee ? `${(data.cardFee.bps / 100).toFixed(data.cardFee.bps % 10 === 0 ? 1 : 2)}%` : null;
            return (
            <div className="flex flex-col gap-2">
              <button type="button" className="btn-ghost pay-method-btn" disabled={!online || card === 'busy'} onClick={() => void payByCard()}>
                <span>{card === 'busy' ? tPay('cardBusy') : tPay('card')}</span>
                {/* Decorative: the button's name stays "Pay by card". 780×500 marks at 18px tall. */}
                <span className="card-marks" aria-hidden="true">
                  {CARD_MARKS.map((m) => (
                    // eslint-disable-next-line @next/next/no-img-element -- an 18px same-origin SVG; next/image adds nothing.
                    <img key={m} src={`${BASE}/brand/cards/${m}.svg`} alt="" width={28} height={18} decoding="async" />
                  ))}
                </span>
                {/* While the club charges a card fee, the button itself says so
                    (Grant, 2026-11-21: "Say that there is a % fee whenever the
                    toggle turns on"); the line below says which cards. */}
                {feePct && (
                  <span className="pay-card-fee" data-testid="card-fee-tag">{tPay('cardFeeTag', { pct: feePct })}</span>
                )}
              </button>
              {feePct && (
                <p className="fs-sm" style={{ margin: '0', color: 'var(--text-muted)' }} data-testid="card-fee-note">
                  {tPay('cardFeeNote', { pct: feePct })}
                </p>
              )}
              {card === 'error' && <p className="field-error" role="alert">{tPay('cardError')}</p>}
              {data.cardFee && <CardPaySheet open={cardForm} onClose={() => setCardForm(false)} />}
            </div>
            );
          })()}
        </>
      )
    )}
    {/* The card's two ways on: the detailed view, and adding a credit code
        beside the credit it adds to. Filled secondary buttons with a glyph
        (Grant, 2026-11-17: "a more well thought link button design"), quieter
        than any way to pay. Absent while the card cannot say what is owed. */}
    {!forbidden && !loadError && (onDetails || onRedeem) && (
      <div className="balance-actions">
        {onDetails && (
          <button type="button" className="balance-action" onClick={onDetails}>
            <span className="material-icons icon-md" aria-hidden="true">receipt_long</span>
            {tBal('details')}
          </button>
        )}
        {onRedeem && (
          <button type="button" className="balance-action" onClick={onRedeem}>
            <span className="material-icons icon-md" aria-hidden="true">redeem</span>
            {tBal('redeem')}
          </button>
        )}
      </div>
    )}
    </>
  );

  return (
    <div
      // Profile renders nothing until the balance lands, so the card fades in
      // there. On Home the RevealSlot around it does the fade, in order.
      className={`glass-card ${isHome ? "p-4" : "motion-fade p-5"}`}
      // Collapsible: the gap lives INSIDE the collapse (as its top padding),
      // so a closing body does not leave a gap behind that snaps on unmount.
      style={{ display: 'flex', flexDirection: 'column', gap: collapsible ? undefined : 'var(--space-4)' }}
    >
      {collapsible ? (
        <button
          type="button"
          onClick={() => setOpenOverride(!open)}
          aria-expanded={open}
          className="tap-44"
          /* `block`, matching StringingCard: CardHeader owns the
             space-between row now, so a flex button around it would be a
             second layout fighting the first. */
          style={{
            display: 'block',
            width: '100%',
            padding: '0',
            margin: '0',
            background: 'none',
            border: 'none',
            font: 'inherit',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          {header}
        </button>
      ) : (
        header
      )}

      {collapsible ? (
        <Collapse open={open} spaceAbove="var(--space-4)">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            {body}
          </div>
        </Collapse>
      ) : (
        body
      )}
    </div>
  );
}
