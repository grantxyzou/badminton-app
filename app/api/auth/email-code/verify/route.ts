/**
 * POST /api/auth/email-code/verify — log in with the emailed 6-digit code
 * (docs/plans/one-way-in.md, step 3; `lib/emailCode.ts`).
 *
 * The same contract as `POST /api/auth/signin`: the address resolves through
 * `identities` as a point read, and EVERY failure (unknown address, no code,
 * wrong code, expired, tried out, deactivated member) is the same 401 at the
 * same cost, one scrypt. A different answer for any of them would say which
 * addresses have accounts.
 *
 * SINGLE USE, under the etag: the code is cleared with `IfMatch` on the very
 * doc it was checked against. Two phones racing the same code cannot both
 * sign in; the loser's write is a 412 and gets the same 401.
 *
 * A right code proves the person reads that inbox now, so the address is
 * marked verified if it is the account's own.
 *
 * FORGOT YOUR PIN (sign-up review, 18 Nov 2026, fix 1): the same code can
 * carry a `newPin`. A member who forgot their PIN used to be stuck until an
 * organiser let them in again; the code already proves the person reads the
 * account's inbox, which is more than the PIN ever proved, so it may replace
 * the PIN in the same write that uses the code up. There is no second route
 * and no second code: one check, one single-use write, one sign-in. The iOS
 * app calls the same two endpoints (`start`, then `verify` with `newPin`).
 *
 * - The PIN's FORMAT is checked before anything is looked up (four digits,
 *   not one of `BLOCKLISTED_PINS`). That answer says nothing about accounts.
 * - The PIN is hashed only AFTER the code is right, so a wrong code costs one
 *   scrypt as before, and nobody buys a second one with a bad guess (rule 4).
 * - Only an account that HAS a PIN gets a new one. PINs are being phased out
 *   (2026-11-07): nobody is offered a first PIN, here or in Profile. A member
 *   without one is simply signed in, and `pinReset: false` says so.
 * - A reset clears the per-account PIN lock (`pinLock`, lib/pinLockout.ts),
 *   since the person who was locked out is the one who just proved themselves.
 * - A reset signs every OTHER device out (Grant, 2026-12-27), the way a
 *   take-back does: someone who had the old PIN, or a few minutes in the
 *   inbox, keeps no session. This device is signed in after the cut-off.
 * - A code for an address with no account (a club's link) ignores `newPin`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getContainer } from '@/lib/cosmos';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { normalizeEmail, lookupIdentity, touchIdentity, MAX_EMAIL_LENGTH } from '@/lib/authIdentity';
import {
  verifyEmailCode,
  emailCodeLive,
  noteEmailCodeFailure,
  readSignupCode,
  noteSignupCodeFailure,
  consumeSignupCode,
} from '@/lib/emailCode';
import { setPendingSignup } from '@/lib/pendingSignup';
import { completeSignIn } from '@/lib/authSession';
import { resolveGroupId } from '@/lib/groupContext';
import { unprovenPasswordOn, signOutEveryClub } from '@/lib/emailProof';
import type { Member } from '@/lib/types';
import { padMissingAccount } from '@/lib/accountPad';
import { hashPin, BLOCKLISTED_PINS } from '@/lib/recoveryHash';

export const dynamic = 'force-dynamic';

const HOUR = 60 * 60 * 1000;
const FAIL = () => NextResponse.json({ error: 'invalid_code' }, { status: 401 });

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`auth-code-verify:ip:${ip}`, 20, HOUR)) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: 3600 }, { status: 429 });
  }

  let body: { email?: unknown; code?: unknown; newPin?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const email =
    typeof body.email === 'string' && body.email.length <= MAX_EMAIL_LENGTH ? normalizeEmail(body.email) : '';
  const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!email || !code) return FAIL();

  // A new PIN, if one came with the code: its shape only, before any lookup.
  let newPin: string | null = null;
  if (body.newPin !== undefined && body.newPin !== null) {
    if (typeof body.newPin !== 'string' || !/^[0-9]{4}$/.test(body.newPin)) {
      return NextResponse.json({ error: 'invalid_pin' }, { status: 400 });
    }
    if (BLOCKLISTED_PINS.has(body.newPin)) {
      return NextResponse.json({ error: 'pin_too_common' }, { status: 400 });
    }
    newPin = body.newPin;
  }

  // Ten tries per (address, caller) an hour, on top of the five a code allows.
  if (!checkRateLimit(`auth-code-verify:${email}:${ip}`, 10, HOUR)) {
    return NextResponse.json({ error: 'rate_limited', retryAfter: 3600 }, { status: 429 });
  }

  try {
    const identity = await lookupIdentity('email', email);
    let member: (Member & { _etag?: string }) | null = null;
    if (identity) {
      const { resource } = await getContainer('members')
        .item(identity.memberId, identity.memberId)
        .read<Member & { _etag?: string }>();
      member = resource ?? null;
    }

    // No account at this address: a code from a club's link lets a NEW
    // person make one (docs/plans/one-way-in.md, step 4). One scrypt on this
    // branch too, so its time says nothing the other's would not.
    if (!identity) {
      const signup = await readSignupCode(email);
      const right = await verifyEmailCode(signup, code);
      if (!right || !signup) {
        if (signup && emailCodeLive(signup)) await noteSignupCodeFailure(email);
        else await padMissingAccount(); // no account and no code: pay what a real miss does (gap 3)
        return FAIL();
      }
      if (!(await consumeSignupCode(signup))) return FAIL();
      // The proved address, parked in the same signed cookie Google and Apple
      // use, so one name step (`POST /api/auth/complete-signup`) makes every
      // new account. It grants nothing until a name is chosen.
      const res = NextResponse.json({ signup: true });
      setPendingSignup(res, { provider: 'email', sub: email, email, emailVerified: true, suggestedName: null });
      return res;
    }

    const stored = member && member.active === true ? member.emailCode : undefined;
    const ok = await verifyEmailCode(stored, code);
    if (!ok || !member) {
      if (member && emailCodeLive(stored)) await noteEmailCodeFailure(member.id);
      else if (!member) await padMissingAccount(); // an unknown address pays what a real one's miss does (gap 3)
      return FAIL();
    }

    // Use it up, on the doc it was checked against.
    const { emailCode: _used, ...rest } = member;
    const ownAddress = typeof member.email === 'string' && normalizeEmail(member.email) === email;
    // The first proof of this address takes the account back from whoever
    // made it: a password set before the proof goes, and every device is
    // signed out (lib/emailProof.ts, Claude Security F7).
    const takeBack = ownAddress && unprovenPasswordOn(member);
    const at = new Date().toISOString();
    if (takeBack) delete (rest as { passwordHash?: string }).passwordHash;
    // Forgot your PIN: replace it, in this same write, only on an account
    // that has one. Hashed only now that the code is known to be right.
    const hadPin = typeof member.pinHash === 'string' && member.pinHash.length > 0;
    const pinReset = newPin !== null && hadPin;
    if (pinReset) delete (rest as { pinLock?: unknown }).pinLock;
    const next = {
      ...rest,
      ...(ownAddress ? { emailVerified: true, mailboxProven: true } : {}),
      ...(takeBack || pinReset ? { sessionsNotBefore: at, widgetPassNotBefore: at } : {}),
      ...(pinReset ? { pinHash: await hashPin(newPin as string) } : {}),
    } as Member & { _etag?: string };
    const container = getContainer('members');
    if (typeof member._etag === 'string') {
      const written = await container
        .item(member.id, member.id)
        .replace(next, { accessCondition: { type: 'IfMatch', condition: member._etag } })
        .catch((err: { code?: number }) => {
          if (err?.code === 412) return null;
          throw err;
        });
      if (!written) return FAIL();
    } else {
      await container.items.upsert(next);
    }

    if (takeBack || pinReset) await signOutEveryClub(member.id, at);
    void touchIdentity('email', email);

    const res = NextResponse.json({
      id: member.id,
      name: member.name,
      role: member.role,
      email: member.email ?? null,
      emailVerified: ownAddress ? true : member.emailVerified === true,
      ...(newPin !== null ? { pinReset } : {}),
    });
    await completeSignIn(res, next, resolveGroupId(req), 'email_code');
    return res;
  } catch (err) {
    // A Cosmos failure must read as one, or the person is told their code was wrong.
    console.error('POST /api/auth/email-code/verify unhandled:', err);
    return NextResponse.json({ error: 'service_unavailable' }, { status: 503 });
  }
}
