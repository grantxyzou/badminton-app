'use client';

import ColourChoice from '@/components/stringing/ColourChoice';
import { benchColours, parseShelf, type Shelf } from '@/lib/stringShelf';
import { sidesColour, sidesLabel } from '@/lib/stringingSides';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import AdminBackHeader from '../AdminBackHeader';
import DatePicker from '@/components/DatePicker';
import OfferedStringOptions from '@/components/stringing/OfferedStringOptions';
import CardHeader from '@/components/primitives/CardHeader';
import ErrorState from '@/components/primitives/ErrorState';
import ListRow from '@/components/primitives/ListRow';
import MoneyInput from '@/components/primitives/MoneyInput';
import StatusBadge from '@/components/primitives/StatusBadge';
import MemberAvatar from '@/components/primitives/MemberAvatar';
import { useOnline } from '@/lib/useOnline';
import { useCatalog } from '@/components/stats/useCatalog';
import { searchCatalog } from '@/lib/gearSearch';
import { racketIdForLabel, racketIdsByTallyKey } from '@/lib/gearSetup';
import { isOffered } from '@/lib/catalogOffer';
import { intakeSuggestions, lastJobFor, matchingSuggestions, type IntakeSuggestions, type StringSuggestion } from '@/lib/intakeSuggestions';
import type { PlayerGear, StringingJob } from '@/lib/types';
import { formatServicePrice } from '@/lib/stringingRateCard';
import {
  TENSION_MIN_LB,
  TENSION_MAX_LB,
  WALK_UP_NAME_MAX,
  WALK_UP_CONTACT_MAX,
} from '@/lib/stringing';
import { fmtMoney } from '@/lib/fmt';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/** The refusals `admin.stringing.error` has a sentence for. */
const KNOWN_ERRORS = new Set([
  'invalid_date', 'generic', 'invalid_price', 'invalid_tension', 'invalid_request',
  'unauthorized', 'rate_limited', 'invalid_contact',
]);

interface Props {
  onBack: () => void;
  /** The header's crumb, from whichever screen opened the bench. */
  crumb?: string;
  onCreated: () => void;
  /** The members on the bench's most recent jobs, newest first — the "Recent"
   *  chips (Grant: "if search is there why list name out?"). */
  recent?: PickableMember[];
}

export interface PickableMember {
  id: string;
  name: string;
}

/**
 * New job — screen 2c.
 *
 * THE MEMBER LIST IS EVERY BPM ACCOUNT HOLDER, not this week's signups.
 * Walk-ups are the entire reason this screen exists: someone hands over a
 * racket at a session they are not playing, or on a night they are not booked.
 * Filtering to the roster would make the common case the impossible one. With
 * ~50 accounts and growing it is a search field rather than a dropdown.
 *
 * NOTHING IS PREFILLED, despite the design's "Everything below is pre-filled".
 * The price is set per job by the stringer — the design's $30 was a mock — and
 * inventing a default would put a number in front of them that looks decided.
 * A job may also be created with NO price at all, which is what lets a racket
 * be logged in ten seconds at a session and priced later at the bench, instead
 * of the form demanding a figure while someone stands waiting.
 */
export default function StringingIntake({ onBack, onCreated, crumb, recent = [] }: Props) {
  const t = useTranslations('admin.stringing');
  const online = useOnline();

  const [members, setMembers] = useState<PickableMember[] | null>(null);
  const [membersError, setMembersError] = useState(false);
  // Bumped by "Try again" to re-run the members load.
  const [membersAttempt, setMembersAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<PickableMember | null>(null);
  /* A WALK-UP: someone not in the club (docs/plans/stringing-walk-ups.md,
     Grant 2026-11-12: "give me the ability to add a job for people thats not
     in the roster"). Offered when the search matches nobody; the server mints
     the job's partition key, so all this holds is the typed name. */
  const [walkUp, setWalkUp] = useState<{ name: string } | null>(null);
  const [walkUpContact, setWalkUpContact] = useState('');

  const [racketLabel, setRacketLabel] = useState('');
  /* Catalog names as the racket is typed (docs/plans/grommet-holes.md, 4b):
     the bench finds a job's hole count by its racket's EXACT catalog name,
     and "88d pro" typed by hand never matches. Picking a suggestion writes the
     name the bench can match; typing anything else is still allowed. */
  const rackets = useCatalog('racket');
  const racketIds = useMemo(() => racketIdsByTallyKey(rackets.items), [rackets.items]);
  /* The picked player's own rackets and strings (their bag, and the bench's
     last job for them), offered first. A failed read offers nothing: these
     decorate a form that works without them. */
  const [theirs, setTheirs] = useState<IntakeSuggestions | null>(null);
  useEffect(() => {
    setTheirs(null);
    if (!picked) return;
    let cancelled = false;
    const read = (path: string) =>
      fetch(`${BASE}/api/${path}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    Promise.all([
      read(`equipment/gear?name=${encodeURIComponent(picked.name)}`),
      read('stringing/jobs'),
      read('stringing/jobs?archived=true'),
    ]).then(([g, live, archived]) => {
      if (cancelled) return;
      const gear: PlayerGear | null = g && typeof g.gear === 'object' ? g.gear : null;
      const jobs: StringingJob[] = [
        ...(Array.isArray(live?.jobs) ? live.jobs : []),
        ...(Array.isArray(archived?.jobs) ? archived.jobs : []),
      ];
      setTheirs(intakeSuggestions(gear, lastJobFor(jobs, picked.id)));
    });
    return () => {
      cancelled = true;
    };
  }, [picked]);
  const theirRackets = useMemo(() => matchingSuggestions(theirs?.rackets ?? [], racketLabel), [theirs, racketLabel]);
  const racketSuggestions = useMemo(() => {
    const q = racketLabel.trim();
    if (q.length < 2 || racketIdForLabel(q, racketIds)) return [];
    const own = new Set((theirs?.rackets ?? []).map((r) => r.label.toLowerCase()));
    return searchCatalog(rackets.items.filter(isOffered), q, (r) => `${r.brand} ${r.model}`)
      .filter((r) => !own.has(`${r.brand} ${r.model}`.toLowerCase()))
      .slice(0, 4);
  }, [racketLabel, racketIds, rackets.items, theirs]);
  const [stringLabel, setStringLabel] = useState('');
  /* The player brought the string (docs/plans/string-stock-audit-fixes.md):
     the job then takes no set off the shelf. Tapping the "Own string" price
     chip ticks it; tapping a shelf string's price chip unticks it. */
  const [ownString, setOwnString] = useState(false);
  const theirStrings = useMemo(() => matchingSuggestions(theirs?.strings ?? [], stringLabel), [theirs, stringLabel]);
  const [mains, setMains] = useState(26);
  const [crosses, setCrosses] = useState(28);
  const [priceDollars, setPriceDollars] = useState('');
  // Once the stringer types a price, a string picked afterwards never
  // overwrites it.
  const [priceTouched, setPriceTouched] = useState(false);
  /* A hybrid's crosses, and the colour of each side
     (docs/plans/stringing-string-pickers.md): the form used to take one text
     box, so a hybrid was typed "A / B" by hand and a colour "· white". */
  const [hybrid, setHybrid] = useState(false);
  const [crossLabel, setCrossLabel] = useState('');
  const [colourMains, setColourMains] = useState('');
  const [colourCrosses, setColourCrosses] = useState('');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  // Paid, given away, or the stringer's own racket (docs/plans/stringing-job-kinds.md).
  const [kind, setKind] = useState<'paid' | 'free' | 'mine'>('paid');
  /* Each shelf string's restring price, and a restring with the player's own
     string (docs/plans/bench-redesign.md, PR 2), for prefilling. null = not
     loaded or unreachable; nothing prefills and the field is typed, which is
     the status quo and not a failure worth a message. */
  const [shelfPrices, setShelfPrices] = useState<Record<string, number | null> | null>(null);
  const [ownCents, setOwnCents] = useState<number | null>(null);
  const [readyBy, setReadyBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const read = (path: string) =>
      fetch(`${BASE}/api/stringing/${path}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    Promise.all([read('strings'), read('pricing')])
      .then(([shelf, card]) => {
        if (cancelled) return;
        if (shelf && Array.isArray(shelf.strings) && shelf.prices && typeof shelf.prices === 'object') setShelfPrices(shelf.prices);
        setShelf(parseShelf(shelf));
        if (typeof card?.ownStringCents === 'number') setOwnCents(card.ownStringCents);
      })
      .catch(() => {
        /* stays null — nothing prefills */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setMembersError(false);
    fetch(`${BASE}/api/members`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (cancelled) return;
        const list = Array.isArray(d) ? d : Array.isArray(d.members) ? d.members : [];
        setMembers(
          list
            .filter((m: { id?: string; name?: string }) => m.id && m.name)
            .map((m: { id: string; name: string }) => ({ id: m.id, name: m.name })),
        );
      })
      .catch(() => {
        if (!cancelled) setMembersError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [membersAttempt]);

  const matches = useMemo(() => {
    if (!members) return [];
    const q = search.trim().toLowerCase();
    // Nothing typed lists nobody: the search is the way in, and the Recent
    // chips above it are the shortcut.
    if (!q) return [];
    return members.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8);
  }, [members, search]);
  /* "No one in the club is called …" only once the members have LOADED and
     matched nobody: before that, or after a failed read, it would be a claim
     nobody checked — and it is the claim that invites a duplicate person. */
  const typedName = search.trim();
  const offerWalkUp = members !== null && typedName.length > 0 && matches.length === 0;
  const whoName = picked?.name ?? walkUp?.name ?? null;

  /* Three, and only people still on the member list: a recent job's member
     who has since left must not be a chip that saves a job for nobody. */
  const recentPicks = useMemo(() => {
    const live = members ? new Set(members.map((m) => m.id)) : null;
    return recent.filter((m) => live === null || live.has(m.id)).slice(0, 3);
  }, [recent, members]);

  const clamp = (n: number) => Math.max(TENSION_MIN_LB, Math.min(TENSION_MAX_LB, n));

  /** The shelf string a typed label is (its own spelling, any case), or null. */
  const shelfLabelOf = (typed: string) => {
    const key = typed.trim().toLowerCase();
    if (!key || !shelfPrices) return null;
    return Object.keys(shelfPrices).find((l) => l.toLowerCase() === key) ?? null;
  };
  const shelfLabel = shelfLabelOf(stringLabel);
  const dollars = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2));
  /** Typing or picking a shelf string fills its price, until the stringer types one. */
  /** The shelf's price for what is typed: one string's, or the dearer of a hybrid's two. */
  function shelfPriceFor(mainsTyped: string, crossTyped: string | null): number | null {
    if (!shelfPrices) return null;
    const m = shelfLabelOf(mainsTyped);
    const a = m ? shelfPrices[m] ?? null : null;
    if (crossTyped === null || !crossTyped.trim()) return a;
    const c = shelfLabelOf(crossTyped);
    const b = c ? shelfPrices[c] ?? null : null;
    return a !== null && b !== null ? Math.max(a, b) : null;
  }
  // Until a price is typed, the field follows the string: a priced shelf
  // string fills it, anything else empties it, so a prefill never rides
  // along onto a string it was not for.
  function follow(mainsTyped: string, crossTyped: string | null) {
    if (!priceTouched) setPriceDollars(dollars(shelfPriceFor(mainsTyped, crossTyped)));
  }
  function changeString(next: string) {
    setStringLabel(next);
    setColourMains('');
    follow(next, hybrid ? crossLabel : null);
  }
  function changeCross(next: string) {
    setCrossLabel(next);
    setColourCrosses('');
    follow(stringLabel, next);
  }
  function toggleHybrid(on: boolean) {
    setHybrid(on);
    follow(stringLabel, on ? crossLabel : null);
  }
  const twoStrings = hybrid && !ownString && !!crossLabel.trim();
  /** What the job stores: "<mains> / <crosses>" for a hybrid, as the shelf reads it. */
  const fullLabel = sidesLabel(stringLabel, twoStrings ? crossLabel : null);
  const fullColour = ownString ? '' : twoStrings ? sidesColour(colourMains, colourCrosses) : colourMains;
  /** A string they have had before comes with its tension, when one was recorded. */
  function pickString(s: StringSuggestion) {
    changeString(s.label);
    if (typeof s.mains === 'number') setMains(clamp(s.mains));
    if (typeof s.crosses === 'number') setCrosses(clamp(s.crosses));
  }
  const tensionText = (s: StringSuggestion) =>
    typeof s.mains !== 'number' ? null
      : s.crosses === undefined || s.crosses === s.mains ? t('theirTensionOne', { mains: s.mains })
      : t('theirTension', { mains: s.mains, crosses: s.crosses });

  // Empty is a legitimate price — "not decided yet", not zero.
  const priceCents = useMemo(() => {
    const raw = priceDollars.trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return undefined;
    return Math.round(n * 100);
  }, [priceDollars]);

  /* What still stands between the form and a save, first one first. Save is
     never a dead button (Grant, 2026-11-06: "I still can't save this job" —
     the player was not picked, in a card scrolled out of view, and nothing
     said so): a tap with something missing scrolls to it instead, and the
     line under the button names it before anyone taps. */
  const missing: 'who' | 'racket' | 'string' | 'price' | null =
    !picked && !walkUp ? 'who'
      : !racketLabel.trim() ? 'racket'
      : !stringLabel.trim() ? 'string'
      : kind === 'paid' && priceCents === undefined ? 'price'
      : null;
  const canSave = !busy && online && missing === null;
  const whoRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const racketRef = useRef<HTMLInputElement>(null);
  const stringRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLDivElement>(null);
  const [pointedAt, setPointedAt] = useState(false);
  function showMissing() {
    setPointedAt(true);
    const target =
      missing === 'who' ? (searchRef.current ?? whoRef.current)
        : missing === 'racket' ? racketRef.current
        : missing === 'string' ? stringRef.current
        : priceRef.current;
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
  }

  async function save() {
    if (!canSave || (!picked && !walkUp)) return;
    setBusy(true);
    setSaveError(null);
    try {
      const res = await fetch(`${BASE}/api/stringing/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // A walk-up sends no id: the server mints one that can never be a
          // member's, and ignores any it is sent.
          ...(walkUp
            ? { walkUp: true, memberName: walkUp.name, walkUpContact: walkUpContact.trim() || null }
            : { memberId: picked!.id, memberName: picked!.name }),
          racketLabel: racketLabel.trim(),
          stringLabel: fullLabel,
          ...(fullColour ? { stringColor: fullColour } : {}),
          ...(ownString ? { ownString: true } : {}),
          tensionMains: mains,
          tensionCrosses: crosses,
          ...(kind === 'paid' ? { priceCents: priceCents ?? null } : { priceCents: null, noCharge: kind }),
          readyBy: readyBy.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // Only a code this screen has a sentence for: next-intl prints the KEY
        // PATH for one it does not (`not_on_roster` did).
        const code = typeof data.error === 'string' && KNOWN_ERRORS.has(data.error) ? data.error : 'generic';
        setSaveError(t(`error.${code}`));
        setBusy(false);
        return;
      }
      onCreated();
    } catch {
      setSaveError(t('error.generic'));
      setBusy(false);
    }
  }

  return (
    <div>
      <AdminBackHeader onBack={onBack} title={t('newJob')} crumb={crumb} />
      <div className="flex flex-col gap-4 pb-6">
        {/* Who */}
        <div ref={whoRef} className="glass-card p-5 space-y-3">
          <CardHeader icon="person" title={t('who')} subtitle={t('whoHint')} />
          {membersError && (
            <ErrorState
              message={t('membersError')}
              action={
                <button type="button" className="cc-btn cc-btn-ghost" onClick={() => setMembersAttempt((n) => n + 1)}>
                  {t('retry')}
                </button>
              }
            />
          )}
          {picked ? (
            <ListRow
              onClick={() => setPicked(null)}
              leading={<span className="material-icons icon-sm" style={{ color: 'var(--accent)' }}>check_circle</span>}
              title={<span className="fs-md" style={{ fontWeight: 600 }}>{picked.name}</span>}
              trailing={<span className="fs-md" style={{ color: 'var(--accent)', fontWeight: 600 }}>{t('change')}</span>}
            />
          ) : walkUp ? (
            <>
              {/* The walk-up, chosen. The initial only (`avatar={null}`): a
                  name lookup would hand a walk-up the racket of a member who
                  happens to share their name. The whole row is "Change", as
                  the picked member's row above is, and goes back to the
                  search with the name still in it. */}
              <ListRow
                onClick={() => {
                  setWalkUp(null);
                  setWalkUpContact('');
                }}
                leading={<MemberAvatar name={walkUp.name} avatar={null} />}
                title={
                  <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                    <span className="fs-md" style={{ fontWeight: 600 }}>{walkUp.name}</span>
                    <StatusBadge variant="muted">{t('walkUp.badge')}</StatusBadge>
                  </span>
                }
                subtitle={<span className="fs-sm" style={{ color: 'var(--text-muted)' }}>{t('walkUp.notInClub')}</span>}
                trailing={<span className="fs-md" style={{ color: 'var(--accent)', fontWeight: 600 }}>{t('change')}</span>}
              />
              <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
                <input
                  type="text"
                  value={walkUpContact}
                  onChange={(e) => setWalkUpContact(e.target.value)}
                  placeholder={t('walkUp.contact')}
                  aria-label={t('walkUp.contact')}
                  aria-describedby="intake-walkup-contact-hint"
                  maxLength={WALK_UP_CONTACT_MAX}
                  autoComplete="off"
                />
                <span id="intake-walkup-contact-hint" className="fs-sm" style={{ color: 'var(--text-muted)' }}>
                  {t('walkUp.contactHint')}
                </span>
              </label>
            </>
          ) : (
            <>
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('searchMembers')}
                aria-label={t('searchMembers')}
                maxLength={WALK_UP_NAME_MAX}
              />
              {!search.trim() && recentPicks.length > 0 && (
                <div role="group" aria-label={t('recent')} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                  <span className="fs-sm" style={{ color: 'var(--text-muted)', marginRight: 'var(--space-1)' }}>{t('recent')}</span>
                  {recentPicks.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPicked(m)}
                      style={{ minHeight: 44, padding: 0, background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'inherit' }}
                    >
                      {/* The app's chip (`.filter-chip`), inside a 44px hit area. */}
                      <span className="filter-chip">{m.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {matches.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                  {matches.map((m) => (
                    <ListRow key={m.id} onClick={() => setPicked(m)} title={<span className="fs-md">{m.name}</span>} />
                  ))}
                </div>
              )}
              {offerWalkUp && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                  <p className="fs-sm" style={{ color: 'var(--text-muted)', margin: 0 }}>
                    {t('walkUp.noMatch', { name: typedName })}
                  </p>
                  <ListRow
                    onClick={() => setWalkUp({ name: typedName })}
                    leading={<span className="material-icons icon-md" aria-hidden="true" style={{ color: 'var(--accent)' }}>person_add</span>}
                    title={<span className="fs-md" style={{ fontWeight: 600, color: 'var(--accent)' }}>{t('walkUp.add', { name: typedName })}</span>}
                    subtitle={<span className="fs-sm" style={{ color: 'var(--text-muted)' }}>{t('walkUp.addHint')}</span>}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* What */}
        <div className="glass-card p-5 space-y-3">
          <CardHeader icon="sports_tennis" title={t('theRacket')} />
          <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
            <input
              ref={racketRef}
              type="text"
              value={racketLabel}
              onChange={(e) => setRacketLabel(e.target.value)}
              placeholder={t('racketPlaceholder')}
              aria-label={t('racketPlaceholder')}
              maxLength={80}
            />
            {picked && theirRackets.length > 0 && (
              <div className="flex flex-col gap-2" role="group" aria-label={t('theirRackets', { name: picked.name })}>
                <span className="section-label-muted">{t('theirRackets', { name: picked.name })}</span>
                {theirRackets.map((r) => (
                  <ListRow
                    key={r.label}
                    onClick={() => setRacketLabel(r.label)}
                    title={<span className="fs-md">{r.label}</span>}
                    trailing={r.inPlay ? <StatusBadge variant="muted">{t('inPlay')}</StatusBadge> : undefined}
                  />
                ))}
              </div>
            )}
            {racketSuggestions.length > 0 && (
              <div className="flex flex-col gap-2" role="group" aria-label={t('racketSuggest')}>
                <span className="section-label-muted">{t('racketSuggest')}</span>
                {racketSuggestions.map((r) => (
                  <ListRow
                    key={r.id}
                    onClick={() => setRacketLabel(`${r.brand} ${r.model}`)}
                    title={<span className="fs-md">{r.brand} {r.model}</span>}
                  />
                ))}
              </div>
            )}
            <input
              ref={stringRef}
              type="text"
              value={stringLabel}
              onChange={(e) => changeString(e.target.value)}
              placeholder={t('stringPlaceholder')}
              aria-label={t('stringPlaceholder')}
              maxLength={80}
              list="intake-offered-strings"
            />
            {!ownString && !!stringLabel.trim() && (
              <ColourChoice
                label={twoStrings ? t('colourMains') : t('colour')}
                colours={benchColours(shelf, stringLabel)}
                value={colourMains}
                onChange={setColourMains}
                any
                customs={shelf?.customColours}
              />
            )}
            {!ownString && (
              <label className="cc-checkbox" style={{ color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={hybrid} onChange={(e) => toggleHybrid(e.target.checked)} />
                {t('hybridToggle')}
              </label>
            )}
            {hybrid && !ownString && (
              <input
                type="text"
                value={crossLabel}
                onChange={(e) => changeCross(e.target.value)}
                placeholder={t('crossesPlaceholder')}
                aria-label={t('crossesPlaceholder')}
                maxLength={38}
                list="intake-offered-strings"
              />
            )}
            {twoStrings && (
              <ColourChoice
                label={t('colourCrosses')}
                colours={benchColours(shelf, crossLabel)}
                value={colourCrosses}
                onChange={setColourCrosses}
                any
                customs={shelf?.customColours}
              />
            )}
            <label className="cc-checkbox" style={{ color: 'var(--text-secondary)' }}>
              <input type="checkbox" checked={ownString} onChange={(e) => setOwnString(e.target.checked)} />
              {t('ownStringToggle')}
            </label>
            {picked && theirStrings.length > 0 && (
              <div className="flex flex-col gap-2" role="group" aria-label={t('theirStrings', { name: picked.name })}>
                <span className="section-label-muted">{t('theirStrings', { name: picked.name })}</span>
                {theirStrings.map((s) => (
                  <ListRow
                    key={s.label}
                    onClick={() => pickString(s)}
                    title={<span className="fs-md">{s.label}</span>}
                    subtitle={
                      <span className="fs-sm" style={{ color: 'var(--text-muted)' }}>
                        {[tensionText(s), t(s.source === 'lastJob' ? 'fromLastJob' : 'fromBag')].filter(Boolean).join(' · ')}
                      </span>
                    }
                  />
                ))}
              </div>
            )}
            <OfferedStringOptions id="intake-offered-strings" />
          </div>
        </div>

        {/* Tension */}
        <div
          className="glass-card p-5 space-y-3"
          style={{ background: 'var(--banner-green-bg)', borderColor: 'var(--banner-green-border)' }}
        >
          <CardHeader icon="bolt" title={t('tension')} />
          {([
            [t('mains'), t('mainsHint'), mains, setMains],
            [t('crosses'), t('crossesHint'), crosses, setCrosses],
          ] as [string, string, number, (n: number) => void][]).map(([label, hint, value, set]) => (
            <div
              key={label}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', marginTop: 'var(--space-3)' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="fs-md" style={{ fontWeight: 600 }}>{label}</div>
                <div className="fs-sm" style={{ color: 'var(--text-secondary)' }}>{hint}</div>
              </div>
              <button
                type="button"
                onClick={() => set(clamp(value - 1))}
                aria-label={t('decrease', { field: label })}
                className="cc-btn cc-btn-secondary"
                style={{ width: 44, height: 44, borderRadius: 'var(--radius-pill)', padding: '0' }}
              >
                <span className="material-icons icon-sm">remove</span>
              </button>
              <span
                className="fs-stat"
                style={{ minWidth: 62, textAlign: 'center', fontWeight: 700, fontFamily: 'var(--font-mono)' }}
              >
                {value}
                <span className="fs-sm" style={{ marginLeft: 'var(--space-05)', color: 'var(--text-muted)' }}>
                  {t('lb')}
                </span>
              </span>
              <button
                type="button"
                onClick={() => set(clamp(value + 1))}
                aria-label={t('increase', { field: label })}
                className="cc-btn cc-btn-secondary"
                style={{ width: 44, height: 44, borderRadius: 'var(--radius-pill)', padding: '0' }}
              >
                <span className="material-icons icon-sm">add</span>
              </button>
            </div>
          ))}
        </div>

        {/* Money — and what the player will read */}
        <div className="glass-card p-5 space-y-3">
          <CardHeader icon="paid" title={t('yourPrice')} subtitle={t('priceOptional')} />
          {/* The $ sits INSIDE the field rather than in the placeholder, which
              is where the rest of the app puts it today (SetupPage's "$ per
              court"). A placeholder disappears the moment you type, so the
              unit is gone exactly when you are entering the number and most
              want to know what it means. */}
          {/* One tap fills the price, still editable: the picked string's
              shelf price, or a restring with the player's own string. A null
              ("Ask") price CLEARS the field rather than writing 0: "I'll tell
              you later" is a real answer and free is not. */}
          <div className="segment-control flex" role="radiogroup" aria-label={t('kind.label')}>
            {(['paid', 'free', 'mine'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`flex-1 flex items-center justify-center fs-sm rounded-full ${kind === k ? 'segment-tab-active' : 'segment-tab-inactive'}`}
              >
                {t(`kind.${k}`)}
              </button>
            ))}
          </div>
          {kind !== 'paid' && (
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>{t(`kind.${kind}Note`)}</p>
          )}
          {kind === 'paid' && (shelfLabel || ownCents !== null) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <span className="section-label-muted">{t('rateCard')}</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                {shelfLabel && shelfPrices && (
                  <button type="button" className="bpm-chip" onClick={() => { setPriceTouched(true); setOwnString(false); setPriceDollars(dollars(shelfPrices[shelfLabel] ?? null)); }}>
                    <span className="fs-sm">
                      {shelfLabel} · {formatServicePrice(shelfPrices[shelfLabel] ?? null) ?? t('rateCardAsk')}
                    </span>
                  </button>
                )}
                {ownCents !== null && (
                  <button type="button" className="bpm-chip" onClick={() => { setPriceTouched(true); setOwnString(true); setPriceDollars(dollars(ownCents)); }}>
                    <span className="fs-sm">
                      {t('ownString')} · {formatServicePrice(ownCents)}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
          <div ref={priceRef} hidden={kind !== 'paid'}>
          <MoneyInput
            value={priceDollars}
            onChange={(v) => {
              setPriceTouched(true);
              setPriceDollars(v);
            }}
            placeholder={t('pricePlaceholder')}
            ariaLabel={t('yourPrice')}
          />
          </div>
          {kind === 'paid' && priceCents === undefined && <p className="field-error" role="alert">{t('error.invalid_price')}</p>}
          {/* A DATE, not free text. See lib/stringingDue.ts: the old free-text
              field could not be translated, could not be compared, and so
              nothing could ever be overdue — which is the entire reason a
              stringer opens the bench. */}
          <div>
            <DatePicker value={readyBy} onChange={setReadyBy} placeholder={t('readyByPlaceholder')} />
          </div>
          {/* What the player will read, shown live. The stringer should never guess what
              the other side reads — that is the rule the whole feature rests on. */}
          <div
            className="fs-sm"
            style={{
              paddingTop: 'var(--space-4)',
              display: 'flex',
              justifyContent: 'space-between',
              gap: 'var(--space-3)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>{walkUp ? t('walkUp.howTheyPay') : t('theySee', { name: picked?.name ?? t('theyFallback') })}</span>
            {/* The data face for a figure only; "Not priced yet" is a sentence. */}
            {kind !== 'paid' ? (
              <span style={{ fontWeight: 600 }}>{t(`kind.${kind}Price`)}</span>
            ) : walkUp ? (
              /* A walk-up reads nothing in the app: they pay at the counter. */
              <span style={{ fontWeight: 600 }}>{t('walkUp.atPickup')}</span>
            ) : priceCents === undefined || priceCents === null ? (
              <span style={{ fontWeight: 600 }}>{t('unpriced')}</span>
            ) : (
              <span style={{ fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{fmtMoney(priceCents / 100)}</span>
            )}
          </div>
        </div>

        {saveError && <ErrorState message={saveError} />}

        <button
          type="button"
          onClick={missing ? showMissing : save}
          disabled={busy || !online}
          aria-describedby={missing ? 'intake-missing' : undefined}
          className="btn-primary"
          style={{ width: '100%' }}
        >
          {busy ? t('saving') : t('saveAndTell', { name: whoName ?? t('theyFallback') })}
        </button>
        {missing && (
          <p
            id="intake-missing"
            role={pointedAt ? 'alert' : undefined}
            className={pointedAt ? 'field-error' : 'fs-sm'}
            style={pointedAt ? { textAlign: 'center' } : { textAlign: 'center', color: 'var(--text-muted)', margin: 0 }}
          >
            {t(`missing.${missing}`)}
          </p>
        )}
      </div>
    </div>
  );
}
