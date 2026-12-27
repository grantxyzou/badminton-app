/**
 * "This page is one page inside the iPhone app's sheet, not the web app."
 *
 * The native app opens a single Profile page with `?tab=profile&view=…&embed=1`
 * (docs/plans/ios-web-cohesion.md) and hides the tab bar itself. What it cannot
 * do from outside is the page's Back: that goes to Profile's list, and in the
 * sheet the list is the app's own screen, not this page's. So an embedded page
 * sends Back to `EMBEDDED_CLOSE_URL`, which the app answers by closing the sheet.
 *
 * A sessionStorage mark, like `PROFILE_VIEW_KEY`: the shell strips the address
 * once it has read it, and the mark has to outlive that for the page session.
 * It gates nothing but where Back goes; a browser that sets it by hand gets a
 * Back that does nothing.
 */
export const EMBEDDED_KEY = 'badminton_embedded_page';

/** Only the native app answers this; a browser ignores it. */
export const EMBEDDED_CLOSE_URL = 'bpm://close';

/** Called with the address's `embed` value. Only the literal '1' marks the page. */
export function markEmbeddedPage(value: string | null | undefined): void {
  if (value !== '1') return;
  try {
    sessionStorage.setItem(EMBEDDED_KEY, '1');
  } catch {
    /* storage unavailable: Back goes to Profile's list, as in a browser */
  }
}

export function isEmbeddedPage(): boolean {
  try {
    return sessionStorage.getItem(EMBEDDED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Ask the app to close the sheet this page is in. */
export function leaveEmbeddedPage(): void {
  window.location.assign(EMBEDDED_CLOSE_URL);
}
