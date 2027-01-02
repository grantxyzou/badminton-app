import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'crypto';
import { resetMockStore } from './helpers';
import { STATE_COOKIE, VERIFIER_COOKIE } from '../lib/oauthState';
import { createHandoffId, handoffRef, readHandoff } from '../lib/authHandoff';
import { GET } from '../app/api/auth/google/start/route';

/**
 * GET /api/auth/google/start, the route itself.
 *
 * Apple's `/start` is covered in `oauth-apple-handoff-route.test.ts`; Google's
 * was named only by the source scan in `group-sweep-coverage.test.ts`, so
 * nothing ran it. The real client builds the URL here (it makes no network
 * call), so what is checked is what Google would receive.
 */

const START = 'https://bpm.grantzou.com/bpm/api/auth/google/start';
const ENV = ['APP_ORIGIN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'WEBSITE_HOSTNAME'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let ipSeq = 0;

function start(qs: Record<string, string> = {}, ip = `10.9.0.${++ipSeq}`) {
  return GET(new NextRequest(`${START}?${new URLSearchParams(qs)}`, { headers: { 'X-Client-IP': ip } }));
}
const sentTo = (res: Response) => new URL(res.headers.get('location')!);
const cookie = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
const valueOf = (setCookie: string | undefined) => setCookie?.split(';')[0].split('=')[1];

beforeEach(() => {
  resetMockStore();
  process.env.APP_ORIGIN = 'https://bpm.grantzou.com';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

describe('google start: the redirect', () => {
  it('sends the browser to Google, asking which account, with our callback', async () => {
    const res = await start();
    expect(res.status).toBe(307);
    const url = sentTo(res);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('test-client-id.apps.googleusercontent.com');
    expect(url.searchParams.get('redirect_uri')).toBe('https://bpm.grantzou.com/bpm/api/auth/google/callback');
    // Without it a shared phone signs in as whoever used Google last.
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('scope')!.split(' ').sort()).toEqual(['email', 'openid', 'profile']);
  });

  it('keeps the state and the PKCE verifier in HttpOnly Lax cookies, and sends only the challenge', async () => {
    const res = await start();
    const url = sentTo(res);
    const state = cookie(res, STATE_COOKIE);
    const verifier = cookie(res, VERIFIER_COOKIE);
    for (const c of [state, verifier]) {
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/SameSite=lax/i);
    }
    expect(valueOf(state)).toBe(url.searchParams.get('state'));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(valueOf(verifier)!).digest('base64url'),
    );
    expect(url.href).not.toContain(valueOf(verifier)!);
  });

  it('mints a fresh state every time', async () => {
    const [a, b] = [await start(), await start()];
    expect(sentTo(a).searchParams.get('state')).not.toBe(sentTo(b).searchParams.get('state'));
  });
});

describe('google start: the handoff', () => {
  it('parks the state and verifier against the ref, and the ref rides in the outbound state', async () => {
    const ref = handoffRef(createHandoffId());
    const res = await start({ hr: ref, native: '1' });
    const [state, rode] = sentTo(res).searchParams.get('state')!.split('~');
    expect(rode).toBe(ref);
    expect(await readHandoff(ref)).toMatchObject({
      state,
      codeVerifier: valueOf(cookie(res, VERIFIER_COOKIE)),
      native: true,
    });
  });

  it('ignores a malformed ref', async () => {
    const res = await start({ hr: 'not-a-ref' });
    expect(res.status).toBe(307);
    expect(sentTo(res).searchParams.get('state')).not.toContain('~');
  });

  it('believes a pop-up opener only when it is an origin of ours, and logs the one it refused', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ours = handoffRef(createHandoffId());
    await start({ hr: ours, popup: '1', po: 'https://bpm.grantzou.com' });
    expect(await readHandoff(ours)).toMatchObject({ popup: true, openerOrigin: 'https://bpm.grantzou.com' });
    expect(log).not.toHaveBeenCalled();

    const theirs = handoffRef(createHandoffId());
    await start({ hr: theirs, popup: '1', po: 'https://evil.example' });
    const doc = await readHandoff(theirs);
    expect(doc?.popup).toBe(true);
    expect(doc?.openerOrigin).toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('google start: refusals', () => {
  it('answers 503 without Google credentials, and sets no cookie', async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const res = await start();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'provider_not_configured' });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('answers 503, not a 500, when APP_ORIGIN is missing on a deployment', async () => {
    delete process.env.APP_ORIGIN;
    vi.stubEnv('NODE_ENV', 'production');
    const res = await start();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'provider_not_configured' });
  });

  it('refuses the eleventh start in an hour from one address', async () => {
    const ip = '10.9.1.1';
    for (let i = 0; i < 10; i++) expect((await start({}, ip)).status).toBe(307);
    const res = await start({}, ip);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'rate_limited', retryAfter: 3600 });
  });
});
