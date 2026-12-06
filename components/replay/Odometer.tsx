import s from './replay.module.css';

/**
 * A number whose digits roll up to their value, like a tally counter. `height`
 * is the digit's line box in the story's own pixels (the stage is scaled as a
 * whole); `delayMs` is when the roll starts in its screen's timeline.
 */
export default function Odometer({
  value,
  height,
  delayMs = 0,
  foil = false,
  className = '',
}: {
  value: number;
  height: number;
  delayMs?: number;
  foil?: boolean;
  className?: string;
}) {
  const digits = String(Math.max(0, Math.round(value)));
  return (
    <span className={`${s.odo} ${foil ? s.foilDigits : ''} ${className}`} role="img" aria-label={digits}>
      {[...digits].map((ch, i) => {
        const d = Number(ch);
        const seq = i === 0 ? range(d + 1) : [...range(10), ...range(d + 1)];
        return (
          <span key={i} className={s.wheel} style={{ height: `${height}px` }} aria-hidden="true">
            <span
              className={s.strip}
              style={{ ['--end' as string]: `-${(seq.length - 1) * height}px`, animationDelay: `${delayMs}ms` }}
            >
              {seq.map((x, j) => (
                <b key={j} style={{ height: `${height}px`, lineHeight: `${height}px` }}>
                  {x}
                </b>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
