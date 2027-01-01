/**
 * "Why is this week's share different?" in one line under the bill
 * (docs/plans/organiser-assistant.md, job 5).
 *
 * The app works out the difference and what caused it; the model only words
 * it, in both languages, once, when an organiser finalizes the cost. A member
 * opening Home reads the stored line and never causes a model call. The line
 * carries which two bills it compared and when each was frozen, so if either is
 * edited since it shows nothing rather than something old.
 */
import { askAssistant, groundedSentence } from './assistant';
import { VOICE_PERSONA } from './aiPersona';
import { sessionCostTotals } from './sessionCost';
import { normalizeBirdUsages, totalTubes } from './birdUsages';
import { groupDocId, groupScope, type GroupScope } from './groupScope';
import { ensureClubSettings } from './stringingShop';
import type { Session } from './types';

/** A share that moved by less than this needs no explaining. */
const MIN_DELTA_CENTS = 5;
const MAX_REASONS = 2;
const MAX_CHARS = 110;

/** What went into one share. `people` played; `covered` of them had their share spread over the rest. */
interface Parts {
  courts: number;
  courtPrice: number;
  tubes: number;
  tubePrice: number;
  people: number;
  covered: number;
  fee: number;
}

const NAMED = {
  courts: 'courts booked',
  courtPrice: 'price of a court',
  tubes: 'tubes of shuttles used',
  tubePrice: 'price of shuttles',
  // Everyone who came, covered or not: NOT how many paid.
  people: 'players who came',
  covered: 'players whose share was spread over the others',
  fee: "organiser's fee",
} as const satisfies Record<keyof Parts, string>;

/** Prices are money, and the model gets none: it is told only which way they went. */
const PRICES: readonly (keyof Parts)[] = ['courtPrice', 'tubePrice', 'fee'];

/**
 * The counts live on the session and the totals are frozen on the bill, and a
 * tube can be added to a night already finalized. When the two no longer
 * agree there is no telling what was billed, so nothing is explained.
 */
function partsOf(session: Session): Parts | null {
  const s = session.settled;
  if (!s || !(s.playerCount > 0)) return null;
  const live = sessionCostTotals(session);
  if (live.courtTotal !== s.courtTotal || live.birdTotal !== s.birdTotal) return null;
  const courts = session.courts;
  const tubes = totalTubes(normalizeBirdUsages(session));
  const people = s.playerNames.length || s.playerCount;
  return {
    courts,
    courtPrice: courts > 0 ? s.courtTotal / courts : 0,
    tubes,
    tubePrice: tubes > 0 ? s.birdTotal / tubes : 0,
    people,
    covered: Math.max(0, people - s.playerCount),
    fee: s.organiserFee ?? 0,
  };
}

const shareOf = (p: Parts) => (p.courts * p.courtPrice + p.tubes * p.tubePrice) / Math.max(1, p.people - p.covered) + p.fee;

export interface BillReason {
  what: string;
  before?: number;
  now?: number;
  went?: 'up' | 'down';
}

/**
 * How one frozen share differs from the one before, and the one or two things
 * that moved it most. Each is measured by putting that one thing back to what
 * it was; something that pushed the other way is never offered as a reason.
 */
export function billChange(current: Session, previous: Session): { deltaCents: number; reasons: BillReason[] } | null {
  const now = partsOf(current);
  const before = partsOf(previous);
  if (!now || !before) return null;
  const deltaCents = Math.round(current.settled!.costPerPerson * 100) - Math.round(previous.settled!.costPerPerson * 100);
  if (Math.abs(deltaCents) < MIN_DELTA_CENTS) return null;
  const up = deltaCents > 0;
  const share = shareOf(now);
  const reasons = (Object.keys(NAMED) as (keyof Parts)[])
    // With none used in one of the two weeks there is no price to compare.
    .filter((k) => !(k === 'tubePrice' && (now.tubes === 0 || before.tubes === 0)))
    .filter((k) => !(k === 'courtPrice' && (now.courts === 0 || before.courts === 0)))
    .map((k) => {
      const swap: Partial<Parts> = { [k]: before[k] };
      if (k === 'tubes' && now.tubes === 0) swap.tubePrice = before.tubePrice;
      if (k === 'courts' && now.courts === 0) swap.courtPrice = before.courtPrice;
      return { k, push: (share - shareOf({ ...now, ...swap })) * (up ? 1 : -1) };
    })
    .filter(({ push }) => push * 100 >= MIN_DELTA_CENTS)
    .sort((a, b) => b.push - a.push)
    .slice(0, MAX_REASONS)
    .map(({ k }): BillReason =>
      PRICES.includes(k) ? { what: NAMED[k], went: now[k] > before[k] ? 'up' : 'down' } : { what: NAMED[k], before: before[k], now: now[k] },
    );
  return reasons.length > 0 ? { deltaCents, reasons } : null;
}

/** Numbers written as characters, and weekdays, which `groundedSentence` cannot read. */
const ZH_UNCHECKED = /[二两三四五六七八九十百半]|(?:周|星期|礼拜)[一日天]/;

const NOTE_KIND = 'billNote';
interface BillNoteDoc {
  id: string;
  kind: typeof NOTE_KIND;
  /** The bill it explains: both must still match for the line to show. */
  settledAt: string;
  shareCents: number;
  deltaCents: number;
  /** The bill it was compared with; edited since = the line is hidden. */
  previous: { id: string; datetime: string; settledAt: string };
  en: string;
  zh: string;
}

const noteId = (groupId: string, sessionId: string) => groupDocId(groupId, `bill-note-${sessionId}`);
/** Sessions to look back through for the bill before this one. */
const LOOKBACK = 12;

/**
 * Write the line for a bill that was just frozen. Called without waiting,
 * after the settle has answered for itself: it never throws, and a bill with
 * no line is the bill as it always was.
 */
export async function writeBillNote(groupId: string, session: Session): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY || !session.settled) return;
  try {
    const scope = groupScope(groupId);
    const start = Date.parse(session.datetime);
    // The JS sort stays: the mock store ignores ORDER BY.
    const previous = (await scope.query<Session>('sessions', { orderBy: 'c.id DESC', limit: LOOKBACK }))
      .filter((s) => s.id !== session.id && s.settled && Date.parse(s.datetime) < start)
      .sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime))[0];
    const change = previous && billChange(session, previous);
    if (!change) return;

    const facts = { shareWent: change.deltaCents > 0 ? 'up' : 'down', reasonsBiggestFirst: change.reasons };
    const words = await askAssistant<{ en: string; zh: string }>({
      groupId,
      job: 'bill',
      instructions: `${VOICE_PERSONA}\n\nA player sees their share of the session's cost, and next to it how much it changed since an earlier session. Say why it changed, in at most 90 characters, using only the reasons given. Do not say how much, do not judge, and do not guess who was covered. Write it twice: "en" in English, and "zh" the same sentence in Simplified Chinese with every number as digits. Example: {"en": "9 players came, down from 12.", "zh": "这次来了 9 人，之前是 12 人。"}`,
      facts,
      schema: {
        type: 'object',
        properties: { en: { type: 'string' }, zh: { type: 'string' } },
        required: ['en', 'zh'],
        additionalProperties: false,
      },
      check: (reply) => {
        const r = (reply ?? {}) as { en?: unknown; zh?: unknown };
        const en = groundedSentence(r.en, facts, MAX_CHARS);
        const zh = groundedSentence(r.zh, facts, MAX_CHARS);
        return en && zh && !ZH_UNCHECKED.test(zh) ? { en, zh } : null;
      },
    });
    if (!words) return;
    await ensureClubSettings();
    await scope.upsert<BillNoteDoc>('clubSettings', {
      id: noteId(groupId, session.id),
      kind: NOTE_KIND,
      settledAt: session.settled.at,
      shareCents: Math.round(session.settled.costPerPerson * 100),
      deltaCents: change.deltaCents,
      previous: { id: previous.id, datetime: previous.datetime, settledAt: previous.settled!.at },
      ...words,
    });
  } catch (err) {
    console.warn('[bill-note] not written (non-fatal):', err);
  }
}

/** The line under one bill, as `GET /api/players/unpaid` sends it. */
export interface BillNote {
  sessionId: string;
  deltaCents: number;
  /** When the session it is compared with was played. */
  since: string;
  en: string;
  zh: string;
}

/**
 * The line for the newest frozen bill in `lines`, or `null`. Only for a whole,
 * own share: a guest's line repeats it, and what is left of a part-paid bill
 * is not the figure the line explains.
 */
export async function readBillNote(
  scope: GroupScope,
  lines: ReadonlyArray<{ sessionId: string; settled: boolean; settledAt: string | null; owedAmount: number; guestName?: string; paidAmount?: number }>,
): Promise<BillNote | null> {
  const line = lines.find((l) => l.settled && !l.guestName);
  if (!line || line.paidAmount) return null;
  try {
    await ensureClubSettings();
    const doc = await scope.read<BillNoteDoc>('clubSettings', noteId(scope.groupId, line.sessionId));
    if (doc?.kind !== NOTE_KIND || doc.settledAt !== line.settledAt || doc.shareCents !== Math.round(line.owedAmount * 100)) return null;
    const previous = await scope.read<Session>('sessions', doc.previous.id, doc.previous.id);
    if (previous?.settled?.at !== doc.previous.settledAt) return null;
    return { sessionId: line.sessionId, deltaCents: doc.deltaCents, since: doc.previous.datetime, en: doc.en, zh: doc.zh };
  } catch {
    return null; // an extra under the balance, never in its way
  }
}
