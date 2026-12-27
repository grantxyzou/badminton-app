// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { requestProfileView, takeProfileView, profileViewFromParam, PROFILE_VIEW_KEY } from '../lib/profileView';

describe('profileView marker', () => {
  beforeEach(() => sessionStorage.clear());

  it('hands the requested view over once, then forgets it', () => {
    requestProfileView('stats-privacy');
    expect(takeProfileView()).toBe('stats-privacy');
    expect(takeProfileView()).toBeNull();
  });

  it('carries the balance card\'s two links: See details and Redeem a gift card', () => {
    requestProfileView('balance');
    expect(takeProfileView()).toBe('balance');
    requestProfileView('gift-cards');
    expect(takeProfileView()).toBe('gift-cards');
  });

  it('ignores a value it does not know', () => {
    sessionStorage.setItem(PROFILE_VIEW_KEY, 'signin');
    expect(takeProfileView()).toBeNull();
    expect(sessionStorage.getItem(PROFILE_VIEW_KEY)).toBeNull();
  });
});

/**
 * `?tab=profile&view=…` (docs/plans/ios-web-cohesion.md): the iPhone app opens
 * one Profile page in a sheet. Only the pages a member reaches from Profile's
 * own list; the sign-in forms, the rename page and giving a gift are steps
 * inside those, not places to land.
 */
describe('a Profile page named in the address', () => {
  it.each(['balance', 'gift-cards', 'groups', 'report', 'support', 'stats-privacy', 'contact-email', 'profile'] as const)(
    'opens %s',
    (view) => {
      expect(profileViewFromParam(view)).toBe(view);
      requestProfileView(view);
      expect(takeProfileView()).toBe(view);
    },
  );

  it.each([null, '', 'root', 'signin', 'name', 'give-gift', 'admin', 'BALANCE', '../balance', '<script>'])(
    'opens nothing for %s',
    (view) => {
      expect(profileViewFromParam(view)).toBeNull();
    },
  );
});
