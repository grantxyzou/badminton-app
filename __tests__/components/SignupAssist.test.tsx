// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { withClubTz } from '@/lib/fmt';
import SignupAssist from '@/components/admin/CommandCenter/SignupAssist';

/** What the assistant says under the sign-ups switch (docs/plans/organiser-assistant.md). Nothing is sent until the organiser taps Send. */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const FOR = { sessionId: 's', datetime: '2999-01-07T20:00:00Z' };
const NUDGE = { kind: 'nudge', ...FOR, people: [{ memberId: 'a', name: 'Lin' }, { memberId: 'b', name: 'Viktor' }], message: 'Thursday has room.' };

function stub(suggestion: unknown, post: [number, unknown] = [200, { sent: 2 }], status = 200) {
  const posts: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ suggestion }), { status });
    posts.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(post[1]), { status: post[0] });
  }));
  return posts;
}

describe('<SignupAssist />', () => {
  it('names a time and the reason while sign-ups are closed, and says when it has come', async () => {
    stub({ kind: 'open', opensAt: withClubTz('2999-01-04', '18:00'), reason: 'You usually open 3 days before.' });
    const { unmount } = render(<SignupAssist sessionId="s" open={false} />);
    expect(await screen.findByText(/^Open .*Jan 4.*6:00/)).toBeDefined();
    expect(screen.getByText('You usually open 3 days before.')).toBeDefined();
    unmount();
    stub({ kind: 'open', opensAt: '2020-01-04T18:00:00-08:00', reason: 'You usually open 3 days before.' });
    render(<SignupAssist sessionId="s" open={false} />);
    expect(await screen.findByText('Good time to open now')).toBeDefined();
  });

  it('sends the words as edited, to the people listed, and then goes', async () => {
    const posts = stub(NUDGE);
    render(<SignupAssist sessionId="s" open />);
    fireEvent.click(await screen.findByRole('button', { name: 'Write to them' }));
    expect(screen.getByText('Lin, Viktor')).toBeDefined();
    const box = screen.getByDisplayValue('Thursday has room.');
    expect(screen.getByLabelText('Written by AI')).toBeDefined();
    fireEvent.change(box, { target: { value: 'Come play Thursday' } });
    expect(screen.queryByLabelText('Written by AI')).toBeNull();
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Send to 2 players' }));
    await waitFor(() => expect(posts).toEqual([{ text: 'Come play Thursday', memberIds: ['a', 'b'], ...FOR }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Write to them' })).toBeNull());
  });

  it('a refused send keeps the message and says why', async () => {
    stub(NUDGE, [409, { error: 'changed' }]);
    render(<SignupAssist sessionId="s" open />);
    fireEvent.click(await screen.findByRole('button', { name: 'Write to them' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send to 2 players' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/session changed/);
    expect(screen.getByDisplayValue('Thursday has room.')).toBeDefined();
  });

  it('shows nothing for no answer, a failed one, or one for the other side of the switch', async () => {
    for (const [s, status] of [[null, 200], [NUDGE, 503], [{ kind: 'open', opensAt: '2020-01-04T18:00:00-08:00', reason: 'x' }, 200]] as const) {
      stub(s, undefined, status);
      const { container, unmount } = render(<SignupAssist sessionId="s" open />);
      await settle();
      expect(container.textContent).toBe('');
      unmount();
    }
  });
});
