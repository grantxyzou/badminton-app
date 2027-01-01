// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import NeedsYouCards from '@/components/admin/CommandCenter/NeedsYouCards';
import { useAdminNeedsYou } from '@/lib/useAdminNeedsYou';
import { resetSharedReads } from '@/lib/sharedRead';
import { announceClubRun } from '@/lib/useClubRun';
import { applyStyle } from '@/lib/clubRun';

/**
 * The top of Admin: a card per thing that needs somebody, none for a thing
 * that does not (docs/plans/attention-cards.md). Same signals as Profile's
 * count, through the same hook.
 */
afterEach(() => {
  cleanup();
  resetSharedReads();
  vi.unstubAllGlobals();
});

type Over = { players?: unknown; birds?: unknown; members?: unknown; jobs?: unknown[]; waiting?: number; status?: Record<string, number> };
function stub(o: Over) {
  const answer = (path: string, body: unknown) => new Response(JSON.stringify(body), { status: o.status?.[path] ?? 200 });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/stringing/jobs')) return answer('jobs', { jobs: o.jobs ?? [] });
    if (url.includes('/api/admin/payments')) return answer('inbox', { configured: true, waiting: o.waiting ?? 0 });
    if (url.includes('/api/players')) return answer('players', o.players ?? []);
    if (url.includes('/api/birds')) return answer('birds', o.birds ?? { currentStock: 20, burnPerSession: 2 });
    if (url.includes('/api/members')) return answer('members', o.members ?? []);
    return new Response('[]', { status: 200 });
  }));
}

const handlers = () => ({ onOpenInbox: vi.fn(), onOpenPayments: vi.fn(), onOpenBirds: vi.fn(), onOpenDormant: vi.fn(), onOpenBench: vi.fn() });

function Console({ requests = 0, ...h }: ReturnType<typeof handlers> & { requests?: number | null }) {
  const [n, setN] = useState(0);
  return <NeedsYouCards signals={useAdminNeedsYou(true, n)} requestsWaiting={requests} onRetry={() => setN((x) => x + 1)} {...h} />;
}

const card = (name: RegExp) => screen.findByRole('button', { name });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

describe('<NeedsYouCards />', () => {
  it('draws a card per signal with its number, and each opens its fix', async () => {
    stub({
      waiting: 2,
      players: [{ paid: false }, { paid: false }, { paid: false }, { paid: true }],
      birds: { currentStock: 1, burnPerSession: 2 },
      jobs: [{ stringerId: null, status: 'requested', readyBy: null, paidAt: null }],
    });
    const h = handlers();
    render(<Console {...h} />);
    fireEvent.click(await card(/Payments.*2.*to look at/));
    fireEvent.click(await card(/Unpaid.*3.*this session/));
    fireEvent.click(await card(/Birds: reorder now.*1.*less than a week left/));
    fireEvent.click(await card(/Stringing bench.*1 waiting/));
    for (const fn of [h.onOpenInbox, h.onOpenPayments, h.onOpenBirds, h.onOpenBench]) expect(fn).toHaveBeenCalledTimes(1);
    expect(h.onOpenDormant).not.toHaveBeenCalled();
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
  });

  it('has no card for shuttles that are fine, and says so when all is quiet', async () => {
    stub({ players: [{ paid: true }] });
    render(<Console {...handlers()} />);
    expect(await screen.findByText('Nothing needs you right now.')).toBeDefined();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('does not say "nothing" while somebody is waiting to be let in, or might be', async () => {
    stub({});
    const { container, rerender } = render(<Console {...handlers()} requests={1} />);
    await settle();
    expect(container.textContent).toBe('');
    rerender(<Console {...handlers()} requests={null} />);
    expect(container.textContent).toBe('');
  });

  it.each(['players', 'birds', 'members', 'jobs', 'inbox'])('a failed %s check never reads as nothing', async (path) => {
    stub({ status: { [path]: 500 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText(/Couldn.t check everything/)).toBeDefined();
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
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

  it('a refused check says the session is gone, not "try again"', async () => {
    stub({ status: { birds: 401, members: 401 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText(/Session expired/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('a bench that is switched off (404) is not a failed check', async () => {
    stub({ status: { jobs: 404 } });
    render(<Console {...handlers()} />);
    expect(await screen.findByText('Nothing needs you right now.')).toBeDefined();
  });

  it('counts no money for a club that collects it outside the app', async () => {
    // Nothing is ever billed there, so every player would read as unpaid
    // (docs/plans/six-feathers-onboarding.md, found on the demo seed).
    stub({ players: [{ paid: false }, { paid: false }], birds: { currentStock: 2, burnPerSession: 2 } });
    render(<Console {...handlers()} />);
    expect(await card(/Unpaid.*2/)).toBeDefined();
    act(() => announceClubRun(applyStyle('members_first')));
    await waitFor(() => expect(screen.queryByText('Unpaid')).toBeNull());
    expect(await card(/Birds: reorder now/)).toBeDefined();
  });
});
