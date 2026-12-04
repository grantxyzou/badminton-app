// @vitest-environment jsdom
// @vitest-environment-options { "url": "http://localhost:3000/bpm" }
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import StringingJobDetail from '../../components/admin/CommandCenter/StringingJobDetail';
import StringingEarningsPage, { type EarningsData } from '../../components/stringing/StringingEarnings';
import { paidCents } from '../../components/stringing/SortUnpricedSheet';
import enMessages from '../../messages/en.json';
import type { EarningsMonth } from '../../lib/stringingEarnings';
import type { StringingJob } from '../../lib/types';

/**
 * Job kinds on screen (docs/plans/stringing-job-kinds.md): the job page's
 * Paid / Free / My racket choice, the Earnings card for what was given away,
 * and the list that sorts the jobs nobody priced.
 */
const job: StringingJob = {
  id: 'job-1', memberId: 'member-wei', jobNo: 'J-0042', memberName: 'Wei', stringerId: 'member-grant', stringerName: 'Grant',
  status: 'picked_up', racketLabel: 'Astrox 99 Pro', stringLabel: 'BG80', tensionMains: 26, tensionCrosses: 28, method: 'Zach',
  priceCents: null, readyBy: null, acceptedAt: null, paidAt: null, sessionId: null,
  createdAt: '2026-08-27T00:00:00.000Z', updatedAt: '2026-08-27T00:00:00.000Z', history: [],
};
const intl = (ui: React.ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">{ui}</NextIntlClientProvider>,
);
const patchBody = (fetchMock: ReturnType<typeof vi.fn>) => {
  const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH');
  return call ? JSON.parse(String((call[1] as RequestInit).body)) : null;
};

beforeEach(() => {
  vi.stubGlobal('navigator', { ...global.navigator, onLine: true });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) } as Response));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the job page', () => {
  const kinds = () => within(screen.getByRole('radiogroup', { name: 'What kind of job' })).getAllByRole('radio') as HTMLButtonElement[];

  it('a job with no mark reads as Paid and "Not priced yet"', () => {
    intl(<StringingJobDetail job={job} onBack={() => {}} onChanged={() => {}} />);
    expect(kinds().map((b) => [b.textContent, b.getAttribute('aria-checked')])).toEqual([['Paid', 'true'], ['Free', 'false'], ['My racket', 'false']]);
    expect(screen.getByText('Not priced yet')).toBeTruthy();
  });

  it('tapping Free marks it, and the price reads Free', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ job: { ...job, noCharge: 'free' } }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    intl(<StringingJobDetail job={job} onBack={() => {}} onChanged={() => {}} />);
    fireEvent.click(kinds()[1]);
    await waitFor(() => expect(patchBody(fetchMock)).toEqual({ memberId: 'member-wei', noCharge: 'free' }));
    await waitFor(() => expect(kinds()[1].getAttribute('aria-checked')).toBe('true'));
  });

  it('tapping Paid on a marked job takes the mark off', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ job }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    intl(<StringingJobDetail job={{ ...job, noCharge: 'mine' }} onBack={() => {}} onChanged={() => {}} />);
    expect(screen.getByText('No charge')).toBeTruthy();
    fireEvent.click(kinds()[0]);
    await waitFor(() => expect(patchBody(fetchMock)).toEqual({ memberId: 'member-wei', noCharge: null }));
  });

  it('a paid job cannot be made free', () => {
    intl(<StringingJobDetail job={{ ...job, priceCents: 3000, paidAt: '2026-09-01T00:00:00Z' }} onBack={() => {}} onChanged={() => {}} />);
    expect(kinds().every((b) => b.disabled)).toBe(true);
  });
});

describe('Earnings', () => {
  const month = (o: Partial<EarningsMonth> = {}): EarningsMonth => ({
    month: '2026-11', jobs: 0, workCents: 0, collectedCents: 0, owedCents: 0, notInvoicedCents: 0,
    stringCostCents: 0, sets: 0, unpricedJobs: 0, unknownCostJobs: 0,
    free: { jobs: 0, sets: 0, costCents: 0 }, mine: { jobs: 0, sets: 0, costCents: 0 }, givenUnknownCostJobs: 0,
    discountJobs: 0, discountCents: 0, unpriced: [], strings: [], waiting: [], ...o,
  });
  const page = (m: EarningsMonth, onChanged = () => {}) => {
    const data: EarningsData = { now: '2026-11-18T20:00:00Z', months: [m], strings: [] };
    return intl(<StringingEarningsPage data={data} error={false} onRetry={() => {}} onChanged={onChanged} />);
  };

  it('says what was given away beside the paid work, and the overall figure', () => {
    page(month({
      jobs: 6, workCents: 9500, collectedCents: 9500, stringCostCents: 5520, sets: 6,
      free: { jobs: 8, sets: 8, costCents: 8800 }, mine: { jobs: 3, sets: 3, costCents: 3400 }, discountJobs: 2, discountCents: 1800,
    }));
    const card = screen.getByTestId('earn-given');
    expect(within(card).getByText('Free · 8 jobs')).toBeTruthy();
    expect(within(card).getByText('$88 of string')).toBeTruthy();
    expect(within(card).getByText('My rackets · 3 jobs')).toBeTruthy();
    expect(within(card).getByText('$34 of string')).toBeTruthy();
    expect(within(card).getByText('Discounts · 2 jobs')).toBeTruthy();
    expect(within(card).getByText('$18 off')).toBeTruthy();
    // $95 of work less all $177.20 of string that left the shelf.
    expect(within(card).getByText('−$82.20')).toBeTruthy();
  });

  it('shows no card when nothing was given away', () => {
    page(month({ jobs: 1, workCents: 3000, collectedCents: 3000, stringCostCents: 1000, sets: 1 }));
    expect(screen.queryByTestId('earn-given')).toBeNull();
    expect(screen.queryByTestId('earn-sort')).toBeNull();
  });

  const unpriced = [{ jobId: 'job-9', memberId: 'member-lin', jobNo: 'J-0009', who: 'Lin', string: 'BG80', since: '2026-11-03T20:00:00Z' }];

  it('lists a not-priced job, and sorting it Free writes the mark and reloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = vi.fn();
    page(month({ jobs: 1, unpricedJobs: 1, unpriced }), onChanged);
    const row = screen.getByTestId('earn-sort');
    expect(within(row).getByText('Lin')).toBeTruthy();
    expect(within(row).getByText('BG80 · Nov 3')).toBeTruthy();
    fireEvent.click(row);
    const save = await screen.findByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /^Free/ }));
    fireEvent.click(save);
    await waitFor(() => expect(patchBody(fetchMock)).toEqual({ memberId: 'member-lin', noCharge: 'free' }));
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/stringing/jobs/job-9');
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('sorting it Paid needs an amount, and writes the price and paid together', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    page(month({ jobs: 1, unpricedJobs: 1, unpriced }));
    fireEvent.click(screen.getByTestId('earn-sort'));
    fireEvent.click(await screen.findByRole('radio', { name: /^Paid/ }));
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('What they paid'), { target: { value: '12' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(patchBody(fetchMock)).toEqual({ memberId: 'member-lin', priceCents: 1200, paid: true }));
  });

  it('a failed save says so and keeps the sheet', async () => {
    page(month({ jobs: 1, unpricedJobs: 1, unpriced }));
    fireEvent.click(screen.getByTestId('earn-sort'));
    fireEvent.click(await screen.findByRole('radio', { name: /^My racket/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Couldn't save. Try again.")).toBeTruthy();
  });

  it('reads an amount as whole cents above zero', () => {
    expect(paidCents('12')).toBe(1200);
    expect(paidCents(' 12.5 ')).toBe(1250);
    expect(paidCents('0')).toBeNull();
    expect(paidCents('')).toBeNull();
    expect(paidCents('12.345')).toBeNull();
    expect(paidCents('abc')).toBeNull();
  });
});
