// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { EMBEDDED_CLOSE_URL, isEmbeddedPage, markEmbeddedPage } from '../lib/embeddedPage';

/**
 * The iPhone app shows one Profile page in a sheet (`?tab=profile&view=…&embed=1`,
 * docs/plans/ios-web-cohesion.md). There the page's Back has nowhere of its own
 * to go: the list it came from is the app's, not this page's. So Back asks the
 * app to close the sheet.
 */
describe('a page shown inside the iPhone app', () => {
  beforeEach(() => sessionStorage.clear());

  it('is not embedded until the address says so', () => {
    expect(isEmbeddedPage()).toBe(false);
    markEmbeddedPage('0');
    expect(isEmbeddedPage()).toBe(false);
    markEmbeddedPage(null);
    expect(isEmbeddedPage()).toBe(false);
  });

  it('stays embedded for the page session once marked', () => {
    markEmbeddedPage('1');
    expect(isEmbeddedPage()).toBe(true);
    // A later address without the mark (the shell strips it) does not undo it.
    markEmbeddedPage(null);
    expect(isEmbeddedPage()).toBe(true);
  });

  it('closes by an address only the app answers', () => {
    expect(EMBEDDED_CLOSE_URL).toBe('bpm://close');
  });
});
