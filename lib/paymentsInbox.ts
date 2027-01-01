/**
 * THE PAYMENTS INBOX — the server half of "the system knows who paid"
 * (docs/plans/payments.md, Phase 1).
 *
 *   key      — the per-club secret the admin's Apps Script sends. Stored as a
 *              sha256 in the club's `clubSettings` doc, shown in plaintext
 *              exactly once, at minting. It carries its group (`<groupId>.<hex>`)
 *              because the script has no cookie to say which club it is.
 *   ingest   — one forwarded email → one `payments` doc, matched or queued.
 *   assign   — the admin's one tap on a queued payment.
 *
 * A payment marks rows the SAME way an admin's tap does (`paid: true`), plus
 * the additive `paidAt` / `paidVia` / `paymentId`, so no reader of `paid`
 * changes. A row already paid or covered by the time a payment lands is left
 * alone and the allocation is dropped — two paths racing to mark the same row
 * must not let the second one quietly move money onto it.
 */
import { membersFirstOpen, type WindowedSession } from './membersFirst';
import { groupNamedByKey, keyMatchesHash, newClubKey, sha256Hex as sha256 } from './clubKey';
import { ensureContainer, getActiveSessionId } from './cosmos';
import { defaultMaxPlayers } from './defaults';
import { groupDocId, groupScope, type GroupScope } from './groupScope';
import { ensureClubSettings } from './stringingShop';
import { parseInteracEmail, type RawInteracEmail } from './etransferParse';
import { clubPayTo } from './payTo';
import { decideMatch, allocateAmount, type MatchCandidate } from './etransferMatch';
import { computeOwed, computeOwedForRoster, owedLines, settledLines, type OwedLine, type RosterOwed, type UnpaidSession } from './owedBalance';
import { resolveIdentity } from './playerIdentity';
import { rosterMembers } from './roster';
import { dueRemindersFrom } from './paymentReminders';
import { mirrorPaid, mirrorStringingChanged } from './ledgerMirror';
import type { Mismatch } from './ledgerReconcile';
import { isFlagOn } from './flags';
import type { EtransferPayment, PaymentAllocation, Player, StringingJob } from './types';
import { createAlias, readAliases } from './aliases';

export const PAYMENTS_SETTINGS_ID = 'payments-inbox';
export function paymentsSettingsId(groupId: string): string {
  return groupDocId(groupId, PAYMENTS_SETTINGS_ID);
}

/**
 * Unpaid SETTLED sessions at which a sign-up waits on the list. 0 = off, and
 * off is the default: the hold is opted into from the admin card, after the
 * admin has seen who it would hold today. Production carries months of rows
 * that were ticked by hand or never ticked at all, and switching it on with
 * the inbox would have waitlisted people for debts already paid in cash.
 */
export const DEFAULT_HOLD_AFTER_UNPAID = 0;
/** What the admin card offers when the hold is switched on. */
export const SUGGESTED_HOLD_AFTER_UNPAID = 2;

export interface PaymentsSettingsDoc {
  id: string;
  keyHash?: string;
  keyCreatedAt?: string;
  lastReceivedAt?: string;
  holdAfterUnpaid?: number;
  /** Payment reminders (Phase 1b). Absent = off. */
  remindersOn?: boolean;
  /** The day's payments run (`lib/paymentsDaily.ts`): reminders and the ledger check. Staleness shows on the card. */
  lastReminderRunAt?: string;
  /** The last ledger reconcile (`lib/ledgerReconcile.ts`): ids and cents only, never names. Absent = never run. */
  lastReconcileAt?: string;
  lastReconcileChecked?: number;
  lastReconcileUnlisted?: number;
  lastReconcileMismatches?: Mismatch[];
  /** The stored list was cut to `STORED_MISMATCH_CAP`. */
  lastReconcileTruncated?: boolean;
}


export function ensurePayments(): Promise<void> {
  return Promise.all([ensureContainer('payments', '/id'), ensureClubSettings()]).then(() => undefined);
}

export async function readPaymentsSettings(groupId: string): Promise<PaymentsSettingsDoc | undefined> {
  await ensurePayments();
  return groupScope(groupId).read<PaymentsSettingsDoc>('clubSettings', paymentsSettingsId(groupId));
}

/** Mint (or rotate) the club's key. The ONLY time the plaintext exists. */
export async function mintPaymentsKey(groupId: string): Promise<string> {
  const { key, keyHash } = newClubKey(groupId);
  const existing = await readPaymentsSettings(groupId);
  await groupScope(groupId).upsert<PaymentsSettingsDoc>('clubSettings', {
    ...(existing ?? { id: paymentsSettingsId(groupId) }),
    keyHash,
    keyCreatedAt: new Date().toISOString(),
  });
  return key;
}

/**
 * The group a presented key belongs to, or `null`. Hashed both sides and
 * compared in constant time (security rule 11). A malformed key and a wrong
 * key are the same `null`.
 */
export async function groupForPaymentsKey(provided: string | null): Promise<string | null> {
  const groupId = groupNamedByKey(provided);
  if (!groupId || !provided) return null;
  const doc = await readPaymentsSettings(groupId);
  return keyMatchesHash(provided, doc?.keyHash) ? groupId : null;
}

/**
 * Everyone the sender's name could be, with what each owes.
 *
 * An e-transfer carries the sender's LEGAL name ("BRUCE WAYNE"), which is
 * rarely the name the club uses ("Bruce W."). The `aliases` table is the
 * bridge — and every "remember this name" tap in the queue grows it, which is
 * what moves a club from mostly-queued to mostly-automatic.
 */
/**
 * The roster name a memo carries, if it carries one. The club's receipt memo
 * template is `{group} {date} - {name}` — a real one read "BPM Oct 1 - Gary",
 * from a sender whose legal name was something else entirely — so the name
 * after the last dash is the strongest single clue there is. Returned only
 * when it is EXACTLY a roster name; a guess is not a clue.
 */
export function memoRosterName(memo: string | null, rosterNames: readonly string[]): string | null {
  if (!memo) return null;
  const tail = memo.split(/\s[-\u2013\u2014]\s?|\s?[-\u2013\u2014]\s/).pop()?.trim().toLowerCase() ?? '';
  const whole = memo.trim().toLowerCase();
  for (const name of rosterNames) {
    const n = name.trim().toLowerCase();
    if (n && (n === tail || n === whole)) return name;
  }
  return null;
}

export async function candidatesFor(
  scope: GroupScope,
  senderName: string | null,
  memo: string | null = null,
): Promise<MatchCandidate[]> {
  if (!senderName) return [];
  const lower = senderName.trim().toLowerCase();
  const aliases = await readAliases(scope);
  const roster = await rosterMembers(scope.groupId);
  // Every clue, with how strong it is (F18). `strong` is a remembered alias
  // or the memo; a roster name that merely equals the bank's is not, because
  // any member can rename themselves to it.
  const clues: Array<{ memberId?: string; name: string; strong: boolean }> = [];
  for (const a of aliases) {
    if (typeof a.etransferName !== 'string' || a.etransferName.trim().toLowerCase() !== lower || !a.appName) continue;
    if (a.memberId) {
      // BY ID, not by the alias's name text: an alias keyed on a name would
      // follow the NAME to whoever holds it after a rename (F18).
      const held = roster.find((r) => r.member.id === a.memberId);
      if (held) clues.push({ memberId: held.member.id, name: held.member.name.trim(), strong: true });
    } else {
      // An alias from before aliases carried an id: an admin confirmed it.
      clues.push({ name: a.appName.trim(), strong: true });
    }
  }
  for (const { member } of roster) {
    if (member.name.trim().toLowerCase() === lower) clues.push({ memberId: member.id, name: member.name.trim(), strong: false });
  }
  // The memo is a third, independent clue. When it names the same person the
  // sender resolves to, the dedupe below makes it one candidate; when it names
  // SOMEONE ELSE ("Bruce paid for Gary"), that is two candidates and a person
  // decides — exactly the case that should not be automatic. It is WEAK: it
  // is matched against roster names, which members set themselves, so a
  // member renamed to the name in someone's memo would be its only match
  // (F18 review). It still names who to suggest, and splits a payer from the
  // person they paid for.
  const fromMemo = memoRosterName(memo, roster.map((r) => r.member.name));
  if (fromMemo) clues.push({ name: fromMemo.trim(), strong: false });

  const byPerson = new Map<string, MatchCandidate>();
  for (const clue of clues) {
    const rosterHit = clue.memberId
      ? roster.find((r) => r.member.id === clue.memberId)
      : roster.find((r) => r.member.name.trim().toLowerCase() === clue.name.toLowerCase());
    const identity = rosterHit
      ? await resolveIdentity({ memberId: rosterHit.member.id }, scope.groupId)
      : await resolveIdentity({ name: clue.name }, scope.groupId);
    const key = identity.memberId ?? `name:${clue.name.toLowerCase()}`;
    const seen = byPerson.get(key);
    if (seen) {
      if (clue.strong) seen.nameOnly = false;
      continue;
    }
    const balance = await computeOwed(scope, identity);
    byPerson.set(key, {
      memberId: identity.memberId,
      name: rosterHit?.member.name ?? clue.name,
      // Frozen lines only: an unsettled estimate is never paid without a
      // person looking (`settledLines`). A payment of the whole Home total
      // that includes one goes to the queue as an amount mismatch.
      lines: settledLines(balance, identity.memberId),
      nameOnly: !clue.strong,
    });
  }
  return [...byPerson.values()];
}

const toAllocation = (l: OwedLine): PaymentAllocation => ({ kind: l.kind, ref: l.ref, pk: l.pk, amountCents: l.amountCents, lineCents: l.amountCents });

/**
 * Spread what is left of a transfer over the lines an admin chose, oldest
 * first (docs/plans/paid-amount.md). A session line takes what is left of
 * the money, down to a part of itself; a stringing line is paid whole or
 * left for the next payment (a job has no part-paid state). With no amount
 * on the payment (an unreadable email) every line is taken whole, as before.
 */
export function spreadOverLines(lines: PaymentAllocation[], budgetCents: number | null): PaymentAllocation[] {
  if (budgetCents === null) return lines;
  const out: PaymentAllocation[] = [];
  let left = budgetCents;
  for (const l of lines) {
    const whole = l.lineCents ?? l.amountCents;
    if (left <= 0) break;
    if (l.kind === 'stringing') {
      if (left < whole) continue;
      out.push({ ...l, amountCents: whole });
      left -= whole;
    } else {
      const got = Math.min(whole, left);
      out.push({ ...l, amountCents: got });
      left -= got;
    }
  }
  return out;
}

/**
 * Mark each allocated line paid. Returns the allocations that actually landed;
 * a row already paid, covered or gone is skipped (see the header) — and so is
 * a line that no longer owes the amount the allocation was made for (a
 * re-settle between match and write; audit gap 8, 2026-11-16): paying $45 of
 * line with a $30 transfer is a guess, and the card path has refused it all
 * along. The caller sees the shortfall and leaves the payment in the queue.
 */
export async function applyAllocations(
  scope: GroupScope,
  allocations: PaymentAllocation[],
  paymentId: string,
  /** How the money came. A card review row assigned by hand is still card money, under its Checkout id. */
  via: 'etransfer' | 'card' = 'etransfer',
): Promise<PaymentAllocation[]> {
  const now = new Date().toISOString();
  const landed: PaymentAllocation[] = [];
  for (const a of allocations) {
    if (a.kind === 'session') {
      const row = await scope.read<Player & Record<string, unknown>>('players', a.ref, a.pk);
      if (!row || row.paid === true || row.writtenOff === true) continue;
      // What the line still owes: a FROZEN bill less what was received so
      // far; an unsettled estimate is what it was when matched (an admin
      // assigning one by ref is a person deciding, see `resolvePayment`).
      const frozen = typeof row.settledAt === 'string';
      const remaining = frozen ? Math.round((row.owedAmount ?? 0) * 100) - Math.round((row.paidAmount ?? 0) * 100) : a.lineCents ?? a.amountCents;
      // More money than the line owes is a guess (a re-settle lowered the
      // bill since the match): leave it for a person.
      if (a.amountCents > remaining || remaining <= 0) continue;
      // Less is a part-payment: the row records what came and owes the rest
      // (docs/plans/paid-amount.md).
      const full = a.amountCents === remaining;
      const paidAmount = (Math.round((row.paidAmount ?? 0) * 100) + a.amountCents) / 100;
      const ok = await scope.replace('players', { ...row, paid: full, paidAt: now, paidVia: via, paymentId, paidAmount }, a.pk);
      if (ok) {
        landed.push(a);
        await mirrorPaid(scope, ok as unknown as Player, frozen ? a.amountCents : undefined);
      }
    } else {
      const job = await scope.read<StringingJob>('stringingJobs', a.ref, a.pk);
      if (!job || job.paidAt !== null) continue;
      if (Math.round(job.priceCents ?? 0) !== a.amountCents) continue;
      const ok = await scope.replace('stringingJobs', { ...job, paidAt: now, paidVia: via, paymentId, updatedAt: now }, a.pk);
      if (ok) {
        landed.push(a);
        await mirrorStringingChanged(scope, job, ok, via, paymentId);
      }
    }
  }
  return landed;
}

const EMAIL = /[^\s<>@,;"]+@[^\s<>@,;"]+/g;

/**
 * True when the script said who the email was addressed to and it was
 * neither the Gmail the script runs in nor the club's pay-to address. False
 * when there is nothing to compare: an older script, or no known address.
 */
export async function addressedElsewhere(groupId: string, raw: RawInteracEmail): Promise<boolean> {
  if (typeof raw.to !== 'string') return false;
  const to = new Set((raw.to.match(EMAIL) ?? []).map((a) => a.toLowerCase()));
  const club = (await clubPayTo(groupId))?.email;
  const ours = [raw.owner, club]
    .filter((a): a is string => typeof a === 'string' && a.includes('@'))
    .map((a) => a.trim().toLowerCase());
  if (ours.length === 0) return false;
  return !ours.some((a) => to.has(a));
}

export interface IngestResult {
  id: string;
  status: EtransferPayment['status'];
  duplicate: boolean;
  /** Google vouched for the sender AND it was addressed to this club. Absent on a duplicate. */
  authenticated?: boolean;
}

export async function ingestEmail(groupId: string, raw: RawInteracEmail): Promise<IngestResult> {
  await ensurePayments();
  const scope = groupScope(groupId);
  const parsedRaw = parseInteracEmail(raw);
  // Sent to someone else? Then Google's verdict on the sender proves nothing
  // about THIS club's money: it is a review, never an auto-match, and it may
  // not claim a reference id either (below).
  const parsed = parsedRaw.authenticated && (await addressedElsewhere(groupId, raw))
    ? { ...parsedRaw, authenticated: false }
    : parsedRaw;
  // Interac's reference when the email carries one (it does — verified on a
  // real notification), so two notices about ONE transfer are one payment.
  // Only an AUTHENTICATED email may claim a reference: a forged one could
  // otherwise squat a real transfer's id before the real email arrives.
  // Per CLUB (bare for BPM, whose ids stay as they were): `payments` is keyed
  // by id across the whole deployment, so one club's doc for a transfer must
  // not answer 409 to another's (audit, 2026-11-05).
  const bareId =
    parsed.referenceNumber && parsed.authenticated
      ? `etx:${sha256(`ref:${parsed.referenceNumber}`)}`
      : `etx:${sha256(raw.messageId)}`;
  const id = groupDocId(groupId, bareId);

  // A club's doc written before the prefix still answers for its email.
  const existing =
    (await scope.read<EtransferPayment>('payments', id)) ??
    (id !== bareId ? await scope.read<EtransferPayment>('payments', bareId) : undefined);
  if (existing) return { id: existing.id, status: existing.status, duplicate: true };

  const candidates = parsed.kind === 'received' ? await candidatesFor(scope, parsed.senderName, parsed.memo) : [];
  const decision = decideMatch({
    recognized: parsed.kind === 'received',
    authenticated: parsed.authenticated,
    amountCents: parsed.amountCents,
    candidates,
  });

  const now = new Date().toISOString();
  const doc: EtransferPayment = {
    id,
    source: 'etransfer',
    senderName: parsed.senderName,
    amountCents: parsed.amountCents,
    memo: parsed.memo,
    subject: String(raw.subject ?? '').slice(0, 200),
    receivedAt: Number.isFinite(Date.parse(raw.date)) ? new Date(raw.date).toISOString() : now,
    authenticated: parsed.authenticated,
    status: 'review',
    allocations: [],
    createdAt: now,
  };

  if (decision.status === 'matched') {
    // Written as REVIEW first, so a crash between marking rows and recording
    // the payment leaves a visible queue item rather than paid rows nobody
    // can trace back to an email.
    await scope.create('payments', { ...doc, reason: 'applying' });
    const landed = await applyAllocations(scope, decision.allocations.map(toAllocation), id);
    const fullyLanded = landed.length === decision.allocations.length;
    await scope.upsert<EtransferPayment>('payments', {
      ...doc,
      status: fullyLanded ? 'matched' : 'review',
      reason: fullyLanded ? undefined : 'changed_while_matching',
      memberId: decision.candidate.memberId,
      payerName: decision.candidate.name,
      allocations: landed,
      matchedBy: fullyLanded ? 'auto' : undefined,
      resolvedAt: fullyLanded ? now : undefined,
    });
    await touchLastReceived(groupId, now);
    await releaseHoldIfSettled(scope, decision.candidate.memberId);
    return { id, status: fullyLanded ? 'matched' : 'review', duplicate: false, authenticated: parsed.authenticated };
  }

  await scope.create('payments', {
    ...doc,
    reason: decision.reason,
    suggestions: decision.candidates.map((c) => ({
      memberId: c.memberId,
      name: c.name,
      owedCents: c.lines.reduce((s, l) => s + l.amountCents, 0),
      proposed: (parsed.amountCents !== null ? allocateAmount(c.lines, parsed.amountCents) ?? [] : []).map(toAllocation),
    })),
  });
  await touchLastReceived(groupId, now);
  return { id, status: 'review', duplicate: false, authenticated: parsed.authenticated };
}

async function touchLastReceived(groupId: string, at: string): Promise<void> {
  try {
    const doc = await readPaymentsSettings(groupId);
    if (doc) await groupScope(groupId).replace<PaymentsSettingsDoc>('clubSettings', { ...doc, lastReceivedAt: at });
  } catch (err) {
    // Freshness is a convenience for the setup card; never fail an ingest on it.
    console.error('payments: lastReceivedAt not updated', err);
  }
}

/** Cents of this payment already marked onto rows (a partial auto-match). */
export function appliedCents(payment: Pick<EtransferPayment, 'allocations'>): number {
  return (payment.allocations ?? []).reduce((sum, a) => sum + a.amountCents, 0);
}

export class AssignError extends Error {
  constructor(readonly code: 'not_found' | 'already_resolved' | 'not_owed' | 'unknown_person' | 'not_a_payment') {
    super(code);
  }
}

/**
 * Save "this bank name is this member" as an alias, once. The queue's
 * "Remember X as Y" — on a match AND on a dismiss: a payment already ticked by
 * hand is dismissed, but who sent it is still worth learning, or the next
 * transfer from them lands in the queue again for the same reason.
 */
async function rememberSender(
  scope: GroupScope,
  senderName: string | null,
  payerName: string,
  memberId: string | null,
  /** A person confirmed THIS payment is theirs (assign), not just dismissed it. */
  confirmed: boolean,
): Promise<void> {
  if (!senderName || !payerName) return;
  const sender = senderName.trim().toLowerCase();
  const payer = payerName.trim().toLowerCase();
  if (!sender || !payer) return;
  // A bank name EQUAL to the roster name is remembered too since F18 (the
  // name match alone no longer auto-pays, so without an alias that member's
  // every transfer would wait for a person), but ONLY when the admin marked
  // the money theirs. A dismiss confirms nothing about whose it was, and the
  // suggested person may be someone renamed to the sender's bank name.
  if (sender === payer && !confirmed) return;
  const known = (await readAliases(scope)).some(
    (a) =>
      a.etransferName?.trim().toLowerCase() === sender &&
      (memberId ? a.memberId === memberId : a.appName?.trim().toLowerCase() === payer),
  );
  if (known) return;
  await createAlias(scope, {
    appName: payerName.trim().slice(0, 50),
    etransferName: senderName.trim().slice(0, 50),
    ...(memberId ? { memberId } : {}),
  });
}

/**
 * The admin resolves a queued payment: for `person`, paying `refs` (lines they
 * owe) — or, with no refs, the clean allocation if there is one. `remember`
 * writes the sender's name as an alias so the next one matches on its own.
 * `ignore` files it away without marking anything (a refund, a gift, a dupe,
 * a session already ticked by hand) — and may still `remember` who sent it.
 */
export async function resolvePayment(
  groupId: string,
  paymentId: string,
  action:
    | { kind: 'ignore'; adminId: string; memberId?: string; name?: string; remember?: boolean }
    | { kind: 'assign'; adminId: string; memberId?: string; name?: string; refs?: string[]; remember?: boolean },
): Promise<EtransferPayment> {
  await ensurePayments();
  const scope = groupScope(groupId);
  const payment = await scope.read<EtransferPayment>('payments', paymentId);
  if (!payment) throw new AssignError('not_found');
  if (payment.status !== 'review') throw new AssignError('already_resolved');
  const now = new Date().toISOString();
  // A card row (lib/cardPay.ts `fileCardReview`): the money is in Stripe under
  // its Checkout Session, so a row it is assigned to is paid BY CARD under
  // that id — the id the webhook would have used — and a bank-name alias
  // means nothing for it. A refund row is money going OUT; it is dismissed,
  // never assigned.
  const isCard = payment.source === 'card';
  const rowPaymentId = isCard ? payment.card?.checkoutId ?? payment.id : payment.id;

  if (action.kind === 'ignore') {
    if (!isCard && action.remember && (action.memberId || action.name)) {
      const who = await resolveIdentity(action.memberId ? { memberId: action.memberId } : { name: action.name }, groupId);
      if (action.memberId && !who.memberId) throw new AssignError('unknown_person');
      await rememberSender(scope, payment.senderName, who.member?.name ?? action.name ?? '', who.memberId, false);
    }
    const next = { ...payment, status: 'ignored' as const, matchedBy: action.adminId, resolvedAt: now };
    return (await scope.replace('payments', next)) ?? next;
  }

  if (isCard && payment.card?.kind !== 'payment') throw new AssignError('not_a_payment'); // a refund or a dispute is money OUT
  // A credit row is resolved by `return_credit` (lib/creditReview.ts) or dismissed.
  if (payment.source === 'credit') throw new AssignError('not_a_payment');
  if (!action.memberId && !action.name) throw new AssignError('unknown_person');
  const identity = await resolveIdentity(action.memberId ? { memberId: action.memberId } : { name: action.name }, groupId);
  if (action.memberId && !identity.memberId) throw new AssignError('unknown_person');
  const balance = await computeOwed(scope, identity);

  let chosen: OwedLine[];
  if (action.refs && action.refs.length > 0) {
    // The admin named the lines: any line the person owes, an unsettled
    // estimate included — that is a person deciding, which is the rule.
    const wanted = new Set(action.refs);
    chosen = owedLines(balance, identity.memberId).filter((l) => wanted.has(l.ref));
    if (chosen.length !== wanted.size) throw new AssignError('not_owed');
  } else {
    // A payment that half-applied before landing in the queue has already
    // paid some rows; only what is left of it is the amount to allocate —
    // against frozen lines only, as the automatic path does.
    const lines = settledLines(balance, identity.memberId);
    const remaining = payment.amountCents !== null ? payment.amountCents - appliedCents(payment) : null;
    chosen = remaining !== null && remaining > 0 ? allocateAmount(lines, remaining) ?? [] : [];
    if (chosen.length === 0) throw new AssignError('not_owed');
  }

  // What is left of the money goes over the chosen lines oldest first; a
  // transfer short of them part-pays the last line it reaches.
  const allocations = spreadOverLines(chosen.map(toAllocation), payment.amountCents !== null ? payment.amountCents - appliedCents(payment) : null);
  if (allocations.length === 0) throw new AssignError('not_owed');
  const landed = await applyAllocations(scope, allocations, rowPaymentId, isCard ? 'card' : 'etransfer');
  const payerName = identity.member?.name ?? action.name ?? '';

  if (!isCard && action.remember) await rememberSender(scope, payment.senderName, payerName, identity.memberId, true);

  await releaseHoldIfSettled(scope, identity.memberId);

  // A line that would not take the payment (paid meanwhile, or re-settled at
  // another amount) keeps the payment IN THE QUEUE with what did land on
  // record, exactly as the automatic path does — never a "matched" payment
  // whose lines are still owed.
  const fullyLanded = landed.length === allocations.length;
  const next: EtransferPayment = {
    ...payment,
    status: fullyLanded ? 'matched' : 'review',
    reason: fullyLanded ? undefined : 'changed_while_matching',
    memberId: identity.memberId,
    payerName,
    // KEEP what an earlier, partial auto-match already paid: those rows carry
    // this payment's id, and replacing the list would orphan them.
    allocations: [...payment.allocations, ...landed],
    ...(fullyLanded ? { matchedBy: action.adminId, resolvedAt: now } : {}),
  };
  return (await scope.replace('payments', next)) ?? next;
}

/** The queue, the recent history, and whether the script is alive. */
/**
 * The Command Center's inbox row: is the script set up, and how many payments
 * wait for a person. The same bounded read `inboxSummary` counts `review` from,
 * without its roster-wide owed read, which the row never shows and which was
 * the slowest request on every first open of Admin (2026-10-25).
 */
export async function inboxCount(groupId: string): Promise<{ configured: boolean; waiting: number }> {
  await ensurePayments();
  const scope = groupScope(groupId);
  const [rows, settings] = await Promise.all([
    scope.query<EtransferPayment>('payments', { orderBy: 'c.receivedAt DESC', limit: 200 }),
    readPaymentsSettings(groupId),
  ]);
  return {
    configured: !!settings?.keyHash,
    waiting: rows.filter((p) => p.status === 'review').length,
  };
}

export async function inboxSummary(groupId: string) {
  await ensurePayments();
  const scope = groupScope(groupId);
  const rows = await scope.query<EtransferPayment>('payments', { orderBy: 'c.receivedAt DESC', limit: 200 });
  const sorted = [...rows].sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
  const settings = await readPaymentsSettings(groupId);
  // The kill criterion's readout (docs/plans/payments.md): of what arrived in
  // the last 28 days, how much matched with nobody touching it. Counted from
  // the same bounded read, so a club past 200 payments a month reads a floor.
  const since = Date.now() - 28 * 24 * 60 * 60 * 1000;
  const window = sorted.filter((p) => Date.parse(p.receivedAt) >= since);
  const threshold = settings?.holdAfterUnpaid ?? DEFAULT_HOLD_AFTER_UNPAID;
  // ONE roster read feeds both previews below. Each used to walk the roster
  // through the per-person owed path — ~4 serial round trips a member, twice,
  // on every Command Center open and every payment tap (review, 2026-10-21).
  const now = Date.now();
  const owed = await computeOwedForRoster(scope, now);
  return {
    configured: !!settings?.keyHash,
    keyCreatedAt: settings?.keyCreatedAt ?? null,
    lastReceivedAt: settings?.lastReceivedAt ?? null,
    review: sorted.filter((p) => p.status === 'review'),
    recent: sorted.filter((p) => p.status !== 'review').slice(0, 20),
    last28Days: {
      received: window.length,
      autoMatched: window.filter((p) => p.status === 'matched' && p.matchedBy === 'auto').length,
      adminMatched: window.filter((p) => p.status === 'matched' && p.matchedBy !== 'auto').length,
      ignored: window.filter((p) => p.status === 'ignored').length,
      waiting: window.filter((p) => p.status === 'review').length,
    },
    reminders: {
      on: settings?.remindersOn === true,
      lastRunAt: settings?.lastReminderRunAt ?? null,
      // Who the next run would nudge — shown before the switch is pressed.
      wouldRemind: dueRemindersFrom(owed, now).map((d) => d.name),
    },
    hold: {
      threshold,
      suggested: SUGGESTED_HOLD_AFTER_UNPAID,
      // Who it holds now, or — while off — who it WOULD hold if switched on.
      names: wouldHoldFrom(owed, threshold > 0 ? threshold : SUGGESTED_HOLD_AFTER_UNPAID),
    },
    // The ledger check (Phase 2 stage 2): counts only; the admin route names the rows.
    // `null` with the mirror off — there is nothing to check against.
    reconcile: isFlagOn('NEXT_PUBLIC_FLAG_LEDGER_MIRROR')
      ? {
          lastAt: settings?.lastReconcileAt ?? null,
          mismatches: settings?.lastReconcileMismatches?.length ?? 0,
          truncated: settings?.lastReconcileTruncated === true,
        }
      : null,
  };
}

/**
 * THE SOFT HOLD (docs/plans/payments.md): a member who owes for
 * `holdAfterUnpaid` (default 2) past sessions signs up onto the waitlist, with
 * `heldForUnpaid` saying why, until they settle. No fee — friends paying
 * friends. Stringing is not counted: the hold is about sessions.
 *
 * FAILS OPEN. A read error here lets the sign-up through as normal: a soft
 * money rule is not worth refusing someone their game over an outage.
 */
export async function signupHeldForUnpaid(scope: GroupScope, memberId: string): Promise<boolean> {
  try {
    const settings = await readPaymentsSettings(scope.groupId);
    const threshold = settings?.holdAfterUnpaid ?? DEFAULT_HOLD_AFTER_UNPAID;
    if (!(threshold > 0)) return false;
    return (await holdCount(scope, memberId)) >= threshold;
  } catch (err) {
    console.error('payments: hold check failed, letting the sign-up through', err);
    return false;
  }
}

/**
 * The sessions a hold counts: SETTLED (a frozen bill, not a live estimate of a
 * session nobody has finalized) and NOT self-reported. Someone who tapped
 * "I've sent it" gets the benefit of the doubt until the money is matched —
 * otherwise a slow match would hold exactly the people who paid.
 */
/**
 * The SESSIONS that count toward the hold: settled, and not self-reported. One
 * rule for the sign-up and the preview. Counted by session, not by line: a
 * guest's share is a second line on the host's balance for the SAME night, and
 * counting lines held a host after one unpaid session with a plus-one (audit,
 * 2026-11-05) — the threshold is "owes for N sessions".
 */
export const heldLines = (sessions: UnpaidSession[]): number =>
  new Set(sessions.filter((s) => s.settled && !s.selfReported).map((s) => s.sessionId)).size;

export async function holdCount(scope: GroupScope, memberId: string): Promise<number> {
  const identity = await resolveIdentity({ memberId }, scope.groupId);
  const { sessions } = await computeOwed(scope, identity);
  return heldLines(sessions);
}

/** Who a threshold WOULD hold, from a roster read already in hand. Pure. */
export function wouldHoldFrom(owed: RosterOwed[], threshold: number): string[] {
  return owed.filter((o) => heldLines(o.balance.sessions) >= threshold).map((o) => o.name);
}

/** Who a threshold WOULD hold today — shown before the admin switches it on. One roster read. */
export async function wouldHold(groupId: string, threshold: number): Promise<string[]> {
  return wouldHoldFrom(await computeOwedForRoster(groupScope(groupId)), threshold);
}

/** Merge fields into the club's payments settings doc (creating it if absent). */
/**
 * Merge `patch` into the club's payments settings, under the etag (security
 * review, 2026-11-23): the daily run writes this doc for every club, and a
 * read-then-upsert could write back an OLD `keyHash` over a key rotated in the
 * same moment, reviving a leaked key. A lost race re-reads and merges again;
 * past three, it throws.
 */
export async function notePaymentsSettings(groupId: string, patch: Partial<Omit<PaymentsSettingsDoc, 'id'>>): Promise<void> {
  await ensurePayments();
  const scope = groupScope(groupId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await readPaymentsSettings(groupId);
    if (!existing) {
      try {
        await scope.create<PaymentsSettingsDoc>('clubSettings', { id: paymentsSettingsId(groupId), ...patch });
        return;
      } catch {
        continue; // created by someone else in between: merge into theirs
      }
    }
    if (await scope.replace<PaymentsSettingsDoc>('clubSettings', { ...existing, ...patch })) return;
  }
  throw new Error('payments settings: changed under three writes in a row');
}

export async function setHoldThreshold(groupId: string, holdAfterUnpaid: number): Promise<void> {
  await notePaymentsSettings(groupId, { holdAfterUnpaid });
}

/**
 * After a payment lands: if this member's active-session row is held and they
 * no longer owe enough to be held, take them off the waitlist — when there is
 * room. Full session: the hold reason is cleared and they stay on an ordinary
 * waitlist like anyone else who arrived after it filled.
 */
export async function releaseHoldIfSettled(scope: GroupScope, memberId: string | null): Promise<void> {
  if (!memberId) return;
  try {
    const sessionId = await getActiveSessionId(scope.groupId);
    if (!sessionId) return;
    const rows = await scope.query<Player & Record<string, unknown>>('players', {
      where: 'c.sessionId = @sessionId AND c.memberId = @memberId',
      params: [
        { name: '@sessionId', value: sessionId },
        { name: '@memberId', value: memberId },
      ],
      partitionKey: sessionId,
    });
    // Only a row STILL on the waitlist: an admin may have promoted a held
    // player by hand, and that row is active — counting it against its own
    // spot would push a confirmed player back onto the list for paying.
    const held = rows.find(
      (r) =>
        r.sessionId === sessionId &&
        r.memberId === memberId &&
        r.heldForUnpaid === true &&
        r.waitlisted === true &&
        r.removed !== true,
    );
    if (!held) return;
    if (await signupHeldForUnpaid(scope, memberId)) return;
    const session = await scope.read<{ id: string; maxPlayers?: number } & WindowedSession>('sessions', sessionId, sessionId);
    const active = await scope.query<Player>('players', {
      where: 'c.sessionId = @sessionId',
      params: [{ name: '@sessionId', value: sessionId }],
      partitionKey: sessionId,
    });
    const inSession = active.filter((p) => p.sessionId === sessionId && !p.removed);
    const activeCount = inSession.filter((p) => !p.waitlisted).length;
    // Never past someone who was waiting first: an ordinary waitlister who
    // signed up before this person keeps their claim on the next spot.
    const aheadOnList = inSession.filter(
      (p) => p.waitlisted && p.id !== held.id && p.heldForUnpaid !== true && p.timestamp < held.timestamp,
    ).length;
    // A drop-in also waiting for the members-first window keeps waiting:
    // paying clears the hold, not the window (docs/plans/members-first-window.md).
    const room =
      !(held.waitingForMembers === true && membersFirstOpen(session, Date.now())) &&
      activeCount + aheadOnList < (session?.maxPlayers ?? defaultMaxPlayers());
    await scope.replace('players', { ...held, heldForUnpaid: false, waitlisted: room ? false : true, ...(room ? { promotedAt: new Date().toISOString() } : {}) }, sessionId);
  } catch (err) {
    console.error('payments: releasing the hold failed', err);
  }
}
