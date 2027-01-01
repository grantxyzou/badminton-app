'use client';

import { birdReorder, birdWeeksLeft, type BirdReorder } from './birdRunway';
import { useEffect, useState } from 'react';
import { isNoActiveSession, isRefused } from '@/lib/apiFetch';
import { sharedFetch } from '@/lib/sharedRead';
import { isDormant, type DormantInput } from '@/lib/dormant';
import { dueFor, todayIso } from '@/lib/stringingDue';
import { useClubRun } from '@/lib/useClubRun';
import { sessionIsOver, weekSignal, type WeekSignal } from '@/lib/weekSignal';
import { clubWallClock } from '@/lib/fmt';
import { weekdayOf } from '@/lib/weekLine';
import type { Session } from '@/lib/types';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export interface AdminNeedsYou {
  /**
   * How many actionable admin signals are live, or `null` while loading and on
   * failure. `null` is deliberately NOT `0`: an admin reading "all clear" off a
   * dead fetch is the lying-empty-state pattern this repo has a rule against
   * (see CLAUDE.md). Callers must render nothing rather than a zero.
   */
  needsYou: number | null;
  /**
   * The bench's half of the count, for the row that opens it: requests nobody
   * has taken, and jobs past their ready-by date. `null` while loading, on
   * failure, and when the stringing flag is off (the route 404s) — which is
   * not a failed check, just no bench.
   */
  stringing: { waiting: number; late: number } | null;
  /**
   * What the count is made of, so the top of Admin can draw a card for each.
   * `null` while loading. Afterwards each part stands alone: `null` means THAT
   * check failed (or, for `birds.reorder`, that there is no telling), never
   * "none". `birds` and `roster` also carry the menu rows' numbers.
   */
  breakdown: {
    unpaid: number | null;
    inbox: number | null;
    birds: { stock: number; weeksLeft: number | null; reorder: BirdReorder | null } | null;
    dormant: number | null;
    roster: { active: number; total: number } | null;
    /** The week's one chore (lib/weekSignal.ts); `null` also when there is none. */
    week: WeekSignal | null;
    /** How full the session to come is; `null` once it is over, or unread. */
    crowd: { weekday: string; signedUp: number; spots: number; waiting: number } | null;
  } | null;
  /** Some check failed, so an empty top of Admin would be a lie. */
  incomplete: boolean;
  /** A check was refused: the admin session is gone, and only signing in helps. */
  refused: boolean;
  /** One of the three the count cannot do without failed: `needsYou` is unknown. */
  loadError: boolean;
}

export type BenchRow = { stringerId: string | null; status: string; readyBy: string | null; paidAt: string | null };

/**
 * The bench's two actionable counts. Unclaimed = requested and nobody's; late =
 * past readyBy with WORK still to do. A `ready` or `picked_up` job is never
 * late: the work is done, and a paid racket nobody has collected is the
 * player's delay, not the stringer's (`dueFor` alone would call a PAID ready
 * job overdue — it only exempts the unpaid one). Shared with the Command
 * Center's bench row so the two cannot disagree about what "waiting" means.
 */
const WORK_DONE = new Set(['ready', 'picked_up']);
export function benchSignals(rows: BenchRow[], today = todayIso()): { waiting: number; late: number } {
  return {
    waiting: rows.filter((j) => j.stringerId === null && j.status === 'requested').length,
    late: rows.filter((j) => !WORK_DONE.has(j.status) && dueFor(j, today).tone === 'overdue').length,
  };
}

/**
 * The three signals that used to headline `AdminConsoleHero` as "X things need
 * you", without the card around them. Profile now shows the count on a single
 * row, so the stat tiles — and the `/api/session` fetch that fed their
 * date/capacity/deadline subtitle — are gone; the remaining three endpoints are
 * exactly the three the count is computed from.
 *
 * Signals, unchanged from the hero so the number means the same thing:
 *   - anyone unpaid in the active session, once its bill is sent
 *   - a payment waiting in the Payments inbox (2027-01-01: an alert said "a
 *     payment needs a look" and the list here did not mention it)
 *   - bird stock at or under four sessions of burn
 *   - any dormant member
 *   - a stringing request nobody has taken, or a job past its ready-by date
 *     (audit 2026-10-11: three unclaimed requests and a job two days late
 *     read as "1 need you", because nothing counted the bench)
 *   - the week's one chore: no next session, sign-ups still closed, or too
 *     few signed up near the deadline (lib/weekSignal.ts)
 */
/** `refreshKey` re-reads, for the Command Center after a payment or a move on the bench. */
export function useAdminNeedsYou(enabled: boolean, refreshKey = 0): AdminNeedsYou {
  const [needsYou, setNeedsYou] = useState<number | null>(null);
  const [stringing, setStringing] = useState<AdminNeedsYou['stringing']>(null);
  const [breakdown, setBreakdown] = useState<AdminNeedsYou['breakdown']>(null);
  const [loadError, setLoadError] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [refused, setRefused] = useState(false);
  // A club that collects its money outside the app has nobody "unpaid" here:
  // nothing is ever billed, so every player would count (lib/clubRun.ts).
  const { run, known: runKnown } = useClubRun();
  const moneyOff = runKnown && run.money === 'off';
  // A club with stringing switched off has no bench to count (docs/plans/stringing-add-on.md).
  const benchOff = runKnown && run.stringing === 'off';

  // Inlined into the effect rather than hoisted into a `useCallback` the effect
  // then calls. Nothing outside this hook ever invoked it, and the indirection
  // was what tripped `react-hooks/set-state-in-effect`: the rule cannot see
  // through the callback to tell that every `setState` here sits behind an
  // `await`, so it reported a synchronous cascade that never existed. Inlining
  // makes the timing visible to the rule and buys real cancellation, which the
  // callback version never had — a slow response could land after unmount.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    void (async () => {
      // The bench menu row and the E-transfers row read two of these in the
      // same commit; `sharedFetch` makes that one request each while it is in
      // flight (lib/sharedRead.ts). Nothing else on the screen asks for the
      // whole-history players path.
      let wasRefused = false;
      const read = async <T,>(res: Promise<Response>, parse: (r: Response) => Promise<T>): Promise<T | null> => {
        try {
          const r = await res;
          if (isRefused(r)) wasRefused = true;
          return await parse(r);
        } catch {
          return null;
        }
      };
      const okJson = async (r: Response): Promise<unknown> => {
        if (!r.ok) throw new Error(`needs-you check ${r.status}`);
        return r.json();
      };
      const list = (v: unknown): unknown[] => {
        if (!Array.isArray(v)) throw new Error('needs-you check: not a list');
        return v;
      };

      const [players, birds, members, bench, inboxCount, current] = await Promise.all([
        read(fetch(`${BASE}/api/players?all=true`, { cache: 'no-store' }), async (r) => {
          // A new group has no session yet: nobody can be unpaid, and that is
          // an answer, not a failed check.
          if (await isNoActiveSession(r)) return [];
          return list(await okJson(r)) as Array<{ paid?: boolean; removed?: boolean; waitlisted?: boolean }>;
        }),
        read(sharedFetch('/api/birds'), async (r) => (await okJson(r)) as { currentStock?: number; burnPerSession?: number }),
        read(sharedFetch('/api/members'), async (r) => list(await okJson(r)) as DormantInput[]),
        /* The bench and the inbox FAIL OPEN: they leave the count standing (the
           bench shares a per-IP limit with every member's Home card, so a 429
           on gym wifi is plausible). A 404 is the stringing flag off: no
           bench, not a failed read. */
        read(sharedFetch('/api/stringing/jobs'), async (r): Promise<BenchRow[] | 'none'> =>
          r.status === 404 ? 'none' : ((await okJson(r)) as { jobs?: BenchRow[] }).jobs ?? []),
        read(sharedFetch('/api/admin/payments?count=1'), async (r) => {
          const waiting = ((await okJson(r)) as { waiting?: unknown }).waiting;
          if (typeof waiting !== 'number') throw new Error('needs-you check: no count');
          return waiting;
        }),
        /* The week FAILS OPEN too. No session yet is an answer: the session
           card below already asks for the first one. */
        read(sharedFetch('/api/session'), async (r): Promise<{ session: Partial<Session> | null; skipDates: string[] }> => {
          if (await isNoActiveSession(r)) return { session: null, skipDates: [] };
          const session = (await okJson(r)) as Partial<Session>;
          if (!sessionIsOver(session, Date.now())) return { session, skipDates: [] };
          // Weeks off only matter once the session is over. Unread, the card
          // shows: a reminder during a week off beats none when one is due.
          const settings = await sharedFetch('/api/admin/settings')
            .then((s) => (s.ok ? (s.json() as Promise<{ skipDates?: unknown }>) : null))
            .catch(() => null);
          return { session, skipDates: Array.isArray(settings?.skipDates) ? (settings.skipDates as string[]) : [] };
        }),
      ]);
      if (cancelled) return;

      // Nobody is late before they are billed: everyone counted as unpaid from
      // the moment they signed up, so the card stood most of the week (Grant,
      // 2027-01-01: "wait for the bill"). `settled` IS the bill.
      const billed = current && !!current.session?.settled;
      const unpaid = moneyOff || billed === false ? 0 : billed && players && players.filter((p) => !p.removed && !p.waitlisted && p.paid !== true).length;
      // A club that keeps its money outside the app has no inbox row either.
      const inbox = moneyOff ? 0 : inboxCount;

      // Burn rate comes from the API on a last-60d window, so stock and burn
      // span the same window (see the mixed-window gotcha in CLAUDE.md). No
      // burn data is "unknown", not "fine" — but it is also not an action, so
      // it does not count (lib/birdRunway).
      const stock = birds?.currentStock ?? 0;
      const burn = birds?.burnPerSession ?? 0;
      const reorder = birds ? birdReorder(stock, burn) : null;

      const roster = members && members.filter((m) => m.active !== false);
      const dormant = members && members.filter((m) => isDormant(m)).length;

      // Without the list nobody can say how full the session is, and that
      // failure is already reported; the other two rules do not read it.
      const found = current && weekSignal(current.session, players ?? [], current.skipDates, Date.now());
      const week = found?.kind === 'few' && players === null ? null : found;

      const next = current?.session;
      const live = players?.filter((p) => !p.removed);
      const crowd = live && next?.datetime && !sessionIsOver(next, Date.now())
        ? {
            weekday: weekdayOf(clubWallClock(next.datetime).date),
            signedUp: live.filter((p) => !p.waitlisted).length,
            spots: next.maxPlayers ?? 0,
            waiting: live.filter((p) => p.waitlisted).length,
          }
        : null;

      const signals = Array.isArray(bench) && !benchOff ? benchSignals(bench) : null;
      setStringing(signals);
      setBreakdown({
        unpaid,
        inbox,
        birds: birds && { stock, weeksLeft: birdWeeksLeft(stock, burn), reorder },
        dormant,
        roster: roster && { active: roster.filter((m) => !isDormant(m)).length, total: roster.length },
        week,
        crowd,
      });
      // Set on every run, so a success after a sign-in clears an earlier failure.
      const coreFailed = players === null || birds === null || members === null;
      setLoadError(coreFailed);
      setIncomplete(coreFailed || inbox === null || current === null || (bench === null && !benchOff));
      setRefused(wasRefused);
      setNeedsYou(
        coreFailed
          ? null
          : [!!week, !!unpaid, !!inbox, reorder === 'now' || reorder === 'soon', !!dormant, signals !== null && signals.waiting + signals.late > 0]
              .filter(Boolean).length,
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey, moneyOff, benchOff]);

  return { needsYou, stringing, breakdown, incomplete, refused, loadError };
}
