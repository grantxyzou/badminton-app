/**
 * One-shot sessionStorage marker: "open this page of Admin when it mounts". An
 * organiser alert's tap writes it (from the bell's page, or from a push's
 * `?tab=admin&view=…`) and `AdminDashboard` consumes it, so "a payment needs a
 * look" lands on that payment rather than at the top of Admin. Same shape as
 * `lib/profileView.ts`; storage can throw (private mode, blocked site data),
 * and then the tap still lands on Admin, one tap short.
 */
export const ADMIN_VIEW_KEY = 'badminton_admin_view_asked';

/** The pages an alert can open. Each stands alone: it needs nothing chosen first. */
export const ADMIN_LANDING_VIEWS = ['etransfers', 'birds'] as const;

export type AdminLandingView = (typeof ADMIN_LANDING_VIEWS)[number];

/** The organiser alerts (`lib/organiserAlerts.ts`) and the page where each is
 *  dealt with. The push and the Notifications page both read it here. */
export const ORGANISER_ALERT_VIEW = {
  payment_review: 'etransfers',
  shuttles_low: 'birds',
} as const satisfies Record<string, AdminLandingView>;

export type OrganiserAlertType = keyof typeof ORGANISER_ALERT_VIEW;

/** The page a stored marker or an address names, or null: an allowlist, never a cast. */
export function adminViewFromParam(value: string | null | undefined): AdminLandingView | null {
  return (ADMIN_LANDING_VIEWS as readonly string[]).includes(value ?? '') ? (value as AdminLandingView) : null;
}

export function requestAdminView(view: AdminLandingView): void {
  try {
    sessionStorage.setItem(ADMIN_VIEW_KEY, view);
  } catch {
    /* storage unavailable: the tab switch still happens */
  }
}

/** Reads and clears the marker, so a later visit to Admin opens on the console. */
export function takeAdminView(): AdminLandingView | null {
  try {
    const v = sessionStorage.getItem(ADMIN_VIEW_KEY);
    sessionStorage.removeItem(ADMIN_VIEW_KEY);
    return adminViewFromParam(v);
  } catch {
    return null;
  }
}
