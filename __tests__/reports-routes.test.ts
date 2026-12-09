// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  resetMockStore,
  setupAdminPin,
  seedAdminMember,
  seedSession,
  seedPlayer,
  seedDoc,
  makeRequest,
  makeAdminRequest,
} from './helpers';
import { GET as keyGET, POST as keyPOST } from '@/app/api/admin/reports/key/route';
import { GET as metricsGET } from '@/app/api/reports/metrics/route';
import { GET as feedbackGET } from '@/app/api/reports/feedback/route';
import { GET as adminMetricsGET } from '@/app/api/admin/metrics/route';
import { mintReportsKey, pathOnly } from '@/lib/reportsAccess';
import { mintPaymentsKey } from '@/lib/paymentsInbox';

/**
 * The weekly-report key and the two reads it opens
 * (docs/plans/usage-metrics.md). A scheduled helper holds this key in its
 * environment, so these tests are about what the key can NOT do: read with no
 * key or a rotated one, stand in for the payments key, or read another club's
 * feedback — and that what it reads carries no person.
 */

const BASE = 'http://localhost/bpm/api';
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const withKey = (url: string, key: string | null) =>
  makeRequest('GET', url, undefined, key ? { 'x-reports-key': key } : {});

beforeEach(() => {
  resetMockStore();
  setupAdminPin();
  seedAdminMember();
});

describe('the reports key', () => {
  it('is minted by an admin only, shown once, and its status never carries it', async () => {
    expect((await keyPOST(makeRequest('POST', `${BASE}/admin/reports/key`))).status).toBe(401);
    const res = await keyPOST(makeAdminRequest('POST', `${BASE}/admin/reports/key`));
    expect(res.status).toBe(200);
    const { key } = await res.json();
    expect(key).toMatch(/^bpm\.[0-9a-f]{48}$/);

    const status = await (await keyGET(makeAdminRequest('GET', `${BASE}/admin/reports/key`))).json();
    expect(status.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain(key.split('.')[1]);
    expect((await keyGET(makeRequest('GET', `${BASE}/admin/reports/key`))).status).toBe(401);
  });
});

describe('GET /api/reports/metrics', () => {
  it('refuses a missing, wrong, payments or rotated key with one 401', async () => {
    const old = await mintReportsKey('bpm');
    const fresh = await mintReportsKey('bpm');
    const payments = await mintPaymentsKey('bpm');
    for (const k of [null, 'bpm.nope', 'garbage', payments, old]) {
      expect((await metricsGET(withKey(`${BASE}/reports/metrics`, k))).status).toBe(401);
    }
    expect((await metricsGET(withKey(`${BASE}/reports/metrics`, fresh))).status).toBe(200);
  });

  it('answers exactly what the admin Metrics page answers', async () => {
    seedSession('session-2026-10-01', { datetime: ago(6), maxPlayers: 4 });
    seedPlayer('session-2026-10-01', 'Lin');
    seedPlayer('session-2026-10-01', 'Viktor');
    const key = await mintReportsKey('bpm');
    const report = await (await metricsGET(withKey(`${BASE}/reports/metrics`, key))).json();
    const page = await (await adminMetricsGET(makeAdminRequest('GET', `${BASE}/admin/metrics`))).json();
    const { generatedAt: _a, ...r } = report;
    const { generatedAt: _b, ...p } = page;
    expect(r).toEqual(p);
    expect(JSON.stringify(report)).not.toMatch(/\bLin\b|Viktor/);
  });
});

describe('the Ledger check in the report', () => {
  const mirrorBefore = process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR;
  beforeEach(() => { process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR = 'true'; });
  afterEach(() => {
    if (mirrorBefore === undefined) delete process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR;
    else process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR = mirrorBefore;
  });

  it('is null with the mirror off, even when a check is stored', async () => {
    delete process.env.NEXT_PUBLIC_FLAG_LEDGER_MIRROR;
    seedDoc('clubSettings', {
      id: 'payments-inbox',
      groupId: 'bpm',
      lastReconcileAt: ago(40),
      lastReconcileChecked: 3,
      lastReconcileUnlisted: 0,
      lastReconcileTruncated: false,
      lastReconcileMismatches: [],
    });
    const key = await mintReportsKey('bpm');
    const report = await (await metricsGET(withKey(`${BASE}/reports/metrics`, key))).json();
    expect(report.ledgerCheck).toBeNull();
  });

  it('is null before a check has run, then counts by reason with no ids or cents', async () => {
    const key = await mintReportsKey('bpm');
    const before = await (await metricsGET(withKey(`${BASE}/reports/metrics`, key))).json();
    expect(before.ledgerCheck).toBeNull();

    const at = ago(0.5);
    seedDoc('clubSettings', {
      id: 'payments-inbox',
      groupId: 'bpm',
      lastReconcileAt: at,
      lastReconcileChecked: 12,
      lastReconcileUnlisted: 1,
      lastReconcileTruncated: false,
      lastReconcileMismatches: [
        { memberId: 'member-secret-a', ref: { kind: 'session', id: 'row-a', pk: 'session-2026-10-01' }, code: 'amount_mismatch', ledgerCents: 1234, liveCents: 2000 },
        { memberId: 'member-secret-b', ref: { kind: 'stringing', id: 'job-b', pk: 'member-secret-b' }, code: 'missing_payment', ledgerCents: 4321, liveCents: 0 },
        { memberId: 'member-secret-c', ref: { kind: 'session', id: 'row-c', pk: 'session-2026-10-01' }, code: 'amount_mismatch', ledgerCents: 999, liveCents: 0 },
      ],
    });
    const report = await (await metricsGET(withKey(`${BASE}/reports/metrics`, key))).json();
    expect(report.ledgerCheck).toEqual({
      at,
      checked: 12,
      mismatches: 3,
      byCode: { amount_mismatch: 2, missing_payment: 1 },
      unlisted: 1,
      truncated: false,
    });
    const text = JSON.stringify(report.ledgerCheck);
    expect(text).not.toMatch(/member-secret|row-a|job-b|1234|4321/);
  });
});

describe('GET /api/reports/feedback', () => {
  it('returns recent reports with the person taken out, newest first', async () => {
    seedDoc('releases', { id: 'r1', kind: 'feedback', message: 'Sign-up button did nothing', name: 'Lin', ip: '203.0.113.9', tab: 'home', url: 'https://bpm.grantzou.com/bpm?join=abcdef0123456789#code=999', createdAt: ago(2) });
    seedDoc('releases', { id: 'r2', kind: 'feedback', message: 'Stats would not load', category: 'performance', tab: 'skills', url: '/bpm', createdAt: ago(1) });
    seedDoc('releases', { id: 'r3', kind: 'feedback', message: 'old one', createdAt: ago(60) });
    // A changelog entry shares the container and is never a report.
    seedDoc('releases', { id: 'rel-1', kind: 'release', version: '9.9', message: 'not a report', createdAt: ago(1), publishedAt: ago(1) });
    const key = await mintReportsKey('bpm');
    const res = await feedbackGET(withKey(`${BASE}/reports/feedback`, key));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows.map((r: { message: string }) => r.message)).toEqual(['Stats would not load', 'Sign-up button did nothing']);
    expect(body.rows[1]).toEqual({ createdAt: expect.any(String), message: 'Sign-up button did nothing', category: null, tab: 'home', path: '/bpm' });
    expect(body.rows[0].category).toBe('performance');
    const text = JSON.stringify(body);
    expect(text).not.toContain('203.0.113.9');
    expect(text).not.toContain('Lin');
    expect(text).not.toContain('abcdef0123456789');
  });

  it('is the operator club’s alone', async () => {
    const key = await mintReportsKey('otherclub');
    expect((await feedbackGET(withKey(`${BASE}/reports/feedback`, key))).status).toBe(403);
  });

  it('widens to ?days= up to 90', async () => {
    seedDoc('releases', { id: 'r3', kind: 'feedback', message: 'old one', createdAt: ago(60) });
    const key = await mintReportsKey('bpm');
    const body = await (await feedbackGET(withKey(`${BASE}/reports/feedback?days=500`, key))).json();
    expect(body.days).toBe(90);
    expect(body.rows).toHaveLength(1);
  });
});

describe('pathOnly', () => {
  it('keeps the path and nothing after it', () => {
    expect(pathOnly('https://bpm.grantzou.com/bpm/migrate?c=secret#x')).toBe('/bpm/migrate');
    expect(pathOnly('/bpm?join=1')).toBe('/bpm');
    expect(pathOnly(undefined)).toBeNull();
  });
});
