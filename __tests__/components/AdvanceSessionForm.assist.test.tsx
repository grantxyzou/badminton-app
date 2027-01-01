// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import AdvanceSessionForm from '@/components/admin/AdvanceSessionForm';

/** The next session starts filled in, and the AI only suggests (docs/plans/organiser-assistant.md). */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const REASON = 'People were left waiting at 2 of the last 3 sessions.';
function stub(suggestion: unknown, status = 200) {
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') return new Response('{}', { status: 201 });
    if (url.includes('/api/admin/assist/next-session')) return new Response(JSON.stringify({ suggestion }), { status });
    if (url.includes('/api/admin/settings')) return new Response(JSON.stringify({ skipDates: [] }));
    if (url.includes('/api/birds')) return new Response(JSON.stringify({ purchases: [] }));
    if (url.includes('/api/session')) {
      return new Response(JSON.stringify({
        title: 'Thursday', datetime: '2999-01-03T20:00:00-08:00', endDatetime: '2999-01-03T22:00:00-08:00',
        deadline: '2999-01-02T18:00:00-08:00', courts: 2, maxPlayers: 12,
      }));
    }
    return new Response('[]');
  });
  vi.stubGlobal('fetch', f);
  return f;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

describe('<AdvanceSessionForm /> with the assistant', () => {
  it('drafts the dates, and changes the courts only when the suggestion is tapped', async () => {
    stub({ courts: 3, maxPlayers: 18, reason: REASON });
    render(<AdvanceSessionForm onBack={() => {}} />);
    await settle();
    expect(screen.getByText(/Filled in from your last session/)).toBeDefined();
    expect(screen.getByText(REASON)).toBeDefined();
    expect(screen.queryByDisplayValue('18')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use 3 courts, 18 players' }));
    expect(screen.queryByText(REASON)).toBeNull();
    expect(screen.getByDisplayValue('18')).toBeDefined();
  });

  it('a failed suggestion leaves the drafted form and says nothing', async () => {
    stub(null, 503);
    render(<AdvanceSessionForm onBack={() => {}} />);
    await settle();
    expect(screen.getByText(/Filled in from your last session/)).toBeDefined();
    expect(screen.queryByLabelText('Suggested by AI')).toBeNull();
  });
});
