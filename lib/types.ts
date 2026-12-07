import type { StringingStatus, PlayerStage } from './stringing';
import type { ClubRun } from './clubRun';
import type { StatsPrivacy } from './statsPrivacy';
import type { MemberAvatar } from './memberAvatar';
import type { StoredAccessRequest } from './accessRequest';

export interface PrevSessionSnapshot {
  courtCount: number;
  costPerCourt: number;
  maxPlayers: number;
  /** Hours between session start and the deadline at the time of advance.
   *  `null` means the session was RECORDED as having no deadline (written
   *  since 2026-10-21); `undefined` means the snapshot never recorded it.
   *  Snapshots from before that date wrote `0` for "none", which
   *  `detectSettingsDrift` reads as none too — a deadline at the session's
   *  own start closes nothing. */
  deadlineOffsetHours: number | null;
  /** Hours before the session's start that sign-ups were opened (`signupOpensOffsetHours`
   *  in `lib/anomalies.ts`). `0` when no opening was recorded, and in every
   *  snapshot written before 2026-12-07, when it was hardcoded. */
  signupOpensOffsetHours: number;
}

export interface ETransferRecipient {
  name: string;
  email: string;
  /** Optional default memo template — supports `{date}` and `{name}` placeholders. */
  memo?: string;
  /** Optional Wealthsimple handle ("$grantxyzou"), a second way to pay, printed
   *  under the e-transfer address on the shared receipt. Additive (2026-11-10). */
  wealthsimple?: string;
}

export interface Session {
  id: string;
  /** Group this doc belongs to; absent = BPM until the Phase 2 backfill (lib/groupScope.ts). */
  groupId?: string;
  sessionId?: string;
  title: string;
  locationName?: string;
  locationAddress?: string;
  datetime: string;
  endDatetime?: string;
  deadline: string;
  courts: number;
  maxPlayers: number;
  signupOpen?: boolean;
  approvedNames?: string[];
  costPerCourt?: number;
  birdUsages?: BirdUsage[];
  /** @deprecated Legacy single-object shape; read via normalizeBirdUsages. */
  birdUsage?: BirdUsage;
  showCostBreakdown?: boolean;
  /** RESPONSE-ONLY, never stored: `GET /api/session` reports whether the
   *  club lets members bring a guest (docs/plans/plus-one.md). */
  guestsAllowed?: boolean;
  /** How many guests a member may bring (docs/plans/six-feathers-guests.md); on the session read only. */
  guestsPerMember?: number;
  /** prev* fields are written together at advance time; they're related
   *  but kept as flat fields rather than nested because existing prod
   *  records already have the flat shape and the schema rule forbids
   *  renames while bpm-stable + bpm-next share the DB. Treat as a
   *  logical group. */
  prevSessionDate?: string;
  prevCostPerPerson?: number;
  prevSnapshot?: PrevSessionSnapshot;
  /** Anomaly codes detected at the moment of advance. Frozen. Runtime
   *  may read legacy strings outside the union from older records;
   *  consumers should ignore unknown codes (they don't match anything). */
  anomaliesAtAdvance?: import('./anomalies').AnomalyCode[];
  /** Anomaly codes the admin dismissed for this session (live, mutable). */
  anomaliesDismissed?: import('./anomalies').AnomalyCode[];
  /** Per-session override of the e-transfer recipient. Falls back to the admin member's setting if absent. */
  eTransferRecipient?: ETransferRecipient;
  /** Frozen receipt snapshot. Set by POST /api/session/settle, cleared by DELETE.
   *  When present, ReceiptSheet and PaymentsCard prefer these values over live compute,
   *  so retro edits to courts/birds don't redefine what already-paid players paid for. */
  settled?: SettledSnapshot;
  /** ISO timestamp of the first time signupOpen flipped false -> true. Written
   *  by PUT /api/session alongside the flip. The advance route reads it
   *  through `signupOpensOffsetHours` (`lib/anomalies.ts`) into the outgoing
   *  session's snapshot. */
  signupOpenedAt?: string;
  /** ISO timestamp of the sign-up-open push send. Presence means "already
   *  notified for this session" — toggling sign-ups closed and open again does
   *  NOT re-notify. Session-scoped, so the next session starts clean. */
  signupOpenNotifiedAt?: string;
  /**
   * The club's members-first rule, copied on by advance
   * (docs/plans/members-first-window.md). The end is worked out from this and
   * `datetime` (`membersFirstUntil` in lib/membersFirst.ts), so changing the
   * club's setting mid-week leaves this week alone. Additive; absent = no window.
   */
  membersFirst?: { daysBefore: number; time: string };
  /**
   * The organiser's fee per player, in dollars, copied from the club's
   * `ClubRun.organiserFee` when the session was created
   * (docs/plans/organiser-fee.md). Added to every share by `costSplit`.
   * Additive; absent = no fee.
   */
  organiserFee?: number;
  /**
   * When the waitlist was let in: by the first visit after the window ended,
   * or early by an organiser. Present = the window is over and the promotion
   * has run. Additive.
   */
  membersFirstReleasedAt?: string;
}

export interface SettledSnapshot {
  /** ISO timestamp of the settle action. */
  at: string;
  costPerPerson: number;
  totalCost: number;
  courtTotal: number;
  birdTotal: number;
  /** Active player count at settle time (denominator used for costPerPerson). */
  playerCount: number;
  /** Frozen list of active player names — receipt source of truth, immune to later removals. */
  playerNames: string[];
  /** Total dollars the admin absorbed by covering players in 'absorb' mode
   *  (Σ costPerPerson over absorb-covered players). 0 / absent when nobody
   *  was covered. Drives the "You've covered $X this session" summary. */
  coveredTotal?: number;
  /** The organiser's fee per player INCLUDED in `costPerPerson`
   *  (docs/plans/organiser-fee.md). Absent / 0 = none. */
  organiserFee?: number;
}

export interface BirdUsage {
  purchaseId: string;
  purchaseName: string;
  tubes: number;            // allows 0.5 increments
  costPerTube: number;
  totalBirdCost: number;
}

export interface Player {
  id: string;
  groupId?: string;
  name: string;
  sessionId: string;
  timestamp: string;
  paid?: boolean;
  waitlisted?: boolean;
  removed?: boolean;
  removedAt?: string;
  cancelledBySelf?: boolean;
  /** Cancelled by the player inside the club's late-cancellation window (docs/plans/late-cancel-fee.md). */
  lateCancel?: boolean;
  /** Whole hours before the session's start when that late cancel happened (0 once it had begun). */
  lateCancelHoursBefore?: number;
  selfReportedPaid?: boolean;
  memberId?: string;    // links to Member.id for persistent identity
  deleteToken?: string; // DB-only — never sent to clients
  pinHash?: string;
  recoveryEvents?: RecoveryEvent[];
  /** Dollar amount frozen on this player at settle time. Stable across retro edits. */
  owedAmount?: number;
  /** ISO timestamp when owedAmount was stamped. */
  settledAt?: string;
  /** Admin opted to write off this player's debt when removing them post-settle.
   *  When true, ledger views exclude their owedAmount from "expected to collect." */
  writtenOff?: boolean;
  /** How a covered (writtenOff) player's share is handled at settle:
   *  - 'absorb'  → the admin eats their share; everyone else pays the same.
   *                The covered player stays IN the per-person denominator.
   *  - 'resplit' → the covered player is excluded from the denominator, so
   *                their share is spread across the remaining payers.
   *  Absent on a writtenOff player (legacy / pre-v1.6) is treated as 'absorb'. */
  coverMode?: 'absorb' | 'resplit';
  /** ISO — when `paid` last went true. Absent on rows marked before 2026-10. */
  paidAt?: string;
  /**
   * Dollars RECEIVED against this row so far (docs/plans/paid-amount.md,
   * 2026-11-16). `paid: true` still means paid in full; a payment short of
   * the bill leaves `paid: false` with this set, and the row owes
   * `owedAmount - paidAmount`. Absent on a paid row = paid in full (every
   * row from before). Only an admin assigning a transfer by hand can make a
   * partial; the automatic match, card and credit pay a line in full or not
   * at all.
   */
  paidAmount?: number;
  /**
   * The store-credit spends (`spend:<row>:<n>` ledger ids) this row has
   * received, in full or in part (docs/plans/partial-credit.md). Written in
   * the same write that records the money, so the row itself says which
   * spends landed when a mirror entry is missing. Absent on every row from
   * before: there, `paidVia: 'credit'` on a paid row is the old answer.
   */
  creditSpends?: string[];
  /**
   * What the row had received when an organiser last un-ticked it, kept only
   * while that was MORE than its bill (a bill lowered after it was paid, the
   * club keeping the rest). A re-tick may record it again on the organiser's
   * say-so (`restoreReceived`), bringing back what the club kept; a plain
   * re-tick records just the bill. Cleared by any re-tick. Additive.
   */
  unpaidReceived?: number;
  /** How it was marked: an admin's tap, an e-transfer the inbox matched, credit, or a card (Stripe Checkout, docs/plans/card-pay-prototype.md). */
  paidVia?: 'manual' | 'etransfer' | 'credit' | 'card';
  /** The `payments` doc that paid it (`paidVia: 'etransfer'`), or the Stripe Checkout Session id (`paidVia: 'card'`). */
  paymentId?: string;
  /**
   * The Stripe Checkout Session whose card payment for this row was REFUNDED
   * in the Stripe Dashboard, which put the row back to unpaid
   * (docs/plans/card-pay-prototype.md). Lets a redelivered or later partial
   * refund know what it already undid. Additive; absent = never refunded.
   */
  refundedPaymentId?: string;
  /**
   * The Stripe Checkout Session whose card payment for this row was DISPUTED
   * (a chargeback; docs/plans/card-pay-prototype.md): the bank pulled the
   * money back, so the row went back to unpaid. A won dispute returns the
   * money and marks the row paid again, clearing this. Additive.
   */
  disputedPaymentId?: string;
  /**
   * Waitlisted by the soft hold, not by a full session: the member owed for
   * too many past sessions at sign-up (docs/plans/payments.md). Cleared — and
   * the row promoted if there is room — when a payment brings them under it.
   */
  heldForUnpaid?: boolean;
  /**
   * Waiting for the members-first window to end (docs/plans/members-first-window.md):
   * a drop-in, an unmarked name or a guest who signed up while only members
   * could take a spot. Promotion skips the row while the window is open, and
   * clears the flag when it moves the row up. Additive.
   */
  waitingForMembers?: boolean;
  /**
   * When this row last left the waitlist — automatically when a spot opened
   * (`lib/waitlistPromote.ts`), by an admin's tap, or by the paid-hold release
   * (docs/plans/waitlist-auto-promote.md). A promotion that landed inside the
   * club's late-cancel window exempts this row's cancel from the late tag.
   */
  promotedAt?: string;
  /**
   * A plus-one (docs/plans/plus-one.md): the HOST's memberId. A guest row has
   * no `memberId` of its own and is never matched by name — it is the host's
   * line on the host's balance, and the ledger charges it to the host.
   */
  guestOf?: string;
  /** The guest's own first name; `name` is the display form, "Alex (Lin's guest)". */
  guestName?: string;
  /**
   * When each payment reminder for this row went out (docs/plans/payments.md,
   * Phase 1b): one at settle + 3 days, one at + 7, then never again.
   */
  remindedAt?: string[];
}

/**
 * Which balance an entry belongs to (docs/plans/payments.md, Phase 2).
 * Sums are BY ACCOUNT, never by a list of kinds: a member's partition holds
 * both what they owe and the credit they hold, and a sum over the partition
 * would net the two against each other.
 *   member_owed   — session and stringing charges, and what paid them.
 *                   Σ = what the member owes (the ledger's view of it).
 *   member_credit — store credit. Σ = the balance they can spend.
 *   club_outlay   — what the CLUB spent: courts, shuttles, expenses. Lives
 *                   under the `~club` sentinel partition. Σ = outlay.
 */
export type LedgerAccount = 'member_owed' | 'member_credit' | 'club_outlay';

export type LedgerKind =
  // member_credit (the first slice, 2026-10-06)
  | 'credit_grant' | 'gift_redeem' | 'credit_spend' | 'credit_refund'
  // member_owed
  | 'charge' | 'payment' | 'cover'
  // member_owed: money received above a bill that was lowered after it was
  // paid, kept by the club as income (docs/plans/paid-amount.md; Grant,
  // 2026-11-18: "extra income"). Positive, like a charge, so the row nets to 0.
  | 'overpaid'
  // club_outlay
  | 'court_cost' | 'shuttle_purchase' | 'shuttle_adj' | 'expense'
  // any account: the exact negation of an earlier entry, id `void:<thatId>`
  | 'void';

/**
 * Container `ledger` (PK `/memberId`, GROUP scoped). APPEND-ONLY: an entry
 * is never edited, upserted or deleted; a mistake or a reversal is a new
 * `void` entry, and every balance is a sum. Store credit was the first slice;
 * Phase 2 MIRRORS every charge and payment here beside the fields the app
 * still reads (`Player.paid` …), so a reconcile can prove the two agree
 * before the ledger ever becomes the truth.
 *
 * Ids are the idempotence: derived from the row they mirror and its own
 * timestamp, created never upserted, so a retry, the backfill and a repair
 * compute the same id and the second write 409s. Entries carry ids and cents,
 * never a name.
 */
export interface LedgerEntry {
  id: string;
  groupId?: string;
  /** A member id, or a sentinel: `~club` (outlay), `~unlinked` (a legacy row with no member), `~anon` (a purged member's charges). */
  memberId: string;
  /** Absent on entries from before Phase 2 — all four of those kinds are credit. */
  account?: LedgerAccount;
  kind: LedgerKind;
  /** Signed cents. Credit: + adds, − uses. Owed: a charge is +, a payment or cover −. Outlay: money out is +. */
  amountCents: number;
  /** What the admin wrote ("Birthday", "Bruce prepaid"), or what it paid. */
  note: string;
  /** The row this entry is about — a session row, a stringing job, a session (court cost), a purchase. */
  ref?: { kind: 'session' | 'stringing' | 'court' | 'purchase' | 'expense'; id: string; pk: string };
  meta?: {
    /** How a payment arrived. */
    via?: 'manual' | 'etransfer' | 'credit' | 'card';
    /** The `payments` doc, for an e-transfer; the Checkout Session id, for a card. */
    paymentId?: string;
    coverMode?: 'absorb' | 'resplit';
    /** An expense's bucket. */
    category?: 'court' | 'shuttles' | 'strings' | 'other';
    /** An expense's own date (YYYY-MM-DD), as distinct from when it was entered. */
    date?: string;
    /** Why a void was written. */
    reason?: string;
  };
  createdAt: string;
  /** memberId of whoever made it: the admin who granted, the member who spent, `system` for a mirror or backfill. */
  createdBy: string;
}

/** One line of money a payment settled — a session row or a stringing job. */
export interface PaymentAllocation {
  kind: 'session' | 'stringing';
  /** `players` row id, or stringing job id. */
  ref: string;
  /** Partition key VALUE of that row: its sessionId, or the job's memberId. */
  pk: string;
  /** What this payment put against the line — the whole line, or less of it when an admin assigned a short transfer by hand. */
  amountCents: number;
  /** What the line owed when it was matched (`amountCents` on a full payment). Absent on allocations from before 2026-11-16. */
  lineCents?: number;
}

/**
 * Container `payments` (PK `/id`, GROUP scoped) — one doc per Interac
 * notification the admin's Apps Script forwarded (`lib/paymentsInbox.ts`).
 * The email BODY is never stored: the parsed fields are what the club needs,
 * and the body carries the admin's own name and bank details.
 */
export interface EtransferPayment {
  /** `etx:${sha256(ref or messageId)}`, prefixed `<groupId>:` outside BPM — a re-sent email is the same doc. */
  id: string;
  groupId?: string;
  /** `'card'` since 2026-11-16: a Stripe outcome the webhook could not apply, for a person to look at (`lib/cardPay.ts`). */
  source: 'etransfer' | 'card' | 'credit';
  /** A card row's Stripe ids: the Checkout Session, the charge for a refund or dispute, and the dispute. A `refund` or `dispute` row is money OUT and cannot be assigned. */
  card?: { checkoutId: string; chargeId?: string; disputeId?: string; kind: 'payment' | 'refund' | 'dispute' };
  /** A credit row (lib/creditReview.ts): the line an organiser un-ticked that was paid with store credit. Resolved by `return_credit` or dismissed; never assigned. */
  credit?: { kind: 'session' | 'stringing'; ref: string; pk: string; memberId: string; amountCents: number };
  senderName: string | null;
  amountCents: number | null;
  memo: string | null;
  subject: string;
  receivedAt: string;
  /** Google verified it as Interac's (DKIM + From alignment). */
  authenticated: boolean;
  status: 'matched' | 'review' | 'ignored';
  /** Why it is waiting for a person (`lib/etransferMatch.ts`). */
  reason?: string;
  /** Who it paid for, once matched. */
  memberId?: string | null;
  payerName?: string;
  allocations: PaymentAllocation[];
  /** People it might be, for the review row. */
  suggestions?: { memberId: string | null; name: string; owedCents: number; proposed: PaymentAllocation[] }[];
  /** `'auto'`, or the admin's memberId. */
  matchedBy?: string;
  createdAt: string;
  resolvedAt?: string;
}

export type RecoveryEvent =
  | { event: 'pin-set'; at: string }
  | { event: 'pin-removed'; at: string }
  | { event: 'reset-access-issued'; at: string; admin: 'admin' }
  | { event: 'recovered-via-pin'; at: string }
  | { event: 'recovered-via-code'; at: string }
  | { event: 'recovery-failed'; at: string; reason: 'wrong_pin' | 'wrong_code' | 'expired_code' };

export type Role = 'admin' | 'member';

// ---------------------------------------------------------------------------
// Groups (docs/plans/multi-group.md). ONE ACCOUNT, MANY GROUPS: `Member` stays
// the person; a `Membership` carries the per-group role. Every group-scoped doc
// type below gains an additive optional `groupId` — absent means BPM while
// `TOLERATE_UNSTAMPED` holds (lib/groupScope.ts). Nothing writes these yet
// (Phase 0 is types only); the containers arrive in Phase 2.
// ---------------------------------------------------------------------------

/** Per-group role. `owner` is the creator (or the backfilled BPM admin); nobody demotes them. */
export type MembershipRole = 'owner' | 'admin' | 'member';

export interface GroupSettings {
  eTransferRecipient?: ETransferRecipient;
  /** ISO dates the club skips (moved off the admin's own Member doc). */
  skipDates: string[];
  maxPlayers: number;
  /** Receipt memo template; `{group} {date} - {name}` by default. */
  receiptMemo?: string;
  /** The App Review demo group — excluded from any future metric, nothing else special. */
  demo?: true;
  /**
   * Late-cancellation window in whole hours (1–168; docs/plans/late-cancel-fee.md).
   * Absent = off. A player cancelling inside it is warned a fee may apply and the
   * row is stamped `lateCancel`. Read only through `lateCancelHoursOf`.
   */
  lateCancelHours?: number;
  /**
   * Members may bring one guest a session (docs/plans/plus-one.md). Absent =
   * off. Read only through `guestsAllowedOf`.
   */
  guestsAllowed?: true;
  /**
   * How the club runs its week (docs/plans/six-feathers-onboarding.md): a style
   * and the settings it fills in. Absent = how BPM Core runs. Read only through
   * `clubRunOf` (lib/clubRun.ts).
   */
  run?: ClubRun;
}

/** Container `groups`, PK `/id`. Group #1 is `'bpm'`; new groups get a random hex id. */
export interface Group {
  id: string;
  name: string;
  sport: 'badminton';
  ownerMemberId: string;
  createdAt: string;
  createdBy: string;
  settings: GroupSettings;
  /**
   * Set when the last person who could own the group deleted their account.
   * The doc STAYS: its sessions, players and settings across a dozen
   * containers carry this `groupId`, and deleting the one doc that resolves
   * it would orphan them all. Nothing lists or joins a closed group.
   */
  closedAt?: string;
  /**
   * LEGACY (until 2026-10-06): pointers at the club-wide multi-use invite pair.
   * No longer read — invites are one-time now (`invites` below) — and kept
   * only so a rollback runs older code against the same documents. Never
   * write them again.
   */
  inviteId?: string;
  inviteCodeId?: string;
  /**
   * The club's LIVE one-time invites (docs/plans/one-time-invites.md). Each
   * entry points at a pair of sibling docs in this container —
   * `invite:${sha256(token)}` and `code:${sha256(code)}` — whose plaintext
   * secrets live there and deliberately not here, so a route that returns a
   * group verbatim cannot leak a working invite. An invite is live exactly
   * while it is listed here and unexpired; using it removes the entry under an
   * etag condition. `lib/invites.ts` owns the list. Additive: absent means none.
   */
  invites?: PendingInvite[];
  /**
   * The club's live CLAIM LINK (docs/plans/claim-your-name.md): the id of its
   * `claimlink:${sha256(token)}` sibling doc in this container. One per club,
   * reusable, no expiry; minting a new one replaces this id, which is what
   * retires the old link. Only the id lives here, never the token, for the
   * same reason as `invites`. `lib/claimLinks.ts` owns it. Additive.
   */
  claimLinkId?: string;
  /**
   * People asking to JOIN through the club's door link (docs/plans/door-link.md):
   * a name not on the roster, waiting for an organiser. They live on the club
   * because a new person has no Member doc to hold a request. Bounded and
   * short-lived; `lib/joinRequests.ts` owns them. Additive: absent means none.
   */
  joinRequests?: StoredJoinRequest[];
}

/**
 * One ask to join through the door link. Device-bound like an access request
 * (`lib/accessRequest.ts`): only the sha256 of the asking phone's secret is
 * kept, so approving lets in the phone that asked and nobody else.
 */
export interface StoredJoinRequest {
  /** Random, public-safe handle the organiser approves by. Never the hash. */
  id: string;
  /** The name they typed, trimmed. Becomes their roster name on approval. */
  name: string;
  /**
   * sha256 of the asking phone's secret, for an ask made SIGNED OUT (the
   * door's first form). Absent on an ask made by a signed-in account
   * (`askedBy`), which needs no secret: the account is the credential.
   */
  hash?: string;
  /**
   * The account that asked (docs/plans/one-way-in.md, step 4): it signed in
   * first, with Apple, Google or an email code, then asked. Approval adds
   * THIS account to the club; nothing is created.
   */
  askedBy?: string;
  /** How the organiser let them in: a regular (members-first priority) or a drop-in. */
  regular?: boolean;
  createdAt: string;
  /** Epoch ms. An hour after asking, the same life as an access request. */
  expiresAt: number;
  /** When an organiser approved. Absent = still waiting. */
  approvedAt?: number;
  /** The account approval created. Set after `approvedAt`; the phone collects it. */
  memberId?: string;
}

/** One live one-time invite, as listed on its `Group`. */
export interface PendingInvite {
  /** The link doc's id, `invite:${sha256(token)}`. */
  id: string;
  /** The code doc's id, `code:${sha256(code)}`. */
  codeId: string;
  createdAt: string;
  expiresAt: string;
}

/** Container `memberships`, PK `/groupId`; id is `${groupId}:${memberId}`. */
export interface Membership {
  id: string;
  groupId: string;
  memberId: string;
  /** Roster name, unique per group (reserved atomically, the `identities` pattern). */
  name: string;
  nameLower: string;
  role: MembershipRole;
  status: 'active' | 'removed' | 'left';
  joinedAt: string;
  joinedVia: 'create' | 'link' | 'code' | 'backfill' | 'admin';
  /**
   * May give out gift cards IN THIS CLUB (docs/plans/gift-card-ledger.md).
   * A card is the club's liability, so the switch is the club's to grant: with
   * groups on this field is what a mint checks, and `Member.canGift` is only
   * the flag-off value (still written, for rollback). Additive; absent = no.
   */
  canGift?: boolean;
  /**
   * Strings rackets FOR THIS CLUB (docs/plans/roles-v2.md, PR 2). The bench,
   * the stringer view and the assign picker read this with groups on; a
   * person who strings for one club is not a stringer at another. Absent on
   * BPM's rows reads as `Member.canString` (the flag-off value, which IS
   * BPM's); absent anywhere else is no. Additive.
   */
  canString?: boolean;
  /**
   * A MEMBER of this club rather than a drop-in (docs/plans/roster-import.md).
   * Set by the roster import or the Roster sheet; the Roster page labels and
   * filters by it (a members-first window would too; carrying last week's
   * list over was dropped, docs/plans/six-feathers-onboarding.md). Not the
   * Roster page's "Regulars" chip, which counts recent sessions. Additive;
   * absent = not marked either way.
   */
  regular?: boolean;
  /**
   * A widget pass minted BEFORE this instant is refused (lib/widget.ts).
   * Stamped by `DELETE /api/widget/token` when the person signs out of the
   * store app: sign-out clears the pass from the device, but a pass already
   * copied off it would otherwise live its sixty days. Additive; absent =
   * nothing revoked. The flag-off copy is `Member.widgetPassNotBefore`.
   */
  widgetPassNotBefore?: string;
  /**
   * A member SESSION minted before this instant is refused wherever the
   * membership is re-read: `activeMemberFor` (the page gate, every
   * members-only read, sign-up) and `readLiveMemberSession` (every write that
   * acts as the member) in lib/auth.ts — and so is an `admin_session`, in
   * `isAdminAuthedWithMember`. Stamped by the Roster sheet's "Sign out
   * everywhere" and by issuing a recovery code (docs/plans/claim-your-name.md):
   * how an organiser takes a name back from whoever holds it. Additive; absent
   * = nothing revoked. The flag-off copy is `Member.sessionsNotBefore`.
   */
  sessionsNotBefore?: string;
}

/**
 * Also container `memberships`, same partition as the group's membership rows;
 * id is `${groupId}:name:${nameLower}`. The doc's EXISTENCE is the uniqueness
 * check for a roster name (Cosmos has no unique index; `items.create` 409s a
 * duplicate id atomically). `kind` is what tells it from a `Membership`.
 */
export interface NameReservation {
  id: string;
  groupId: string;
  kind: 'name';
  memberId: string;
  /** The name as reserved (display case); the id carries the lowercase key. */
  name: string;
}

export interface PinLock {
  /** Consecutive wrong PINs (decays after a day). */
  failures: number;
  lastFailedAt: string;
  /** ISO; present while the account refuses PIN checks. */
  lockedUntil?: string;
}

export interface Member {
  id: string;
  name: string;
  role: Role;
  /**
   * The rank as THIS club's membership holds it, on the admin roster read
   * only (`GET /api/members`). `role` above knows two values and collapses an
   * organiser to `admin` for the flag-off readers; the Roster sheet needs the
   * third (docs/plans/roles-v2.md). Never stored on the Member doc.
   */
  groupRole?: MembershipRole;
  stage?: number;        // 1-5 ACE skill level
  sessionCount: number;
  lastSeen?: string;
  createdAt: string;
  active: boolean;
  /**
   * scrypt-hashed PIN, mirrored from the player's `pinHash` whenever the
   * player sets or changes their PIN via /api/players. Used by the unified
   * admin auth flow: an admin authenticates with their name + own PIN, the
   * server verifies against this hash. Optional — members who have never set
   * a PIN cannot use admin login.
   */
  pinHash?: string;
  /**
   * Admin-issued PIN-reset code, persisted on the member so it survives cold
   * starts (the previous in-memory map lost codes when the B1 dyno slept).
   * `hash` is scrypt("salt:hash"); single active code per member; consumed
   * (deleted) on a successful `/api/players/recover` code redemption. Like
   * `pinHash`, this is a STRIP-CANARY — never send it to a client.
   */
  recoveryCode?: { hash: string; expiresAt: number };
  /** LEGACY: the single "let me in" request, from before one-per-device.
   *  Read-tolerated by `openRequests()` in lib/accessRequest.ts, never written —
   *  the next write replaces it with `accessRequests`. Kept for rollback. */
  accessRequest?: StoredAccessRequest;
  /** Open "let me in" requests, one per asking device. Each is a hashed secret
   *  + expiry + id, and `approvedAt` once an admin says yes — see
   *  lib/accessRequest.ts. Emptied when one is claimed or the admin clears them. */
  accessRequests?: StoredAccessRequest[];
  /**
   * "Is this you?" asks filed for this person in the last day, and whether
   * any was stopped ("No, it's not me" or a wrong number). Bounds how often a
   * stranger who knows the name can prompt them (lib/newPhoneGuard.ts,
   * docs/plans/sign-in-redesign.md step 3). Epoch ms.
   */
  newPhoneLog?: Array<{ at: number; stopped?: boolean; organizer?: boolean }>;
  /**
   * This person strings rackets. Deliberately NOT tied to `role`.
   *
   * With groups on the club's answer is `Membership.canString`
   * (`canStringIn` in lib/roster.ts) and this is the flag-off value and
   * BPM's rollback copy, like `canGift`; `PATCH /api/members` writes both.
   *
   * Stringing and administering are different jobs: Zach can restring for the
   * club without being handed payments, the roster and everyone's data. The
   * bench used to conflate them — `stringerId` was simply whichever ADMIN
   * happened to tap "Take this one", so being the person who does the work
   * required full admin.
   */
  canString?: boolean;
  /** Flag-off twin of `Membership.widgetPassNotBefore`: widget passes minted before it are refused. */
  widgetPassNotBefore?: string;
  /** Flag-off twin of `Membership.sessionsNotBefore`: member and admin sessions minted before it are refused. */
  sessionsNotBefore?: string;
  /**
   * This person may give out gift cards (docs/plans/gift-card-ledger.md).
   * The third independent switch beside `role` and `canString`: a helper who
   * runs a raffle or wants to thank someone can mint a card from Profile
   * without being handed the console. Set by an admin on the roster sheet;
   * re-read on every mint. Additive; absent = no. **With groups on, this is
   * only the flag-off value**: the mint checks `Membership.canGift` for the
   * club the card is minted in, because a person on two rosters is trusted
   * by one club, not by both. Still written, for rollback.
   */
  canGift?: boolean;
  /** Audit trail of recovery-related events (issue / redeem / fail). */
  recoveryEvents?: RecoveryEvent[];
  /** Per-account wrong-PIN counter and lock (lib/pinLockout.ts). Additive;
   *  absent = never failed. Not secret, but nothing a client needs. */
  pinLock?: PinLock;
  /** Admin-only: organizer's default e-transfer recipient, used by the receipt export. */
  eTransferRecipient?: ETransferRecipient;
  /** Admin-only: dates (YYYY-MM-DD) the admin has marked as skipped. Used by the skip_date anomaly. */
  skipDates?: string[];
  /**
   * Club-comparison privacy. Absent means NEVER ASKED — read it through
   * `normalizeStatsPrivacy` (lib/statsPrivacy.ts), which maps absence to
   * `{ clubComparison: true, promptedAt: null }` so existing members get the
   * first-run prompt once instead of silently defaulting into a comparison.
   * Unlike `pinHash` / `recoveryCode` this is NOT a strip-canary — the member
   * reads their own setting back via `GET /api/members/me`.
   */
  statsPrivacy?: StatsPrivacy;
  /**
   * The member's picture (lib/memberAvatar.ts). Additive: absent = the initial.
   * Returned by the roster and `members/me`, like the name beside it.
   */
  avatar?: MemberAvatar;
  /**
   * Account email for the email+password provider, normalized lowercase.
   * NARROW strip-canary: removed from every list and cross-member response,
   * but returned by `GET /api/members/me` for the caller's OWN record — the
   * same exception `statsPrivacy` already has, since Profile must be able to
   * show you which address you signed in with.
   */
  email?: string;
  /**
   * An address the member's club can reach them at (2026-11-11, spec Q3,
   * Grant: "yes"). NOT a way to sign in, and never checked: the member types
   * it (or the door's email is kept after approval) and may change or clear
   * it. Seen by the member (`GET /api/members/me`, their own) and by the
   * admins of a club they are on (`GET /api/members`'s admin read). Never in
   * a member-facing roster row (`rosterPublicRows` projects three fields).
   * Additive: older code ignores it, and deleting the account deletes the row.
   */
  contactEmail?: string;
  /** True only once a mailed verification link has actually been redeemed. */
  emailVerified?: boolean;
  /**
   * The address was proven by SIGNING IN through it: an email code, a reset
   * link, or a provider (Apple, Google) that verified it at sign-up. Not by
   * the confirmation link, whose click proves only that someone opened the
   * mail, and the mailbox's owner may click one they never asked for (Claude
   * Security, gap 2 of the 2026-11-17 scan). The first such proof takes the
   * account back from a password set before it (`lib/emailProof.ts`).
   * Additive: absent reads as never proven this way.
   */
  mailboxProven?: boolean;
  /** scrypt, self-describing format from lib/passwordHash.ts. STRIP-CANARY. */
  passwordHash?: string;
  /** SHA-256 of a single-use emailed token. 24h TTL. STRIP-CANARY. */
  emailVerification?: { hash: string; expiresAt: number };
  /** SHA-256 of a single-use emailed token. 1h TTL. STRIP-CANARY. */
  passwordReset?: { hash: string; expiresAt: number };
  /**
   * A 6-digit sign-in code sent to the member's email (`lib/emailCode.ts`,
   * docs/plans/one-way-in.md step 3): scrypt hash, 10-minute life, at most
   * five wrong tries, cleared when used. STRIP-CANARY.
   */
  emailCode?: { hash: string; expiresAt: number; attempts?: number };
  /**
   * DISPLAY ONLY — never authoritative. The `identities` container is the
   * source of truth; on a mismatch, believe `identities`. Exists so Profile can
   * render "Google connected" without a second round-trip.
   */
  linkedProviders?: ('google' | 'apple')[];
  /**
   * The clubs this account has asked to join through a club link and not yet
   * heard back from (docs/plans/one-way-in.md, step 4). A pointer only: the
   * request itself lives on the club (`Group.joinRequests`), and its state is
   * read from there. Lets the waiting screen answer "what did I ask for?" with
   * one point read instead of a scan of every club.
   */
  joinAsks?: { groupId: string; requestId: string; askedAt: string }[];
  /**
   * This account was a fresh sign-in an organiser linked to the imported name
   * it belonged to (docs/plans/one-way-in.md, step 4b): its identities moved
   * to `mergedInto`, and it is `active: false`. The phone still holding its
   * cookie is signed in as `mergedInto`, in `mergedInGroup`, on its next check.
   */
  mergedInto?: string;
  mergedInGroup?: string;
  /**
   * Made in no club (docs/plans/one-way-in.md, step 6): through a club's link,
   * where it asks, or inside Create a club. The hourly tick deletes an account
   * still in no club, with nothing waiting, 14 days after this
   * (`lib/strayAccounts.ts`); one that got into a club has the mark taken off.
   * Absent on every account made before step 6, which the sweep never touches.
   */
  noClubSince?: string;
  /**
   * Upgrade-nudge dismissal. Stored on the MEMBER, not localStorage — a
   * per-device dismissal would re-nag the same person on every device they own.
   */
  authNudge?: { dismissedAt: string | null };
}

export interface Alias {
  id: string;
  /**
   * An alias is a row in `clubSettings` since 2026-10-14
   * (`docs/plans/container-fold.md`); the kind is what tells it from the shop
   * sign and the gift cards sharing the container. Optional only for the rows
   * still in the old `aliases` container, which the copy route stamps.
   */
  kind?: 'alias';
  groupId?: string;
  appName: string;
  etransferName: string;
  /**
   * The member the bank name belongs to, when known — written by the payments
   * queue's "Remember" (2026-10-06). Account deletion finds an alias by it, and
   * by `appName` for the older rows that never carried one.
   */
  memberId?: string;
}

export interface BirdPurchase {
  id: string;
  groupId?: string;
  name: string;            // brand + model (e.g., "Victor Master No.3")
  tubes: number;
  totalCost: number;
  costPerTube: number;
  date: string;
  speed?: number;           // shuttle speed rating
  qualityRating?: number;    // 1-5, shuttle quality rating
  notes?: string;
  createdAt: string;
}

/**
 * A reel or a pack of sets of string bought for the club's stringing service
 * (docs/plans/string-inventory.md). A `kind: 'stringPurchase'` row in
 * `clubSettings` (PK `/id`, group-scoped) beside the gift cards — NOT its
 * own container: a shared-throughput Cosmos database refuses a 26th, and
 * the first cut's `stringStock` container was refused in production on
 * 2026-10-10. Metres are the unit everything is counted in: a reel is 200 m,
 * a set 10 m, and a job uses one set — `metresPerUnit` is what the admin
 * said the thing they bought holds, prefilled from the catalog when the
 * string is linked to it.
 */
export interface StringPurchase {
  id: string;
  groupId?: string;
  kind: 'stringPurchase';
  /** The offered-string label this stock is for, as the admin spelled it. */
  label: string;
  /** The catalog row, when the offered string is linked to one. */
  catalogId?: string;
  unit: 'reel' | 'set';
  units: number;
  metresPerUnit: number;
  totalCostCents: number;
  /** YYYY-MM-DD, the admin's date. */
  date: string;
  notes?: string;
  /**
   * The reel's colour, a reel colour id (`lib/stringPalette.ts`: a palette
   * id, `combo:<mains>+<crosses>` or `custom:<rrggbb>`). ADDITIVE and
   * optional: absent is "Mixed / not sure" — every purchase logged before
   * 2026-11-11 — and counts in the string's mixed pool
   * (docs/plans/string-stock-by-colour.md).
   */
  color?: string;
  createdAt: string;
  createdBy: string;
}

/**
 * A manual stock reconciliation. Stored in the same `birds` container as
 * purchases, discriminated by `type: 'adjustment'`. Lets an admin correct
 * the computed on-hand count (purchased − used) to match a physical recount
 * — broken tubes, gifts, miscounts, etc. `delta` is added to currentStock
 * (can be negative). `countedTotal` is the physical number the admin entered,
 * kept for the audit trail. Undo = delete the doc by id.
 */
export interface BirdAdjustment {
  id: string;
  groupId?: string;
  type: 'adjustment';
  delta: number;
  countedTotal: number;
  reason?: string;
  date: string;
  createdAt: string;
}

export interface Announcement {
  id: string;
  groupId?: string;
  text: string;
  time: string;
  editedAt?: string;
  sessionId: string;
}

export interface PlayerSkills {
  id: string;
  groupId?: string;
  sessionId: string;      // partition key
  name: string;           // player roster name — 1:1 with (sessionId, name)
  scores: Record<string, number>;  // ACE dimension id → 0..6
  updatedAt: string;
}

export interface Release {
  id: string;
  version: string;
  title: {
    en: string;
    'zh-CN': string;
  };
  body: {
    en: string;
    'zh-CN': string;
  };
  publishedAt: string;
  publishedBy: 'admin';
  editedAt?: string;
  env?: 'stable' | 'next' | 'dev';
}

// ---------------------------------------------------------------------------
// Value-hub Slice-0: equipment catalog, player gear, game results.
// Additive + optional per the CLAUDE.md schema rule (bpm-stable and bpm-next
// share one DB). Containers created lazily via `ensureContainer` on the first
// handler call, same pattern as `skills`.
// ---------------------------------------------------------------------------

export type EquipmentCategory =
  | 'racket'
  | 'string'
  | 'shoe'
  | 'shuttle'
  | 'bag'
  | 'grip';

export interface CatalogSource {
  /** Retailer label shown to the user (e.g. "Yumo", "RacquetGuys", "Amazon"). */
  retailer: string;
  url: string;
  /** Affiliate tag, if any. Null/absent = direct link, no monetization. */
  affiliateTag?: string | null;
}

export interface CatalogItem {
  id: string;
  /** Partition key — global catalog is partitioned by category for cheap per-category scans. */
  category: EquipmentCategory;
  brand: string;
  model: string;
  /** Manufacturer's suggested retail price in CAD. Optional — community items may not have MSRP. */
  msrp?: number;
  /** ACE skill stage range this item is appropriate for. `[1, 6]` = all stages. */
  skillRange: [number, number];
  /** Free-form category-specific spec map (e.g. racket → balance/weight/flex). Kept loose for now. */
  attributes?: Record<string, string | number>;
  /** Optional retailer links. Affiliate tags ship null in Slice-0 per Decision D. */
  sources?: CatalogSource[];
  /** Auto-curated catalog seed (e.g. from scripts/seed-equipment-catalog.mjs) vs admin-added. */
  seeded?: boolean;
  /** ISO timestamp the row was first persisted. Optional because seed entries
   *  legitimately don't know it — the catalog isn't a temporal event log.
   *  The API stamps this on admin-created rows; seed-imported rows leave it
   *  unset, and downstream readers must not rely on it for sort. */
  createdAt?: string;
}

export interface GearItem {
  /** Stable ID for this gear entry on the player's gear doc. */
  id: string;
  /** References CatalogItem.id; nullable so free-text "Other" entries can exist before admin promotes them. */
  catalogId: string | null;
  category: EquipmentCategory;
  /** Free-text label, used when catalogId is null. Otherwise mirrors CatalogItem.brand + model. */
  label: string;
  acquiredAt?: string;
  retiredAt?: string;
  /** String-specific: tension in lbs at last restring. */
  tensionLbs?: number;
  notes?: string;
  /** Racket-specific, and only for a racket the catalog does not have
   *  (`catalogId: null`): how the member says it feels. Each answer is
   *  optional ("Don't know" stores nothing). See `lib/racketFeel.ts`. */
  feel?: RacketFeel;
  /** Racket-specific: the member's string and overgrip colours, and for a
   *  typed-in racket its frame paint and head shape. See `lib/racketCustom.ts`. */
  look?: ItemLook;
  /** String-specific, and only for a HYBRID: the crosses string, when it is a
   *  different string from this item (the mains). Nested rather than a second
   *  string item on purpose: seven readers take "the member's string" as the
   *  active racket's string (`currentString`), and a crosses item would become it. Absent means
   *  one string throughout. See `lib/stringCrosses.ts`. */
  crosses?: StringCrosses;
  /** String-specific: the bag item id of the racket this string is ON
   *  (2026-11-05). Each racket keeps its own string and tension, so swapping
   *  rackets shows the new racket's string, not the last one added. Absent on
   *  a string written before then: it belongs to the active racket until the
   *  first swap pins it (`stringOn` / `pinLooseStrings` in `lib/activeRacket.ts`). */
  racketId?: string;
}

/** The crosses half of a hybrid stringing. */
export interface StringCrosses {
  catalogId: string | null;
  label: string;
  tensionLbs?: number;
}

/** How a member dresses their racket (`lib/racketCustom.ts` owns the palettes).
 *  Every field optional; absent means "as the model comes". */
export interface ItemLook {
  string?: string;
  wrap?: string;
  /** Typed-in rackets only: the maker decides a catalog racket's paint. */
  frame?: string;
  pattern?: 'shoulder' | 'tips' | 'chevron' | 'crown' | 'plain';
  shape?: 'isometric' | 'oval' | 'boxy';
}

/** The member's own description of a typed-in racket, in the catalog's words
 *  so the fit engine reads it exactly as it reads a catalog row. */
export type FeelBalance = 'Head-heavy' | 'Even' | 'Head-light';
export type FeelFlex = 'Stiff' | 'Medium' | 'Flexible';
export type FeelWeight = '3U' | '4U' | '5U';
export const FEEL_BALANCES: readonly FeelBalance[] = ['Head-heavy', 'Even', 'Head-light'];
export const FEEL_FLEXES: readonly FeelFlex[] = ['Stiff', 'Medium', 'Flexible'];
export const FEEL_WEIGHTS: readonly FeelWeight[] = ['3U', '4U', '5U'];
export interface RacketFeel {
  balance?: FeelBalance;
  flex?: FeelFlex;
  weight?: FeelWeight;
}

/** One restring, written by `lib/stringLog.ts`. Every field past `catalogId`
 *  is additive (2026-09-14); `tensionLbs` is absent until one is recorded. */
export interface StringLogEntry {
  at: string;
  tensionLbs?: number;
  /** CatalogItem.id for the string used, or null if not from catalog. */
  catalogId: string | null;
  stringItemId?: string;
  stringLabel?: string;
  /** The racket in play when it was strung. */
  racketItemId?: string;
  racketCatalogId?: string | null;
}

/**
 * The racket-fit questionnaire — what a fitting asks that a skill check-in
 * cannot tell us (`docs/superpowers/specs/2026-09-07-racket-fit-design.md`).
 * Asked, never inferred; every field optional and deletable via `PATCH null`.
 */
export type FitGoal = 'happy' | 'more_power' | 'more_control' | 'faster' | 'less_fatigue';
export type FitSwing = 'slow' | 'medium' | 'fast';
export type FitArmComfort = 'fine' | 'sometimes_sore' | 'often_sore';
export type FitGrip = 'G3' | 'G4' | 'G5' | 'G6';
/** "Mostly you play" (fit profile, Turn 3). Doubles / singles also set
 *  `playFormat`; the mixed answers and "all-around" leave the engines on
 *  `both`. Mixed splits into front and back court (Grant, Stats canvas,
 *  2026-10-20); a bare `mixed` from before the split is still read, never
 *  written, and the page asks it again. */
export type FitPlayStyle = 'doubles' | 'singles' | 'mixed' | 'mixed_front' | 'mixed_back' | 'any';
/** "Anything sore?" — HEALTH-ADJACENT, same handling as `fitArmComfort`. */
export type FitSoreness = 'elbow' | 'shoulder' | 'wrist' | 'none';
/** The fit profile's level scale. Pre-filled from the check-in level; stored
 *  only when the member moves it. */
export type FitLevelOption = '2.0' | '2.5' | '2.8' | '3.2' | '3.5+';
export const FIT_GOALS: readonly FitGoal[] = ['happy', 'more_power', 'more_control', 'faster', 'less_fatigue'];
export const FIT_SWINGS: readonly FitSwing[] = ['slow', 'medium', 'fast'];
export const FIT_ARM_COMFORTS: readonly FitArmComfort[] = ['fine', 'sometimes_sore', 'often_sore'];
export const FIT_GRIPS: readonly FitGrip[] = ['G3', 'G4', 'G5', 'G6'];
/** Every value the gear route accepts, the legacy `mixed` included. */
export const FIT_PLAY_STYLES: readonly FitPlayStyle[] = ['doubles', 'singles', 'mixed', 'mixed_front', 'mixed_back', 'any'];
/** What the page asks, in order. */
export const FIT_PLAY_STYLE_CHOICES: readonly FitPlayStyle[] = ['doubles', 'singles', 'mixed_front', 'mixed_back', 'any'];
export const FIT_SORENESS: readonly FitSoreness[] = ['elbow', 'shoulder', 'wrist', 'none'];
export const FIT_LEVEL_OPTIONS: readonly FitLevelOption[] = ['2.0', '2.5', '2.8', '3.2', '3.5+'];

export interface PlayerGear {
  /** Doc id — `gear-<memberId>` for easy lookup. */
  id: string;
  /** Partition key — one doc per member. */
  memberId: string;
  items: GearItem[];
  /** Id of the GearItem the player is currently using. A pointer rather than
   *  an `active` flag per item: a flag lets two rackets both claim active with
   *  no tiebreak. Absent on every doc written before the bag shipped —
   *  readers fall back to the first racket (see lib/activeRacket.ts). */
  activeRacketId?: string;
  /** "I mostly play" — drives the recommender's format scorer. Absent = 'both'.
   *  Additive and optional: bpm-stable and bpm-next share one database. */
  playFormat?: 'singles' | 'doubles' | 'both';
  /** Upper spend bound in CAD. Absent = no preference; the budget scorer stays
   *  neutral rather than penalising. Never a hard filter (spec D6). */
  budgetMaxCad?: number;
  /** "What would you change about your current racket?" Absent = not asked
   *  yet; the engine treats an anchored member with no goal as `happy`. */
  fitGoal?: FitGoal;
  /** Swing speed / hitting feel. Sets the flex CEILING — the injury axis. */
  fitSwing?: FitSwing;
  /** fit-5: the balance a member with NO racket to anchor on asked for, in
   *  the same words a typed-in racket's feel uses. Read only unanchored; the
   *  page asks it only while nothing in the bag can anchor. */
  fitBalance?: FeelBalance;
  /** HEALTH-ADJACENT. Optional, deletable via `PATCH null`, disclosed in
   *  `legal.privacy`, STRIPPED from the public gear GET for anyone but the
   *  owner or an admin, and purged with the doc (`lib/memberPurge.ts`). */
  fitArmComfort?: FitArmComfort;
  fitGrip?: FitGrip;
  /** Fit profile (Turn 3). Every one optional, and additive. */
  fitPlayStyle?: FitPlayStyle;
  /** HEALTH-ADJACENT: stripped from the gear GET like `fitArmComfort`. */
  fitSoreness?: FitSoreness;
  fitLevelOverride?: FitLevelOption;
  /** Overgrips on the handle: 0 or 2. */
  fitOvergrips?: number;
  /** Upper bound for a STRING in CAD. Advisory in the pairing engine's value
   *  scorer, never a hard filter — same rule as `budgetMaxCad`. */
  stringBudgetMaxCad?: number;
  /** ISO — stamped by the route on any write that touches a fit field, so an
   *  answer can be dated against the check-in it is paired with. */
  fitUpdatedAt?: string;
  /** RESPONSE-ONLY, never stored: set by the gear GET when it stripped
   *  `fitArmComfort` for a caller who is not the owner or an admin. Lets the
   *  owner on a lapsed session see "answered, sign in to change it" rather
   *  than a false "not answered". */
  fitArmComfortRedacted?: boolean;
  /** String-tension history. Drives the "time to restring" refresh nudge in P7. */
  stringLog?: StringLogEntry[];
  /** Sessions logged since current shoes were acquired — drives shoe-mileage nudge. */
  shoesMileageSessions?: number;
  updatedAt: string;
}

export interface GameResult {
  id: string;
  groupId?: string;
  /** Partition key. */
  sessionId: string;
  /** 1-indexed for the human-readable label; not used as a join key. Optional — Slice-0 logger doesn't capture it. */
  courtNumber?: number;
  teamA: string[];
  teamB: string[];
  scoreA: number;
  scoreB: number;
  /** Who logged the result — player name (self-report) or 'admin' (admin-logged). */
  loggedBy: string;
  loggedAt: string;
}

/**
 * One recorded engagement interaction (`events` container, PK `/memberId`).
 *
 * Written per-event, never upserted: the Value-Hub Slice-0 kill-criterion asks
 * whether a member interacted "more than once", which needs the history rather
 * than a latest-state row.
 */
export interface EngagementEvent {
  id: string;
  groupId?: string;
  /** Partition key. From the member_session cookie, so it can't be spoofed. */
  memberId: string;
  /** Display name at the time of the event — convenience for readouts. */
  name: string;
  /** Allowlisted in app/api/events/route.ts; not free text. `pick_served` is
   *  written SERVER-SIDE by /api/recommend and refused from the client. */
  kind: EngagementKind;
  /** ISO 8601. Sortable as a plain string, so range queries are string compares. */
  at: string;
  /** The pick a `pick_*` event is about. Additive; absent on `rec_card_tap`. */
  catalogId?: string;
  /** Which engine produced the pick, so the feedback read can split by version. */
  engineVersion?: string;
  /** `pick_rated` only. */
  rating?: 'up' | 'down';
  category?: 'racket' | 'string';
  /** `checkin_open` only — which door opened the check-in ('strip' | 'trend' |
   *  'learn'). Additive and optional: an event written before this existed has
   *  none, and the Slice-0 reader counts those under 'unknown' rather than
   *  dropping them. */
  source?: string;
  /** `tab_view` only — one of USAGE_TABS. Additive. */
  tab?: string;
  /** `app_open` only — one of USAGE_PLATFORMS. Additive. */
  platform?: string;
  /** `client_error` only — one of ERROR_WHERES. Additive. */
  where?: string;
  /** `sign_in` only — one of SIGN_IN_VIAS. Additive. */
  via?: string;
  /** `app_ready` only: milliseconds from the page starting to the first screen filled in. Additive. */
  ms?: number;
  /** `app_ready` only: milliseconds to the launch screen leaving. Additive. */
  launchMs?: number;
  /** `app_ready` only — one of APP_STARTS. Additive. */
  start?: string;
  /** `guide_feedback` only: the guide's slug (`lib/helpGuides.ts`). Additive. */
  guide?: string;
  /** `guide_feedback` only: 'yes' or 'no'. Additive. */
  answer?: string;
}

/** One source of truth for the kinds is `lib/events.ts`; this union is
 *  derived from its two lists so the type and the runtime allowlist cannot
 *  drift apart. */
export type EngagementKind = import('./events').ClientKind | import('./events').ServerKind;

/**
 * A racket handed to a stringer.
 *
 * Partitioned by `/memberId`, mirroring `playerGear`: a player reading their
 * own jobs — the hot path once the player side ships — is then a single-
 * partition query, and their gear and their jobs sit together. The bench's
 * "all open jobs" read is cross-partition, which is the right trade because a
 * bench holds a handful of jobs while a season holds hundreds.
 *
 * `memberName`, `racketLabel` and `stringLabel` are DENORMALISED on purpose.
 * The bench list must render without a lookup per row, and — more importantly —
 * a job is a record of what was actually strung. If a player later renames
 * themselves or retires that racket from their bag, the job must still say what
 * sat on the shelf, so these are snapshots rather than live references.
 */
export interface StringingJob {
  /** Random hex doc id. NOT the printed number — see `formatJobNo`. */
  id: string;
  groupId?: string;
  /** Partition key: the player the racket belongs to. */
  memberId: string;
  /** Human-facing tag, e.g. `J-0042`. Unique-ish, cosmetic, never an id. */
  jobNo: string;
  /** Snapshot of the player's name at intake. */
  memberName: string;
  /** Which admin owns the job — drives the bench's Mine / All filter. Null
   *  means unclaimed, which is legitimate: a job can be logged before anyone
   *  has said they will string it. */
  stringerId: string | null;
  stringerName: string | null;
  /** When a stringer first took the job (claimed or was assigned), ISO.
   *  Additive since 2026-11-11; absent on older jobs and on any never taken. */
  claimedAt?: string;
  /** One ISO stamp per "still waiting" nudge sent while the job sat at
   *  `requested` (48 hours, then 3 days; docs/plans/stringing-request-nudge.md).
   *  Stamped BEFORE each send, so a job is never nudged twice. Additive since
   *  2026-11-12; absent on every job never nudged. */
  requestNudgedAt?: string[];
  status: StringingStatus;
  racketLabel: string;
  stringLabel: string;
  /** The colour the player asked for, when the string comes in more than one
   *  (docs/design/strings-shelf-spec.md). A SEPARATE field on purpose: stock
   *  is matched by `labelKey(stringLabel)`, so "BG80 · Yellow" in the label
   *  would stop the job counting against its reel. Absent = not chosen. */
  stringColor?: string;
  /** The player brought the string (the request sheet's "I have my own", or
   *  the bench marking it): the job uses no set from the club's shelf
   *  (docs/plans/string-stock-audit-fixes.md). Additive since 2026-11-15;
   *  absent on every older job, which counts as the club's string. */
  ownString?: boolean;
  tensionMains: number;
  tensionCrosses: number;
  /** Free text, e.g. "Zach · 2 strings, 4 knots". A note, not an enum: the
   *  method is a fact about how this club strings, not a setting to configure. */
  method: string;
  /** The price. A player sees it on their OWN job, exactly, as `quote`
   *  (docs/plans/stringing-canvas-redesign.md, Grant 2026-10-28: "dont hide");
   *  a stringer who is not an admin never does (`toStringerJob`). */
  priceCents: number | null;
  /**
   * WHY THERE IS NO CHARGE, when that is a decision and not a gap
   * (docs/plans/stringing-job-kinds.md; Grant, 2026-12-04: "Some are discounted
   * some are offered free", "Some are for my own rackets"). `'free'` is a
   * restring given away; `'mine'` is the stringer's own racket. Absent on a
   * paid job and on every job from before, where no price still means "not
   * priced yet". Read only through `noChargeOf` (`lib/stringingCharge.ts`):
   * it means something only while the job carries no price. Additive.
   */
  noCharge?: 'free' | 'mine';
  /**
   * What the shelf charged for this string on the day the price was set, in
   * cents, so a lower price reads as a discount GIVEN and a later change to
   * the shelf's prices cannot move a month that is over. Written with the
   * price by the server (`lib/stringingListPrice.ts`); absent when the shelf
   * had no price for the string, and on every job from before. Additive.
   */
  listCents?: number;
  /** ISO date the racket is promised back. */
  readyBy: string | null;
  /** Set when the player accepts the quote. */
  acceptedAt: string | null;
  paidAt: string | null;
  /**
   * HOW it was paid, like `Player.paidVia` (2026-11-16, docs/plans/money-audit.md,
   * transparency item 1). Additive; absent on a job paid before this existed,
   * which the backfill and the money view read as `manual`. Cleared with
   * `paidAt` on every un-pay. The ledger still keys the payment on `paidAt`.
   */
  paidVia?: 'manual' | 'etransfer' | 'credit' | 'card';
  /** The `payments` doc that paid it (`etransfer`), or the Stripe Checkout Session id (`card`). */
  paymentId?: string;
  /**
   * The Stripe Checkout Session that paid this job by card
   * (docs/plans/card-pay-prototype.md). Additive; absent = paid another way or
   * unpaid. The ledger still keys the payment on `paidAt`, as for every via.
   */
  cardPaymentId?: string;
  /** The Checkout Session whose card payment for this job was refunded in Stripe, putting it back to unpaid. */
  refundedPaymentId?: string;
  /** The Checkout Session whose card payment for this job was disputed (a chargeback), putting it back to unpaid until the dispute is won. */
  disputedPaymentId?: string;
  /** Session the racket changes hands at, when there is one. */
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Append-only audit of every status change, so a correction is visible
   *  rather than silent — this is what lets `canTransition` stay permissive. */
  history: { status: StringingStatus; at: string; by: string | null }[];
  /**
   * Off the bench, not gone. Absent or null means live.
   *
   * Deliberately NOT a `StringingStatus`. Adding an `'archived'` member to
   * `STRINGING_FLOW` would have to be handled in seven places — the flow array,
   * `playerStageFor`, `OPEN_STATUSES`, `BILLABLE_STATUSES`, the bench's `TONE`
   * table, `dueFor` and `INTERRUPTING_STAGES` — and four of those are plain
   * arrays that fail SILENTLY on an unhandled member. Archiving is orthogonal
   * to where a racket is in the process, so it gets its own field, mirroring
   * `Player.removed` / `removedAt`.
   *
   * Money is unaffected: `isBillable` never reads this, so archiving an unpaid
   * job does not quietly forgive it. Only deleting does that, and deleting says
   * so.
   */
  archivedAt?: string | null;
  /** The PLAYER cancelled the request before handing the racket over
   *  (`POST /api/stringing/jobs/[id]/cancel`, only while `requested`). The job
   *  is archived in the same write; this says who took it off the bench and
   *  when. Absent or null: nobody cancelled it. */
  cancelledAt?: string | null;
  /**
   * Pinned to the top of the bench. Absent or null means unpinned.
   *
   * A timestamp rather than a boolean, so two pinned jobs still have an order
   * between them — and so "when did this become urgent" is answerable later.
   */
  prioritizedAt?: string | null;
  /**
   * A change the stringer has proposed and the player has not answered yet.
   *
   * Held HERE rather than applied, which is the whole mechanism: `isBillable`
   * reads `priceCents`, so while a new price lives only in this field the
   * balance card cannot show a figure nobody agreed to. Cleared on both
   * answers — accepting applies it, declining discards it.
   */
  pendingEdit?: PendingEdit | null;
  /** Set when the player said no. Kept after `pendingEdit` is cleared so the
   *  bench can show that the old price stands BECAUSE someone refused, rather
   *  than because nothing was ever asked. */
  pendingEditDeclinedAt?: string | null;
  /**
   * A racket for someone who is NOT on the club's roster (docs/plans/
   * stringing-walk-ups.md, 2026-11-12). `memberId` is then a synthetic
   * `~walkup:<hex>` partition key minted by the server, never a member, and
   * `memberName` is the name the stringer typed. Additive; absent on every
   * member's job. Nothing is ever sent to a walk-up, and a change to their job
   * applies at once (there is nobody in the app to confirm it).
   */
  walkUp?: boolean;
  /** The walk-up's phone or email, as typed (trimmed, ≤ 120). Personal data:
   *  admins and the assigned stringer only, never a player response or a push.
   *  Absent when none was given. */
  walkUpContact?: string;
  /**
   * The two automatic emails a walk-up with an EMAIL contact gets (2026-11-12,
   * docs/plans/stringing-walk-ups.md): `spec` when the job is saved, `ready`
   * when it first moves to ready. Each is stamped AFTER its send with the
   * outcome, so the job page can say "Sent 3:04 PM" and neither a retry nor a
   * second move to ready repeats an email that went. Additive; absent on every
   * member's job and on a walk-up with a phone number or no contact.
   */
  walkUpEmails?: { spec?: WalkUpEmailStamp; ready?: WalkUpEmailStamp };
  /**
   * WHEN THE JOB BECOMES MONEY OWED (`docs/plans/stringing-invoice.md`).
   * `'invoice'`: only once the stringer or an organiser sends the invoice.
   * Stamped at creation while `NEXT_PUBLIC_FLAG_STRINGING_INVOICE` is on.
   * Absent (every older job, and every job made while the flag is off): at
   * Ready, as it always was. Read only through `invoiceGateOpen`. Additive.
   */
  billOn?: 'invoice';
  /** The invoice, once sent. Additive; absent until the first send. */
  invoice?: StringingInvoice;
}

export interface StringingInvoice {
  /** `INV-0006` for job `J-0006`: one per job. */
  no: string;
  /** The price it was sent at, in cents. A later re-price shows "changed since invoiced". */
  amountCents: number;
  /** The first send. Billing (for a `billOn: 'invoice'` job) starts here. */
  sentAt: string;
  /** The latest send: a resend moves this, never `sentAt`. */
  lastSentAt: string;
  /** Who sent it (member id), for the day-7 reminder. Null for an unknown sender. */
  sentBy: string | null;
  /** How many times it was sent, the first included. */
  sends: number;
  /** Day-3 reminder to the player, stamped BEFORE the push. */
  playerRemindedAt?: string;
  /** Day-7 reminder to the sender, stamped BEFORE the push. */
  senderRemindedAt?: string;
}

/** One automatic email to a walk-up: when it was tried, and whether it went. */
export interface WalkUpEmailStamp {
  at: string;
  ok: boolean;
  /**
   * A send CLAIMED but not finished (2026-11-12): written under the job's etag
   * BEFORE the send, and replaced by the outcome after it. While it is recent
   * (`walkUpEmailInFlight`), a second "Send again" or a second move to ready
   * sends nothing, because `ok: false` alone reads exactly like a failure.
   * Additive; absent on every finished stamp.
   */
  sending?: boolean;
}

/**
 * The fields of a proposed change. Only what actually differs is present —
 * absent means unchanged, which is what lets the player's prompt render a diff
 * rather than a form.
 *
 * Price and spec travel together in ONE proposal on purpose. Restringing at a
 * different tension usually costs something different, and asking twice about
 * one racket teaches people to dismiss the asking.
 */
export interface PendingEdit {
  racketLabel?: string;
  stringLabel?: string;
  tensionMains?: number;
  tensionCrosses?: number;
  priceCents?: number | null;
  proposedAt: string;
  /** The admin who proposed it. Never sent to the player — they are told the
   *  club changed something, not which volunteer typed it. */
  proposedBy: string | null;
  /** Why, in the stringer's own words ("BG80 is out until next week…"),
   *  trimmed, at most `PROPOSAL_REASON_MAX` characters; absent when they gave
   *  none. Additive (2026-11-12). The player sees it on "A change to confirm";
   *  it is not a CHANGE, so a proposal of a reason alone is `no_change`. */
  reason?: string;
}

/**
 * What a STRINGER is allowed to see of a job assigned to them.
 *
 * The spec and nothing else. No `priceCents`, no `paidAt`, and a pending
 * change only without its price — what the club charges is not the business of the person putting string on
 * the racket, and the strip-canary rule applies to them exactly as it does to
 * a player. It DOES carry `status`, unlike the player view: they are working
 * the bench, so they get the bench's vocabulary.
 */
export interface StringerJob {
  id: string;
  jobNo: string;
  /** Needed as the partition key when they PATCH their own job's status. */
  memberId: string;
  memberName: string;
  status: StringingStatus;
  racketLabel: string;
  stringLabel: string;
  stringColor?: string;
  /** The player's own string goes in, not one from the reel. Absent = the club's. */
  ownString?: boolean;
  tensionMains: number;
  tensionCrosses: number;
  method: string;
  readyBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** A change waiting on the player, WITHOUT its money (2026-11-12): the
   *  stringer's list says "Waiting on Lin" and what was suggested, and holds
   *  its button until the player answers. Absent when nothing is pending. */
  pendingEdit?: StringerPendingEdit | null;
  /** Someone not on the roster (docs/plans/stringing-walk-ups.md). Additive. */
  walkUp?: boolean;
  /** Their phone or email — on the assigned stringer's own queue only, never
   *  on the "Waiting for a stringer" list every stringer sees. */
  walkUpContact?: string;
  /**
   * The invoice, on the stringer's OWN queue only (docs/plans/stringing-invoice.md):
   * the one place a stringer who is not an admin sees a price, for their own
   * finished job, so they can check it before they send. Additive.
   */
  invoice?: import('./stringingInvoiceView').InvoiceView;
}

/** A pending change as a stringer may see it: the player's diff minus price. */
export type StringerPendingEdit = Omit<PlayerPendingEdit, 'priceFrom' | 'priceTo'>;

/** What a PLAYER is allowed to see of their own job. Note what is missing:
 *  `stringerId`, and the bench's `status` vocabulary. */
export interface PlayerStringingJob {
  id: string;
  jobNo: string;
  stage: PlayerStage;
  stageIndex: number;
  racketLabel: string;
  stringLabel: string;
  stringColor?: string;
  tensionMains: number;
  tensionCrosses: number;
  method: string;
  /** The quoted price in dollars, exact, or null when not priced yet. It
   *  replaced a $4 band ("$28–32") on 2026-10-28 — a player was shown a range
   *  for a figure the stringer had already written down. */
  quote: number | null;
  /** The stringer decided there is no charge (docs/plans/stringing-job-kinds.md). */
  free?: true;
  /** The exact amount owed, in dollars, once the job is billable — finished,
   *  priced and unpaid. Null at every other point. See lib/stringingBilling.ts. */
  amountDue: number | null;
  readyBy: string | null;
  paid: boolean;
  /**
   * A change waiting on this player's answer, or null.
   *
   * `priceFrom` / `priceTo` are exact dollars, like `quote`. It appears only
   * while a proposal is outstanding, and only for the fields actually being
   * changed.
   */
  pendingEdit: PlayerPendingEdit | null;
  createdAt: string;
  updatedAt: string;
  /** Sent invoice: its number and when it first went (docs/plans/stringing-invoice.md). Additive. */
  invoice?: { no: string; sentAt: string };
}

/** How one string suits a member's own racket — `GET /api/stringing/fit`
 *  (docs/plans/stringing-canvas-redesign.md, Decision 9). */
export type FitVerdict = 'good_match' | 'worth_a_look' | 'not_for_frame';

export interface StringFit {
  /** "Yonex Astrox 88D Pro" — the frame the pairing was scored against. */
  racket: string;
  verdict: FitVerdict;
  /** The engine's first reason, or null when it gave none / rejected the pair. */
  reason: string | null;
  frameTension: [number, number] | null;
  stringTension: [number, number] | null;
  /** The player's level as the string engine reads it. */
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  /** The catalog's level line for the string, e.g. "Intermediate", verbatim. */
  stringLevel: string | null;
}

/** One of the caller's own rackets the strings map can be matched to
 *  (`GET /api/stringing/fit?ids=`, docs/plans/map-racket-choice.md). */
export interface FitRacketChoice {
  /** The racket's id in the member's own bag (`GearItem.id`): what the
   *  route's `racket` parameter takes. Never a catalog id. */
  id: string;
  /** "Yonex Astrox 88D Pro", from the catalog. */
  name: string;
  /** The racket's catalog row, for its picture in the sheet. The member's
   *  own, as their gear read already shows it; never an input to the route. */
  catalogId?: string;
  /** The racket in play: what the map is matched to with no choice made. */
  inPlay: boolean;
}

/** The diff a player is asked to agree to. No stringer, no memberId, no
 *  proposer — just what changes, from what, to what. */
export interface PlayerPendingEdit {
  proposedAt: string;
  racketFrom?: string;
  racketTo?: string;
  stringFrom?: string;
  stringTo?: string;
  tensionFrom?: string;
  tensionTo?: string;
  /** Exact dollars. See the note above. */
  priceFrom?: number | null;
  priceTo?: number | null;
  /** The stringer's note on why, when they wrote one (`PendingEdit.reason`). */
  reason?: string;
}

/**
 * One Web Push subscription = one browser on one device. A member who uses a
 * phone and a laptop has two docs.
 *
 * Deliberately its OWN container (`pushSubscriptions`, PK `/memberId`) rather
 * than an array on `Member`: `Member` is read on hot paths by both deployments,
 * and a per-device array would turn it into a write-contention hot doc. A new
 * container also cannot break bpm-stable, which satisfies the additive-only
 * schema rule for the shared DB.
 */
export interface PushSubscriptionDoc {
  id: string;
  /** Partition key. Always taken from the member_session cookie, NEVER from
   *  the request body — member names are enumerable (security rule 12). */
  memberId: string;
  /** Denormalized for legibility in admin/debug reads, same as kudos.recipientName. */
  memberName: string;
  /**
   * Which transport this device speaks. ABSENT MEANS WEB — every doc written
   * before the native shell has no platform and carries endpoint+keys. `ios`
   * and `android` docs carry `token` (an FCM registration token; Firebase
   * relays to APNs for iOS) and no endpoint. Additive, so a rollback to code
   * that only knows web-push simply skips the native docs.
   */
  platform?: 'web' | 'ios' | 'android';
  /** The push service URL (web only). Treated as a credential: never returned to a client. */
  endpoint?: string;
  /** FCM registration token (native only). A send credential, like `endpoint`. */
  token?: string;
  /** sha256 of the credential — `endpoint` for web, `token` for native — hex.
   *  The dedup/lookup key for BOTH, so eviction and DELETE are one path. Safe
   *  to log, unlike the credential itself. The name predates native. */
  endpointHash: string;
  keys?: { p256dh: string; auth: string };
  /** Truncated user-agent, so "which device is this?" is answerable when revoking. */
  ua?: string;
  createdAt: string;
  /** Bumped on re-subscribe. Also the eviction order when a member exceeds the device cap. */
  lastSeenAt: string;
  /**
   * The app's language on this device when it subscribed, refreshed when the
   * member switches language (`PATCH /api/push/subscribe`). A push is written
   * in it (audit, 2026-11-05). Additive: absent means English, which is what
   * every push said before.
   */
  locale?: 'en' | 'zh-CN';
  lastSuccessAt?: string;
  /** Incremented on transient send failures (429/5xx). A 404/410 deletes the
   *  doc outright instead — that status means the subscription is truly gone. */
  failureCount?: number;
  /** Phase 2 per-type opt-out. Absent = subscribed to everything. */
  topics?: string[];
}
