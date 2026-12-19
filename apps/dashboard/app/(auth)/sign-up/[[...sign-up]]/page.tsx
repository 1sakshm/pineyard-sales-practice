'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SignUp as ClerkSignUp } from '@clerk/nextjs';
import { useSignIn, useSignUp } from '@clerk/nextjs/legacy';
import { AuthBackdrop } from '@/components/auth/auth-backdrop';
import { Divider, GoogleButton, clerkMessage } from '@/components/auth/auth-card';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { safeInternalPath } from '@/lib/safe-path';

type Step = 'ticket' | 'form' | 'verify' | 'details';

/** The parts of a Clerk SignUp / SignIn resource this page reads. */
interface Attempt {
  status: string | null;
  createdSessionId: string | null;
  missingFields?: string[];
  emailAddress?: string | null;
}

/** Fields this page knows how to ask for after the email is verified. */
const ASKABLE = new Set(['password', 'first_name', 'last_name']);

const INVITE_INVALID = 'This invitation link has expired or was already used. Ask for a new one, or create an account below.';
const GENERIC = 'Something went wrong. Try again.';

function clerkCode(err: unknown): string | null {
  return (err as { errors?: { code?: string }[] })?.errors?.[0]?.code ?? null;
}

export default function SignUpPage() {
  return (
    <Suspense fallback={null}>
      <SignUpRoute />
    </Suspense>
  );
}

/**
 * Clerk Protect ("Challenge suspicious sign-ups") can stop a sign-up for a
 * challenge that only Clerk's own <SignUp /> can run: the legacy hooks this
 * page's form uses cannot. Clerk then routes the sign-up here under a sub-path
 * (/sign-up/protect-check), or leaves `protect_check` in its missing fields.
 * Either way Clerk's component takes over to finish it; /sign-up keeps the form.
 */
function SignUpRoute() {
  const pathname = usePathname();
  const { signUp } = useSignUp();
  const clerkStep = pathname.startsWith('/sign-up/') || (signUp?.missingFields ?? []).includes('protect_check');
  if (!clerkStep) return <SignUp />;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <ClerkSignUp routing="path" path="/sign-up" signInUrl="/sign-in" />
    </main>
  );
}

function SignUp() {
  const { isLoaded, signUp, setActive } = useSignUp();
  const signInHook = useSignIn();
  const router = useRouter();
  const params = useSearchParams();
  // B3: a sales lead's invitation lands here carrying a Clerk ticket.
  const ticket = params.get('__clerk_ticket');
  const ticketStatus = params.get('__clerk_status');
  // Only ever a path on this site: the query string is anybody's to write.
  const redirectUrl = safeInternalPath(params.get('redirect_url'));

  const [step, setStep] = useState<Step>(ticket ? 'ticket' : 'form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ticketTried = useRef(false);

  const signInHref = redirectUrl !== '/' ? `/sign-in?${new URLSearchParams({ redirect_url: redirectUrl })}` : '/sign-in';

  const done = async (sessionId: string | null) => {
    if (!isLoaded) return;
    await setActive({ session: sessionId });
    router.push(redirectUrl);
  };

  /** A sign-up that is verified but still wants something (a password, a name). */
  const afterVerified = async (attempt: Attempt) => {
    if (attempt.status === 'complete') return done(attempt.createdSessionId);
    if (attempt.status === 'missing_requirements') {
      const fields = attempt.missingFields ?? [];
      if (fields.length > 0 && fields.every((f) => ASKABLE.has(f))) {
        if (attempt.emailAddress) setEmail(attempt.emailAddress);
        setMissing(fields);
        setStep('details');
        return;
      }
    }
    setError(GENERIC);
    setStep('form');
  };

  /** An invitation for somebody who already has an account signs them in instead. */
  const signInWithTicket = async (value: string) => {
    if (!signInHook.isLoaded) throw new Error('sign-in not loaded');
    const attempt = (await signInHook.signIn.create({ strategy: 'ticket', ticket: value })) as unknown as Attempt;
    if (attempt.status === 'complete') {
      await signInHook.setActive({ session: attempt.createdSessionId });
      router.push(redirectUrl);
      return;
    }
    // Two-step verification and the like are the sign-in page's job.
    router.replace(signInHref);
  };

  // Redeem the invitation ticket: it proves the email, so there is no code step.
  useEffect(() => {
    if (!ticket || !isLoaded || !signInHook.isLoaded || ticketTried.current) return;
    ticketTried.current = true;
    if (ticketStatus === 'complete') {
      router.replace(signInHref);
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        if (ticketStatus === 'sign_in') {
          await signInWithTicket(ticket);
          return;
        }
        const attempt = (await signUp.create({ strategy: 'ticket', ticket })) as unknown as Attempt;
        await afterVerified(attempt);
      } catch (err) {
        const code = clerkCode(err);
        if (code === 'form_identifier_exists' || code === 'identification_exists') {
          try {
            await signInWithTicket(ticket);
            return;
          } catch (inner) {
            setError(clerkMessage(inner, INVITE_INVALID));
            setStep('form');
            return;
          }
        }
        setError(clerkMessage(err, INVITE_INVALID));
        setStep('form');
      } finally {
        setBusy(false);
      }
    })();
    // Runs once per ticket, as soon as Clerk is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, ticketStatus, isLoaded, signInHook.isLoaded]);

  const google = async () => {
    if (!isLoaded) return;
    setError(null);
    try {
      await signUp.authenticateWithRedirect({
        strategy: 'oauth_google',
        redirectUrl: '/sso-callback',
        redirectUrlComplete: redirectUrl,
      });
    } catch (err) {
      setError(clerkMessage(err));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      await signUp.create({ emailAddress: email, password });
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      setStep('verify');
    } catch (err) {
      setError(clerkMessage(err, 'Could not create that account.'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signUp.attemptEmailAddressVerification({ code });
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

  const submitDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoaded) return;
    if (missing.includes('password') && password.length < 8) return setError('Use at least 8 characters.');
    if (missing.includes('first_name') && !firstName.trim()) return setError('Enter your first name.');
    if (missing.includes('last_name') && !lastName.trim()) return setError('Enter your last name.');
    setBusy(true);
    setError(null);
    try {
      const attempt = (await signUp.update({
        ...(missing.includes('password') ? { password } : {}),
        ...(missing.includes('first_name') ? { firstName: firstName.trim() } : {}),
        ...(missing.includes('last_name') ? { lastName: lastName.trim() } : {}),
      })) as unknown as Attempt;
      if (attempt.status === 'complete') await done(attempt.createdSessionId);
      else setError(GENERIC);
    } catch (err) {
      setError(clerkMessage(err, GENERIC));
    } finally {
      setBusy(false);
    }
  };

  const title =
    step === 'ticket'
      ? 'Accepting your invitation…'
      : step === 'verify'
        ? 'Check your email'
        : step === 'details'
          ? 'Finish setting up'
          : 'Create your Pineyard account';

  return (
    <AuthBackdrop
      title={title}
      subtitle={step === 'form' ? 'You can invite your team once you are in.' : undefined}
      footer={
        step === 'form' ? (
          <>
            Already have an account?{' '}
            <Link href={signInHref} className="text-[var(--text)] underline underline-offset-2">
              Sign in
            </Link>
          </>
        ) : undefined
      }
    >
      {step === 'ticket' ? (
        // A failed redemption moves to the form step, which shows the error.
        <p role="status" className="text-center text-[13.5px] text-[var(--text-muted)]">
          One moment while we set up your account.
        </p>
      ) : null}

      {step === 'form' ? (
        <>
          <GoogleButton onClick={google} disabled={!isLoaded} label="Sign up with Google" />
          <Divider />
          <form onSubmit={submit} noValidate>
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
            <div className="mt-3">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
            </div>
            <FieldError>{error}</FieldError>
            <Button type="submit" variant="primary" loading={busy} className="mt-3 w-full">
              Create account
            </Button>
          </form>
        </>
      ) : null}

      {step === 'verify' ? (
        <form onSubmit={verify} noValidate>
          <p className="mb-4 text-[13px] text-[var(--text-muted)]">Enter the 6-digit code we sent to {email}.</p>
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
            Verify email
          </Button>
        </form>
      ) : null}

      {step === 'details' ? (
        <form onSubmit={submitDetails} noValidate>
          {email ? (
            <p className="mb-4 text-[13px] text-[var(--text-muted)]">
              Signing up as <span className="font-medium text-[var(--text)]">{email}</span>.
            </p>
          ) : null}
          {missing.includes('first_name') ? (
            <div className="mb-3">
              <Label htmlFor="first-name">First name</Label>
              <Input id="first-name" autoComplete="given-name" autoFocus value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            </div>
          ) : null}
          {missing.includes('last_name') ? (
            <div className="mb-3">
              <Label htmlFor="last-name">Last name</Label>
              <Input id="last-name" autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
            </div>
          ) : null}
          {missing.includes('password') ? (
            <div>
              <Label htmlFor="new-password">Choose a password</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                autoFocus={!missing.includes('first_name')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
            </div>
          ) : null}
          <FieldError>{error}</FieldError>
          <Button type="submit" variant="primary" loading={busy} className="mt-3 w-full">
            Continue
          </Button>
        </form>
      ) : null}

      <div id="clerk-captcha" />
    </AuthBackdrop>
  );
}
