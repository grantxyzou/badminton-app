'use client';

/**
 * Say or correct the colour of the string on a job, from its page
 * (docs/plans/stringing-string-pickers.md): one row, or one per side for a
 * hybrid. The choices are the club's reel colours for that string, else the
 * whole palette (`benchColours`); the shelf is read when the editor opens.
 * `onChange` gets what the job stores: a name, "<mains> / <crosses>", or null.
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import ColourChoice from '@/components/stringing/ColourChoice';
import { benchColours, parseShelf, type Shelf } from '@/lib/stringShelf';
import { sidesColour, splitSides } from '@/lib/stringingSides';
import { sharedFetch } from '@/lib/sharedRead';

const HYBRID = ' / ';

/** The stored colour as its two sides' names: one name is both sides'. */
export function colourSides(stringColor: string | null | undefined): { mains: string; crosses: string } {
  const text = (stringColor ?? '').trim();
  const at = text.indexOf(HYBRID);
  return at > 0 ? { mains: text.slice(0, at).trim(), crosses: text.slice(at + HYBRID.length).trim() } : { mains: text, crosses: text };
}

export default function JobColourEditor({ stringLabel, stringColor, disabled, onChange }: {
  stringLabel: string;
  stringColor?: string | null;
  disabled?: boolean;
  onChange: (stringColor: string | null) => void;
}) {
  const t = useTranslations('admin.stringing');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  useEffect(() => {
    let cancelled = false;
    sharedFetch('/api/stringing/strings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setShelf(parseShelf(d)); })
      .catch(() => { /* the palette is offered without the shelf */ });
    return () => { cancelled = true; };
  }, []);
  // No colour passed in: the label alone says whether there are two strings.
  const sides = splitSides(stringLabel, null, shelf?.customColours);
  const now = colourSides(stringColor);
  if (!sides.hybrid) {
    return (
      <ColourChoice
        label={t('colour')}
        colours={benchColours(shelf, sides.mains.string)}
        value={(stringColor ?? '').trim()}
        onChange={(name) => onChange(name || null)}
        any
        customs={shelf?.customColours}
        disabled={disabled}
      />
    );
  }
  return (
    <>
      <ColourChoice
        label={t('colourMains')}
        colours={benchColours(shelf, sides.mains.string)}
        value={now.mains}
        onChange={(name) => onChange(sidesColour(name, now.crosses) || null)}
        any
        customs={shelf?.customColours}
        disabled={disabled}
      />
      <ColourChoice
        label={t('colourCrosses')}
        colours={benchColours(shelf, sides.crosses.string)}
        value={now.crosses}
        onChange={(name) => onChange(sidesColour(now.mains, name) || null)}
        any
        customs={shelf?.customColours}
        disabled={disabled}
      />
    </>
  );
}
