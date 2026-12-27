import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * An open sheet dims the whole page, the header's buttons included. Found on
 * 2026-12-27: with "Cancel your spot?" open, the bell, language and theme
 * buttons stayed bright and tappable above the scrim, because they sat at the
 * sheet's own layer (60) and above its backdrop (55).
 *
 * A source scan: jsdom applies no stylesheet, so a rendered check would
 * measure nothing.
 */
const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
const sheet = readFileSync(join(process.cwd(), 'components/BottomSheet/BottomSheet.tsx'), 'utf8');

function toggleLayer(): number {
  const rule = css.match(/\.theme-toggle,\s*\.lang-toggle,\s*\.notif-toggle\s*\{[^}]*?z-index:\s*(\d+)/);
  if (!rule) throw new Error('the fixed toggles rule was not found in globals.css');
  return Number(rule[1]);
}

function backdropLayer(): number {
  const el = sheet.match(/className="bottom-sheet-backdrop[^"]*"\s*style=\{\{\s*zIndex:\s*(\d+)/);
  if (!el) throw new Error("the sheet's backdrop layer was not found in BottomSheet.tsx");
  return Number(el[1]);
}

describe('the header buttons and an open sheet', () => {
  it('the buttons sit under the sheet backdrop', () => {
    expect(toggleLayer()).toBeLessThan(backdropLayer());
  });

  it('and still above the tab bar and the page header', () => {
    expect(toggleLayer()).toBeGreaterThan(50);
  });
});
