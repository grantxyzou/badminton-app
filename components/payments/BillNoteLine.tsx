'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import AIBadge from '@/components/primitives/AIBadge';
import type { BillNote } from '@/lib/billNote';

/**
 * Why this share differs from the session before, under the newest bill
 * (docs/plans/organiser-assistant.md, job 5). The amount is the app's own
 * arithmetic; the sentence is the model's, hence the badge.
 */
export default function BillNoteLine({ note }: { note: BillNote }) {
  const t = useTranslations('home.balance');
  const locale = useLocale();
  const format = useFormatter();
  // The date, not "last time": it may not be the last one this person played.
  const date = format.dateTime(new Date(note.since), { month: 'short', day: 'numeric', timeZone: 'America/Vancouver' });
  const amount = `${note.deltaCents > 0 ? '+' : '−'}$${(Math.abs(note.deltaCents) / 100).toFixed(2)}`;
  return (
    <span className="fs-sm" data-testid="bill-note" style={{ display: 'block', color: 'var(--text-muted)' }}>
      {t('comparedWith', { amount, date })} · {locale.startsWith('zh') ? note.zh : note.en}{' '}
      <AIBadge label={t('noteByAi')}>AI</AIBadge>
    </span>
  );
}
