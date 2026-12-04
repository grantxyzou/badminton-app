import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { GET as keyGET, POST as keyPOST } from '@/app/api/admin/reports/key/route';
import { GET as metricsGET } from '@/app/api/reports/metrics/route';
import { resetMockStore, seedMember, seedGroup, seedMembership, makeRequest, adminCookieValue, setupAdminPin, seedTestAdminMember, ADMIN_MEMBER_ID } from './helpers';

/**
 * THE REPORT KEY IS AN ORGANISER'S (Grant, 2026-12-04: "organizer only"). The
 * key reads the club's money totals (`stringEarnings`) and nothing rotates it
 * when an admin is demoted or removed, so only an organiser mints it, in every
 * club; BPM's is also the operator's alone. With groups off every admin is an
 * organiser. A plain admin is told so (`canMint: false`) instead of being
 * shown a button that is refused.
 */

const BASE = 'http://localhost:3000/api';
const FLAG = 'NEXT_PUBLIC_FLAG_MULTI_GROUP';
const asAdmin = (memberId: string, groupId: string) => ({ Cookie: `admin_session=${adminCookieValue({ memberId, groupId })}` });
const post = (memberId: string, groupId: string) => keyPOST(makeRequest('POST', `${BASE}/admin/reports/key`, undefined, asAdmin(memberId, groupId)));
const status = (memberId: string, groupId: string) => keyGET(makeRequest('GET', `${BASE}/admin/reports/key`, undefined, asAdmin(memberId, groupId)));

beforeEach(async () => {
  resetMockStore();
  setupAdminPin();
  await seedTestAdminMember();
});
afterEach(() => {
  delete process.env[FLAG];
  delete process.env.OPERATOR_MEMBER_IDS;
});

describe('groups off: every admin is an organiser', () => {
  it('mints, and the status says it may', async () => {
    expect((await post(ADMIN_MEMBER_ID, 'bpm')).status).toBe(200);
    expect(await (await status(ADMIN_MEMBER_ID, 'bpm')).json()).toMatchObject({ configured: true, canMint: true });
  });
});

describe('groups on', () => {
  let organiser: { id: string };
  let admin: { id: string };
  beforeEach(() => {
    process.env[FLAG] = 'true';
    seedGroup('bpm');
    seedGroup('clubx');
    organiser = seedMember('Chong Wei');
    admin = seedMember('Taufik', { role: 'admin' });
    seedMembership('clubx', organiser.id, { name: 'Chong Wei', role: 'owner' });
    seedMembership('clubx', admin.id, { name: 'Taufik', role: 'admin' });
  });

  it('an organiser of another club mints that club’s key, and it reads that club', async () => {
    const res = await post(organiser.id, 'clubx');
    expect(res.status).toBe(200);
    const { key } = await res.json();
    expect(key.startsWith('clubx.')).toBe(true);
    expect((await metricsGET(makeRequest('GET', `${BASE}/reports/metrics`, undefined, { 'x-reports-key': key }))).status).toBe(200);
    expect(await (await status(organiser.id, 'clubx')).json()).toMatchObject({ configured: true, canMint: true });
  });

  it('an admin who is not an organiser is refused, mints nothing, and is told so', async () => {
    const res = await post(admin.id, 'clubx');
    // A 401 would mean the fixture is not an admin at all, and the refusal would prove nothing.
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'organiser_only' });
    const read = await status(admin.id, 'clubx');
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ configured: false, canMint: false });
  });

  it('a key the club already has is not replaced by a plain admin', async () => {
    const { key } = await (await post(organiser.id, 'clubx')).json();
    expect((await post(admin.id, 'clubx')).status).toBe(403);
    expect((await metricsGET(makeRequest('GET', `${BASE}/reports/metrics`, undefined, { 'x-reports-key': key }))).status).toBe(200);
  });

  it('an organiser of ANOTHER club is only an admin or member here', async () => {
    seedMembership('bpm', organiser.id, { name: 'Chong Wei', role: 'admin' });
    const res = await post(organiser.id, 'bpm');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'organiser_only' });
  });

  it('BPM’s key is the organiser’s AND the operator’s: neither alone is enough', async () => {
    process.env.OPERATOR_MEMBER_IDS = admin.id;
    seedMembership('bpm', admin.id, { name: 'Taufik', role: 'admin' });
    seedMembership('bpm', organiser.id, { name: 'Chong Wei', role: 'owner' });
    // The operator, but not an organiser of BPM.
    expect(((await post(admin.id, 'bpm')).status)).toBe(403);
    // An organiser of BPM, but not the operator.
    const res = await post(organiser.id, 'bpm');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'operator_only' });
    expect(await (await status(organiser.id, 'bpm')).json()).toMatchObject({ canMint: false });
    // Both: the operator is also BPM's organiser.
    process.env.OPERATOR_MEMBER_IDS = organiser.id;
    expect((await post(organiser.id, 'bpm')).status).toBe(200);
  });

  it('an organiser demoted after the cookie was made can no longer mint, and the status says so', async () => {
    // The cookie is minted while they are an organiser, then the rank moves under it.
    const cookie = asAdmin(organiser.id, 'clubx');
    expect((await keyPOST(makeRequest('POST', `${BASE}/admin/reports/key`, undefined, cookie))).status).toBe(200);
    const rows = (await import('./helpers')).getStore()['memberships'] as Array<{ id: string; role: string }>;
    rows.find((m) => m.id === `clubx:${organiser.id}`)!.role = 'admin';
    const res = await keyPOST(makeRequest('POST', `${BASE}/admin/reports/key`, undefined, cookie));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'organiser_only' });
    expect(await (await keyGET(makeRequest('GET', `${BASE}/admin/reports/key`, undefined, cookie))).json()).toMatchObject({ canMint: false });
  });

  it('an organiser removed from the club after the cookie was made is refused outright', async () => {
    const cookie = asAdmin(organiser.id, 'clubx');
    const rows = (await import('./helpers')).getStore()['memberships'] as Array<{ id: string; status?: string }>;
    rows.find((m) => m.id === `clubx:${organiser.id}`)!.status = 'removed';
    expect((await keyPOST(makeRequest('POST', `${BASE}/admin/reports/key`, undefined, cookie))).status).toBe(401);
    expect((await keyGET(makeRequest('GET', `${BASE}/admin/reports/key`, undefined, cookie))).status).toBe(401);
  });

  it('the status needs a signed-in admin', async () => {
    expect((await keyGET(makeRequest('GET', `${BASE}/admin/reports/key`))).status).toBe(401);
  });
});
