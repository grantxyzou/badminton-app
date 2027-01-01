'use client';

import { useCallback, useEffect, useState } from 'react';
import { onBehalfMessage } from '@/lib/onBehalfMessage';
import CardHeader from '@/components/primitives/CardHeader';
import { useOnline } from '@/lib/useOnline';
import StateCard, { StateLink, PreviewRow } from '@/components/primitives/StateCard';
import { useRevealReady } from '@/components/primitives/Reveal';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

interface Waiting {
  memberId: string;
  name: string;
  at: number;
  /** How many devices have an open request under this name. */
  count: number;
  /** Set only when `count` is 1 — the one request that can be approved. */
  requestId: string | null;
  /** Nobody has ever signed in under this name: no PIN, password or Google. */
  neverSignedIn?: boolean;
  /** "Is that you?" from a new phone (docs/plans/sign-in-redesign.md, step 3):
   *  how it signed in. Approving adds that sign-in to their account. */
  newSignIn?: { provider: 'google' | 'apple' | 'email'; email: string | null } | null;
}

const PROVIDER_WORDS = { google: 'Google', apple: 'Apple', email: 'an email code' } as const;

/** An account asking to JOIN through the club's link (docs/plans/one-way-in.md, step 4). */
interface Joining {
  joinRequestId: string;
  name: string;
  at: number;
  /** Someone on the roster, a removed member included, already holds the name. */
  nameTaken: boolean;
  /**
   * The name belongs to someone imported onto the list who has never signed
   * in (step 4b): "Is this them?" links the two, history and all.
   */
  linkTo?: string | null;
}

/**
 * People waiting to be let in.
 *
 * The push notification is the fast path; this card is the one that works when
 * push is off, unconfigured, or simply missed — which for a notification about
 * one person on a Tuesday is most of the time. Without it the whole feature
 * depends on a channel nobody has promised to watch.
 *
 * RENDERS NOTHING WHEN NOBODY IS WAITING, which is the correct silence for a
 * card that is normally empty — but it renders its ERROR loudly, because "we
 * could not ask" and "nobody is waiting" look identical and only one of them
 * means someone is locked out.
 *
 * It also lists people asking to JOIN through the club's door link
 * (docs/plans/door-link.md). Anything that came through that link is an
 * ORGANISER's to let in (Grant, 2026-11-05), so an admin who is not one sees
 * those rows with "Waiting for an organiser" and no buttons: the server
 * refuses them too.
 */
export default function AccessRequestsCard({ refreshKey = 0, onCount }: {
  refreshKey?: number;
  /** How many people are waiting, or `null` when the read failed — so the
   *  console never says "nothing needs you" under this card. */
  onCount?: (n: number | null) => void;
}) {
  const online = useOnline();
  const [waiting, setWaiting] = useState<Waiting[] | null>(null);
  const [joining, setJoining] = useState<Joining[]>([]);
  const [organiser, setOrganiser] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // A "Let them in" the server refused (lib/onBehalfGuard.ts): said beside
  // that row, not as "couldn't load", because nothing failed to load.
  const [refused, setRefused] = useState<{ memberId: string; message: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch(`${BASE}/api/admin/access-requests`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`access requests ${res.status}`);
      const body = await res.json();
      setWaiting(Array.isArray(body.requests) ? body.requests : []);
      setJoining(Array.isArray(body.joins) ? body.joins : []);
      setOrganiser(body.organiser === true);
    } catch {
      setWaiting(null);
      setLoadError(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const count = loadError || waiting === null ? null : waiting.length + joining.length;
  useEffect(() => { onCount?.(count); }, [onCount, count]);

  async function decide(r: Waiting, decision: 'approve' | 'decline') {
    if (busy || !online) return;
    setBusy(r.memberId);
    try {
      const res = await fetch(`${BASE}/api/admin/access-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId: r.memberId, requestId: r.requestId, decision }),
      });
      if (res.status === 403) {
        const code = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
        const message = onBehalfMessage(code);
        if (message) { setRefused({ memberId: r.memberId, message }); return; }
      }
      // 409: someone else asked under this name since the list loaded. Not a
      // failure — reloading shows the count, and the approve button goes.
      if (!res.ok && res.status !== 409) throw new Error(`decide ${res.status}`);
      setRefused(null);
      await load();
    } catch {
      setLoadError(true);
    } finally {
      setBusy(null);
    }
  }

  /**
   * Let in or ignore. Letting in says HOW (docs/plans/one-way-in.md, step 4):
   * a regular has members-first priority, a drop-in waits behind regulars
   * during the window. The organiser picks; nobody is a regular by default.
   */
  async function decideJoin(r: Joining, decision: 'approve' | 'decline' | 'link', regular = false) {
    if (busy || !online) return;
    setBusy(r.joinRequestId);
    try {
      const res = await fetch(`${BASE}/api/admin/access-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinRequestId: r.joinRequestId, decision, ...(decision === 'approve' ? { regular } : {}) }),
      });
      // 409: the name was taken since the list loaded. Reloading says so.
      if (!res.ok && res.status !== 409) throw new Error(`decide join ${res.status}`);
      await load();
    } catch {
      setLoadError(true);
    } finally {
      setBusy(null);
    }
  }

  // The console's RevealSlot holds this place; with nobody waiting it closes.
  useRevealReady(waiting !== null || loadError);

  if (loadError) {
    return (
      <StateCard
        tone="danger"
        icon="how_to_reg"
        title="Sign-in requests"
        message={<>Couldn&apos;t load sign-in requests. <StateLink onClick={() => void load()}>Try again</StateLink></>}
      >
        <PreviewRow icon="person" width="44%" value="" />
        <PreviewRow icon="person" width="36%" value="" />
      </StateCard>
    );
  }
  // Empty is the normal state and deserves no card at all.
  if (!waiting || (waiting.length === 0 && joining.length === 0)) return null;

  return (
    <section className="glass-card p-5 space-y-3" aria-label="Sign-in requests">
      <CardHeader
        icon="how_to_reg"
        title="Sign-in requests"
        subtitle={joining.length > 0 ? 'They asked to join, or to be let back in.' : "They can't sign in and asked to be let in."}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        {joining.map((r) => (
          <div
            key={r.joinRequestId}
            style={{
              display: 'flex',
              alignItems: 'center',
              // A link row says more, so its buttons go under the words.
              flexWrap: r.linkTo && organiser ? 'wrap' : undefined,
              justifyContent: 'flex-end',
              gap: 'var(--space-3)',
              padding: 'var(--space-4)',
              borderRadius: 'var(--radius-lg)',
              background: 'var(--inner-card-bg)',
              border: '1px solid transparent',
            }}
          >
            <div style={{ flex: r.linkTo && organiser ? '1 1 100%' : 1, minWidth: 0 }}>
              <span className="fs-md" style={{ display: 'block', fontWeight: 600 }}>
                {r.name}
              </span>
              <span className="fs-sm" style={{ display: 'block', color: 'var(--text-muted)' }}>
                {!organiser
                  ? 'Asking to join · waiting for an organiser'
                  : r.linkTo
                    ? `${r.linkTo} is on your list and has never signed in. Is this them? Yes keeps ${r.linkTo}'s history.`
                  : r.nameTaken
                    ? 'Asking to join, but someone in the club already has that name. Ignore it and ask them to try again with another, like adding an initial.'
                    : 'Signed in and asking to join. Let in someone you know asked, as a regular or a drop-in.'}
              </span>
            </div>
            {organiser && (
              <>
                <button
                  type="button"
                  className="cc-btn cc-btn-ghost"
                  disabled={busy !== null || !online}
                  onClick={() => void decideJoin(r, 'decline')}
                >
                  Ignore
                </button>
                {r.linkTo && (
                  <button
                    type="button"
                    className="cc-btn cc-btn-primary"
                    disabled={busy !== null || !online}
                    onClick={() => void decideJoin(r, 'link')}
                    aria-label={`Yes, this is ${r.linkTo} from your list`}
                  >
                    {busy === r.joinRequestId ? 'Linking…' : `Yes, that's ${r.linkTo}`}
                  </button>
                )}
                {!r.nameTaken && (
                  <>
                    <button
                      type="button"
                      className="cc-btn cc-btn-secondary"
                      disabled={busy !== null || !online}
                      onClick={() => void decideJoin(r, 'approve', false)}
                      aria-label={`Let ${r.name} in as a drop-in`}
                    >
                      Drop-in
                    </button>
                    <button
                      type="button"
                      className="cc-btn cc-btn-primary"
                      disabled={busy !== null || !online}
                      onClick={() => void decideJoin(r, 'approve', true)}
                      aria-label={`Let ${r.name} in as a regular`}
                    >
                      {busy === r.joinRequestId ? 'Letting in…' : 'Regular'}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        ))}
        {waiting.map((r) => {
          const several = r.count > 1 || !r.requestId;
          return (
            <div
              key={r.memberId}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                padding: 'var(--space-4)',
                borderRadius: 'var(--radius-lg)',
                background: 'var(--inner-card-bg)',
                border: '1px solid transparent',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <span className="fs-md" style={{ display: 'block', fontWeight: 600 }}>
                  {r.name}
                </span>
                {several ? (
                  <span className="fs-sm" style={{ display: 'block', color: 'var(--text-muted)' }}>
                    {r.count} devices asked. Clear them, then have {r.name} ask again with you there.
                  </span>
                ) : r.newSignIn ? (
                  /* A new phone that chose their name and asked an organizer:
                     say how it signed in, so the person can be asked. */
                  <span className="fs-sm" style={{ display: 'block', color: 'var(--text-muted)' }}>
                    New phone, signed in with {PROVIDER_WORDS[r.newSignIn.provider]}
                    {r.newSignIn.email ? ` (${r.newSignIn.email})` : ''}.{organiser ? ' Check it\'s them before you let it in.' : ' Waiting for an organiser.'}
                  </span>
                ) : r.neverSignedIn && (
                  /* A name nobody has signed in under: let in someone you know asked. */
                  <span className="fs-sm" style={{ display: 'block', color: 'var(--text-muted)' }}>
                    Never signed in
                  </span>
                )}
                {refused?.memberId === r.memberId && (
                  <p className="field-warn" role="alert">{refused.message}</p>
                )}
              </div>
              {/* No device string, no IP, no location. They would be theatre —
                  unverifiable detail beside an approve button makes a decision
                  feel checked when it was not. The request is device-bound by a
                  secret, so approving admits the device that ASKED and nobody
                  else; that is what makes one tap safe. It is also why two
                  requests get no approve button: they cannot be told apart, so
                  either tap could let in the wrong one. */}
              {several ? (
                <button
                  type="button"
                  className="cc-btn cc-btn-secondary"
                  disabled={busy !== null || !online}
                  onClick={() => void decide(r, 'decline')}
                >
                  {busy === r.memberId ? 'Clearing…' : 'Clear'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost"
                    disabled={busy !== null || !online}
                    onClick={() => void decide(r, 'decline')}
                  >
                    Ignore
                  </button>
                  {/* A new sign-in is joined to them for good: an organiser's call. */}
                  {(!r.newSignIn || organiser) && (
                  <button
                    type="button"
                    className="cc-btn cc-btn-primary"
                    disabled={busy !== null || !online}
                    onClick={() => void decide(r, 'approve')}
                  >
                    {busy === r.memberId ? 'Letting in…' : 'Let them in'}
                  </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
