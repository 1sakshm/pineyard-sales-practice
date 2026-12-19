'use client';

import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useSignIn } from '@clerk/nextjs/legacy';
import {
  AuthCard,
  CodeInput,
  Divider,
  FieldError,
  GoogleButton,
  IdentityLine,
  Input,
  Label,
} from '@/components/auth/auth-card';
import { AUTH_MESSAGES, clerkErrorCode, clerkMessage } from '@/components/auth/clerk-errors';
import { ResendCode, useCooldown } from '@/components/auth/resend-code';
import { Button } from '@/components/ui';
import { safeRedirectPath } from '@/lib/safe-redirect';

type Step = 'email' | 'code' | 'password' | 'second';
type SecondStrategy = 'totp' | 'phone_code' | 'email_code' | 'backup_code';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The parts of a Clerk SignIn resource this page reads. */
interface SignInAttempt {
  status: string | null;
  createdSessionId: string | null;
  supportedFirstFactors?: Array<{ strategy: string; emailAddressId?: string }> | null;
  supportedSecondFactors?: Array<{ strategy: string; safeIdentifier?: string; phoneNumberId?: string; emailAddressId?: string }> | null;
}

const SECOND_LABEL: Record<SecondStrategy, string> = {
  totp: 'Authenticator app code',
  phone_code: 'Code from your phone',
  email_code: 'Code from your email',
  backup_code: 'Backup code',
};

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignIn />
    </Suspense>
  );
}

function SignIn() {
  const { isLoaded, signIn, setActive } = useSignIn();
  const router = useRouter();
  const params = useSearchParams();
  // S1: only ever a same-origin path; anything else is home.
  const redirectUrl = safeRedirectPath(params.get('redirect_url'));

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState(() => params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [emailAddressId, setEmailAddressId] = useState<string | null>(null);
  const [second, setSecond] = useState<{ strategy: SecondStrategy; hint: string | null; options: SecondStrategy[] } | null>(null);
  const [error, setError] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cooldown = useCooldown();
  const errorId = useId();

  // A ticket that reached this page client-side (a stale link, or middleware
  // skipped) belongs on /sign-up, which knows how to redeem it.
  useEffect(() => {
    if (params.get('__clerk_ticket')) router.replace(`/sign-up?${params.toString()}`);
  }, [params, router]);

  /** One Clerk call at a time: a double click never sends two codes. */
  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current || !isLoaded) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const reset = () => {
    setStep('email');
    setPassword('');
    setCode('');
    setSecond(null);
    setError(null);
  };

  const finish = async (attempt: SignInAttempt) => {
    if (!isLoaded) return;
    switch (attempt.status) {
      case 'complete':
        await setActive({ session: attempt.createdSessionId });
        router.push(redirectUrl);
        return;
      case 'needs_second_factor':
        await beginSecondFactor(attempt);
        return;
      case 'needs_first_factor':
        await sendCode(attempt);
        return;
      case 'needs_new_password':
        setError('This account needs a new password. Sign in with an email code instead.');
        setStep('email');
        return;
      default:
        setError(AUTH_MESSAGES.generic);
    }
  };

  const beginSecondFactor = async (attempt: SignInAttempt) => {
    if (!isLoaded) return;
    const factors = attempt.supportedSecondFactors ?? [];
    const options = (['totp', 'phone_code', 'email_code', 'backup_code'] as SecondStrategy[]).filter((s) =>
      factors.some((f) => f.strategy === s),
    );
    const strategy = options[0];
    if (!strategy) {
      setError(AUTH_MESSAGES.methodUnavailable);
      return;
    }
    await chooseSecond(strategy, options, attempt);
  };

  const chooseSecond = async (strategy: SecondStrategy, options: SecondStrategy[], attempt?: SignInAttempt) => {
    if (!isLoaded) return;
    const factors = (attempt ?? (signIn as unknown as SignInAttempt)).supportedSecondFactors ?? [];
    const factor = factors.find((f) => f.strategy === strategy);
    let hint: string | null = null;
    if (strategy === 'phone_code') {
      await signIn.prepareSecondFactor({ strategy: 'phone_code', phoneNumberId: factor?.phoneNumberId });
      hint = factor?.safeIdentifier ?? null;
      cooldown.start();
    } else if (strategy === 'email_code') {
      await signIn.prepareSecondFactor({ strategy: 'email_code', emailAddressId: factor?.emailAddressId });
      hint = factor?.safeIdentifier ?? null;
      cooldown.start();
    }
    setCode('');
    setSecond({ strategy, hint, options });
    setStep('second');
  };

  /** Email code is the default way in: no password to remember or reset. */
  const sendCode = async (existing?: SignInAttempt) => {
    if (!isLoaded) return;
    const attempt = existing ?? ((await signIn.create({ identifier: email.trim() })) as unknown as SignInAttempt);
    const factor = attempt.supportedFirstFactors?.find((f) => f.strategy === 'email_code');
    if (!factor?.emailAddressId) {
      // An account with no email-code factor still has its password.
      if (attempt.supportedFirstFactors?.some((f) => f.strategy === 'password')) {
        setStep('password');
        return;
      }
      setError(AUTH_MESSAGES.methodUnavailable);
      return;
    }
    await signIn.prepareFirstFactor({ strategy: 'email_code', emailAddressId: factor.emailAddressId });
    setEmailAddressId(factor.emailAddressId);
    setCode('');
    setStep('code');
    cooldown.start();
  };

  const signUpHref = () => {
    const q = new URLSearchParams();
    if (email.trim()) q.set('email', email.trim());
    if (redirectUrl !== '/') q.set('redirect_url', redirectUrl);
    const s = q.toString();
    return `/sign-up${s ? `?${s}` : ''}`;
  };

  const showError = (err: unknown, fallback: string) => {
    if (clerkErrorCode(err) === 'form_identifier_not_found') {
      setError(
        <>
          {AUTH_MESSAGES.noAccount}{' '}
          <Link href={signUpHref()} className="font-medium underline underline-offset-2">
            Create an account
          </Link>
        </>,
      );
      return;
    }
    setError(clerkMessage(err, fallback));
  };

  const google = () =>
    run(async () => {
      try {
        await signIn!.authenticateWithRedirect({
          strategy: 'oauth_google',
          redirectUrl: '/sso-callback',
          redirectUrlComplete: redirectUrl,
        });
      } catch (err) {
        showError(err, AUTH_MESSAGES.generic);
      }
    });

  const submitEmail = (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!value) return setError(AUTH_MESSAGES.emailRequired);
    if (!EMAIL_RE.test(value)) return setError(AUTH_MESSAGES.emailInvalid);
    void run(async () => {
      try {
        await sendCode();
      } catch (err) {
        showError(err, 'Could not send a code to that address.');
      }
    });
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < 6) return setError(AUTH_MESSAGES.codeRequired);
    void run(async () => {
      try {
        const attempt = await signIn!.attemptFirstFactor({ strategy: 'email_code', code });
        await finish(attempt as unknown as SignInAttempt);
      } catch (err) {
        showError(err, AUTH_MESSAGES.codeWrong);
      }
    });
  };

  const resendFirst = async (): Promise<boolean> => {
    if (!isLoaded || !emailAddressId || busyRef.current) return false;
    setError(null);
    try {
      await signIn.prepareFirstFactor({ strategy: 'email_code', emailAddressId });
      return true;
    } catch (err) {
      showError(err, 'Could not send a new code.');
      return false;
    }
  };

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return setError(AUTH_MESSAGES.passwordRequired);
    void run(async () => {
      try {
        const attempt = await signIn!.create({ identifier: email.trim(), password });
        await finish(attempt as unknown as SignInAttempt);
      } catch (err) {
        showError(err, AUTH_MESSAGES.passwordWrong);
      }
    });
  };

  const emailMeACode = () =>
    run(async () => {
      try {
        await sendCode();
      } catch (err) {
        showError(err, 'Could not send a code to that address.');
      }
    });

  const submitSecond = (e: React.FormEvent) => {
    e.preventDefault();
    if (!second) return;
    if (!code.trim()) return setError(AUTH_MESSAGES.codeRequired);
    void run(async () => {
      try {
        const attempt = await signIn!.attemptSecondFactor({ strategy: second.strategy, code: code.trim() });
        await finish(attempt as unknown as SignInAttempt);
      } catch (err) {
        showError(err, AUTH_MESSAGES.codeWrong);
      }
    });
  };

  const resendSecond = async (): Promise<boolean> => {
    if (!isLoaded || !second || busyRef.current) return false;
    setError(null);
    try {
      const factor = (signIn as unknown as SignInAttempt).supportedSecondFactors?.find((f) => f.strategy === second.strategy);
      if (second.strategy === 'phone_code') {
        await signIn.prepareSecondFactor({ strategy: 'phone_code', phoneNumberId: factor?.phoneNumberId });
      } else if (second.strategy === 'email_code') {
        await signIn.prepareSecondFactor({ strategy: 'email_code', emailAddressId: factor?.emailAddressId });
      } else {
        return false;
      }
      return true;
    } catch (err) {
      showError(err, 'Could not send a new code.');
      return false;
    }
  };

  const subtitle =
    step === 'email'
      ? 'Use the email your manager added. We will email you a sign-in code.'
      : step === 'second'
        ? 'One more step: this account has two-step verification.'
        : undefined;

  return (
    <AuthCard
      title={step === 'code' ? 'Check your email' : 'Sign in to practise'}
      subtitle={subtitle}
      footer={
        step === 'email' ? (
          <>
            Got an invite?{' '}
            <Link href={signUpHref()} className="text-[var(--text)] underline underline-offset-2">
              Create an account
            </Link>
          </>
        ) : undefined
      }
    >
      {step === 'email' ? (
        <>
          <GoogleButton onClick={() => void google()} disabled={!isLoaded || busy} label="Continue with Google" />
          <Divider />
          <form onSubmit={submitEmail} noValidate>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              invalid={Boolean(error)}
              errorId={errorId}
            />
            <FieldError id={errorId}>{error}</FieldError>
            <Button type="submit" variant="primary" disabled={!isLoaded || busy} className="mt-3 w-full">
              {busy ? 'Sending code…' : 'Email me a code'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                const value = email.trim();
                if (!value) return setError(AUTH_MESSAGES.emailRequired);
                if (!EMAIL_RE.test(value)) return setError(AUTH_MESSAGES.emailInvalid);
                setError(null);
                setStep('password');
              }}
              className="mt-2 w-full"
            >
              Use a password instead
            </Button>
          </form>
        </>
      ) : null}

      {step === 'code' ? (
        <form onSubmit={submitCode} noValidate>
          <IdentityLine email={email} onChange={reset}>
            We sent a 6-digit code to <span className="font-medium text-[var(--text)]">{email}</span>.
          </IdentityLine>
          <Label htmlFor="code">Sign-in code</Label>
          <CodeInput id="code" value={code} onChange={setCode} invalid={Boolean(error)} errorId={errorId} />
          <FieldError id={errorId}>{error}</FieldError>
          <Button type="submit" variant="primary" disabled={busy} className="mt-3 w-full">
            {busy ? 'Checking…' : 'Sign in'}
          </Button>
          <ResendCode cooldown={cooldown} onResend={resendFirst} disabled={busy} />
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setError(null);
              setStep('password');
            }}
            className="mt-2 w-full"
          >
            Use a password instead
          </Button>
        </form>
      ) : null}

      {step === 'password' ? (
        <form onSubmit={submitPassword} noValidate>
          <IdentityLine email={email} onChange={reset} />
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            invalid={Boolean(error)}
            errorId={errorId}
          />
          <FieldError id={errorId}>{error}</FieldError>
          <Button type="submit" variant="primary" disabled={busy} className="mt-3 w-full">
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void emailMeACode()} disabled={busy} className="mt-2 w-full">
            Email me a code instead
          </Button>
        </form>
      ) : null}

      {step === 'second' && second ? (
        <form onSubmit={submitSecond} noValidate>
          <IdentityLine email={email} onChange={reset}>
            {second.strategy === 'totp'
              ? 'Enter the code from your authenticator app.'
              : second.strategy === 'backup_code'
                ? 'Enter one of your backup codes.'
                : `We sent a code to ${second.hint ?? (second.strategy === 'phone_code' ? 'your phone' : 'your email')}.`}
          </IdentityLine>
          <Label htmlFor="second-code">{SECOND_LABEL[second.strategy]}</Label>
          {second.strategy === 'backup_code' ? (
            <Input
              id="second-code"
              autoComplete="off"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              invalid={Boolean(error)}
              errorId={errorId}
            />
          ) : (
            <CodeInput id="second-code" value={code} onChange={setCode} invalid={Boolean(error)} errorId={errorId} />
          )}
          <FieldError id={errorId}>{error}</FieldError>
          <Button type="submit" variant="primary" disabled={busy} className="mt-3 w-full">
            {busy ? 'Checking…' : 'Verify and sign in'}
          </Button>
          {second.strategy === 'phone_code' || second.strategy === 'email_code' ? (
            <ResendCode cooldown={cooldown} onResend={resendSecond} disabled={busy} />
          ) : null}
          {second.options
            .filter((s) => s !== second.strategy)
            .map((s) => (
              <Button
                key={s}
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    try {
                      await chooseSecond(s, second.options);
                    } catch (err) {
                      showError(err, AUTH_MESSAGES.generic);
                    }
                  })
                }
                className="mt-2 w-full"
              >
                Use {SECOND_LABEL[s].toLowerCase()} instead
              </Button>
            ))}
        </form>
      ) : null}

      <div id="clerk-captcha" />
    </AuthCard>
  );
}
