import { randomBytes } from 'crypto';
import { ensureContainer } from './cosmos';
import { groupScope } from './groupScope';
import type { EngagementEvent } from './types';

/**
 * The `events` container has ONE writer, here. It used to have two —
 * `POST /api/events` and an inline copy in `/api/recommend` for the
 * server-written `pick_served` — with their own id mints, their own
 * container bootstrap (one memoized, one not) and one of them typed as a
 * bare object literal, so a field added to `EngagementEvent` would have
 * compiled in one and silently diverged in the other. Same lesson CLAUDE.md
 * records for `memberResolve.ts`: when told "we already do that", check WHERE.
 *
 * The kinds live here too, ONCE, split by who may write them. The route's
 * allowlist and the client beacon's type both derive from these lists, so a
 * kind cannot be added to the type without the server accepting it.
 *
 * The other half of that sentence used to claim a kind could not be "accepted
 * by the server without a reader counting it". NOTHING ENFORCED THAT. Slice-0
 * matched the literal `rec_card_tap` and `PICK_KINDS`, so a kind added here
 * would have been validated, stored, group-scoped and tallied by nobody —
 * indistinguishable from a feature nobody used. That is now a build gate:
 * `__tests__/events-reader-coverage.test.ts` seeds one event of every kind and
 * fails if the Slice-0 body does not move.
 */
export const CLIENT_KINDS = [
  'rec_card_tap',
  'pick_added',
  'pick_tried',
  'pick_rated',
  'stats_open',
  'checkin_open',
  'catalog_filter_applied',
  'tension_skipped',
  'share_card_exported',
  'fit_profile_opened',
  'fit_answer_set',
  'verdict_shown',
  'frame_page_opened',
  'frame_section_expanded',
  // Usage (docs/plans/usage-metrics.md). See USAGE_KINDS below.
  'app_open',
  'tab_view',
  // A screen crashed for a signed-in member (docs/plans/client-error-beacon.md).
  'client_error',
  // How long the first screen took on a real phone (docs/plans/startup-speed.md).
  'app_ready',
  // BPM Replay (docs/plans/season-wrapped.md). See REPLAY_KINDS below.
  'wrapped_opened',
  'wrapped_shared',
] as const;
/**
 * BPM Replay's kill criterion (docs/plans/season-wrapped.md): of the members
 * who open their story, how many share it. `wrapped_opened` is written once
 * per open of the story, `wrapped_shared` only when the share sheet is
 * confirmed or the picture saved, never on the tap that opens it.
 */
export const REPLAY_KINDS = ['wrapped_opened', 'wrapped_shared'] as const;
/**
 * The Equipment surfaces' own beacons (design "Equipment redesign", Turn 3 §9).
 * Each answers one question about whether a surface earns its place: are the
 * filters used, is "Don't know" the usual tension answer, does anyone share.
 * Slice-0 reports them per kind as events and distinct members.
 */
export const GEAR_SURFACE_KINDS = [
  'catalog_filter_applied', 'tension_skipped', 'share_card_exported',
  // The fit page: is it opened, answered, and does a verdict get as far as the
  // screen? Deliberately no payload naming WHICH answer — an arm-history
  // answer does not belong in an engagement log.
  'fit_profile_opened', 'fit_answer_set', 'verdict_shown',
  // The frame page: is it opened, and is anything below the fold read?
  'frame_page_opened', 'frame_section_expanded',
] as const;
/** Written by the server only; `POST /api/events` refuses them. */
export const SERVER_KINDS = ['pick_served', 'sign_in', 'guide_feedback'] as const;
/** "Was this helpful?" under a guide (spec §8): written by `POST /api/help/feedback`, a plain form post. */
export const GUIDE_KINDS = ['guide_feedback'] as const;

/**
 * The usage kinds (docs/plans/usage-metrics.md): how often members open the
 * app, which tabs they use, and how they sign in. Everything else a usage
 * report wants — sign-ups, cancels, kudos, stringing, notifications — is
 * already a record in its own container, and is read from there rather than
 * copied here, so the two can never disagree.
 */
export const USAGE_CLIENT_KINDS = ['app_open', 'tab_view'] as const;
export const USAGE_KINDS = [...USAGE_CLIENT_KINDS, 'sign_in'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** Bounded like `source`: which tab, never a URL. Admin is not usage. */
export const USAGE_TABS = ['home', 'stringing', 'skills', 'profile'] as const;
/** Where the app was opened: a browser tab, the installed web app, or a store app. */
export const USAGE_PLATFORMS = ['web', 'installed', 'ios', 'android'] as const;
/** How a member signed in. `completeSignIn` takes one, so no path can forget it. */
export const SIGN_IN_VIAS = ['pin', 'password', 'google', 'apple', 'recovery', 'reset', 'handoff', 'migrate', 'email_code'] as const;
export type SignInVia = (typeof SIGN_IN_VIAS)[number];

/**
 * Where a client failure happened, bounded like `tab`: never a message, a URL
 * or a stack — an open payload would turn `events` into a free-text sink.
 * `render` is a screen that threw and landed on an error boundary.
 */
export const ERROR_WHERES = ['render'] as const;
export type ErrorWhere = (typeof ERROR_WHERES)[number];
export const ERROR_KINDS = ['client_error'] as const;

/**
 * How long opening the app takes on members' real phones
 * (docs/plans/startup-speed.md, Grant 2026-11-05: "this app is getting really
 * slow"). One `app_ready` per page load: milliseconds from the page starting
 * to the first screen being filled in (`ms`), to the launch screen leaving
 * (`launchMs`), whether it was a fresh open or a quick return that skipped
 * the launch screen (`start`), and the platform. Numbers and bounded words
 * only — never a screen's content, a URL or a name.
 */
export const TIMING_KINDS = ['app_ready'] as const;
export const APP_STARTS = ['open', 'return'] as const;
export type AppStart = (typeof APP_STARTS)[number];
/** A timing past this is a phone left on a screen, not a load; the beacon drops it. */
export const MAX_TIMING_MS = 60_000;

export const PICK_KINDS = ['pick_served', 'pick_added', 'pick_tried', 'pick_rated'] as const;

/**
 * The equipment (value-hub) kinds. Until 2026-09-28 their surface was gated by
 * NEXT_PUBLIC_FLAG_VALUE_HUB_SLICE and `POST /api/events` 404'd them with it
 * off; the flag has retired and every allowlisted kind records. The list
 * stays because `GET /api/admin/slice0` reads it to tally the kill criterion.
 */
export const VALUE_HUB_KINDS = [
  'rec_card_tap',
  'pick_added',
  'pick_tried',
  'pick_rated',
  'pick_served',
] as const;

/** Where a check-in was opened FROM. Bounded like `category`, never free text:
 *  the whole point is to tell which door the member actually used. */
export const CHECKIN_SOURCES = ['strip', 'trend', 'learn'] as const;
export type CheckInSource = (typeof CHECKIN_SOURCES)[number];

export type ClientKind = (typeof CLIENT_KINDS)[number];
export type ServerKind = (typeof SERVER_KINDS)[number];

export function isCheckInSource(v: unknown): v is CheckInSource {
  return typeof v === 'string' && (CHECKIN_SOURCES as readonly string[]).includes(v);
}

/** Where a Stats OPEN was led from, when it was led at all. `SkillsTab`'s own
 *  mount beacon carries no source; the Home skill lead (`docs/plans/
 *  home-skill-lead.md`) stamps `home` on the tap, so slice0 can say how many
 *  members reached Stats THROUGH it rather than only how many reached it. */
export const STATS_OPEN_SOURCES = ['home'] as const;
export type StatsOpenSource = (typeof STATS_OPEN_SOURCES)[number];

export function isStatsOpenSource(v: unknown): v is StatsOpenSource {
  return typeof v === 'string' && (STATS_OPEN_SOURCES as readonly string[]).includes(v);
}

export function isValueHubKind(v: string): boolean {
  return (VALUE_HUB_KINDS as readonly string[]).includes(v);
}

/** Which optional payload fields each client kind may carry. Anything else
 *  is dropped: an open payload turns the container into a free-text sink. */
export const CLIENT_PAYLOAD: Record<
  ClientKind,
  ReadonlyArray<'catalogId' | 'engineVersion' | 'rating' | 'category' | 'source' | 'tab' | 'platform' | 'where' | 'ms' | 'launchMs' | 'start'>
> = {
  rec_card_tap: [],
  pick_added: ['catalogId', 'engineVersion', 'category'],
  pick_tried: ['catalogId', 'engineVersion', 'category'],
  pick_rated: ['catalogId', 'engineVersion', 'rating', 'category'],
  stats_open: ['source'],
  checkin_open: ['source'],
  catalog_filter_applied: ['category'],
  tension_skipped: ['catalogId'],
  share_card_exported: [],
  fit_profile_opened: [],
  fit_answer_set: [],
  verdict_shown: ['catalogId'],
  frame_page_opened: ['catalogId'],
  frame_section_expanded: ['catalogId'],
  app_open: ['platform'],
  tab_view: ['tab'],
  client_error: ['where', 'tab'],
  app_ready: ['ms', 'launchMs', 'start', 'platform'],
  wrapped_opened: [],
  wrapped_shared: [],
};

export function isClientKind(v: unknown): v is ClientKind {
  return typeof v === 'string' && (CLIENT_KINDS as readonly string[]).includes(v);
}

// Lazy container bootstrap — real Cosmos doesn't auto-create containers (the
// mock store does, which is exactly how that difference hides until prod).
// Partitioned by `/memberId`: every read is "what did this member do".
let ready: Promise<void> | null = null;
function ensureEvents(): Promise<void> {
  if (!ready) {
    ready = ensureContainer('events', '/memberId').catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** For tests that reset the mock store between cases. */
export function __resetEventsForTests(): void {
  ready = null;
}

/**
 * Append one event. Deliberately `create`, never an upsert: the Slice-0
 * criterion asks whether a member interacted MORE THAN ONCE, which needs the
 * history. Throws on failure — the caller decides whether that is
 * load-bearing (the beacon route reports it; the recommend route logs it).
 *
 * Stamped with the group the tap happened in — `events` is GROUP-scoped so
 * that Slice-0 is a per-club readout and one club's engagement never reaches
 * another club's admin.
 */
export async function writeEvent(evt: Omit<EngagementEvent, 'id' | 'at' | 'groupId'>, groupId: string): Promise<EngagementEvent> {
  await ensureEvents();
  const record: EngagementEvent = {
    ...evt,
    id: randomBytes(16).toString('hex'),
    at: new Date().toISOString(),
  };
  return groupScope(groupId).create('events', record);
}
