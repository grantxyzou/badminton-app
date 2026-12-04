// @vitest-environment jsdom
// @vitest-environment-options { "url": "http://localhost:3000/bpm" }
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import StringingIntake from '../../components/admin/CommandCenter/StringingIntake';
import StringingJobDetail from '../../components/admin/CommandCenter/StringingJobDetail';
import { colourSides } from '../../components/stringing/JobColourEditor';
import { resetSharedReads } from '../../lib/sharedRead';
import enMessages from '../../messages/en.json';
import type { StringingJob } from '../../lib/types';

/**
 * Picking the strings and the colour on the bench
 * (docs/plans/stringing-string-pickers.md): the new-job form's hybrid switch
 * and colour rows, and the job page's colour editor.
 */
const SHELF = { strings: ['BG80', 'BG65'], prices: { BG80: 2000, BG65: 2800 }, colours: { BG80: ['white', 'yellow'] } };
type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
function stubFetch(patched?: Partial<StringingJob>) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (init?.method === 'POST') return Promise.resolve({ ok: true, status: 201, json: async () => ({ job: {} }) } as Response);
    if (init?.method === 'PATCH') return Promise.resolve({ ok: true, status: 200, json: async () => ({ job: { ...job, ...patched, ...JSON.parse(String(init.body)) } }) } as Response);
    if (u.includes('/api/members')) return Promise.resolve({ ok: true, status: 200, json: async () => [{ id: 'member-wei', name: 'Wei' }] } as Response);
    if (u.includes('/strings')) return Promise.resolve({ ok: true, status: 200, json: async () => SHELF } as Response);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response);
  }));
}
const sent = (method: string) => {
  const call = calls.find((c) => c.init?.method === method);
  return call ? JSON.parse(String(call.init!.body)) : null;
};
const job: StringingJob = {
  id: 'job-1', memberId: 'member-wei', jobNo: 'J-0042', memberName: 'Wei', stringerId: 'member-grant', stringerName: 'Grant',
  status: 'received', racketLabel: 'Astrox 99 Pro', stringLabel: 'BG80', tensionMains: 26, tensionCrosses: 28, method: 'Zach',
  priceCents: 3000, readyBy: null, acceptedAt: null, paidAt: null, sessionId: null,
  createdAt: '2026-08-27T00:00:00.000Z', updatedAt: '2026-08-27T00:00:00.000Z', history: [],
};
const intl = (ui: React.ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={enMessages} timeZone="America/Vancouver">{ui}</NextIntlClientProvider>,
);
const chips = (name: string) => within(screen.getByRole('radiogroup', { name })).getAllByRole('radio').map((r) => r.textContent);

beforeEach(() => {
  resetSharedReads();
  vi.stubGlobal('navigator', { ...global.navigator, onLine: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the new-job form', () => {
  async function start() {
    stubFetch();
    intl(<StringingIntake onBack={() => {}} onCreated={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Search by name'), { target: { value: 'Wei' } });
    fireEvent.click(await screen.findByText('Wei'));
    fireEvent.change(screen.getByLabelText(/Racket, e.g./i), { target: { value: 'Astrox 99 Pro' } });
    fireEvent.change(screen.getByLabelText(/^String, e.g./i), { target: { value: 'BG80' } });
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: /Save job/i }));

  it('offers the string’s own reel colours with Any first, and sends the one picked', async () => {
    await start();
    await waitFor(() => expect(chips('Colour')).toEqual(['Any', 'White', 'Yellow']));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Colour' })).getByRole('radio', { name: 'Yellow' }));
    save();
    await waitFor(() => expect(sent('POST')).not.toBeNull());
    expect(sent('POST')).toMatchObject({ stringLabel: 'BG80', stringColor: 'Yellow' });
  });

  it('sends no colour when none is picked', async () => {
    await start();
    save();
    await waitFor(() => expect(sent('POST')).not.toBeNull());
    expect(sent('POST')).not.toHaveProperty('stringColor');
  });

  it('a hybrid: a second string for the crosses, a colour each, the dearer price, one stored label', async () => {
    await start();
    // One string fills its shelf price.
    await waitFor(() => expect((screen.getByLabelText('Your price') as HTMLInputElement).value).toBe('20.00'));
    expect(screen.queryByLabelText(/Crosses string/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Different string on the crosses'));
    fireEvent.change(screen.getByLabelText(/Crosses string/), { target: { value: 'BG65' } });
    // The dearer of the two.
    expect((screen.getByLabelText('Your price') as HTMLInputElement).value).toBe('28.00');
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Mains colour' })).getByRole('radio', { name: 'White' }));
    // BG65 has no colours set, so the bench gets the whole palette for it.
    expect(chips('Crosses colour').length).toBeGreaterThan(5);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Crosses colour' })).getByRole('radio', { name: 'Red' }));
    save();
    await waitFor(() => expect(sent('POST')).not.toBeNull());
    expect(sent('POST')).toMatchObject({ stringLabel: 'BG80 / BG65', stringColor: 'White / Red', priceCents: 2800 });
  });

  it('the player’s own string names no colour and no second string', async () => {
    await start();
    fireEvent.click(screen.getByLabelText(/own string/i));
    expect(screen.queryByRole('radiogroup', { name: 'Colour' })).toBeNull();
    expect(screen.queryByLabelText('Different string on the crosses')).toBeNull();
  });
});

describe('the job page', () => {
  it('shows the colour as "Not said", and sets it from the editor', async () => {
    stubFetch();
    intl(<StringingJobDetail job={job} onBack={() => {}} onChanged={() => {}} />);
    expect(screen.getByText('Not said')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Colour' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(chips('Colour')).toEqual(['Any', 'White', 'Yellow']));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Colour' })).getByRole('radio', { name: 'White' }));
    await waitFor(() => expect(sent('PATCH')).toEqual({ memberId: 'member-wei', stringColor: 'White' }));
    // The row now says it, and the chip is the chosen one.
    await waitFor(() => expect(screen.queryByText('Not said')).toBeNull());
    expect(within(screen.getByRole('radiogroup', { name: 'Colour' })).getByRole('radio', { name: 'White' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a hybrid gets a row per side, and "Any" on both clears the colour', async () => {
    stubFetch();
    intl(<StringingJobDetail job={{ ...job, stringLabel: 'BG80 / BG65', stringColor: 'Yellow / Red' }} onBack={() => {}} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const mains = await screen.findByRole('radiogroup', { name: 'Mains colour' });
    expect(within(mains).getByRole('radio', { name: 'Yellow' }).getAttribute('aria-checked')).toBe('true');
    expect(within(screen.getByRole('radiogroup', { name: 'Crosses colour' })).getByRole('radio', { name: 'Red' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(mains).getByRole('radio', { name: 'White' }));
    await waitFor(() => expect(sent('PATCH')).toEqual({ memberId: 'member-wei', stringColor: 'White / Red' }));
  });

  it('the player’s own string has no colour row', () => {
    stubFetch();
    intl(<StringingJobDetail job={{ ...job, ownString: true }} onBack={() => {}} onChanged={() => {}} />);
    expect(screen.queryByText('Not said')).toBeNull();
  });

  it('reads a stored colour as its two sides', () => {
    expect(colourSides('Yellow / Red')).toEqual({ mains: 'Yellow', crosses: 'Red' });
    expect(colourSides('White')).toEqual({ mains: 'White', crosses: 'White' });
    expect(colourSides(null)).toEqual({ mains: '', crosses: '' });
  });
});
