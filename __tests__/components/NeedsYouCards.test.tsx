// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import NeedsYouCards from '@/components/admin/CommandCenter/NeedsYouCards';
import { useAdminNeedsYou } from '@/lib/useAdminNeedsYou';
import { resetSharedReads } from '@/lib/sharedRead';
import { announceClubRun } from '@/lib/useClubRun';
import { applyStyle } from '@/lib/clubRun';
import { clubWallClock } from '@/lib/fmt';

/**
 * The top of Admin: a card per thing that needs somebody, none for a thing
 * that does not (docs/plans/attention-cards.md). Same signals as Profile's
 * count, through the same hook.
 */
/** A session whose bill is sent, far enough off to need nothing itself. */
const BILLED = { datetime: '2999-01-07T20:00:00-08:00', signupOpen: true, settled: { costPerPerson: 1 } };

afterEach(() => {
  cleanup();
  resetSharedReads();
  vi.unstubAllGlobals();
});

type Over = { session?: unknown; skipDates?: string[]; players?: unknown; birds?: unknown; members?: unknown; jobs?: unknown[]; waiting?: number; status?: Record<string, number>; line?: string | null };
function stub(o: Over) {
  const answer = (path: string, body: unknown) => new Response(JSON.stringify(body), { status: o.status?.[path] ?? 200 });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/admin/assist/week')) return answer('assist', { line: o.line ?? null });
    if (url.includes('/api/session')) return answer('session', o.session ?? {});
    if (url.includes('/api/admin/settings')) return answer('settings', { skipDates: o.skipDates ?? [] });
    if (url.includes('/api/stringing/jobs')) return answer('jobs', { jobs: o.jobs ?? [] });
    if (url.includes('/api/admin/payments')) return answer('inbox', { configured: true, waiting: o.waiting ?? 0 });
    if (url.includes('/api/players')) return answer('players', o.players ?? []);
    if (url.includes('/api/birds')) return answer('birds', o.birds ?? { currentStock: 20, burnPerSession: 2 });
    if (url.includes('/api/members')) return answer('members', o.members ?? []);
    return new Response('[]', { status: 200 });
  }));
}

const handlers = () => ({ onOpenSession: vi.fn(), onCreateSession: vi.fn(), onOpenInbox: vi.fn(), onOpenPayments: vi.fn(), onOpenBirds: vi.fn(), onOpenDormant: vi.fn(), onOpenBench: vi.fn() });

function Console(h: ReturnType<typeof handlers>) {
  const [n, setN] = useState(0);
  return <NeedsYouCards signals={useAdminNeedsYou(true, n)} onRetry={() => setN((x) => x + 1)} {...h} />;
}

const card = (name: RegExp) => screen.findByRole('button', { name });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

describe('<NeedsYouCards />', () => {
  it('draws a card per signal with its number, and each opens its fix', async () => {
    stub({
      session: BILLED,
      waiting: 2,
      players: [{ paid: false }, { paid: false }, { paid: false }, { paid: true }],
      birds: { currentStock: 1, burnPerSession: 2 },
      jobs: [{ stringerId: null, status: 'requested', readyBy: null, paidAt: null }],
    });
    const h = handlers();
    render(<Console {...h} />);
    fireEvent.click(await card(/Payments.*2.*to look at/));
    // Rules picked these, so the badge never claims a model wrote them.
    expect(screen.getByLabelText('Picked out by the app').textContent).toBe('AI');
    fireEvent.click(await card(/Unpaid.*3.*this session/));
    fireEvent.click(await card(/Birds: reorder now.*1.*less than a week left/));
    fireEvent.click(await card(/Stringing bench.*1 waiting/));
    for (const fn of [h.onOpenInbox, h.onOpenPayments, h.onOpenBirds, h.onOpenBench]) expect(fn).toHaveBeenCalledTimes(1);
    expect(h.onOpenDormant).not.toHaveBeenCalled();
  });

  it('joins two cards in a line the badge owns up to, and stands without one', async () => {
    const two = { session: BILLED, waiting: 2, birds: { currentStock: 1, burnPerSession: 2 } };
    stub({ ...two, line: 'There are 2 payments to look at and 1 tube left.' });
    render(<Console {...handlers()} />);
    expect(await screen.findByText('There are 2 payments to look at and 1 tube left.')).toBeDefined();
    expect(screen.getByLabelText(/summary written by AI/)).toBeDefined();
    cleanup();
    resetSharedReads();
    stub({ ...two, status: { assist: 500 } });
    const { container } = render(<Console {...handlers()} />);
    expect(await card(/Payments.*2/)).toBeDefined();
    await settle();
    expect(container.querySelector('p .shimmer-line')).toBeNull();
    expect(screen.getByLabelText('Picked out by the app')).toBeDefined();
  });

  it('shows nothing at all, heading included, when nothing needs anyone', async () => {
    stub({ players: [{ paid: true }] });
    const { container } = render(<Console {...handlers()} />);
    await settle();
    expect(fetch).toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it.each(['players', 'birds', 'members', 'jobs', 'inbox', 'session'])('a failed %s check never reads as nothing', async (path) => {
    stub({ status: { [path]: 500 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText(/Couldn.t check everything/)).toBeDefined();
  });

  it('one failed check keeps the other cards, and Try again runs it again', async () => {
    stub({ waiting: 1, status: { birds: 503 } });
    render(<Console {...handlers()} />);
    expect(await card(/Payments.*1/)).toBeDefined();
    stub({ waiting: 1 });
    resetSharedReads();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(screen.queryByText(/Couldn.t check everything/)).toBeNull());
    expect(await card(/Payments.*1/)).toBeDefined();
  });

  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  it('sign-ups still closed: the card opens the session', async () => {
    stub({ session: { datetime: inHours(50.5), deadline: inHours(30), maxPlayers: 12, signupOpen: false } });
    const h = handlers();
    render(<Console {...h} />);
    fireEvent.click(await card(/Sign-ups closed.*2.*days to the session/));
    expect(h.onOpenSession).toHaveBeenCalledTimes(1);
  });

  it('few in near the deadline says how many, of how many, and how long', async () => {
    stub({ session: { datetime: inHours(40), deadline: inHours(20.5), maxPlayers: 12, signupOpen: true }, players: [{ paid: true }, { paid: true }] });
    render(<Console {...handlers()} />);
    expect(await card(/Few sign-ups.*2.*of 12 in, closes in 20 hours/)).toBeDefined();
  });

  it('a list that could not be read is never "0 in"', async () => {
    stub({ session: { datetime: inHours(40), deadline: inHours(20), maxPlayers: 12, signupOpen: true }, status: { players: 500 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText(/Couldn.t check everything/)).toBeDefined();
    expect(screen.queryByText('Few sign-ups')).toBeNull();
  });

  it('a played session with no next one opens the form that makes it, unless the week is off', async () => {
    const played = { datetime: inHours(-49), endDatetime: inHours(-47), maxPlayers: 12, signupOpen: true };
    stub({ session: played });
    const h = handlers();
    const { unmount } = render(<Console {...h} />);
    fireEvent.click(await card(/No next session.*days since the last one/));
    expect(h.onCreateSession).toHaveBeenCalledTimes(1);
    unmount();
    resetSharedReads();
    stub({ session: played, skipDates: [clubWallClock(inHours(-49 + 168)).date] });
    const { container } = render(<Console {...handlers()} />);
    await settle();
    expect(container.textContent).toBe('');
  });

  it('nobody is unpaid until the bill is sent', async () => {
    stub({ session: { ...BILLED, settled: undefined }, players: [{ paid: false }, { paid: false }] });
    const { container } = render(<Console {...handlers()} />);
    await settle();
    expect(container.textContent).toBe('');
  });

  it('a refused check says the session is gone, not "try again"', async () => {
    stub({ status: { birds: 401, members: 401 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText(/Session expired/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('a bench that is switched off (404) is not a failed check', async () => {
    stub({ status: { jobs: 404 } });
    const { container } = render(<Console {...handlers()} />);
    await settle();
    expect(container.textContent).toBe('');
  });

  it('counts no money for a club that collects it outside the app', async () => {
    // Nothing is ever billed there, so every player would read as unpaid
    // (docs/plans/six-feathers-onboarding.md, found on the demo seed).
    stub({ session: BILLED, players: [{ paid: false }, { paid: false }], birds: { currentStock: 2, burnPerSession: 2 } });
    render(<Console {...handlers()} />);
    expect(await card(/Unpaid.*2/)).toBeDefined();
    act(() => announceClubRun(applyStyle('members_first')));
    await waitFor(() => expect(screen.queryByText('Unpaid')).toBeNull());
    expect(await card(/Birds: reorder now/)).toBeDefined();
  });
});
