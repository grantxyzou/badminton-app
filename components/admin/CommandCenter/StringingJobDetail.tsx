'use client';

import { useState, useEffect, type ReactNode } from 'react';
import type { JobHoles } from '@/components/stringing/useHoleLookup';
import { useTranslations } from 'next-intl';
import { showTopToast } from '@/lib/topToast';
import AdminBackHeader from '../AdminBackHeader';
import DatePicker from '@/components/DatePicker';
import CardHeader from '@/components/primitives/CardHeader';
import OfferedStringOptions from '@/components/stringing/OfferedStringOptions';
import Collapse from '@/components/primitives/Collapse';
import StatusBadge from '@/components/primitives/StatusBadge';
import MoneyInput from '@/components/primitives/MoneyInput';
import ErrorState from '@/components/primitives/ErrorState';
import StringingWalkUpSendCard from './StringingWalkUpSendCard';
import StringingInvoiceCard from '@/components/stringing/StringingInvoiceCard';
import { invoiceView } from '@/lib/stringingInvoiceView';
import { useOnline } from '@/lib/useOnline';
import { isFlagOn } from '@/lib/flags';
import { formatReadyBy } from '@/lib/stringingDue';
import { STRINGING_FLOW, PROPOSAL_REASON_MAX, formatPriceExact, playerStageFor, isWalkUpJob } from '@/lib/stringing';
import type { StringingStatus } from '@/lib/stringing';
import { noChargeOf } from '@/lib/stringingCharge';
import JobColourEditor from '@/components/stringing/JobColourEditor';
import type { StringingJob } from '@/lib/types';
import { STAGE_TRACK, stageLook } from '@/lib/stringingStatusTone';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

interface Props {
  job: StringingJob;
  /** Back to the bench. Absent on a foldable's right page, where the bench is
   *  still beside it and there is nothing to go back to: the name stands as
   *  a plain heading instead of the page's back bar. */
  onBack?: () => void;
  /** The header's crumb, from whichever screen opened the bench. */
  crumb?: string;
  onChanged: () => void;
  /** A racket label's grommet holes (`useHoleLookup`). */
  holesFor?: (racketLabel: string) => JobHoles;
  /** Open the Set-up screen's hole-count card on this racket. */
  onAddHoles?: (catalogId: string) => void;
}

/**
 * One job — screen 2b.
 *
 * The stepper is TAPPABLE IN BOTH DIRECTIONS, matching `canTransition`. A
 * racket gets handed back before it is paid for and rows get tapped by
 * mistake; refusing to go backwards would make the app wrong about the shelf
 * and offer no way to say so. The append-only history is what keeps that safe.
 *
 * The footnote showing what the PLAYER currently sees is not decoration. Every
 * price on this screen is exact, and the whole feature rests on the player
 * never seeing that figure — so the one screen where the exact number lives is
 * the right place to show, continuously, what the other side is reading.
 */
export default function StringingJobDetail({ job, onBack, onChanged, crumb, holesFor, onAddHoles }: Props) {
  const t = useTranslations('admin.stringing');
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [local, setLocal] = useState(job);

  async function patch(body: Record<string, unknown>) {
    if (busy || !online) return;
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`${BASE}/api/stringing/jobs/${local.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId: local.memberId, ...body }),
      });
      if (!res.ok) {
        const refusal = (await res.json().catch(() => ({}))) as { error?: string };
        // Paid with store credit: the un-tick goes through a review
        // (docs/plans/money-audit.md, gap 6). Ask, then file it.
        if (refusal.error === 'paid_with_credit' && body.review !== true && confirm(t('creditUntickConfirm'))) {
          setBusy(false);
          await patch({ ...body, review: true });
          return;
        }
        throw new Error(`patch ${res.status}`);
      }
      const data = await res.json();
      setLocal(data.job);
      if (res.status === 202) showTopToast({ tone: 'success', icon: 'check_circle', title: t('creditUntickSent') });
      onChanged();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  /* The proposal form. Draft state is separate from `local` so nothing on this
     screen changes until the player agrees — which is the whole feature. */
  const [proposePrice, setProposePrice] = useState(
    local.priceCents === null ? '' : (local.priceCents / 100).toFixed(2),
  );
  const [proposeString, setProposeString] = useState(local.stringLabel);
  const [proposeMains, setProposeMains] = useState(String(local.tensionMains));
  const [proposeCrosses, setProposeCrosses] = useState(String(local.tensionCrosses));
  /* Why, in the stringer's words — the player reads it first on "A change to
     confirm" (Grant, 2026-11-12: "Can we have some detail explaining why the
     change?"). Optional; blank sends none. */
  const [proposeReason, setProposeReason] = useState('');
  /* CLOSED ON EVERY MOUNT, including when a proposal is already pending.
     This screen's job is to tell you where a racket is; changing what you
     charge for it is a deliberate act, and a form standing open invites a
     stray tap on the one control that asks somebody to agree to a new price.
     Never seeded from props — "it was open last time" is not a reason. */
  /* Also closed by default. Tapping a step is a claim about the physical
     world ("I have the racket", "it is strung"), and five live targets under a
     thumb on first paint is how a racket gets marked picked-up by accident.
     The collapsed row still SAYS the status — only changing it is behind a tap. */
  const [statusOpen, setStatusOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [proposeBusy, setProposeBusy] = useState(false);
  /* `'job_paid'` is the one refusal with its own line: the server will not
     re-price a bill that has been paid (unpaid → re-price → paid is the way),
     and "try again" would send the admin round the same wall. */
  const [proposeError, setProposeError] = useState<null | 'failed' | 'job_paid'>(null);
  /* The force path: an ellipsis beside Send, then a confirm. Two taps, because
     it is the one control that moves somebody's bill without telling them. */
  const [forceOpen, setForceOpen] = useState(false);
  const [forceError, setForceError] = useState<null | 'failed' | 'job_paid'>(null);
  /* Who can be assigned. `null` = not loaded or unreachable; the picker then
     stays out of the way rather than rendering an empty select, the same
     null-vs-empty rule the offered-strings control follows. */
  const [stringers, setStringers] = useState<{ id: string; name: string }[] | null>(null);

  /** Put the form back to what the job actually says. */
  function resetDraft() {
    setProposePrice(local.priceCents === null ? '' : (local.priceCents / 100).toFixed(2));
    setProposeString(local.stringLabel);
    setProposeMains(String(local.tensionMains));
    setProposeCrosses(String(local.tensionCrosses));
    setProposeReason('');
    setProposeError(null);
  }

  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/stringing/stringers`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && Array.isArray(d.stringers)) setStringers(d.stringers);
      })
      .catch(() => {
        /* stays null — the picker simply does not appear */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const pending = local.pendingEdit ?? null;
  /* A WALK-UP (docs/plans/stringing-walk-ups.md) has no app: nothing is sent
     to them, a change applies at once (the route writes a `propose` straight
     onto the job) and they pay at pickup. */
  const walkUp = isWalkUpJob(local);
  /* The Progress card's colour is the RACKET's stage, not "waiting": the
     amber banner above already says a change is out, and the stepper is about
     where the racket physically is. */
  const statusLook = stageLook(local.status);
  const declined = !pending && typeof local.pendingEditDeclinedAt === 'string';

  const parsedCents = (() => {
    const raw = proposePrice.trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
  })();

  const differsFromJob =
    (parsedCents !== undefined && parsedCents !== local.priceCents) ||
    proposeString.trim() !== local.stringLabel ||
    Number(proposeMains) !== local.tensionMains ||
    Number(proposeCrosses) !== local.tensionCrosses;

  /**
   * Already asked, and asked for exactly this.
   *
   * Sending does not change the job's base fields — only `pendingEdit` — so a
   * comparison against the job alone stays dirty forever after a send, leaving
   * the button live. A second tap then builds an identical diff with a fresh
   * `proposedAt`, which the route reads as a NEW proposal and pushes again.
   * The player gets a duplicate notification for a question already open in
   * front of them. Every other push trigger in this app is de-duped
   * (`signupOpenNotifiedAt` is the precedent); this is the same rule.
   */
  const alreadyProposed =
    pending !== null &&
    (pending.priceCents ?? local.priceCents) === parsedCents &&
    (pending.stringLabel ?? local.stringLabel) === proposeString.trim() &&
    (pending.tensionMains ?? local.tensionMains) === Number(proposeMains) &&
    (pending.tensionCrosses ?? local.tensionCrosses) === Number(proposeCrosses) &&
    // A new "why" for the same change is worth sending: the player is asked
    // again with the better explanation.
    (pending.reason ?? '') === proposeReason.trim();

  const proposalDirty = differsFromJob && !alreadyProposed;

  /** A drafted price that differs from the committed one — drives the headline
   *  diff. Deliberately NOT `proposalDirty`: a string or tension edit changes
   *  the job without changing the number, and turning the price into a
   *  "$30 → $30" diff for those would be noise. */
  const priceDrafted = parsedCents !== undefined && parsedCents !== local.priceCents;

  /** The server's `error` code for a refused price write, or the status when
   *  the body carries none. `job_paid` is the one the screen names. */
  async function refusal(res: Response, what: string): Promise<string> {
    const code = await res.json().then((b: { error?: unknown }) => b?.error).catch(() => null);
    return typeof code === 'string' ? code : `${what} ${res.status}`;
  }

  async function sendProposal() {
    if (proposeBusy || !online || !proposalDirty || parsedCents === undefined) return;
    setProposeBusy(true);
    setProposeError(null);
    try {
      const res = await fetch(`${BASE}/api/stringing/jobs/${local.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: local.memberId,
          propose: {
            priceCents: parsedCents,
            stringLabel: proposeString.trim(),
            tensionMains: Number(proposeMains),
            tensionCrosses: Number(proposeCrosses),
            reason: proposeReason.trim(),
          },
        }),
      });
      if (!res.ok) throw new Error(await refusal(res, 'propose'));
      setLocal((await res.json()).job);
      onChanged();
    } catch (err) {
      setProposeError(err instanceof Error && err.message === 'job_paid' ? 'job_paid' : 'failed');
    } finally {
      setProposeBusy(false);
    }
  }

  /**
   * Change the price WITHOUT asking. The route has accepted `force` since the
   * propose branch shipped and nothing could reach it — so every correction of
   * a typo went out as a question to the player.
   *
   * Deliberately not a third way to edit: it sends the same drafted price the
   * form already holds, it just skips the asking.
   */
  async function forceChange() {
    if (proposeBusy || !online || parsedCents === undefined) return;
    setProposeBusy(true);
    setForceError(null);
    try {
      const res = await fetch(`${BASE}/api/stringing/jobs/${local.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: local.memberId,
          priceCents: parsedCents,
          force: true,
        }),
      });
      if (!res.ok) throw new Error(await refusal(res, 'force'));
      setLocal((await res.json()).job);
      setForceOpen(false);
      onChanged();
    } catch (err) {
      setForceError(err instanceof Error && err.message === 'job_paid' ? 'job_paid' : 'failed');
    } finally {
      setProposeBusy(false);
    }
  }

  // The holes row follows the racket as it stands on screen (a proposed change
  // is not the racket on the bench yet), so it is looked up from `local`.
  const holes = holesFor?.(local.racketLabel);
  const holesCell: ReactNode = holes?.holes != null
    ? t('holes.holesValue', { count: holes.holes })
    : holes?.catalogId && onAddHoles
      ? (
        <button type="button" className="setup-link" onClick={() => onAddHoles(holes.catalogId as string)}>
          {t('spec.addHoles')}
        </button>
      )
      : null;
  const noCharge = noChargeOf(local);
  const [colourOpen, setColourOpen] = useState(false);
  const specRows: [string, ReactNode][] = [
    [t('spec.racket'), local.racketLabel],
    ...(holesCell !== null ? [[t('spec.holes'), holesCell] as [string, ReactNode]] : []),
    [t('spec.string'), local.stringLabel],
    /* The colour, said or corrected here (docs/plans/stringing-string-pickers.md):
       the bench had no field for it. The player's own string names none. */
    ...(local.ownString ? [] : [[t('colour'), (
      <span key="colour" style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 'var(--space-3)' }}>
        <span>{local.stringColor || t('colourNone')}</span>
        <button type="button" className="setup-link" aria-expanded={colourOpen} onClick={() => setColourOpen((o) => !o)}>
          {colourOpen ? t('colourDone') : t('colourChange')}
        </button>
      </span>
    )] as [string, ReactNode]]),
    /* Whose string went in: the shelf's count reads it
       (docs/plans/string-stock-audit-fixes.md). One tap corrects an older
       job, which carries no marker and counts as the club's. */
    [t('spec.stringFrom'), (
      <span key="stringFrom" style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 'var(--space-3)' }}>
        <span>{local.ownString ? t('spec.fromOwn') : t('spec.fromShelf')}</span>
        <button type="button" className="setup-link" disabled={busy || !online} onClick={() => patch({ ownString: !local.ownString })}>
          {local.ownString ? t('spec.markShelf') : t('spec.markOwn')}
        </button>
      </span>
    )],
    [t('spec.tension'), `${local.tensionMains} / ${local.tensionCrosses} lb`],
    [t('spec.method'), local.method],
  ];

  return (
    <div>
      {onBack && <AdminBackHeader onBack={onBack} title={local.memberName} crumb={crumb} />}
      <div className="flex flex-col gap-4 pb-6">
        {!onBack && <h2 className="bpm-h2" style={{ margin: 0 }}>{local.memberName}</h2>}
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          <p className="fs-sm" style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', margin: '0' }}>
            {/* Just the number now. The status has a card of its own directly
                below, and printing it twice on one screen made the smaller,
                greyer copy look like the authoritative one. */}
            {local.jobNo}
          </p>
          {walkUp && <StatusBadge variant="muted">{t('walkUp.badge')}</StatusBadge>}
        </div>
        {/* How to reach them: a walk-up hears nothing from the app, so this is
            the only way they learn the racket is ready. Admin screen only;
            no player response and no push carries it. */}
        {walkUp && local.walkUpContact && (
          <p className="fs-sm" style={{ color: 'var(--text-secondary)', margin: '0', overflowWrap: 'anywhere' }}>
            {t('walkUp.contactLabel')} · {local.walkUpContact}
          </p>
        )}

        {error && <ErrorState message={t('saveError')} />}

        {/* What the player has been asked, and has not answered. Sits above
            everything because it changes what every number below it means:
            the price card still shows the OLD figure, and that is correct. */}
        {pending && (
          <div
            className="glass-card p-5"
            style={{
              background: 'var(--pill-waitlist-bg)',
              borderColor: 'var(--banner-green-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-2)',
            }}
          >
            <div className="fs-md" style={{ fontWeight: 600 }}>
              {t('propose.waiting', { name: local.memberName })}
            </div>
            <div className="fs-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('propose.waitingHint')}
            </div>
            {/* The "why" they were sent, so the bench can see what was said. */}
            {pending.reason && (
              <div className="fs-sm" style={{ color: 'var(--text-secondary)', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                “{pending.reason}”
              </div>
            )}
          </div>
        )}
        {declined && (
          <div className="fs-sm" style={{ color: 'var(--text-secondary)', margin: 0 }}>
            {t('propose.declined', { name: local.memberName })}
          </div>
        )}

        {/* STATUS FIRST, AND ONE ROW UNTIL YOU ASK.
            Where the racket is, is the reason to open this screen — it used to
            be five stacked 44px rows at the BOTTOM, so the one fact you came
            for was the one you had to scroll for. Collapsed it reads
            "Progress … Ready"; expanded it is the same stepper as before.

            The rows stay 44px when open. That is the minimum comfortable tap
            target, so the space is won by not showing them until they are
            wanted, not by shrinking them below what a thumb can hit. */}
        <div className="glass-card p-5 space-y-3">
          {/* The whole header row is the target, not just the chevron. This is
              the control reached for most often on the screen, and `CardHeader`
              renders nothing interactive, so wrapping it is valid and costs no
              drift from the primitive. */}
          <button
            type="button"
            onClick={() => setStatusOpen((v) => !v)}
            aria-expanded={statusOpen}
            aria-label={t('statusTitle')}
            /* minHeight 44 because a CardHeader row is 26px, and a
               358x26 target is wide but not tall enough to hit reliably —
               the height is the dimension a thumb misses. */
            style={{
              width: '100%',
              textAlign: 'left',
              minHeight: 44,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
            <CardHeader
              icon="fact_check"
              title={t('statusTitle')}
              action={
                <span
                  style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
                >
                  {/* The stage's own hue and glyph (lib/stringingStatusTone.ts),
                      the same as the stringer's queue: amber while Received,
                      blue at Strung. It used to be accent green at every stage. */}
                  <span
                    className="fs-md"
                    data-testid="job-status-label"
                    data-stage={local.status}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)', fontWeight: 600, color: statusLook.tone }}
                  >
                    <span className="material-icons icon-sm" aria-hidden="true" style={{ color: statusLook.tone }}>
                      {statusLook.icon}
                    </span>
                    {t(`status.${local.status}`)}
                  </span>
                  <span
                    className="material-icons icon-sm motion-chevron"
                    data-open={statusOpen ? 'true' : 'false'}
                    aria-hidden="true"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    expand_more
                  </span>
                </span>
              }
            />
            </div>
          </button>
          <Collapse open={statusOpen} spaceAbove="var(--space-3)">
            {/* FIVE STEPS IN A ROW, joined by a line (Stringing canvas,
                2026-11-12; Grant: "colour should match the updated status
                colour"). Everything up to the current step — its line, its
                tick, its name — takes the CURRENT stage's colour, so the
                stepper says "Received" in the same amber as the stringer's
                pill. Each step is still a button and still a 44px-plus
                target (a column the width of a fifth of the card and 64 tall),
                still tappable in BOTH directions, as `canTransition` allows. */}
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              {STRINGING_FLOW.map((step: StringingStatus, idx: number) => {
                const current = STRINGING_FLOW.indexOf(local.status);
                const on = idx <= current;
                const last = idx === STRINGING_FLOW.length - 1;
                const lineIn = idx === 0 ? 'transparent' : on ? statusLook.tone : STAGE_TRACK;
                const lineOut = last ? 'transparent' : idx < current ? statusLook.tone : STAGE_TRACK;
                return (
                  <button
                    key={step}
                    type="button"
                    disabled={busy || !online}
                    onClick={() => patch({ status: step })}
                    className="flow-step"
                    aria-current={idx === current ? 'step' : undefined}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      minHeight: 64,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      padding: 'var(--space-1) 0',
                      background: 'transparent',
                      border: 'none',
                      color: on ? statusLook.tone : 'var(--text-secondary)',
                      ...(busy || !online ? { opacity: 0.5, pointerEvents: 'none' as const } : {}),
                    }}
                  >
                    <span aria-hidden="true" style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                      <span style={{ flex: 1, height: 'var(--space-05)', background: lineIn }} />
                      <span
                        className="material-icons"
                        style={{ flex: 'none', fontSize: 'var(--icon-lg)', color: on ? statusLook.tone : 'var(--text-muted)' }}
                      >
                        {on ? 'check_circle' : 'radio_button_unchecked'}
                      </span>
                      <span style={{ flex: 1, height: 'var(--space-05)', background: lineOut }} />
                    </span>
                    <span className="fs-sm" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {t(`status.${step}`)}
                    </span>
                    <span className="fs-xs" style={{ color: 'var(--text-muted)', minHeight: 'var(--space-5)' }}>
                      {idx === current ? t('now') : null}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="fs-sm" style={{ margin: 'var(--space-2) 0 0', color: 'var(--text-muted)' }}>
              {t('stepHint')}
            </p>
          </Collapse>
        </div>

        <div className="glass-card p-5 space-y-3">
          <CardHeader icon="sports_tennis" title={t('spec.title')} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            {specRows.map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-4)' }}>
                <span className="fs-md" style={{ color: 'var(--text-secondary)' }}>{k}</span>
                <span className="fs-md" style={{ fontWeight: 600, textAlign: 'right' }}>{v}</span>
              </div>
            ))}
          </div>
          {colourOpen && !local.ownString && (
            <JobColourEditor
              stringLabel={local.stringLabel}
              stringColor={local.stringColor}
              disabled={busy || !online}
              onChange={(stringColor) => void patch({ stringColor })}
            />
          )}
        </div>

        {/* A walk-up has no app (2026-11-12): what reaches them, and the
            receipt to hand over. Its own component; the contact is shown to
            the stringer only, never drawn on the receipt. */}
        {walkUp && <StringingWalkUpSendCard job={local} onJobChange={(j) => { setLocal(j); onChanged(); }} />}

        {/* THE INVOICE (docs/plans/stringing-invoice.md): once the racket is
            finished and priced, or once one has gone. An invoice-billed job
            owes nothing until it is sent. */}
        {(isFlagOn('NEXT_PUBLIC_FLAG_STRINGING_INVOICE') || local.billOn === 'invoice') &&
          (local.invoice || invoiceView(local).canSend) && (
            <StringingInvoiceCard
              job={local}
              view={invoiceView(local)}
              receiptJob={local}
              onSent={(sent) => {
                setLocal(sent.job as StringingJob);
                onChanged();
              }}
            />
          )}

        {/* ONE CARD: the price, and the way to change it.
            These were two — a green "Your price" card and a plain "Change this
            job" form directly under it — which meant the number you were
            editing and the number you were looking at sat in different
            containers, styled as if they were different subjects. They are the
            same subject. The green treatment stays because this is still the
            card about money; the form is what you do to it.

            When a change is drafted the headline becomes the diff, in the same
            from → to shape the player is shown in `ConfirmChangePage`. The
            admin sees the exact thing they are about to ask for. */}
        <div
          className="glass-card p-5 space-y-3"
          style={{ background: 'var(--banner-green-bg)', borderColor: 'var(--banner-green-border)' }}
        >
          {/* PAID IS SHOWN HERE, not only on the button.
              "Mark paid" used to be a toggle whose label was the ONLY thing
              that changed when you pressed it — tap it and the sole feedback
              is the button now reading "Mark unpaid", which is genuinely
              ambiguous: it could mean "this is paid now" or "the button reset
              and is asking again". Measured on the running app, nothing else
              on the screen moved at all. Working-but-silent is
              indistinguishable from broken, and it got reported as broken.

              The badge belongs on the price card because paid-ness is a fact
              about the money, not about the racket. */}
          <CardHeader
            icon="request_quote"
            title={t('quoted')}
            badge={local.paidAt ? <StatusBadge>{t('paidBadge')}</StatusBadge> : undefined}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              flexWrap: 'wrap',
              gap: 'var(--space-3)',
            }}
          >
            <span
              className="fs-stat-lg"
              style={{
                fontWeight: 700,
                fontFamily: 'var(--font-mono)',
                // Demoted to the "from" half once there is a "to".
                color: priceDrafted ? 'var(--text-muted)' : 'var(--text-primary)',
                textDecoration: priceDrafted ? 'line-through' : undefined,
              }}
            >
              {formatPriceExact(local.priceCents) ?? (noCharge ? t(`kind.${noCharge}Price`) : t('unpriced'))}
            </span>
            {priceDrafted && (
              <>
                <span className="material-icons icon-sm" style={{ color: 'var(--text-muted)' }}>
                  arrow_forward
                </span>
                <span
                  className="fs-stat-lg"
                  style={{ fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}
                >
                  {formatPriceExact(parsedCents ?? null) ?? t('unpriced')}
                </span>
              </>
            )}
          </div>

          {/* What kind of job it is for money (docs/plans/stringing-job-kinds.md):
              paid, given away, or the stringer's own racket. A paid bill is
              not made free underneath its payment, so the choice locks then. */}
          <div className="segment-control flex" role="radiogroup" aria-label={t('kind.label')}>
            {(['paid', 'free', 'mine'] as const).map((k) => {
              const on = k === (noCharge ?? 'paid');
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={busy || !online || local.paidAt !== null}
                  onClick={() => { if (!on) void patch({ noCharge: k === 'paid' ? null : k }); }}
                  className={`flex-1 flex items-center justify-center fs-sm rounded-full ${on ? 'segment-tab-active' : 'segment-tab-inactive'}`}
                >
                  {t(`kind.${k}`)}
                </button>
              );
            })}
          </div>

          {local.paidAt && (
            <div className="fs-sm" style={{ color: 'var(--accent)', fontWeight: 600 }}>
              {t('paidOn', { date: formatReadyBy(local.paidAt.slice(0, 10)) ?? local.paidAt.slice(0, 10) })}
              {local.paidVia && ` · ${t(`paidVia_${local.paidVia}`)}`}
            </div>
          )}
          {local.readyBy && (
            <div className="fs-sm" style={{ color: 'var(--text-secondary)' }}>
              {/* Formatted when it is a date; shown verbatim when it is not.
                  Rows written before readyBy became a date still hold free
                  text like "Sunday", and echoing that back beats relabelling
                  it "Invalid Date". */}
              {t('readyBy', { date: formatReadyBy(local.readyBy) ?? local.readyBy })}
            </div>
          )}
          {/* The date is SET here too, not only at intake. A player-made
              request arrives with no date, and until now nothing on this
              screen could give it one — so "N days late" only ever applied to
              admin-logged jobs (audit 2026-10-11, finding 06). A bench fact,
              not a proposal: a direct PATCH, nobody is asked. */}
          <DatePicker
            value={local.readyBy && /^\d{4}-\d{2}-\d{2}$/.test(local.readyBy) ? local.readyBy : ''}
            onChange={(d) => patch({ readyBy: d || null })}
            placeholder={t('readyByPlaceholder')}
          />

          {/* What the other side is reading, right now. Still attached to the
              price above it rather than to the form below — it describes the
              committed state, not the draft. */}
          <div
            className="fs-sm"
            style={{
              paddingTop: 'var(--space-4)',
              borderTop: '1px solid var(--banner-green-border)',
              color: 'var(--text-secondary)',
              display: 'flex',
              justifyContent: 'space-between',
              gap: 'var(--space-3)',
            }}
          >
            {walkUp ? (
              <>
                <span>{t('walkUp.howTheyPay')}</span>
                <span style={{ fontWeight: 600 }}>{t('walkUp.atPickup')}</span>
              </>
            ) : (
              <>
                <span>{t('playerSees', { name: local.memberName })}</span>
                {/* A stage is words ("You have it"), so not the data face. */}
                <span style={{ fontWeight: 600 }}>
                  {t(`playerStage.${playerStageFor(local.status)}`)}
                </span>
              </>
            )}
          </div>

          {/* The action half. A second rule rather than a second card. */}
          <div
            style={{
              paddingTop: 'var(--space-4)',
              borderTop: '1px solid var(--banner-green-border)',
              display: 'flex',
              flexDirection: 'column',
              // No gap: the only other child is the collapse below, which
              // carries its own space so the close does not leave a gap behind.
            }}
          >
            <button
              type="button"
              onClick={() => {
                // Closing DISCARDS the draft. Otherwise a typed-then-collapsed
                // change leaves the headline reading "$30.00 → $34.00" with
                // nothing on screen that explains it or can undo it.
                if (changeOpen) resetDraft();
                setChangeOpen((v) => !v);
              }}
              aria-expanded={changeOpen}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-3)',
                width: '100%',
                // 358×20 measured in the browser (audit 2026-10-11, A3). The
                // same 44 floor as the status header above it.
                minHeight: 44,
                textAlign: 'left',
              }}
            >
              {/* `.section-label-on-tint`: in LIGHT mode the label's accent on
                  the green price card measured 4.44:1 (audit 2026-10-11, A2);
                  the rule swaps in `--accent-dark` (6.3:1) there and leaves
                  dark mode's label as bright as its neighbours. */}
              <span className="section-label section-label-on-tint">{t('propose.title')}</span>
              <span
                className="material-icons icon-sm motion-chevron"
                aria-hidden="true"
                style={{ color: 'var(--text-muted)' }}
              >
                expand_more
              </span>
            </button>

            <Collapse open={changeOpen} spaceAbove="var(--space-3)">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <p
              className="fs-sm"
              style={{ color: 'var(--text-secondary)', margin: 0 }}
            >
              {walkUp ? t('walkUp.changeHint', { name: local.memberName }) : t('propose.hint', { name: local.memberName })}
            </p>

            {proposeError && (
              <p className="field-error" role="alert">
                {proposeError === 'job_paid' ? t('propose.jobPaid') : t('propose.error')}
              </p>
            )}

            <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
              <span className="section-label-muted">{t('propose.price')}</span>
              <MoneyInput
                value={proposePrice}
                onChange={setProposePrice}
                ariaLabel={t('propose.price')}
                placeholder={t('pricePlaceholder')}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
              <span className="section-label-muted">{t('propose.string')}</span>
              <input
                type="text"
                value={proposeString}
                onChange={(e) => setProposeString(e.target.value)}
                aria-label={t('propose.string')}
                maxLength={80}
                list="propose-offered-strings"
              />
              <OfferedStringOptions id="propose-offered-strings" />
            </label>
            <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', flex: 1 }}>
                <span className="section-label-muted">{t('mains')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={proposeMains}
                  onChange={(e) => setProposeMains(e.target.value)}
                  aria-label={t('mains')}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', flex: 1 }}>
                <span className="section-label-muted">{t('crosses')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={proposeCrosses}
                  onChange={(e) => setProposeCrosses(e.target.value)}
                  aria-label={t('crosses')}
                />
              </label>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
              <span className="section-label-muted">{t('propose.reason')}</span>
              <textarea
                value={proposeReason}
                onChange={(e) => setProposeReason(e.target.value)}
                aria-label={t('propose.reason')}
                placeholder={t('propose.reasonPlaceholder')}
                rows={2}
                maxLength={PROPOSAL_REASON_MAX}
              />
            </label>

            <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'stretch' }}>
              <button
                type="button"
                className="cc-btn cc-btn-primary cc-btn-lg"
                style={{ flex: 1 }}
                disabled={proposeBusy || !online || !proposalDirty || parsedCents === undefined}
                onClick={() => void sendProposal()}
              >
                {proposeBusy ? t('propose.sending') : walkUp ? t('walkUp.save') : t('propose.send', { name: local.memberName })}
              </button>
              {/* Asking is the primary action and keeps the filled button.
                  Changing without asking sits behind an ellipsis because it is
                  the exception, not because it is hidden. */}
              {/* NOT `cc-btn-lg`. That class is a full-width block button —
                  it sets `width: 100%` — and `flex: 0 0 auto` does not undo
                  it: `flex-basis: auto` means "use the width property", so the
                  ellipsis claimed the whole row and, with `flex-shrink: 0`,
                  refused to give any of it back. "Send to Lin" got squeezed to
                  its minimum and wrapped onto two lines beside a button four
                  times its size.

                  The base `.cc-btn` is `inline-flex` with no width, so a fixed
                  width sizes it honestly. `alignSelf: stretch` matches the
                  primary button's height rather than guessing at it.

                  Secondary rather than ghost: ghost is transparent and
                  borderless, so at 56px it stopped reading as a control at all
                  — three bare dots beside a filled button look like
                  punctuation. This is the same subtle fill and border the
                  Mark paid / Take this one buttons carry further down the same
                  screen, which is what makes it read as their peer without
                  competing with Send. */}
              {/* Nobody to ask on a walk-up's job, so nothing to skip asking. */}
              {!walkUp && (
              <button
                type="button"
                className="cc-btn cc-btn-secondary"
                aria-label={t('propose.forceMenu')}
                aria-expanded={forceOpen}
                disabled={proposeBusy || !online || parsedCents === undefined}
                onClick={() => {
                  setForceOpen((v) => !v);
                  setForceError(null);
                }}
                /* NO inline borderRadius. I added one to match the button
                   beside it and it did the opposite: an inline style beats
                   every selector, so 16px stuck — while "Send" is governed by
                   `html:root .glass-card .cc-btn` and renders
                   at the concentric 12px. Fields are unconditional, so the
                   two buttons in one row would have shipped with visibly
                   different corners. globals.css says it directly above that
                   rule: 16 "is not the concentric value" inside a 30px card.
                   Inheriting is what makes them match. */
                style={{
                  flex: '0 0 auto',
                  width: 56,
                  alignSelf: 'stretch',
                }}
              >
                <span className="material-icons icon-md" aria-hidden="true">more_horiz</span>
              </button>
              )}
            </div>

            {forceOpen && !walkUp && (
              // A confirm for a destructive change: it fades in so it reads as
              // a response to the tap, not as something that was always there.
              <div
                className="motion-fade"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-3)',
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-lg)',
                  background: 'var(--inner-card-bg)',
                }}
              >
                {forceError && (
                  <p className="field-error" role="alert">
                    {forceError === 'job_paid' ? t('propose.jobPaid') : t('propose.forceError')}
                  </p>
                )}
                <div>
                  <div className="fs-md" style={{ fontWeight: 600 }}>
                    {t('propose.forceLabel')}
                  </div>
                  {/* Say what it does to the other person, not just to the
                      record. "Is not asked AND is not told" is the whole
                      difference from the button beside it. */}
                  <p className="fs-sm" style={{ color: 'var(--text-secondary)', margin: 'var(--space-05) 0 0' }}>
                    {t('propose.forceHint', { name: local.memberName })}
                  </p>
                </div>
                <p className="fs-sm" style={{ color: 'var(--text-secondary)', margin: 0 }}>
                  {t('propose.forceConfirm', {
                    name: local.memberName,
                    price: formatPriceExact(parsedCents ?? null) ?? t('unpriced'),
                  })}
                </p>
                <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost"
                    style={{ flex: 1 }}
                    disabled={proposeBusy}
                    onClick={() => setForceOpen(false)}
                  >
                    {t('propose.forceKeep')}
                  </button>
                  <button
                    type="button"
                    className="cc-btn cc-btn-danger"
                    style={{ flex: 1 }}
                    disabled={proposeBusy || !online}
                    onClick={() => void forceChange()}
                  >
                    {proposeBusy ? t('propose.sending') : t('propose.forceGo')}
                  </button>
                </div>
              </div>
            )}
            {!proposalDirty && (
              <p className="fs-sm" style={{ color: 'var(--text-muted)', margin: 0 }}>
                {t('propose.noChange')}
              </p>
            )}
            </div>
            </Collapse>
          </div>
        </div>


        {/* Only when the picker is absent — otherwise the two contradict each
            other, which is exactly what happened first: this line read "With
            Grant" while the select underneath said "Nobody yet". The picker
            states who holds it; a second sentence saying the same thing can
            only ever disagree. */}
        {stringers === null && (
          <p className="fs-sm" style={{ color: 'var(--text-muted)', margin: '0' }}>
            {local.stringerName ? t('heldBy', { name: local.stringerName }) : t('unclaimed')}
          </p>
        )}

        {/* Assigning to somebody who is NOT you, which the bench could never do:
            `stringerId` was only ever set by "Take this one", so it recorded
            which admin tapped a button rather than who is stringing the racket.
            The list is members flagged `canString` — deliberately not admins,
            so Zach can string without being handed payments and the roster. */}
        {/* A card like every other part of the job: on the bare page it read as
            a stray footnote between the price and the actions. */}
        {stringers !== null && (
          <label className="glass-card p-5" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <span className="section-label-muted">
              {t('assignTitle')}
            </span>
            {stringers.length === 0 ? (
              /* Honest about WHY there is nobody to pick, and where to fix it.
                 An empty select would just look broken. */
              <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>
                {t('assignNone')}
              </span>
            ) : (
              <select
                value={local.stringerId ?? ''}
                disabled={busy || !online}
                aria-label={t('assignTitle')}
                onChange={(e) =>
                  patch({ stringerId: e.target.value === '' ? null : e.target.value })
                }
              >
                <option value="">{t('assignNobody')}</option>
                {stringers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
                {/* The CURRENT holder, when they are not on the list — an admin
                    who used "Take this one" without being flagged `canString`,
                    or someone whose flag was removed after the fact. A select
                    that cannot represent its own value silently falls back to
                    the empty option and reports "Nobody yet" about a job that
                    plainly has somebody on it. */}
                {local.stringerId &&
                  !stringers.some((p) => p.id === local.stringerId) && (
                    <option value={local.stringerId}>
                      {local.stringerName ?? local.stringerId}
                    </option>
                  )}
              </select>
            )}
          </label>
        )}

        <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
          <button
            type="button"
            disabled={busy || !online}
            onClick={() => patch({ paid: local.paidAt === null })}
            className="cc-btn cc-btn-secondary"
            style={{ flex: 1 }}
          >
            {local.paidAt ? t('markUnpaid') : t('markPaid')}
          </button>
          <button
            type="button"
            // "Take this one" assigns to WHOEVER IS LOOKING, which is the fast
            // path when you are the one stringing it. Assigning to somebody
            // else is the select below — that is the part that used to be
            // impossible, because `stringerId` could only ever be the admin
            // who tapped this.
            disabled={busy || !online}
            onClick={() => patch({ claim: true })}
            className="cc-btn cc-btn-secondary"
            style={{ flex: 1 }}
          >
            {t('claim')}
          </button>
        </div>
      </div>
    </div>
  );
}
