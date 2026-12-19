'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useSignIn } from '@clerk/nextjs/legacy';
import { AuthBackdrop } from '@/components/auth/auth-backdrop';
import { Divider, GoogleButton, clerkMessage } from '@/components/auth/auth-card';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { safeInternalPath } from '@/lib/safe-path';

type Step = 'email' | 'password' | 'code';

export default function SignInPage() {
  const { isLoaded, signIn, setActive } = useSignIn();
  const router = useRouter();
  // Only ever a path on this site: the query string is anybody's to write.
  const redirectUrl = safeInternalPath(useSearchParams().get('redirect_url'));

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const google = async () => {
    if (!isLoaded) return;
    setError(null);
    try {
      await signIn.authenticateWithRedirect({
        strategy: 'oauth_google',
        redirectUrl: '/sso-callback',
        redirectUrlComplete: redirectUrl,
      });
    } catch (err) {
      setError(clerkMessage(err));
    }
  };

  const submitEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return setError('Enter your email address.');
    setError(null);
    setStep('password');
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signIn.create({ identifier: email, password });
      if (attempt.status === 'complete') {
        await setActive({ session: attempt.createdSessionId });
        router.push(redirectUrl);
      } else {
        setError('Additional verification is required for this account.');
      }
    } catch (err) {
      setError(clerkMessage(err, 'That email and password did not match.'));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    if (!isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signIn.create({ identifier: email });
      const factor = attempt.supportedFirstFactors?.find((f) => f.strategy === 'email_code');
      if (!factor || !('emailAddressId' in factor)) {
        throw new Error('no email_code factor');
      }
      await attempt.prepareFirstFactor({
        strategy: 'email_code',
        emailAddressId: factor.emailAddressId,
      });
      setStep('code');
    } catch (err) {
      setError(clerkMessage(err, 'Could not send a code to that address.'));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signIn.attemptFirstFactor({ strategy: 'email_code', code });
      if (attempt.status === 'complete') {
        await setActive({ session: attempt.createdSessionId });
        router.push(redirectUrl);
      } else {
        setError('That code was not accepted.');
      }
    } catch (err) {
      setError(clerkMessage(err, 'That code was not accepted.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthBackdrop
      title="Sign in to Pineyard"
      subtitle="Manage your voice agents and workspaces."
      footer={
        <>
          New to Pineyard?{' '}
          <Link href="/sign-up" className="text-[var(--text)] underline underline-offset-2">
            Create an account
          </Link>
        </>
      }
    >
      {step === 'email' ? (
        <>
          <GoogleButton onClick={google} disabled={!isLoaded} label="Continue with Google" />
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
            />
            <FieldError>{error}</FieldError>
            <Button type="submit" variant="primary" className="mt-3 w-full">
              Continue
            </Button>
          </form>
        </>
      ) : null}

      {step === 'password' ? (
        <form onSubmit={submitPassword} noValidate>
          <p className="mb-4 text-[13px] text-[var(--text-muted)]">
            {email}{' '}
            <button
              type="button"
              onClick={() => { setStep('email'); setError(null); }}
              className="ml-1 underline underline-offset-2 hover:text-[var(--text)]"
            >
              change
            </button>
          </p>
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <FieldError>{error}</FieldError>
          <Button type="submit" variant="primary" loading={busy} className="mt-3 w-full">
            Sign in
          </Button>
          <Button type="button" variant="ghost" onClick={sendCode} className="mt-2 w-full">
            Email me a code instead
          </Button>
        </form>
      ) : null}

      {step === 'code' ? (
        <form onSubmit={submitCode} noValidate>
          <p className="mb-4 text-[13px] text-[var(--text-muted)]">
            We sent a 6-digit code to {email}.
          </p>
          <Label htmlFor="code">Verification code</Label>
          <Input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className="tracking-[0.4em]"
            placeholder="000000"
          />
          <FieldError>{error}</FieldError>
          <Button type="submit" variant="primary" loading={busy} className="mt-3 w-full">
            Verify and sign in
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => { setStep('password'); setError(null); }}
            className="mt-2 w-full"
          >
            Use password instead
          </Button>
        </form>
      ) : null}

      <div id="clerk-captcha" />
    </AuthBackdrop>
  );
}
