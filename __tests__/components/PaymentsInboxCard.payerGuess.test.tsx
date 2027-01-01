// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import PaymentsInboxCard from '@/components/admin/CommandCenter/PaymentsInboxCard';

/** The assistant's guess in the match sheet (docs/plans/organiser-assistant.md, job 6): a choice to make, never one made. */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function serve(guess: unknown, status = 200) {
  const posts: unknown[] = [];
  const row = {
    id: 'etx:1', source: 'etransfer', senderName: 'JONATHAN SMITH', amountCents: 1200, memo: null, subject: 's', receivedAt: new Date().toISOString(),
    authenticated: true, status: 'review', reason: 'unknown_sender', allocations: [], createdAt: new Date().toISOString(),
  };
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return json({}); }
    if (url.includes('/assist/payer')) return json({ suggestion: guess }, status);
    if (url.includes('/api/admin/payments')) return json({
      configured: true, keyCreatedAt: null, lastReceivedAt: new Date().toISOString(), review: [row], recent: [],
      last28Days: { received: 1, autoMatched: 0, adminMatched: 0, ignored: 0, waiting: 1 },
      hold: { threshold: 0, suggested: 2, names: [] }, reminders: { on: false, lastRunAt: null, wouldRemind: [] }, reconcile: null,
    });
    if (url.includes('/api/members')) return json([{ name: 'Jon' }, { name: 'Viktor' }]);
    if (url.includes('/api/players/unpaid')) return json({ sessions: [{ sessionId: 's1', playerId: 'row-Jon', date: '2026-12-31T00:00:00Z', owedAmount: 12 }], stringing: [] });
    return json({});
  }));
  return posts;
}
const open = async () => fireEvent.click(await screen.findByText('JONATHAN SMITH'));

describe('the payer guess', () => {
  it('fills the sheet when chosen, and does not remember the name unless ticked', async () => {
    const posts = serve({ name: 'Jon', why: 'short_form', amountFits: true, refs: ['row-Jon'] });
    render(<PaymentsInboxCard />);
    await open();
    expect(await screen.findByText('Could be Jon')).toBeDefined();
    expect((screen.getByLabelText('Who paid') as HTMLSelectElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Choose Jon' }));
    expect(screen.queryByText('Could be Jon')).toBeNull();
    const line = (await screen.findByLabelText(/Dec 3|\$12/)) as HTMLInputElement;
    await waitFor(() => expect(line.checked).toBe(true));
    expect((screen.getByLabelText(/^Remember/) as HTMLInputElement).checked).toBe(false);
    expect(posts).toEqual([]);
  });

  it('picked from the list instead, the guessed person is still not remembered; anyone else is', async () => {
    serve({ name: 'Jon', why: 'short_form', amountFits: true, refs: ['row-Jon'] });
    render(<PaymentsInboxCard />);
    await open();
    await screen.findByText('Could be Jon');
    const who = screen.getByLabelText('Who paid');
    const remember = () => (screen.getByLabelText(/^Remember/) as HTMLInputElement).checked;
    fireEvent.change(who, { target: { value: 'Jon' } });
    expect(remember()).toBe(false);
    fireEvent.change(who, { target: { value: 'Viktor' } });
    expect(remember()).toBe(true);
  });

  it('no answer and a failed one leave the sheet as it was', async () => {
    for (const status of [200, 503]) {
      serve(null, status);
      const { unmount } = render(<PaymentsInboxCard />);
      await open();
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect(screen.queryByText(/Could be/)).toBeNull();
      expect(screen.getByLabelText('Who paid')).toBeDefined();
      unmount();
    }
  });
});
