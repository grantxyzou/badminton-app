import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sizeStep, widthUnits } from '@/components/replay/fitSize';

/**
 * Grant, 2026-12-07: "Fix all the truncations too. Words need to show." No
 * line of the Replay (its screens or the pictures it shares) is cut to an
 * ellipsis: a long name wraps, steps down a size, or the score sheet scales
 * to fit. A source scan, because jsdom applies no stylesheet and draws no
 * canvas, so nothing else in the suite could see a cut word.
 */

const ROOT = join(__dirname, '..');
const files = [
  ...readdirSync(join(ROOT, 'components/replay')).map((f) => `components/replay/${f}`),
  ...readdirSync(join(ROOT, 'components/replay/screens')).map((f) => `components/replay/screens/${f}`),
  'lib/replayShareCanvas.ts',
].filter((f) => /\.(css|tsx?)$/.test(f));

describe('the Replay never cuts a word', () => {
  it.each(files)('%s has no ellipsis, line clamp or "…" cut', (f) => {
    const src = readFileSync(join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(src).not.toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(src).not.toMatch(/line-clamp/);
    expect(src).not.toMatch(/\btruncate\b/);
    expect(src).not.toMatch(/['"`]…['"`]|\$\{[^}]*\}…|…`/);
  });
});

describe('fitSize', () => {
  it('counts a Chinese character as two letters wide', () => {
    expect(widthUnits('BG80')).toBe(4);
    expect(widthUnits('网前杀手')).toBe(8);
  });

  it('steps a long name down a size, and a longer one down two', () => {
    expect(sizeStep('Astrox 88D Pro', 16, 24)).toBe(0);
    expect(sizeStep('Nanoflare 1000 Z Tour', 16, 24)).toBe(1);
    expect(sizeStep('Axforce 100 Kirin Qilin Edition', 16, 24)).toBe(2);
  });
});
