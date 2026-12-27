/**
 * One-shot sessionStorage marker: "open this Profile sub-screen when Profile
 * mounts". A Stats card's "turn this off" link writes it and switches tab, and
 * `ProfileTab` consumes it, so the member lands on Stats & privacy rather than
 * at the top of Profile looking for the switch. Same shape as the old `OFFER_PIN_KEY`
 * marker (retired 2026-11-08). Storage can throw (private mode, blocked site data), and
 * then the link still lands on Profile, one tap short.
 */
export const PROFILE_VIEW_KEY = 'badminton_profile_view';

/**
 * `balance`: Home's balance card's "See details" (spec §4). `gift-cards`: its
 * "Redeem a gift card" (spec Q2, Grant 2026-11-12: "do Q2 now"). The rest are
 * the pages a member reaches from Profile's own list, which the iPhone app
 * opens one at a time (`?tab=profile&view=…`, docs/plans/ios-web-cohesion.md).
 * The sign-in forms, the rename page and giving a gift are steps inside those,
 * not places to land, and are not here.
 */
export const PROFILE_VIEWS = [
  'stats-privacy',
  'balance',
  'gift-cards',
  'groups',
  'report',
  'support',
  'contact-email',
  'profile',
] as const;

export type ProfileView = (typeof PROFILE_VIEWS)[number];

/** The view a stored marker or an address names, or null: an allowlist, never a cast. */
export function profileViewFromParam(value: string | null | undefined): ProfileView | null {
  return (PROFILE_VIEWS as readonly string[]).includes(value ?? '') ? (value as ProfileView) : null;
}

export function requestProfileView(view: ProfileView): void {
  try {
    sessionStorage.setItem(PROFILE_VIEW_KEY, view);
  } catch {
    /* storage unavailable: the tab switch still happens */
  }
}

/** Reads and clears the marker, so a later visit to Profile opens at the top. */
export function takeProfileView(): ProfileView | null {
  try {
    const v = sessionStorage.getItem(PROFILE_VIEW_KEY);
    sessionStorage.removeItem(PROFILE_VIEW_KEY);
    return profileViewFromParam(v);
  } catch {
    return null;
  }
}
