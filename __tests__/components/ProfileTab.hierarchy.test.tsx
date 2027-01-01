// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import ProfileTab from '../../components/ProfileTab';
import enMessages from '../../messages/en.json';

/**
 * Design "Profile — hierarchy pass" (2026-08-27). The page was long because
 * nothing was collapsed, the admin console was expanded by default on a screen
 * a player opens to change their PIN, and money was duplicated from Home.
 *
 * These assert the five structural claims, because the rest of the suite
 * renders ProfileTab without looking at any of them — it stayed green through
 * the whole change.
 */

const originalEnv = { ...process.env };
const originalFetch = global.fetch;

const baseProps = {
  sessionId: 'session-2026-04-27',
  sessionLabel: 'Apr 27',
  isAdmin: false,
  onAdminTools: vi.fn(),
};

const renderWith = (props: Partial<typeof baseProps> = {}) =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ProfileTab {...baseProps} {...props} />
    </NextIntlClientProvider>,
  );

function signedIn() {
  localStorage.setItem(
    'badminton_identity',
    JSON.stringify({ name: 'Michael', token: 'tok', sessionId: 'session-2026-04-27' }),
  );
}

/** Admin signal fetches: 1 unpaid player on a sent bill, healthy birds, 0 dormant → 1 signal. */
function mockAdminFetch(opts: { fail?: boolean } = {}) {
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : (input as Request).url;
    if (opts.fail && (url.includes('/api/birds') || url.includes('/api/members?') || url.endsWith('/api/members'))) {
      return new Response('boom', { status: 500 });
    }
    if (url.includes('/api/members/me')) {
      return new Response(JSON.stringify({ hasPin: true, createdAt: '2026-01-01' }), { status: 200 });
    }
    // The bill is sent: nobody counts as unpaid before it is (lib/useAdminNeedsYou.ts).
    if (url.endsWith('/api/session')) {
      return new Response(JSON.stringify({ datetime: '2999-01-07T20:00:00-08:00', signupOpen: true, settled: { costPerPerson: 1 } }), { status: 200 });
    }
    if (url.includes('/api/players')) {
      return new Response(JSON.stringify([{ name: 'Michael', paid: false }]), { status: 200 });
    }
    if (url.includes('/api/birds')) {
      return new Response(JSON.stringify({ currentStock: 40, burnPerSession: 1 }), { status: 200 });
    }
    if (url.includes('/api/members')) {
      return new Response(JSON.stringify([{ active: true, sessionCount: 5, lastSeen: new Date().toISOString() }]), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;
}

describe('ProfileTab — hierarchy pass', () => {
  beforeEach(() => {
    localStorage.clear();
    mockAdminFetch();
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  // #3 — money leaves Profile entirely. Home's balance card owns it, so a
  // figure appearing here again means the two surfaces can disagree. (The
  // MONEY group's credit figure is a different number, shown only with store
  // credit on — ProfileTab.money.test.tsx; this runs with it off.)
  it('shows no money at all when signed in', async () => {
    signedIn();
    renderWith();
    await screen.findByText('Michael');
    expect(screen.queryByText(/This week/i)).toBeNull();
    expect(screen.queryByText(/Estimated/i)).toBeNull();
    expect(screen.queryByText(/Final cost/i)).toBeNull();
    expect(screen.queryByText(/Last session/i)).toBeNull();
    expect(screen.queryByText(/^\$/)).toBeNull();
  });

  // #6 — the NAME eyebrow goes; it made a false parallel with the real
  // groupings, ADMIN and ACCOUNT.
  it('drops the NAME eyebrow above the identity card', async () => {
    signedIn();
    renderWith();
    await screen.findByText('Michael');
    expect(screen.queryByText(enMessages.profile.playerName)).toBeNull();
  });

  // #4, then spec §1 (build step 8, 2026-11-11): CLUB, SETTINGS, MONEY,
  // HELP, PRIVACY, each a <section> named by its eyebrow, in that order. The
  // header keeps its toggles (Grant: "dont move them"). "Admin access" stays
  // cut: it and the console row were two doors to one place.
  it('groups the list as CLUB, SETTINGS, MONEY, HELP, PRIVACY, each a named section', async () => {
    signedIn();
    renderWith({ isAdmin: true });
    await screen.findByText('Michael');
    const s = enMessages.profile.settings;
    const sections = screen.getAllByRole('region');
    expect(sections.map((r) => r.getAttribute('aria-labelledby'))).toEqual([
      'profile-group-club', 'profile-group-settings', 'profile-group-money', 'profile-group-help', 'profile-group-privacy',
    ]);
    expect(sections.map((r) => within(r).getByText(/./, { selector: 'p' }).textContent)).toEqual([
      s.clubGroup, s.settingsGroup, s.moneyGroup, s.helpGroup, s.privacyGroup,
    ]);
    // Admin tools is a CLUB job now; Notifications and How you sign in are SETTINGS.
    expect(within(sections[0]).getByRole('button', { name: /Admin tools/ })).toBeTruthy();
    expect(within(sections[1]).getByRole('button', { name: /Notifications/ })).toBeTruthy();
    expect(within(sections[1]).getByRole('button', { name: /How you sign in/ })).toBeTruthy();
    const listOf = (label: string) => screen.getByText(label).closest('ul');
    expect(listOf(s.statsPrivacy)).toBe(listOf(s.privacyPolicy));
    expect(listOf(s.releaseNotes)).toBe(listOf(s.reportProblem));
    expect(screen.queryByText(/Admin access/i)).toBeNull();
  });

  it('a player sees no CLUB group when there is no club to show and no admin row', async () => {
    signedIn();
    renderWith();
    await screen.findByText('Michael');
    expect(screen.queryByText(enMessages.profile.settings.clubGroup)).toBeNull();
  });

  // #5, then spec §1.9: Log out acts at once, so no chevron; its own card,
  // after every group and the version line.
  it('renders Log out last, in its own card, red, with no chevron', async () => {
    signedIn();
    renderWith();
    await screen.findByText('Michael');
    const logout = screen.getByRole('button', { name: enMessages.profile.settings.logout });
    expect(logout.textContent).not.toMatch(/chevron_right/);
    expect(logout.closest('section')).toBeNull();
    expect(logout.closest('ul')!.querySelectorAll('li')).toHaveLength(1);
    const version = screen.getByText('Version dev');
    expect(version.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // Which build the phone is running, so "has the fix reached you?" has an answer.
  it('ends with the version this phone is running', async () => {
    signedIn();
    renderWith();
    await screen.findByText('Michael');
    // No build sha in tests, so it reads `dev`, as it does locally.
    expect(screen.getByText('Version dev')).toBeDefined();
  });

  // #1 — admin becomes one row. The count survives; the tiles and the
  // full-width CTA do not.
  it('renders the admin console as one row carrying the count, not a hero', async () => {
    signedIn();
    renderWith({ isAdmin: true });
    expect(await screen.findByText('Admin tools')).toBeDefined();
    expect(await screen.findByText('1 need you')).toBeDefined();
    // The hero's furniture is gone.
    expect(screen.queryByText(/Open admin home/i)).toBeNull();
    expect(screen.queryByText('Bird tubes')).toBeNull();
    expect(screen.queryByText('Dormant')).toBeNull();
  });

  it('hides the admin row entirely for a non-admin', async () => {
    signedIn();
    renderWith({ isAdmin: false });
    await screen.findByText('Michael');
    expect(screen.queryByText('Admin tools')).toBeNull();
  });

  // Legible-fail: a dead signal fetch must not render "0 need you", which is
  // the lying-empty-state pattern. The row still opens admin.
  it('says the check failed when the signal fetch fails, never a zero', async () => {
    signedIn();
    mockAdminFetch({ fail: true });
    renderWith({ isAdmin: true });
    expect(await screen.findByText('Admin tools')).toBeDefined();
    // Let the three signal fetches actually settle first. Asserting absence
    // straight away would pass before any of them resolved — true of the
    // broken behaviour too, which is not a test. The success case above uses
    // the same settle and DOES find a count, so this absence is meaningful.
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByText(/need you/i)).toBeNull();
    expect(screen.queryByText(enMessages.profile.admin.allClear)).toBeNull();
    // ...but it says the check failed, rather than looking like a row that
    // never had a count. (`profile.admin.checkFailed`.)
    expect(screen.getByText("Couldn't check")).toBeDefined();
    // The row still works — the count is decoration, opening admin is the job.
    expect(screen.getByRole('button', { name: /Admin tools/ })).toBeDefined();
  });
});

/**
 * Edit profile (docs/superpowers/specs/2026-11-09-profile-reorg-design.md §1–2,
 * build step 1): the card at the top is the way in, and everything about the
 * person moved onto that page — the picture, the name row and deleting the
 * account.
 */
describe('ProfileTab — the card opens Edit profile', () => {
  beforeEach(() => {
    localStorage.clear();
    mockAdminFetch();
  });
  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it('the card is one button, and the rows that moved are gone from the list', async () => {
    signedIn();
    renderWith();
    const card = await screen.findByRole('button', { name: /Michael.*edit profile/i });
    expect(card.textContent).toMatch(/Edit profile/);
    expect(screen.queryByText('Your name in the club')).toBeNull();
    expect(screen.queryByText('Delete account')).toBeNull();
    expect(screen.queryByText(/Member since/)).toBeNull();
  });

  it('opens Edit profile; its name row goes to the name page, whose Back returns to Edit profile', async () => {
    signedIn();
    renderWith();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(await screen.findByRole('button', { name: /Michael.*edit profile/i }));
    expect(await screen.findByRole('heading', { name: 'Edit profile' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Delete my account/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Display name/ }));
    expect(document.querySelector('[data-nickname-page]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(await screen.findByRole('heading', { name: 'Edit profile' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(await screen.findByRole('button', { name: /Michael.*edit profile/i })).toBeTruthy();
  });

  it('the delete-account deep link lands on Edit profile with the confirmation open', async () => {
    signedIn();
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ProfileTab {...baseProps} deleteIntent onDeleteIntentConsumed={vi.fn()} />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Edit profile' })).toBeTruthy();
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
