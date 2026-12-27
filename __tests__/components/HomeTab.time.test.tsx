// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../../messages/en.json';
import HomeTab from '@/components/HomeTab';

/**
 * iPhone and web side by side, 2026-12-27: the same session read "3:38 AM" in
 * the app and "03:38 AM" on the web's When tile. An English clock has no
 * leading zero on the hour. (A July date: the runner's zone data may predate
 * British Columbia's year-round UTC-7, and July reads the same either way.)
 */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Home's When tile", () => {
  it('shows the hour without a leading zero', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = {
      id: 'session-2026-07-02',
      title: 'Thursday Badminton',
      datetime: '2026-07-02T10:38:00.000Z',
      maxPlayers: 12,
      signupOpen: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.includes('/api/session')
          ? session
          : url.includes('/api/players/unpaid')
            ? { totalOwed: 0, sessionCount: 0, mostRecent: null, sessions: [] }
            : url.includes('/api/kudos/eligible')
              ? { eligible: [] }
              : [];
        return { ok: true, status: 200, json: async () => body } as Response;
      }),
    );
    render(
      <NextIntlClientProvider locale="en" messages={enMessages} timeZone="America/Vancouver">
        <HomeTab />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('3:38 AM')).toBeTruthy();
    expect(screen.queryByText('03:38 AM')).toBeNull();
  });
});
