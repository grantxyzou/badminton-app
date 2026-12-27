import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The iPhone app shows the privacy policy in a sheet with its own way out, and
 * hides this bar ("Back to BPM" would open the whole web app inside the sheet).
 * It finds the bar by this class (docs/plans/ios-web-cohesion.md), so the class
 * is a contract with the app: renaming it brings the bar back there.
 */
describe('the legal pages’ top bar', () => {
  it('carries the class the iPhone app hides it by', () => {
    const src = readFileSync(join(process.cwd(), 'app/legal/layout.tsx'), 'utf8');
    expect(src).toMatch(/<header\s+className="legal-header"/);
  });
});
