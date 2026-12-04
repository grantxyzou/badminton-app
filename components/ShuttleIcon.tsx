import { memo } from 'react';
import { SHUTTLE_SRC } from '@/components/launch/LaunchArt';

/**
 * The brand icon: the bird alone (`.claude/rules/design-system.md`, "The brand
 * icon is the bird alone"). Grant, 2026-12-04: "Just the bird is fine. Document
 * that whenever we need an icon" — and, of this component, "switch to the bird".
 *
 * It is the app icon's own shuttle, the launch screen's image (`SHUTTLE_SRC`),
 * never the trajectory arc and never a glyph drawn here. It used to be a
 * three-stroke line drawing tinted by `color`; a picture has its own colours,
 * so there is no `color` prop.
 *
 * `size` is the square box it sits in, like a Material symbol's, so it still
 * lines up with the `.icon-*` ladder (13/16/18/24/40).
 */
function ShuttleIcon({
  size = 24,
  ariaLabel,
}: {
  size?: number | string;
  ariaLabel?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a fixed brand image at icon size; next/image adds nothing here
    <img
      src={SHUTTLE_SRC}
      width={size}
      height={size}
      alt={ariaLabel ?? ''}
      aria-hidden={ariaLabel ? undefined : true}
      draggable={false}
      style={{ display: 'inline-block', verticalAlign: 'middle', flexShrink: 0, objectFit: 'contain' }}
    />
  );
}

export default memo(ShuttleIcon);
