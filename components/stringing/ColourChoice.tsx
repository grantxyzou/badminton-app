'use client';

/**
 * Which colour of a string (docs/plans/stringing-string-pickers.md): one row
 * of chips, shared by the player's request sheet, the bench's new-job form
 * and the job page, so a colour is chosen the same way wherever it is said.
 *
 * `value` is what the job stores as `stringColor`: the colour's English name,
 * or `''` for "Any" (the stringer picks). With `any`, "Any" leads the row;
 * without it one of the colours is always chosen.
 */
import { useTranslations } from 'next-intl';
import { useReelColourName } from '@/components/stringing/StringColours';
import type { RequestColour } from '@/lib/stringShelf';
import type { CustomColour } from '@/lib/stringPalette';

export default function ColourChoice({ label, colours, value, onChange, any = false, customs = [], disabled = false }: {
  /** The row's name, shown above it and read out for the group. */
  label: string;
  colours: readonly RequestColour[];
  value: string;
  onChange: (name: string) => void;
  any?: boolean;
  customs?: readonly CustomColour[];
  disabled?: boolean;
}) {
  const t = useTranslations('home.stringing');
  const colourName = useReelColourName(customs);
  const options: Array<{ name: string; text: string; fill: string | null }> = [
    ...(any ? [{ name: '', text: t('colourAny'), fill: null }] : []),
    // A colour in the reader's language; the stored name for one the palette does not name.
    ...colours.map((c) => ({ name: c.name, text: c.id ? colourName(c.id) : c.name, fill: c.fill })),
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-05)' }}>
      <span className="section-label-muted">{label}</span>
      <div role="radiogroup" aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', columnGap: 'var(--space-2)' }}>
        {options.map((o) => {
          const on = value === o.name;
          return (
            <button
              key={o.name || 'any'}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => onChange(o.name)}
              className="colour-choice"
            >
              {/* The app's chip (`.filter-chip`), inside a 44px hit area. */}
              <span className={on ? 'filter-chip filter-chip--applied' : 'filter-chip'}>
                {o.fill !== null && <span aria-hidden="true" className="colour-choice-dot" style={{ background: o.fill }} />}
                {o.text}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
