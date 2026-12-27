// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { useStatsPrivacy } from '@/lib/useStatsPrivacy';

/**
 * Stats and Profile each hold this hook, and both stay mounted. Found on
 * 2026-12-27: "Keep it private" answered on Stats, then Profile → Stats &
 * privacy still read "On" until a reload, while the server held false.
 * An answer saved by one holder reaches the others.
 */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useStatsPrivacy held in two places', () => {
  it('an answer saved by one holder is what the other shows', async () => {
    let stored = { clubComparison: true, promptedAt: null as string | null };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as { statsPrivacy: { clubComparison: boolean } };
          stored = { clubComparison: body.statsPrivacy.clubComparison, promptedAt: '2026-12-27T10:41:06.442Z' };
        }
        return { ok: true, status: 200, json: async () => ({ statsPrivacy: stored }) } as Response;
      }),
    );
    const stats = renderHook(() => useStatsPrivacy('Lin'));
    const profile = renderHook(() => useStatsPrivacy('Lin'));
    await waitFor(() => expect(profile.result.current.privacy?.clubComparison).toBe(true));

    await act(async () => {
      await stats.result.current.save(false);
    });

    await waitFor(() => expect(profile.result.current.privacy?.clubComparison).toBe(false));
    expect(profile.result.current.privacy?.promptedAt).toBe('2026-12-27T10:41:06.442Z');
  });
});
