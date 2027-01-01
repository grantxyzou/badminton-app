'use client';

import { useEffect, useId, useState } from 'react';
import { BottomSheet, BottomSheetHeader, BottomSheetBody, BottomSheetFooter } from '@/components/BottomSheet';
import AIBadge from '@/components/primitives/AIBadge';
import { fmtSessionLabel, fmtTime } from '@/lib/fmt';
import { NUDGE_MAX } from '@/lib/signupAssist';
import { showTopToast } from '@/lib/topToast';
import { useOnline } from '@/lib/useOnline';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

type Suggestion =
  | { kind: 'open'; opensAt: string; reason: string }
  | { kind: 'nudge'; sessionId: string; datetime: string; people: { memberId: string; name: string }[]; message: string };

/**
 * What the assistant says under the sign-ups switch
 * (docs/plans/organiser-assistant.md): when to open, and the switch above is
 * the tap; or which regulars are missing, with a message to read, change and
 * send. An extra over the card, so no answer and a failed one both show nothing.
 */
export default function SignupAssist({ sessionId, open }: { sessionId: string; open: boolean }) {
  const online = useOnline();
  const formId = useId();
  const ask = `${sessionId}:${open}`;
  const [got, setGot] = useState<{ ask: string; suggestion: Suggestion | null } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch(`${BASE}/api/admin/assist/signups`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { suggestion?: Suggestion | null } | null) => { if (!cancelled) setGot({ ask, suggestion: d?.suggestion ?? null }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ask]);

  const s = got?.ask === ask ? got.suggestion : null;
  // The switch moved before the answer did: an opening time under an open list says nothing.
  if (!s || (s.kind === 'open') === open) return null;

  if (s.kind === 'open') {
    const due = Date.parse(s.opensAt) <= Date.now();
    return (
      <Box>
        <p className="fs-md" style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>
          {due ? 'Good time to open now' : `Open ${fmtSessionLabel(s.opensAt)} · ${fmtTime(s.opensAt)}`}
        </p>
        <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>{s.reason}</p>
      </Box>
    );
  }

  const { people, message, sessionId: forSession, datetime } = s;
  const count = people.length === 1 ? '1 regular hasn’t signed up' : `${people.length} regulars haven’t signed up`;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy || !online) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${BASE}/api/admin/assist/nudge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.trim(), memberIds: people.map((p) => p.memberId), sessionId: forSession, datetime }),
      });
      const data = (await res.json().catch(() => ({}))) as { sent?: number; error?: string };
      if (!res.ok) {
        setError(
          data.error === 'nobody_to_nudge'
            ? 'There is nobody left to nudge, or it is too late in the day.'
            : data.error === 'changed'
              ? 'The session changed since this was written. Close Admin and open it again.'
              : 'Couldn’t send it. Try again.',
        );
        return;
      }
      setGot({ ask, suggestion: null });
      setSheet(false);
      showTopToast({ tone: 'success', icon: 'check_circle', title: data.sent === 1 ? 'Sent to 1 player' : `Sent to ${data.sent} players` });
    } catch {
      setError('Couldn’t send it. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Box>
        <p className="fs-md" style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>{count}</p>
        <button
          type="button"
          className="cc-btn cc-btn-secondary"
          style={{ marginTop: 'var(--space-2)', width: '100%' }}
          onClick={() => { setText(message); setError(''); setSheet(true); }}
        >
          Write to them
        </button>
      </Box>
      <BottomSheet open={sheet} onClose={() => setSheet(false)} ariaLabel="Nudge regulars">
        <BottomSheetHeader onClose={() => setSheet(false)} closeLabel="Close">
          <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 600 }}>Nudge regulars</span>
        </BottomSheetHeader>
        <BottomSheetBody>
          <form id={formId} onSubmit={send} className="flex flex-col gap-4 motion-fade">
            <div className="flex flex-col gap-2">
              <span className="section-label-muted">To</span>
              <p className="fs-md" style={{ margin: 0, color: 'var(--text-primary)' }}>{people.map((p) => p.name).join(', ')}</p>
            </div>
            <label className="flex flex-col gap-2">
              <span className="flex items-center gap-2">
                <span className="section-label-muted">Message</span>
                {text === message && <AIBadge label="Written by AI">AI</AIBadge>}
              </span>
              <textarea
                className="input w-full fs-md"
                rows={3}
                value={text}
                maxLength={NUDGE_MAX}
                onChange={(e) => { setText(e.target.value); setError(''); }}
              />
            </label>
            <p className="fs-sm" style={{ margin: 0, color: 'var(--text-muted)' }}>
              A notification on their phone if they turned it on, and a line in Notifications. Once per session.
            </p>
          </form>
        </BottomSheetBody>
        <BottomSheetFooter className="flex flex-col gap-3">
          {error && <p className="field-error" role="alert">{error}</p>}
          <button type="submit" form={formId} className="cc-btn cc-btn-primary cc-btn-lg" disabled={!text.trim() || busy || !online}>
            {busy ? 'Sending…' : people.length === 1 ? 'Send to 1 player' : `Send to ${people.length} players`}
          </button>
        </BottomSheetFooter>
      </BottomSheet>
    </>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="cc-mini-card flex items-start gap-3 motion-fade" style={{ padding: 'var(--space-3) var(--space-4)' }}>
      <AIBadge label="Suggested by AI">AI</AIBadge>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}
