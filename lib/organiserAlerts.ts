/**
 * ORGANISER ALERTS (docs/plans/organiser-pager.md, slice 1).
 *
 * Two things that need an organiser and used to wait, unannounced, on the
 * admin screens: a payment that landed in review, and shuttles running out.
 * Each is a push and a notice to the club's organisers, through the app's own
 * sender, the way the join-request push already goes (`lib/joinNotify.ts`).
 *
 * FOUR RULES:
 *
 *  - **Never throws.** Every caller runs it after its primary write; a failed
 *    alert must not fail an ingest, a Stripe webhook or a tick.
 *  - **Stamp before the side effect** (the tick's rule): a crash or a repeat
 *    can miss an alert but never double one. The stamp is claimed with an
 *    etag-conditional `replace`, so two servers cannot both win it.
 *  - **The words name no person and no amount** (the lock-screen rule).
 *  - **No push outside the club's daytime** (`isDaytime`, the payments run's
 *    window). A payment that lands at night still writes its notice; the
 *    shuttle check waits for the next daytime tick.
 *
 * Off unless `NEXT_PUBLIC_FLAG_ORGANISER_ALERTS` is on, read here, on the server.
 */
import { ORGANISER_ALERT_VIEW, type OrganiserAlertType } from './adminView';
import { ensureContainer } from './cosmos';
import { groupDocId, groupScope } from './groupScope';
import { isFlagOn } from './flags';
import { listOrganisers, readGroup } from './groups';
import { sendPushToMembers, type PushPayload } from './push';
import { recordNotices } from './notices';
import { readBirdStock } from './birdStock';
import { birdReorder } from './birdRunway';
import { isDaytime } from './paymentsDaily';
import type { TickJobResult } from './tick';

export const ORGANISER_ALERTS_KIND = 'organiserAlerts' as const;

/** One per club, in `clubSettings`: when each alert last went out. */
export interface OrganiserAlertsDoc {
  id: string;
  kind: typeof ORGANISER_ALERTS_KIND;
  /** The last payment-review alert. A review inside the hour after it adds no second alert. */
  paymentReviewAt?: string;
  /** Set while the club is below the reorder line and has been told; absent once it is back above. */
  shuttlesLowAt?: string;
}

/** One payment-review alert covers every review that lands in this long. */
export const PAYMENT_REVIEW_QUIET_MS = 60 * 60 * 1000;

export function organiserAlertsOn(): boolean {
  return isFlagOn('NEXT_PUBLIC_FLAG_ORGANISER_ALERTS');
}

function docId(groupId: string): string {
  return groupDocId(groupId, 'organiser-alerts');
}

async function readDoc(groupId: string): Promise<OrganiserAlertsDoc | undefined> {
  await ensureContainer('clubSettings', '/id');
  const doc = await groupScope(groupId).read<OrganiserAlertsDoc>('clubSettings', docId(groupId));
  // A shared cabinet: another kind's doc is not ours to read or rewrite.
  return doc?.kind === ORGANISER_ALERTS_KIND ? doc : undefined;
}

/**
 * Take the stamp, or learn that someone else has it. `next` returns the doc to
 * write, or `null` for "nothing to claim". One attempt: losing the race means
 * another request is sending this alert.
 */
async function claim(groupId: string, next: (doc: OrganiserAlertsDoc) => OrganiserAlertsDoc | null): Promise<boolean> {
  const scope = groupScope(groupId);
  const existing = await readDoc(groupId);
  const wanted = next(existing ?? { id: docId(groupId), kind: ORGANISER_ALERTS_KIND });
  if (!wanted) return false;
  if (existing) return (await scope.replace<OrganiserAlertsDoc>('clubSettings', wanted)) !== undefined;
  try {
    await scope.create<OrganiserAlertsDoc>('clubSettings', wanted);
    return true;
  } catch {
    return false; // created by another request in between
  }
}

/** What marks an alert as one on a lock screen, where a member's own pushes
 *  ("Sign-ups are open") arrive under the same app name. The Notifications page
 *  marks the same rows with an Organiser pill. */
const ALERT_PREFIX = 'Organiser: ';

async function tellOrganisers(
  groupId: string,
  type: OrganiserAlertType,
  payload: (club: string) => PushPayload,
  now: number,
): Promise<number> {
  const [organisers, group] = await Promise.all([listOrganisers(groupId), readGroup(groupId).catch(() => null)]);
  const ids = organisers.map((m) => m.memberId);
  if (ids.length === 0) return 0;
  await recordNotices(groupId, ids, { type });
  if (isDaytime(now)) {
    const p = payload(group?.name?.trim() || 'your club');
    await sendPushToMembers(ids, {
      ...p,
      title: `${ALERT_PREFIX}${p.title}`,
      url: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/?tab=admin&view=${ORGANISER_ALERT_VIEW[type]}`,
    });
  }
  return ids.length;
}

/**
 * A payment just landed in review (an e-transfer nobody could match, or a
 * Stripe outcome the webhook could not act on). Tell the organisers, at most
 * once an hour per club.
 */
export async function alertPaymentReview(groupId: string, now: number = Date.now()): Promise<void> {
  try {
    if (!organiserAlertsOn()) return;
    const claimed = await claim(groupId, (doc) => {
      const last = doc.paymentReviewAt ? Date.parse(doc.paymentReviewAt) : NaN;
      if (Number.isFinite(last) && now - last < PAYMENT_REVIEW_QUIET_MS) return null;
      return { ...doc, paymentReviewAt: new Date(now).toISOString() };
    });
    if (!claimed) return;
    await tellOrganisers(
      groupId,
      'payment_review',
      (club) => ({ title: 'A payment needs a look', body: `A payment is waiting in the Payments inbox for ${club}.`, tag: 'payment-review' }),
      now,
    );
  } catch (err) {
    console.error('[organiser-alerts] payment review alert failed (the payment is filed):', err);
  }
}

/**
 * The hourly tick's shuttle check: alert once when the club crosses below the
 * "reorder now" line (`lib/birdRunway.ts`), and again only after it has been
 * back above it. Counts only.
 */
export async function runShuttleAlert(groupId: string, now: number): Promise<TickJobResult> {
  const none: TickJobResult = { alerted: 0, cleared: 0 };
  if (!organiserAlertsOn()) return none;
  const { currentStock, burnPerSession } = await readBirdStock(groupId, now);
  const level = birdReorder(currentStock, burnPerSession);
  if (level === null) return none; // no burn history: no telling
  if (level !== 'now') {
    const cleared = await claim(groupId, (doc) => {
      if (!doc.shuttlesLowAt) return null;
      const { shuttlesLowAt: _told, ...rest } = doc;
      return rest;
    });
    return { alerted: 0, cleared: cleared ? 1 : 0 };
  }
  if (!isDaytime(now)) return none; // wait for a tick inside the day
  const claimed = await claim(groupId, (doc) => (doc.shuttlesLowAt ? null : { ...doc, shuttlesLowAt: new Date(now).toISOString() }));
  if (!claimed) return none;
  const told = await tellOrganisers(
    groupId,
    'shuttles_low',
    (club) => ({ title: 'Shuttles are running low', body: `${club} has less than two weeks of shuttles left.`, tag: 'shuttles-low' }),
    now,
  );
  return { alerted: told > 0 ? 1 : 0, cleared: 0 };
}
