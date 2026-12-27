// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import ProfileTab from '@/components/ProfileTab';
import enMessages from '@/messages/en.json';
import { EMBEDDED_KEY } from '@/lib/embeddedPage';
import { requestProfileView } from '@/lib/profileView';

/**
 * One Profile page inside the iPhone app's sheet (docs/plans/ios-web-cohesion.md).
 * Its Back does not go to Profile's list: in the sheet that list is the app's
 * own screen. It asks the app to close the sheet.
 */
const leave = vi.hoisted(() => vi.fn());
vi.mock('@/lib/embeddedPage', async (original) => ({
  ...(await original<typeof import('@/lib/embeddedPage')>()),
  leaveEmbeddedPage: leave,
}));

const originalFetch = global.fetch;

function mockFetch() {
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : (input as Request).url;
    if (url.includes('/api/credit')) return new Response(JSON.stringify({ balanceCents: 1250, entries: [] }), { status: 200 });
    if (url.includes('/api/players/unpaid')) {
      return new Response(JSON.stringify({ totalOwed: 0, sessions: [], stringing: [], payTo: null }), { status: 200 });
    }
    if (url.includes('/api/members/me/payments')) return new Response(JSON.stringify({ months: [] }), { status: 200 });
    if (url.includes('/api/giftcards')) return new Response(JSON.stringify({ canGift: false, cards: [] }), { status: 200 });
    if (url.includes('/api/members/me')) return new Response(JSON.stringify({ hasPin: true, createdAt: '2026-01-01' }), { status: 200 });
    return new Response('[]', { status: 200 });
  }) as typeof fetch;
}

async function renderSignedIn() {
  localStorage.setItem('badminton_identity', JSON.stringify({ name: 'Michael', token: 'tok', sessionId: 's' }));
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
        <ProfileTab sessionId="s" sessionLabel="Apr 27" isAdmin={false} onAdminTools={vi.fn()} />
      </NextIntlClientProvider>,
    );
  });
}

describe('a Profile page in the iPhone app', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    leave.mockClear();
    mockFetch();
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('Back asks the app to close the sheet and stays on the page', async () => {
    sessionStorage.setItem(EMBEDDED_KEY, '1');
    requestProfileView('gift-cards');
    await renderSignedIn();
    expect(await screen.findByRole('heading', { name: 'Credit' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Credit' })).toBeTruthy();
    expect(screen.queryByText('Money')).toBeNull();
  });

  it('in a browser Back still goes to the list', async () => {
    requestProfileView('gift-cards');
    await renderSignedIn();
    expect(await screen.findByRole('heading', { name: 'Credit' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(leave).not.toHaveBeenCalled();
    expect(await screen.findByText('Money')).toBeTruthy();
  });

  // Contact email's Back goes to Edit profile, which the app has a screen of its
  // own for: landed on straight from the app, it closes the sheet too.
  it('Back from a page under Edit profile closes the sheet when the app opened that page', async () => {
    sessionStorage.setItem(EMBEDDED_KEY, '1');
    requestProfileView('contact-email');
    await renderSignedIn();
    expect(await screen.findByRole('heading', { name: 'Contact email' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Contact email' })).toBeTruthy();
  });

  it('but goes to Edit profile when the app opened Edit profile itself', async () => {
    sessionStorage.setItem(EMBEDDED_KEY, '1');
    requestProfileView('profile');
    await renderSignedIn();
    expect(await screen.findByRole('heading', { name: 'Edit profile' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /Contact email|Add an email/ }));
    expect(await screen.findByRole('heading', { name: 'Contact email' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(leave).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'Edit profile' })).toBeTruthy();
  });
});
