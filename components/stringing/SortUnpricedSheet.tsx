'use client';

/**
 * Sort one strung job that carries no price (docs/plans/stringing-job-kinds.md;
 * Grant, 2026-12-04, on eleven such jobs: "Some are discounted some are
 * offered free", "Some are for my own rackets"). Three answers, one write:
 * given away, the stringer's own racket, or paid at a price.
 *
 * "Paid" writes the price AND marks it paid in the same request. These are
 * jobs that are over: a price alone would put the amount on the player's
 * Home as money owed today, for a racket they settled months ago. A job
 * somebody still owes for is priced on its own page instead.
 */
import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BottomSheet, BottomSheetHeader, BottomSheetBody, BottomSheetFooter } from '@/components/BottomSheet';
import MoneyInput from '@/components/primitives/MoneyInput';
import { useOnline } from '@/lib/useOnline';
import type { EarningsUnpriced } from '@/lib/stringingEarnings';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || '';

type Kind = 'free' | 'mine' | 'paid';
const KINDS: Array<{ kind: Kind; name: 'kindFree' | 'kindMine' | 'kindPaid'; hint: 'kindFreeHint' | 'kindMineHint' | 'kindPaidHint' }> = [
  { kind: 'free', name: 'kindFree', hint: 'kindFreeHint' },
  { kind: 'mine', name: 'kindMine', hint: 'kindMineHint' },
  { kind: 'paid', name: 'kindPaid', hint: 'kindPaidHint' },
];

/** Dollars typed into the field, as whole cents above zero; `null` when it is not an amount. */
export function paidCents(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 && cents <= 100000 ? cents : null;
}

export default function SortUnpricedSheet({ job, onClose, onSaved }: {
  job: EarningsUnpriced | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.stringing.earnings');
  const online = useOnline();
  const fieldId = useId();
  const [kind, setKind] = useState<Kind | null>(null);
  const [dollars, setDollars] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cents = paidCents(dollars);
  const ready = kind === 'free' || kind === 'mine' || (kind === 'paid' && cents !== null);

  async function save() {
    if (!job || !ready || busy || !online) return;
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`${BASE}/api/stringing/jobs/${job.jobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: job.memberId,
          ...(kind === 'paid' ? { priceCents: cents, paid: true } : { noCharge: kind }),
        }),
      });
      if (!res.ok) throw new Error(`sort job ${res.status}`);
      onSaved();
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open={job !== null} onClose={onClose} ariaLabel={t('sortSheetTitle')}>
      <BottomSheetHeader onClose={onClose} closeLabel={t('sortClose')}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-05)', minWidth: 0 }}>
          <span className="bpm-h3">{t('sortSheetTitle')}</span>
          {job && <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>{[job.who, job.string].filter(Boolean).join(' · ')}</span>}
        </span>
      </BottomSheetHeader>
      <BottomSheetBody>
        <div role="radiogroup" aria-label={t('sortSheetTitle')} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {KINDS.map((k) => (
            <button
              key={k.kind}
              type="button"
              role="radio"
              aria-checked={kind === k.kind}
              className="cc-choice"
              onClick={() => { setKind(k.kind); setError(false); }}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-05)' }}>
                <span className="fs-md" style={{ fontWeight: 600 }}>{t(k.name)}</span>
                <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>{t(k.hint)}</span>
              </span>
            </button>
          ))}
          {kind === 'paid' && (
            <label htmlFor={fieldId} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <span className="section-label-muted">{t('pricePaid')}</span>
              <MoneyInput id={fieldId} value={dollars} onChange={setDollars} ariaLabel={t('pricePaid')} />
            </label>
          )}
        </div>
      </BottomSheetBody>
      <BottomSheetFooter>
        <div className="flex flex-col gap-2">
          {error && <p className="field-error" role="alert">{t('sortError')}</p>}
          <button type="button" className="cc-btn cc-btn-primary cc-btn-lg" style={{ width: '100%' }} disabled={!ready || busy || !online} onClick={() => void save()}>
            {t('sortSave')}
          </button>
        </div>
      </BottomSheetFooter>
    </BottomSheet>
  );
}
