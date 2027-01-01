'use client';

import { useCallback, useEffect, useState } from 'react';
import CardHeader from '@/components/primitives/CardHeader';
import AIBadge from '@/components/primitives/AIBadge';
import ListRow from '@/components/primitives/ListRow';
import StateCard, { StateLink } from '@/components/primitives/StateCard';
import { BottomSheet, BottomSheetHeader, BottomSheetBody, BottomSheetFooter } from '@/components/BottomSheet';
import { CLUB_TIME_ZONE } from '@/lib/fmt';
import { useOnline } from '@/lib/useOnline';
import type { EtransferPayment, PaymentAllocation } from '@/lib/types';
import { useRevealReady } from '@/components/primitives/Reveal';
import CardSkeleton from '@/components/primitives/CardSkeleton';
import { reconcileFailureFrom, reconcileFailureMessage } from '@/lib/reconcileFailure';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

interface Inbox {
  configured: boolean;
  keyCreatedAt: string | null;
  lastReceivedAt: string | null;
  review: EtransferPayment[];
  recent: EtransferPayment[];
  last28Days: { received: number; autoMatched: number; adminMatched: number; ignored: number; waiting: number };
  hold: { threshold: number; suggested: number; names: string[] };
  reminders: { on: boolean; lastRunAt: string | null; wouldRemind: string[] };
  /** The daily ledger check; `null` with the mirror off. */
  reconcile: { lastAt: string | null; mismatches: number; truncated: boolean } | null;
}

/**
 * The configured card with nothing waiting (status line, reminders, the
 * unpaid hold, the ledger check), read off production at 430px (2026-10-21);
 * the not-yet-set-up card measures 190 on the mock store.
 */
const INBOX_SKELETON_HEIGHT = 525;

/** No email for this long while set up reads as "the script may have stopped". */
const STALE_MS = 14 * 24 * 60 * 60 * 1000;

const REASON: Record<string, string> = {
  unauthenticated: "Gmail couldn't confirm Interac sent this",
  unknown_sender: "We don't know this name yet",
  ambiguous_sender: 'More than one person has this name',
  nothing_owed: "They don't owe anything right now",
  amount_mismatch: "The amount doesn't match what they owe",
  name_only: 'The bank name matches a name on the list. Check it once, and remember it',
  unrecognized_email: "We couldn't read this email",
  changed_while_matching: 'Something changed while matching',
  // Stripe outcomes the webhook could not act on (lib/cardPay.ts `fileCardReview`).
  card_amount_mismatch: 'Card charge doesn’t match the lines it was for — check it in Stripe',
  card_account_mismatch: 'Card payment came from a Stripe account that isn’t this club’s',
  card_unapplied_not_refunded: 'Card money with nothing left to pay, and no refund could be made — refund it in Stripe',
  card_refund_no_line: 'A refund in Stripe matches no single payment — un-tick the right lines by hand',
  card_dispute: 'Card payment disputed by the bank — the lines are owed again; respond in Stripe before its deadline',
  card_dispute_no_line: 'Card payment disputed for an amount matching no single line — un-tick the right lines by hand; respond in Stripe',
  // A credit payment an organiser un-ticked (lib/creditReview.ts).
  credit_untick: 'Paid with store credit, then un-ticked — return the credit?',
};

/** The list title: a card row names its payer under "Card ·", so Stripe money never reads as an email. */
const rowTitle = (p: EtransferPayment) =>
  p.source === 'card' ? `Card · ${p.senderName ?? 'Unknown payer'}` : p.source === 'credit' ? `Credit · ${p.senderName ?? 'Unknown member'}` : p.senderName ?? 'Unreadable email';

const money = (cents: number | null) => (cents === null ? '$—' : `$${(cents / 100).toFixed(2)}`);

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} days ago`;
}

/**
 * The e-transfer inbox (docs/plans/payments.md). Set up → a one-line status plus anything waiting for a person; not set
 * up → the invitation to set it up. A failed load is an explicit error: "0
 * waiting" is exactly the answer that would let a payment sit unseen.
 */
export default function PaymentsInboxCard({
  refreshKey = 0,
  onChanged,
  standalone = false,
}: {
  refreshKey?: number;
  onChanged?: () => void;
  /** On its own page (Admin → Money → E-transfers, 2026-10-21) it holds its place while loading. */
  standalone?: boolean;
}) {
  const [data, setData] = useState<Inbox | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [assigning, setAssigning] = useState<EtransferPayment | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch(`${BASE}/api/admin/payments`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`inbox ${res.status}`);
      setData((await res.json()) as Inbox);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // The console's RevealSlot holds this place until the inbox has answered.
  useRevealReady(data !== null || loadError);

  const title = 'E-transfers';

  if (loadError) {
    return (
      <StateCard
        tone="danger"
        icon="receipt_long"
        title={title}
        message={<>Couldn&apos;t load the e-transfer inbox. <StateLink onClick={() => void load()}>Try again</StateLink></>}
      />
    );
  }
  if (!data) return standalone ? <CardSkeleton height={INBOX_SKELETON_HEIGHT} /> : null;

  const done = () => {
    void load();
    onChanged?.();
  };

  // Not set up for e-transfers, and nothing from Stripe waiting either: the
  // invitation. A club taking cards without the Gmail script still gets its
  // card rows below — a review row must never hide behind a setup card.
  if (!data.configured && data.review.length === 0) {
    return (
      <section className="glass-card p-5 flex flex-col gap-3" aria-label={title}>
        <CardHeader icon="receipt_long" title="Auto-detect e-transfers" subtitle="Stop ticking people off one by one." />
        <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
          A small script in your Gmail sends each Interac notification here. Payments that clearly match what
          someone owes are marked paid on their own; anything unclear waits for you below.
        </p>
        <button type="button" className="cc-btn cc-btn-primary" onClick={() => setSetupOpen(true)}>
          Set up
        </button>
        <SetupSheet open={setupOpen} onClose={() => setSetupOpen(false)} onDone={done} />
      </section>
    );
  }

  const stale = data.configured && (!data.lastReceivedAt
    ? Date.now() - Date.parse(data.keyCreatedAt ?? '') > STALE_MS
    : Date.now() - Date.parse(data.lastReceivedAt) > STALE_MS);
  const w = data.last28Days;

  return (
    <section className="glass-card p-5 flex flex-col gap-3" aria-label={title}>
      <CardHeader
        icon="receipt_long"
        title={title}
        subtitle={
          data.configured
            ? `Last email ${ago(data.lastReceivedAt)}${w.received > 0 ? ` · ${w.autoMatched} of ${w.received} matched on their own (28 days)` : ''}`
            : 'Card payments that need a look. E-transfers aren’t set up yet.'
        }
        action={
          <button type="button" className="cc-btn cc-btn-ghost" onClick={() => setSetupOpen(true)}>
            Setup
          </button>
        }
      />
      {stale && (
        <p className="fs-sm" role="status" style={{ margin: 0, color: 'var(--sev-warn)' }}>
          No e-transfer email in two weeks. If people have been paying, the Gmail script may have stopped — open
          Setup to check it.
        </p>
      )}
      {data.review.length === 0 ? (
        <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
          Nothing waiting. New e-transfers are matched as they arrive.
        </p>
      ) : (
        <>
          <p className="section-label-muted" style={{ margin: 0 }}>
            Needs a look · {data.review.length}
          </p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="flex flex-col gap-2">
            {data.review.map((p) => (
              <li key={p.id}>
                <ListRow
                  onClick={() => setAssigning(p)}
                  title={
                    <span className="fs-md" style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                      {rowTitle(p)}
                    </span>
                  }
                  subtitle={
                    <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>
                      {/* Unverified is said in the LIST, not only in the sheet:
                          the reason shown may be a different one (an unknown
                          name), and a forged email must never look ordinary. */}
                      {!p.authenticated && <span style={{ color: 'var(--sev-warn)' }}>Unverified · </span>}
                      {REASON[p.reason ?? ''] ?? 'Waiting for you'} · {ago(p.receivedAt)}
                    </span>
                  }
                  trailing={
                    <span className="fs-md" style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                      {money(p.amountCents)}
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        </>
      )}
      <ReminderRow reminders={data.reminders} onDone={done} />
      <HoldRow hold={data.hold} onDone={done} />
      {data.reconcile && <ReconcileRow reconcile={data.reconcile} onDone={done} />}
      <SetupSheet open={setupOpen} onClose={() => setSetupOpen(false)} onDone={done} configured />
      {assigning && <AssignSheet payment={assigning} onClose={() => setAssigning(null)} onDone={done} />}
    </section>
  );
}

// ── Reminders ──────────────────────────────────────────────────────────────

/** The app runs it daily (the hourly tick, from 10 a.m.); two missed days means the tick has stopped. */
const REMINDER_STALE_MS = 2.5 * 24 * 60 * 60 * 1000;

function ReminderRow({ reminders, onDone }: { reminders: Inbox['reminders']; onDone: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { on, lastRunAt, wouldRemind } = reminders;
  const stale = on && (!lastRunAt || Date.now() - Date.parse(lastRunAt) > REMINDER_STALE_MS);

  async function set(remindersOn: boolean) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/payments/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remindersOn }),
      });
      if (!res.ok) throw new Error(String(res.status));
      onDone();
    } catch {
      setError("Couldn't save — try again.");
    } finally {
      setBusy(false);
    }
  }

  const who = wouldRemind.length === 0 ? 'nobody' : wouldRemind.join(', ');
  return (
    <div className="flex flex-col gap-2" style={{ paddingTop: 'var(--space-4)' }}>
      <p className="section-label-muted" style={{ margin: 0 }}>
        Reminders · {on ? 'on' : 'off'}
      </p>
      <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
        A push 3 and 7 days after a session is finalized, to anyone who hasn&apos;t paid or said they&apos;ve sent it. No
        amount on the lock screen. {on ? 'Due now' : 'If on, today it would nudge'}: {who}.
      </p>
      {stale && (
        <p className="fs-sm" role="status" style={{ margin: 0, color: 'var(--sev-warn)' }}>
          {lastRunAt ? 'No reminder run in over two days' : 'Reminders haven\u2019t run yet'}. They go out once a day from
          10&nbsp;a.m., so check back tomorrow; if this stays, the app&apos;s daily run has stopped.
        </p>
      )}
      <button type="button" className="cc-btn cc-btn-secondary" disabled={!online || busy} onClick={() => void set(!on)}>
        {on ? 'Turn off' : 'Turn on'}
      </button>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

// ── The ledger check ───────────────────────────────────────────────────────

/** Rides on the same daily call as reminders; two missed days reads the same way. */
const RECONCILE_STALE_MS = REMINDER_STALE_MS;

/**
 * Does the ledger still agree with what people see? (Phase 2 stage 2.) A
 * one-line status; amber when something doesn't match or nothing has checked
 * in days. The Ledger page gets the row-by-row list in stage 3 — here the
 * admin only needs to know whether to go and look.
 */
function ReconcileRow({ reconcile, onDone }: { reconcile: NonNullable<Inbox['reconcile']>; onDone: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { lastAt, mismatches, truncated } = reconcile;
  const stale = !lastAt || Date.now() - Date.parse(lastAt) > RECONCILE_STALE_MS;

  async function checkNow() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/ledger/reconcile`, { method: 'POST' });
      if (!res.ok) {
        setError(await reconcileFailureFrom(res));
        return;
      }
      onDone();
    } catch {
      // fetch threw: no answer at all (offline, a dropped connection).
      setError(reconcileFailureMessage(null, null));
    } finally {
      setBusy(false);
    }
  }

  const status = !lastAt
    ? 'not checked yet'
    : mismatches === 0
      ? `clean · ${ago(lastAt)}`
      : `${mismatches}${truncated ? '+' : ''} ${mismatches === 1 ? 'line doesn’t' : 'lines don’t'} match · ${ago(lastAt)}`;

  return (
    <div className="flex flex-col gap-2" style={{ paddingTop: 'var(--space-4)' }}>
      <p className="section-label-muted" style={{ margin: 0 }}>
        Ledger check · {status}
      </p>
      <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
        Once a day, every settled line is compared with the ledger behind the money page.
      </p>
      {mismatches > 0 && (
        <p className="fs-sm" role="status" style={{ margin: 0, color: 'var(--sev-warn)' }}>
          The ledger disagrees with what {mismatches === 1 ? 'someone sees' : 'people see'}. Re-run the ledger backfill to
          fill a gap; a line that should be paid or reversed needs the action redone.
        </p>
      )}
      {mismatches === 0 && stale && (
        <p className="fs-sm" role="status" style={{ margin: 0, color: 'var(--sev-warn)' }}>
          {lastAt ? 'No check in over two days' : 'Never checked'}. It runs once a day from 10&nbsp;a.m. — or check
          now.
        </p>
      )}
      <button type="button" className="cc-btn cc-btn-secondary" disabled={!online || busy} onClick={() => void checkNow()}>
        {busy ? 'Checking…' : 'Check now'}
      </button>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

// ── The soft hold ──────────────────────────────────────────────────────────

/**
 * Off by default, and the switch shows WHO it would hold before it is
 * pressed: a club whose payments were ticked by hand for months carries old
 * rows, and the admin should see "this would hold Lin and Viktor" — and clean
 * that up — before anyone is waitlisted for a debt they paid in cash.
 */
function HoldRow({ hold, onDone }: { hold: Inbox['hold']; onDone: () => void }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = hold.threshold > 0;
  const n = on ? hold.threshold : hold.suggested;

  async function set(holdAfterUnpaid: number) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/payments/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdAfterUnpaid }),
      });
      if (!res.ok) throw new Error(String(res.status));
      onDone();
    } catch {
      setError("Couldn't save — try again.");
    } finally {
      setBusy(false);
    }
  }

  const who = hold.names.length === 0 ? 'nobody' : hold.names.join(', ');
  return (
    <div className="flex flex-col gap-2" style={{ paddingTop: 'var(--space-4)' }}>
      <p className="section-label-muted" style={{ margin: 0 }}>
        Unpaid hold · {on ? 'on' : 'off'}
      </p>
      <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
        {on
          ? `Anyone owing for ${n}+ finalized sessions joins the waitlist until they pay. Held now: ${who}.`
          : `If on, anyone owing for ${n}+ finalized sessions joins the waitlist until they pay. Today that would be: ${who}.`}
      </p>
      <button type="button" className="cc-btn cc-btn-secondary" disabled={!online || busy} onClick={() => void set(on ? 0 : n)}>
        {on ? 'Turn off' : 'Turn on'}
      </button>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

// ── Setup ──────────────────────────────────────────────────────────────────

function SetupSheet({ open, onClose, onDone, configured = false }: { open: boolean; onClose: () => void; onDone: () => void; configured?: boolean }) {
  const online = useOnline();
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<'key' | 'script' | null>(null);
  const [busy, setBusy] = useState(false);

  async function mint() {
    if (configured && !window.confirm('A new key stops the old one working. Your Gmail script will need the new key. Continue?')) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/payments/key`, { method: 'POST' });
      if (!res.ok) throw new Error(String(res.status));
      setKey(((await res.json()) as { key: string }).key);
      onDone();
    } catch {
      setError("Couldn't create a key — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(what: 'key' | 'script') {
    setError('');
    try {
      const text =
        what === 'key' ? key ?? '' : await fetch(`${BASE}/payments/apps-script.gs`, { cache: 'no-store' }).then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.text();
        });
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setError("Couldn't copy — try again, or long-press to select.");
    }
  }

  const url = typeof window !== 'undefined' ? `${window.location.origin}${BASE}/api/payments/etransfer` : '';
  const step = { margin: 0, color: 'var(--text-secondary)' } as const;

  return (
    <BottomSheet open={open} onClose={onClose} ariaLabel="Set up e-transfer detection">
      <BottomSheetHeader onClose={onClose} closeLabel="Close">
        <h2 className="bpm-h3" style={{ margin: 0 }}>Auto-detect e-transfers</h2>
      </BottomSheetHeader>
      <BottomSheetBody>
        <div className="flex flex-col gap-4">
          <p className="fs-sm" style={step}>
            <strong>1.</strong> {configured ? 'Your key is set. Create a new one only if you need to reinstall or think it leaked.' : 'Create your group’s key. It is shown once.'}
          </p>
          {key && (
            <div className="flex flex-col gap-2">
              <code className="fs-sm" style={{ wordBreak: 'break-all', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{key}</code>
              <button type="button" className="cc-btn cc-btn-secondary" onClick={() => void copy('key')}>
                {copied === 'key' ? 'Copied' : 'Copy key'}
              </button>
            </div>
          )}
          <p className="fs-sm" style={step}>
            <strong>2.</strong> On a computer, open script.google.com signed in to the Gmail that gets your e-transfers.
            New project, then paste the script over the sample.
          </p>
          <button type="button" className="cc-btn cc-btn-secondary" onClick={() => void copy('script')}>
            {copied === 'script' ? 'Script copied' : 'Copy the script'}
          </button>
          <p className="fs-sm" style={step}>
            <strong>3.</strong> Project Settings → Script properties: add <code>BPM_KEY</code> (the key) and <code>BPM_URL</code>:
          </p>
          <code className="fs-sm" style={{ wordBreak: 'break-all', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{url}</code>
          <p className="fs-sm" style={step}>
            <strong>4.</strong> Pick <code>install</code> in the function menu and press Run, then allow access. It checks every 5 minutes from then on.
          </p>
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
      </BottomSheetBody>
      {/* Step 1's button, pinned until the key exists; then the key and its
          copy button stand in step 1's place and the sheet has no footer. */}
      {!key && (
        <BottomSheetFooter className="flex flex-col">
          <button type="button" className="cc-btn cc-btn-primary" disabled={!online || busy} onClick={() => void mint()}>
            {configured ? 'Create a new key' : 'Create key'}
          </button>
        </BottomSheetFooter>
      )}
    </BottomSheet>
  );
}

// ── Assign ─────────────────────────────────────────────────────────────────

interface OwedResponse {
  sessions: { sessionId: string; playerId: string; date: string; owedAmount: number }[];
  stringing: { jobId: string; jobNo: string; racketLabel: string; amount: number }[];
}

/** Who the assistant thinks an unknown sender is (app/api/admin/assist/payer). */
interface PayerGuess {
  name: string;
  why: string;
  amountFits: boolean;
  /** The lines the amount pays exactly, ticked when the guess is used. */
  refs: string[];
}

/** The app's inputs fill their row; a tick box sits beside its label. */
const CHECKBOX = { width: 'auto', flexShrink: 0 } as const;

const PAYER_WHY: Record<string, string> = {
  short_form: 'It looks like a short form of the bank’s name.',
  same_parts: 'It shares parts of the bank’s name.',
  spelling: 'It is close to the bank’s spelling.',
  other_script: 'It looks like the same name in another script.',
};

function AssignSheet({ payment, onClose, onDone }: { payment: EtransferPayment; onClose: () => void; onDone: () => void }) {
  const online = useOnline();
  // A card row is Stripe money (lib/cardPay.ts `fileCardReview`): no bank name
  // to remember, and a REFUND row is money out — it can only be dismissed.
  const isCard = payment.source === 'card';
  // A dispute (chargeback) is money out too: dismiss only.
  const isRefund = isCard && payment.card?.kind !== 'payment';
  const isDispute = isCard && payment.card?.kind === 'dispute';
  // A credit row (lib/creditReview.ts): return the credit, or keep it paid. Nothing else.
  const isCredit = payment.source === 'credit';
  const suggestions = payment.suggestions ?? [];
  const [roster, setRoster] = useState<string[]>([]);
  const [name, setName] = useState<string>(suggestions[0]?.name ?? '');
  const [owed, setOwed] = useState<OwedResponse | null>(null);
  const [owedError, setOwedError] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [remember, setRemember] = useState(true);
  const [guess, setGuess] = useState<PayerGuess | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${BASE}/api/members`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rows: { name: string }[]) => setRoster(rows.map((m) => m.name)))
      .catch(() => setRoster([]));
  }, []);

  // Only for a name nobody knows. An extra over the list below it, so no
  // answer and a failed one both show nothing.
  const unknown = payment.source === 'etransfer' && payment.reason === 'unknown_sender' && payment.authenticated;
  useEffect(() => {
    if (!unknown) return;
    let cancelled = false;
    fetch(`${BASE}/api/admin/assist/payer?paymentId=${encodeURIComponent(payment.id)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { suggestion?: PayerGuess | null } | null) => { if (!cancelled) setGuess(d?.suggestion ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [unknown, payment.id]);

  useEffect(() => {
    if (!name) return;
    setOwed(null);
    setOwedError(false);
    fetch(`${BASE}/api/players/unpaid?name=${encodeURIComponent(name)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d: OwedResponse) => {
        setOwed(d);
        const proposed = suggestions.find((s) => s.name === name)?.proposed ?? [];
        setPicked(new Set(guess?.name === name ? guess.refs : proposed.map((a: PaymentAllocation) => a.ref)));
      })
      .catch(() => setOwedError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- suggestions are fixed for this sheet, and the guess is set before its name is
  }, [name]);

  // A guessed person is not remembered unless the organiser ticks it, whether
  // picked from the card or the list: a remembered name pays by itself after.
  function choose(next: string) {
    setRemember(next !== guess?.name);
    setName(next);
  }

  const lines = owed
    ? [
        ...owed.sessions.map((s) => ({ ref: s.playerId, label: new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: CLUB_TIME_ZONE }), cents: Math.round(s.owedAmount * 100) })),
        ...owed.stringing.map((j) => ({ ref: j.jobId, label: `Stringing ${j.jobNo}`, cents: Math.round(j.amount * 100) })),
      ]
    : [];
  const pickedCents = lines.filter((l) => picked.has(l.ref)).reduce((s, l) => s + l.cents, 0);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/payments/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId: payment.id, ...body }),
      });
      if (!res.ok) {
        const code = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        throw new Error(code === 'not_owed' ? "Those lines aren't owed any more — refresh." : code === 'row_changed' ? 'That payment changed meanwhile — refresh.' : 'Couldn’t save — try again.');
      }
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save — try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open onClose={onClose} ariaLabel={isCard ? 'Look at this card payment' : 'Match this e-transfer'}>
      <BottomSheetHeader onClose={onClose} closeLabel="Close">
        <h2 className="bpm-h3" style={{ margin: 0 }}>{`${rowTitle(payment)} · ${money(payment.amountCents)}`}</h2>
      </BottomSheetHeader>
      <BottomSheetBody>
        <div className="flex flex-col gap-4">
          <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
            {REASON[payment.reason ?? ''] ?? 'Waiting for you'}
            {payment.memo ? ` · “${payment.memo}”` : ''}
          </p>
          {isCredit && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {payment.senderName ?? 'This member'} paid this line with store credit and an organiser un-ticked it. Return the credit to their balance and un-tick the line, or keep it paid as it is. Nothing changes until you choose.
            </p>
          )}
          {isCard && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {isDispute
                ? 'The member’s bank pulled this money back. Its lines are owed again (or un-tick them by hand if none matched). Respond to the dispute in Stripe before its deadline; if you win, the lines are marked paid again on their own. Dismiss this once you’ve looked.'
                : isRefund
                ? 'The money already went back to the card in Stripe. If it should un-pay someone, un-tick their payment on the Payments card, then dismiss this.'
                : `Stripe has this money (Checkout ${payment.card?.checkoutId ?? ''}). Check it there before marking anything paid; marking a line here records it as paid by card.`}
            </p>
          )}
          {!payment.authenticated && (
            <p className="fs-sm" role="status" style={{ margin: 0, color: 'var(--sev-warn)' }}>
              Check your bank shows this money before matching it — anyone can send an email that looks like Interac.
            </p>
          )}
          {guess && !name && (
            <div className="cc-mini-card flex items-start gap-3 motion-fade" style={{ padding: 'var(--space-3) var(--space-4)' }}>
              <AIBadge label="Suggested by AI">AI</AIBadge>
              <div className="flex-1 min-w-0">
                <p className="fs-md" style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>Could be {guess.name}</p>
                <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
                  {PAYER_WHY[guess.why] ?? ''} {guess.amountFits ? 'The amount fits what they owe.' : 'The amount doesn’t fit what they owe.'}
                </p>
                <button type="button" className="cc-btn cc-btn-secondary" style={{ marginTop: 'var(--space-2)', width: '100%' }} onClick={() => choose(guess.name)}>
                  Choose {guess.name}
                </button>
              </div>
            </div>
          )}
          {!isRefund && !isCredit && (
          <label className="flex flex-col gap-1">
            <span className="section-label-muted">Who paid</span>
            <select className="fs-md" value={name} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose…</option>
              {suggestions.map((s) => (
                <option key={`s-${s.name}`} value={s.name}>{s.name} (suggested)</option>
              ))}
              {roster.filter((r) => !suggestions.some((s) => s.name === r)).map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          )}
          {!isCredit && owedError && <p className="field-error" role="alert">Couldn&apos;t load what they owe.</p>}
          {!isCredit && name && owed && lines.length === 0 && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>{name} doesn&apos;t owe anything right now.</p>
          )}
          {!isCredit && lines.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="flex flex-col gap-2">
              {lines.map((l) => (
                <li key={l.ref}>
                  <label className="flex items-center justify-between gap-3 fs-md" style={{ color: 'var(--text-primary)' }}>
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        style={CHECKBOX}
                        checked={picked.has(l.ref)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(l.ref);
                          else next.delete(l.ref);
                          setPicked(next);
                        }}
                      />
                      {l.label}
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)' }}>{money(l.cents)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {picked.size > 0 && payment.amountCents !== null && pickedCents !== payment.amountCents && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
              Selected {money(pickedCents)} of the {money(payment.amountCents)} received.
            </p>
          )}
          {!isCard && payment.senderName && name && (
            <label className="flex items-center gap-2 fs-sm" style={{ color: 'var(--text-secondary)' }}>
              <input type="checkbox" style={CHECKBOX} checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember “{payment.senderName}” as {name}
            </label>
          )}
        </div>
      </BottomSheetBody>
      <BottomSheetFooter className="flex flex-col gap-3">
        {error && <p className="field-error" role="alert">{error}</p>}
        {isCredit && (
          <button type="button" className="cc-btn cc-btn-primary" disabled={!online || busy} onClick={() => void send({ action: 'return_credit' })}>
            {`Return ${money(payment.amountCents)} credit and un-tick`}
          </button>
        )}
        {!isRefund && !isCredit && (
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            disabled={!online || busy || !name || picked.size === 0}
            onClick={() => void send({ action: 'assign', name, refs: [...picked], remember: !isCard && remember })}
          >
            {isCard ? 'Mark paid by card' : 'Mark paid'}
          </button>
        )}
        <button type="button" className="cc-btn cc-btn-ghost" disabled={!online || busy} onClick={() => void send({ action: 'ignore', ...(!isCard && name && remember && payment.senderName && payment.senderName.toLowerCase() !== name.toLowerCase() ? { name, remember: true } : {}) })}>
          {isCredit
            ? 'Keep it paid — dismiss'
            : isCard
            ? 'Looked at it in Stripe — dismiss'
            : name && remember && payment.senderName && payment.senderName.toLowerCase() !== name.toLowerCase()
              ? `Dismiss, and remember as ${name}`
              : 'Not a session payment — dismiss'}
        </button>
      </BottomSheetFooter>
    </BottomSheet>
  );
}
