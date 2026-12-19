'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useOnline } from '@/lib/useOnline';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const CODE_LENGTH = 6;

interface Options {
  /** The code proved an address that already has an account: it is signed in. */
  onSuccess: (result: { name: string }) => void;
  /**
   * A club's link (docs/plans/one-way-in.md, step 4): with it, an address
   * with no account gets a code that can MAKE one.
   */
  doorToken?: string;
  /** The code proved an address with no account yet: the caller asks for a name next. */
  onNewAccount?: (email: string) => void;
  /**
   * "Forgot your PIN?": after the code, ask for a new PIN, and send both in
   * ONE verify (`newPin`), which replaces the PIN and signs in. The code page
   * only holds the code; the server sees it once, with the PIN.
   */
  pinReset?: boolean;
}

/** Why a new PIN was refused: too common, or the two boxes differ. */
export type NewPinError = 'too_common' | 'mismatch' | null;

/**
 * Sign in with a 6-digit code emailed to you (docs/plans/one-way-in.md,
 * step 3), as state the pages draw: the address on the page with the sign-in
 * buttons, the code on its own "Check your email" page
 * (docs/plans/sign-in-redesign.md). The server answers every address the same
 * at `start` and every refusal the same at `verify`, so nothing here can tell
 * which addresses have accounts, and neither can the person holding the phone.
 */
export function useEmailCode({ onSuccess, doorToken, onNewAccount, pinReset = false }: Options) {
  const t = useTranslations('profile.auth');
  const online = useOnline();
  const [step, setStep] = useState<'email' | 'code' | 'pin'>('email');
  const [email, setEmailRaw] = useState('');
  const [code, setCodeRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A fresh code went out from the code page: say so once. */
  const [resent, setResent] = useState(false);
  const [newPin, setNewPinRaw] = useState('');
  const [confirmPin, setConfirmPinRaw] = useState('');
  const [pinError, setPinError] = useState<NewPinError>(null);

  const setEmail = (v: string) => {
    setEmailRaw(v);
    setError(null);
  };
  const setCode = (v: string) => {
    setCodeRaw(v);
    setError(null);
  };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);
  const setNewPin = (v: string) => {
    setNewPinRaw(digits(v));
    setPinError(null);
    setError(null);
  };
  const setConfirmPin = (v: string) => {
    setConfirmPinRaw(digits(v));
    setPinError(null);
    setError(null);
  };

  async function send(): Promise<void> {
    if (busy || !online || !email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/auth/email-code/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), ...(doorToken ? { doorToken } : {}) }),
      });
      if (res.status === 429) setError(t('codeRateLimited'));
      else if (!res.ok) setError(t('signInService'));
      else {
        setResent(step === 'code');
        setCodeRaw('');
        setStep('code');
      }
    } catch {
      setError(t('signInService'));
    } finally {
      setBusy(false);
    }
  }

  async function verify(): Promise<void> {
    if (busy || !online || code.length !== CODE_LENGTH) return;
    // Forgot your PIN: hold the code and ask for the new PIN first.
    if (pinReset && step === 'code') {
      setError(null);
      setStep('pin');
      return;
    }
    if (pinReset) {
      if (newPin.length !== 4) return;
      if (newPin !== confirmPin) {
        setPinError('mismatch');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/auth/email-code/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code, ...(pinReset ? { newPin } : {}) }),
      });
      const refused = res.status === 401;
      if (res.status === 429) setError(t('codeRateLimited'));
      else if (res.status >= 500) setError(t('signInService'));
      else if (pinReset && res.status === 400) {
        const body = await res.json().catch(() => null);
        if (body?.error === 'pin_too_common') setPinError('too_common');
        else setError(t('signInService'));
      }
      // One message for every refusal: a wrong, expired or used code, and an
      // address with no account, all answer the same. A PIN reset goes back
      // to the code page, where the code was typed.
      else if (!res.ok) {
        setError(t('codeInvalid'));
        if (pinReset && refused) {
          setCodeRaw('');
          setStep('code');
        }
      } else {
        const body = await res.json().catch(() => null);
        if (body && body.signup === true && onNewAccount) {
          onNewAccount(email.trim());
          return;
        }
        if (body && typeof body.name === 'string') {
          onSuccess({ name: body.name });
          return;
        }
        setError(t('signInService'));
      }
    } catch {
      setError(t('signInService'));
    }
    setBusy(false);
  }

  /** "Use a different email": back to the address. */
  function restart() {
    setStep('email');
    setCodeRaw('');
    setNewPinRaw('');
    setConfirmPinRaw('');
    setPinError(null);
    setResent(false);
    setError(null);
  }

  /** From the new-PIN page back to the code page, the code kept. */
  function backToCode() {
    setStep('code');
    setPinError(null);
    setError(null);
  }

  return {
    step,
    email,
    setEmail,
    code,
    setCode,
    busy,
    error,
    resent,
    online,
    send,
    verify,
    restart,
    newPin,
    setNewPin,
    confirmPin,
    setConfirmPin,
    pinError,
    backToCode,
  };
}

export type EmailCode = ReturnType<typeof useEmailCode>;
