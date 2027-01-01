'use client';

import { useState, useEffect, useMemo } from 'react';
import type { Session, BirdPurchase } from '@/lib/types';
import { normalizeBirdUsages, totalTubes, totalBirdCost, currentPricePerTube } from '@/lib/birdUsages';
import { shareSignup } from '@/lib/signupShare';
import { useCurrentGroup } from '@/lib/useCurrentGroup';
import { capacityForCourts, clubRunOf, type ClubRun } from '@/lib/clubRun';
import { isNoActiveSession } from '@/lib/apiFetch';
import AdminBackHeader from './AdminBackHeader';
import DatePicker from '../DatePicker';
import { showTopToast } from '@/lib/topToast';
import ErrorState from '../primitives/ErrorState';
import { BottomSheet, BottomSheetHeader, BottomSheetBody, BottomSheetFooter } from '../BottomSheet';
import { StateLink } from '@/components/primitives/StateCard';
import { withClubTz, clubWallClock } from '@/lib/fmt';
import AIBadge from '../primitives/AIBadge';
import { addDays, nextDates } from '@/lib/nextSession';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="fs-sm text-gray-400">{text}</p>
      {children}
    </div>
  );
}

interface Props {
  onBack: () => void;
}

export default function AdvanceSessionForm({ onBack }: Props) {
  /* The dates are drafted from the last session (lib/nextSession.ts). `null` =
     not touched, so the draft stands; the end and the deadline follow the date
     until they are touched too. */
  const [last, setLast] = useState<Session | null>(null);
  const [openedAt] = useState(() => Date.now());
  const [dateEdit, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('');
  const [endDateEdit, setEndDate] = useState<string | null>(null);
  const [endTime, setEndTime] = useState('');
  const [deadlineDateEdit, setDeadlineDate] = useState<string | null>(null);
  const [deadlineTime, setDeadlineTime] = useState('');
  /* null = the field is empty, not zero. These used to coerce with
     `parseInt(...) || 0`, so backspacing the last digit showed a 0 you then had
     to select and overwrite. Clamp at use, not on every keystroke. */
  const [courts, setCourts] = useState<number | null>(2);
  const [maxPlayers, setMaxPlayers] = useState<number | null>(12);
  const [costPerCourt, setCostPerCourt] = useState<number | null>(null);
  const [recentCosts, setRecentCosts] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [locationName, setLocationName] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [recentLocations, setRecentLocations] = useState<{ locationName: string; locationAddress: string }[]>([]);
  const [recentTitles, setRecentTitles] = useState<string[]>([]);
  // Bird inventory + the tubes the admin chooses to load into the new session
  // at creation time. Keyed by purchaseId so different-priced brands cost right.
  const [purchases, setPurchases] = useState<BirdPurchase[]>([]);
  const [tubes, setTubes] = useState(0);
  const [pricePerTube, setPricePerTube] = useState(0);
  const [advancing, setAdvancing] = useState(false);
  const [advanceError, setAdvanceError] = useState('');
  const [success, setSuccess] = useState(false);
  const [skipDates, setSkipDates] = useState<string[]>([]);
  const [showSkipBlock, setShowSkipBlock] = useState(false);
  const [prefillFailed, setPrefillFailed] = useState(false);
  // True when the group has no session yet, so there is nothing to archive.
  const [firstSession, setFirstSession] = useState(false);
  // Bumped by "Try again" on the prefill error; re-runs ONLY the session
  // prefill below, not the four suggestion fetches.
  const [prefillAttempt, setPrefillAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/session`, { cache: 'no-store' })
      .then(async r => {
        // A new group's first session: nothing to carry forward, and nothing
        // went wrong. The form keeps its defaults with no error banner.
        if (await isNoActiveSession(r)) return null;
        if (!r.ok) throw new Error(`session fetch ${r.status}`);
        return r.json();
      })
      .then((data: Session | null) => {
        if (cancelled) return;
        setPrefillFailed(false);
        setFirstSession(data === null);
        if (data === null) return;
        setLast(data);
        // On the club's clock, as every other screen shows it — not the
        // stored string's own digits, which are in whatever zone wrote it.
        setTime(clubWallClock(data.datetime).time);
        setEndTime(clubWallClock(data.endDatetime).time);
        setDeadlineTime(clubWallClock(data.deadline).time);
        setCourts(data.courts ?? 2);
        setMaxPlayers(data.maxPlayers ?? 12);
        setCostPerCourt(data.costPerCourt ?? null);
        // Carry the venue + title forward — the common case is the same place
        // week after week, so prefilling means one tap instead of retyping.
        setTitle(data.title ?? '');
        setLocationName(data.locationName ?? '');
        setLocationAddress(data.locationAddress ?? '');
        // Carry last week's shuttle usage forward (blended price), so lingering
        // stock isn't stranded — admin can adjust before creating.
        const usages = normalizeBirdUsages(data);
        const carriedTubes = totalTubes(usages);
        const carriedCost = totalBirdCost(usages);
        setTubes(carriedTubes);
        setPricePerTube(carriedTubes > 0 ? Math.round((carriedCost / carriedTubes) * 100) / 100 : 0);
      })
      .catch(() => {
        // Critical fetch — without it the form shows generic defaults
        // (2 courts / 12 / no cost) and admin advances thinking the
        // form was prefilled from current state.
        if (!cancelled) setPrefillFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [prefillAttempt]);

  useEffect(() => {
    // Best-effort, on purpose: these three reads only fill the autosuggest
    // chips and the going tube price. A failure leaves the chips empty and
    // the form fully usable, so nothing the admin sees depends on them.
    fetch(`${BASE}/api/sessions/costs`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : { costs: [] })
      .then((data: { costs: number[] }) => setRecentCosts(data.costs ?? []))
      .catch(() => {});
    // Recent venues + titles for the autosuggest chips.
    fetch(`${BASE}/api/sessions/locations`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : { locations: [], titles: [] })
      .then((data: { locations?: { locationName: string; locationAddress: string }[]; titles?: string[] }) => {
        setRecentLocations(Array.isArray(data.locations) ? data.locations : []);
        setRecentTitles(Array.isArray(data.titles) ? data.titles : []);
      })
      .catch(() => {});
    // Bird inventory so the admin can load tubes into the new session at creation.
    fetch(`${BASE}/api/birds`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : { purchases: [] })
      .then((data: { purchases?: BirdPurchase[] }) => {
        setPurchases(Array.isArray(data.purchases) ? data.purchases : []);
        // Fresh session (no carry-forward) still gets the latest going rate.
        setPricePerTube(prev => prev > 0 ? prev : currentPricePerTube(Array.isArray(data.purchases) ? data.purchases : []));
      })
      .catch(() => {});
  }, []);

  // Skip dates from the auth-gated admin endpoint (not the public
  // /api/members list, which leaks admin attributes if the response
  // shape ever loosens). Its OWN effect with its own failure state: the other
  // suggestions are chips, but this one is the check that stops an advance
  // onto a holiday, and an empty list off a dead fetch silently waved every
  // date through.
  const [skipCheckFailed, setSkipCheckFailed] = useState(false);
  const [skipAttempt, setSkipAttempt] = useState(0);
  // How the club runs (lib/clubRun.ts), from the same read: a club whose spots
  // follow its courts gets the cap worked out when the courts change.
  const [run, setRun] = useState<ClubRun | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/admin/settings`, { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(`settings ${r.status}`); return r.json(); })
      .then((data: { skipDates?: string[]; run?: unknown }) => {
        if (cancelled) return;
        setSkipDates(Array.isArray(data?.skipDates) ? data.skipDates : []);
        setRun(clubRunOf({ run: data?.run }));
        setSkipCheckFailed(false);
      })
      .catch(() => { if (!cancelled) setSkipCheckFailed(true); });
    return () => { cancelled = true; };
  }, [skipAttempt]);

  // Held until the weeks off are read (or could not be: the form says so).
  const drafted = useMemo(
    () => (last && (run || skipCheckFailed) ? nextDates(last, skipDates, openedAt) : null),
    [last, run, skipCheckFailed, skipDates, openedAt],
  );
  const date = dateEdit ?? drafted?.date ?? '';
  const follow = (offset: number | null | undefined) => (date && typeof offset === 'number' ? addDays(date, offset) : '');
  const endDate = endDateEdit ?? follow(drafted?.endOffset);
  const deadlineDate = deadlineDateEdit ?? follow(drafted?.deadlineOffset);

  // Best-effort, like the chips: the form is whole without it.
  const [suggestion, setSuggestion] = useState<{ courts: number; maxPlayers: number; reason: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/admin/assist/next-session`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { suggestion?: typeof suggestion } | null) => { if (!cancelled) setSuggestion(d?.suggestion ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  async function handleAdvance(e: React.FormEvent) {
    e.preventDefault();
    // Blocking-anomaly check: if the chosen date is on the skip list,
    // surface a confirmation sheet before submitting. Lets a user override
    // ("advance anyway") but prevents accidental advances on holidays
    // or known-bad dates.
    if (date && skipDates.includes(date)) {
      setShowSkipBlock(true);
      return;
    }
    await performAdvance();
  }

  const [shareCopied, setShareCopied] = useState(false);
  const { group } = useCurrentGroup();

  async function shareSignupLink() {
    // The message and the link are built in `lib/signupShare.ts`, shared with
    // NextSessionCard — the club's name is not a constant any more. The link is
    // the plain app address: invites are one-time, and live on the Invite card.
    // One share path for browser, PWA and native shell; it marks the excursion
    // itself (iOS may evict the PWA mid-sheet).
    const outcome = await shareSignup({
      groupName: group?.name,
      datetime: date ? withClubTz(date, time || '12:00') : null,
    });
    if (outcome === 'copied') {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 1500);
    } else if (outcome === 'error') {
      setAdvanceError('Couldn’t copy the link — copy it manually from the address bar.');
    }
  }

  function bumpTubes(delta: number) {
    setTubes(prev => Math.max(0, Math.min(100, Math.round((prev + delta) * 4) / 4)));
  }

  const autoPrice = useMemo(() => currentPricePerTube(purchases), [purchases]);

  async function performAdvance() {
    setAdvancing(true);
    setAdvanceError('');
    try {
      const res = await fetch(`${BASE}/api/session/advance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datetime: withClubTz(date, time),
          endDatetime: withClubTz(endDate, endTime),
          deadline: withClubTz(deadlineDate, deadlineTime),
          courts: Math.max(1, Math.min(20, courts ?? 1)),
          maxPlayers: Math.max(1, Math.min(100, maxPlayers ?? 1)),
          ...(title.trim() ? { title: title.trim() } : {}),
          locationName: locationName.trim(),
          locationAddress: locationAddress.trim(),
          birdUsages: tubes > 0 ? [{ pooled: true, tubes, pricePerTube }] : [],
          ...(costPerCourt !== null ? { costPerCourt } : {}),
        }),
      });
      if (res.ok) {
        // Stay on the success screen (no auto-onBack) so the admin can share
        // the sign-up link right away — the whole point of creating it. They
        // dismiss explicitly via "Done".
        setSuccess(true);
        // The confirmation is a MOMENT, so it is the app's top toast (the same
        // notice as "You're in" and "Email confirmed"), not a banner parked in
        // the form: it drops in, its ring counts down, and it leaves on its own.
        showTopToast({
          tone: 'success',
          icon: 'check_circle',
          title: 'Session created!',
          body: `${firstSession ? '' : 'Previous session archived. '}Sign-up is closed by default — open it, then share the link.`,
        });
      } else {
        const data = await res.json().catch(() => ({}));
        setAdvanceError(data.error ?? 'Failed to advance. Please try again.');
      }
    } catch {
      // Network failures used to fall through silently — the button got
      // re-enabled by `finally` but no error appeared. Surface so the
      // admin doesn't think the click was a no-op.
      setAdvanceError('Network error. Please try again.');
    } finally {
      setAdvancing(false);
    }
  }

  return (
    <div className="space-y-4 w-full">
      <AdminBackHeader onBack={onBack} title="Next session" />

      {prefillFailed && (
        <ErrorState
          message="Couldn't load the current session — the fields below show defaults, not last week's settings."
          action={
            <button
              type="button"
              className="cc-btn cc-btn-ghost"
              onClick={() => {
                setPrefillFailed(false);
                setPrefillAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          }
        />
      )}

      <form onSubmit={handleAdvance}>
        <div className="glass-card p-5 space-y-3">
          <p className="fs-sm text-gray-400">{firstSession ? "Creates your club's first session." : 'Creates a new session. The current session will be archived.'}</p>

          <Label text="Title">
            <input
              id="advance-title"
              name="title"
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Weekly Badminton Session"
              maxLength={100}
            />
            {recentTitles.filter(t => t !== title).length > 0 && (
              <div className="flex gap-1.5 flex-wrap pt-1">
                <span className="fs-2xs" style={{ color: 'var(--text-muted)' }}>Recent:</span>
                {recentTitles.filter(t => t !== title).slice(0, 4).map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTitle(t)}
                    className="px-2 py-0.5 rounded-full fs-xs font-medium bg-white/5 hover:bg-white/10 transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </Label>

          <Label text="Venue">
            <div className="space-y-2">
              <input
                id="advance-location-name"
                name="locationName"
                type="text"
                value={locationName}
                onChange={e => setLocationName(e.target.value)}
                placeholder="Location name"
                maxLength={200}
              />
              <input
                id="advance-location-address"
                name="locationAddress"
                type="text"
                value={locationAddress}
                onChange={e => setLocationAddress(e.target.value)}
                placeholder="Address"
                maxLength={300}
              />
            </div>
            {recentLocations.filter(l => l.locationName !== locationName || l.locationAddress !== locationAddress).length > 0 && (
              <div className="flex gap-1.5 flex-wrap pt-1">
                <span className="fs-2xs" style={{ color: 'var(--text-muted)' }}>Recent:</span>
                {recentLocations
                  .filter(l => l.locationName !== locationName || l.locationAddress !== locationAddress)
                  .slice(0, 4)
                  .map((l, i) => (
                    <button
                      key={`${l.locationName}|${l.locationAddress}|${i}`}
                      type="button"
                      onClick={() => { setLocationName(l.locationName); setLocationAddress(l.locationAddress); }}
                      className="px-2 py-0.5 rounded-full fs-xs font-medium bg-white/5 hover:bg-white/10 transition-colors max-w-[180px] truncate"
                      style={{ color: 'var(--text-secondary)' }}
                      title={l.locationAddress || l.locationName}
                    >
                      {l.locationName || l.locationAddress}
                    </button>
                  ))}
              </div>
            )}
          </Label>

          <Label text="Date & start">
            <div className="flex gap-2">
              <div className="flex-1 min-w-0">
                <DatePicker value={date} onChange={v => setDate(v)} placeholder="Date" />
              </div>
              <div className="flex-1 min-w-0">
                <input id="advance-start-time" aria-label="Start time" name="startTime" type="time" value={time} onChange={e => setTime(e.target.value)} style={{ height: '42px' }} />
              </div>
            </div>
            {drafted && dateEdit === null && (
              <p className="fs-xs" style={{ margin: 'var(--space-1) 0 0', color: 'var(--text-muted)' }}>
                Filled in from your last session. Check it before you create.
              </p>
            )}
            {skipCheckFailed && (
              // data-tone gives the inline link the same amber ink as the note.
              <p className="fs-sm" role="status" data-tone="warn" style={{ margin: 'var(--space-2) 0 0', color: 'var(--tone-ink)' }}>
                Couldn&apos;t check your skip dates, so this date won&apos;t be warned about.{' '}
                <StateLink onClick={() => setSkipAttempt((n) => n + 1)}>Try again</StateLink>
              </p>
            )}
          </Label>

          <Label text="Sign-up deadline">
            <div className="flex gap-2">
              <div className="flex-1 min-w-0">
                <DatePicker value={deadlineDate} onChange={v => setDeadlineDate(v)} placeholder="Date" />
              </div>
              <div className="flex-1 min-w-0">
                <input id="advance-deadline-time" aria-label="Sign-up deadline time" name="deadlineTime" type="time" value={deadlineTime} onChange={e => setDeadlineTime(e.target.value)} style={{ height: '42px' }} />
              </div>
            </div>
          </Label>

          <Label text="End">
            <div className="flex gap-2">
              <div className="flex-1 min-w-0">
                <DatePicker value={endDate} onChange={v => setEndDate(v)} placeholder="Date" />
              </div>
              <div className="flex-1 min-w-0">
                <input id="advance-end-time" aria-label="End time" name="endTime" type="time" value={endTime} onChange={e => setEndTime(e.target.value)} style={{ height: '42px' }} />
              </div>
            </div>
          </Label>

          <div className="grid grid-cols-2 gap-3">
            <Label text="Courts">
              <input
                id="advance-courts"
                aria-label="Courts"
                name="courts"
                type="number"
                min={1}
                max={20}
                value={courts ?? ''}
                onChange={e => {
                  const next = e.target.value === '' ? null : parseInt(e.target.value, 10);
                  setCourts(next);
                  // Spots follow the courts for a club that runs that way; the
                  // cap stays editable for the week that needs an exception.
                  const cap = run ? capacityForCourts(next, run) : null;
                  if (cap !== null) setMaxPlayers(cap);
                }}
              />
            </Label>
            <Label text="Max players">
              <input id="advance-max-players" aria-label="Max players" name="maxPlayers" type="number" min={1} max={100} value={maxPlayers ?? ''} onChange={e => setMaxPlayers(e.target.value === '' ? null : parseInt(e.target.value, 10))} />
            </Label>
          </div>

          {suggestion && suggestion.courts !== courts && !success && (
            <div className="flex flex-col gap-2 rounded-xl p-3" style={{ background: 'var(--inner-card-bg)' }}>
              <div className="flex items-start gap-2">
                <AIBadge label="Suggested by AI">AI</AIBadge>
                <p className="fs-sm flex-1 min-w-0" style={{ color: 'var(--text-primary)' }}>{suggestion.reason}</p>
              </div>
              <button
                type="button"
                className="cc-btn cc-btn-secondary"
                onClick={() => { setCourts(suggestion.courts); setMaxPlayers(suggestion.maxPlayers); }}
              >
                Use {suggestion.courts} {suggestion.courts === 1 ? 'court' : 'courts'}, {suggestion.maxPlayers} players
              </button>
            </div>
          )}

          <Label text="Cost per court">
            <div className="relative">
              {costPerCourt !== null && costPerCourt > 0 && (
                <span className="absolute left-3 top-1/2 -translate-y-1/2 fs-md pointer-events-none" style={{ color: 'var(--text-muted)' }}>$</span>
              )}
              <input
                id="advance-cost-per-court"
                name="costPerCourt"
                type="number"
                min={0}
                step={0.5}
                value={costPerCourt ?? ''}
                onChange={e => setCostPerCourt(e.target.value === '' ? null : (parseFloat(e.target.value) || 0))}
                placeholder="None"
                style={costPerCourt !== null && costPerCourt > 0 ? { paddingLeft: 'var(--space-7)' } : undefined}
              />
            </div>
            {recentCosts.length > 0 && (
              <div className="flex gap-1.5 flex-wrap pt-1">
                <span className="fs-2xs" style={{ color: 'var(--text-muted)' }}>Recent:</span>
                {recentCosts.map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCostPerCourt(c)}
                    className={`px-2 py-0.5 rounded-full fs-xs font-medium transition-colors ${costPerCourt === c ? 'bg-green-500/20 text-green-400' : 'bg-white/5 hover:bg-white/10'}`}
                    style={costPerCourt !== c ? { color: 'var(--text-secondary)' } : undefined}
                  >
                    ${c}
                  </button>
                ))}
              </div>
            )}
          </Label>

          <Label text="Shuttles for this session">
            <div
              className="flex items-center justify-between gap-3 rounded-xl p-3"
              style={{ background: 'var(--inner-card-bg)', border: '1px solid transparent' }}
            >
              <div className="min-w-0 flex-1">
                <p className="fs-md font-medium" style={{ color: 'var(--text-primary)' }}>Shuttles used</p>
                <p className="fs-xs" style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {tubes} tube{tubes === 1 ? '' : 's'} × ${pricePerTube.toFixed(2)} = ${(Math.round(tubes * pricePerTube * 100) / 100).toFixed(2)}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => bumpTubes(-0.25)}
                  aria-label="Decrease shuttle tubes"
                  disabled={tubes <= 0}
                  style={{ minWidth: 40, minHeight: 40, borderRadius: 'var(--radius-md)', border: '1px solid transparent', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 'var(--icon-md)', opacity: tubes <= 0 ? 0.4 : 1 }}
                >
                  −
                </button>
                <span className="tabular-nums" style={{ minWidth: 44, textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 600, color: tubes > 0 ? 'var(--accent)' : 'var(--text-muted)' }}>
                  {tubes}
                </span>
                <button
                  type="button"
                  onClick={() => bumpTubes(0.25)}
                  aria-label="Increase shuttle tubes"
                  disabled={tubes >= 100}
                  style={{ minWidth: 40, minHeight: 40, borderRadius: 'var(--radius-md)', border: '1px solid transparent', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 'var(--icon-md)', opacity: tubes >= 100 ? 0.4 : 1 }}
                >
                  +
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <span className="fs-xs" style={{ color: 'var(--text-muted)' }}>$ / tube</span>
              <input
                type="number"
                inputMode="decimal"
                step={0.5}
                value={pricePerTube || ''}
                onChange={e => setPricePerTube(e.target.value === '' ? 0 : Math.max(0, Math.min(10000, Number(e.target.value))))}
                placeholder="$ per tube"
                className="fs-md"
                style={{ flex: 1, background: 'var(--input-bg)', border: '1px solid transparent', borderRadius: 'var(--radius-md)', padding: 'var(--space-3) var(--space-4)', color: 'var(--text-primary)' }}
              />
              {autoPrice > 0 && Math.abs(autoPrice - pricePerTube) > 0.005 && (
                <button
                  type="button"
                  onClick={() => setPricePerTube(autoPrice)}
                  className="fs-xs"
                  style={{ padding: 'var(--space-1) var(--space-3)', borderRadius: 'var(--radius-pill)', border: '1px solid transparent', background: 'var(--input-bg)', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                >
                  Latest ${autoPrice.toFixed(2)}
                </button>
              )}
            </div>
          </Label>

          {advanceError && <p className="field-error">{advanceError}</p>}

          {success ? (
            <div className="space-y-3">
              {/* The "Session created!" notice is the top toast (raised above);
                  the form keeps only what is left to do — share, then Done. */}
              <button
                type="button"
                onClick={shareSignupLink}
                className="cc-btn cc-btn-primary cc-btn-lg"
              >
                {shareCopied ? 'Link copied ✓' : 'Share sign-up link'}
              </button>
              <button
                type="button"
                onClick={onBack}
                className="cc-btn cc-btn-secondary"
              >
                Done
              </button>
            </div>
          ) : (
            <button
              type="submit"
              disabled={advancing || !date || !time || !deadlineDate}
              className="cc-btn cc-btn-primary cc-btn-lg"
            >
              {advancing ? 'Creating...' : 'Create next session \u2192'}
            </button>
          )}
        </div>
      </form>

      <BottomSheet
        open={showSkipBlock}
        onClose={() => setShowSkipBlock(false)}
        ariaLabel="Skip date warning"
      >
        <BottomSheetHeader bare>
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="bpm-h3" style={{ color: 'var(--sev-crit-text)' }}>Date is on your skip list</h2>
            <button
              type="button"
              onClick={() => setShowSkipBlock(false)}
              className="text-gray-400 hover:text-gray-200"
              aria-label="Close"
            >
              <span className="material-icons">close</span>
            </button>
          </div>
        </BottomSheetHeader>
        <BottomSheetBody bare>
          <div className="space-y-4 pb-6">
            <p className="fs-md text-gray-200">
              <strong>{date}</strong> is on your skip list — typically a holiday, travel date, or
              known venue closure.
            </p>
            <p className="fs-sm text-gray-400">
              You can advance anyway if this is intentional. The skip date stays on the list.
            </p>
          </div>
        </BottomSheetBody>
        <BottomSheetFooter>
          <div className="flex flex-wrap gap-2 justify-end">
            <button
              type="button"
              onClick={() => setShowSkipBlock(false)}
              className="cc-btn cc-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                setShowSkipBlock(false);
                await performAdvance();
              }}
              className="cc-btn cc-btn-danger"
            >
              Advance anyway
            </button>
          </div>
        </BottomSheetFooter>
      </BottomSheet>
    </div>
  );
}
