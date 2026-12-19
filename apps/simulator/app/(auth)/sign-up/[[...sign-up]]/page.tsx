'use client';

import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SignUp as ClerkSignUp } from '@clerk/nextjs';
import { useSignIn, useSignUp } from '@clerk/nextjs/legacy';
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

type Step = 'ticket' | 'form' | 'verify' | 'details';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The parts of a Clerk SignUp / SignIn resource this page reads. */
interface Attempt {
  status: string | null;
  createdSessionId: string | null;
  missingFields?: string[];
  emailAddress?: string | null;
}

/** Fields this page knows how to ask for after the email is verified. */
const ASKABLE = new Set(['password', 'first_name', 'last_name']);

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
  const ticket = params.get('__clerk_ticket');
  const ticketStatus = params.get('__clerk_status');
  const redirectUrl = safeRedirectPath(params.get('redirect_url'));

  const [step, setStep] = useState<Step>(ticket ? 'ticket' : 'form');
  const [email, setEmail] = useState(() => params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const ticketTried = useRef(false);
  const cooldown = useCooldown();
  const errorId = useId();

  const signInHref = () => {
    const q = new URLSearchParams();
    if (email.trim()) q.set('email', email.trim());
    if (redirectUrl !== '/') q.set('redirect_url', redirectUrl);
    const s = q.toString();
    return `/sign-in${s ? `?${s}` : ''}`;
  };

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
    setError(AUTH_MESSAGES.generic);
    setStep('form');
  };

  const showError = (err: unknown, fallback: string) => {
    if (clerkErrorCode(err) === 'form_identifier_exists') {
      setError(
        <>
          {AUTH_MESSAGES.accountExists}{' '}
          <Link href={signInHref()} className="font-medium underline underline-offset-2">
            Sign in
          </Link>
        </>,
      );
      return;
    }
    setError(clerkMessage(err, fallback));
  };

  /** An invite for somebody who already has an account signs them in instead. */
  const signInWithTicket = async (value: string) => {
    if (!signInHook.isLoaded) throw new Error('sign-in not loaded');
    const attempt = (await signInHook.signIn.create({ strategy: 'ticket', ticket: value })) as unknown as Attempt;
    if (attempt.status === 'complete') {
      await signInHook.setActive({ session: attempt.createdSessionId });
      router.push(redirectUrl);
      return;
    }
    // Two-step verification and the like are the sign-in page's job.
    router.replace(signInHref());
  };

  // B3: redeem the invite ticket. The ticket proves the email, so no code step.
  useEffect(() => {
    if (!ticket || !isLoaded || !signInHook.isLoaded || ticketTried.current) return;
    ticketTried.current = true;
    if (ticketStatus === 'complete') {
      router.replace(signInHref());
      return;
    }
    void run(async () => {
      try {
        if (ticketStatus === 'sign_in') {
          await signInWithTicket(ticket);
          return;
        }
        const attempt = (await signUp.create({ strategy: 'ticket', ticket })) as unknown as Attempt;
        await afterVerified(attempt);
      } catch (err) {
        const code = clerkErrorCode(err);
        if (code === 'form_identifier_exists' || code === 'identification_exists') {
          try {
            await signInWithTicket(ticket);
            return;
          } catch (inner) {
            setError(clerkMessage(inner, AUTH_MESSAGES.inviteInvalid));
            setStep('form');
            return;
          }
        }
        setError(clerkMessage(err, AUTH_MESSAGES.inviteInvalid));
        setStep('form');
      }
    });
    // Runs once per ticket, as soon as Clerk is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, ticketStatus, isLoaded, signInHook.isLoaded]);

  const google = () =>
    run(async () => {
      try {
        await signUp!.authenticateWithRedirect({
          strategy: 'oauth_google',
          redirectUrl: '/sso-callback',
          redirectUrlComplete: redirectUrl,
        });
      } catch (err) {
        showError(err, AUTH_MESSAGES.generic);
      }
    });

  /** Email first, verified by a code: the password (if the instance wants one) comes after. */
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!value) return setError(AUTH_MESSAGES.emailRequired);
    if (!EMAIL_RE.test(value)) return setError(AUTH_MESSAGES.emailInvalid);
    void run(async () => {
      try {
        await signUp!.create({ emailAddress: value });
        await signUp!.prepareEmailAddressVerification({ strategy: 'email_code' });
        setCode('');
        setStep('verify');
        cooldown.start();
      } catch (err) {
        showError(err, 'Could not create that account.');
      }
    });
  };

  const verify = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < 6) return setError(AUTH_MESSAGES.codeRequired);
    void run(async () => {
      try {
        const attempt = (await signUp!.attemptEmailAddressVerification({ code })) as unknown as Attempt;
        await afterVerified(attempt);
      } catch (err) {
        showError(err, AUTH_MESSAGES.codeWrong);
      }
    });
  };

  const resend = async (): Promise<boolean> => {
    if (!isLoaded || busyRef.current) return false;
    setError(null);
    try {
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      return true;
    } catch (err) {
      showError(err, 'Could not send a new code.');
      return false;
    }
  };

  const submitDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (missing.includes('password') && password.length < 8) return setError(AUTH_MESSAGES.passwordShort);
    if (missing.includes('first_name') && !firstName.trim()) return setError('Enter your first name.');
    if (missing.includes('last_name') && !lastName.trim()) return setError('Enter your last name.');
    void run(async () => {
      try {
        const attempt = (await signUp!.update({
          ...(missing.includes('password') ? { password } : {}),
          ...(missing.includes('first_name') ? { firstName: firstName.trim() } : {}),
          ...(missing.includes('last_name') ? { lastName: lastName.trim() } : {}),
        })) as unknown as Attempt;
        if (attempt.status === 'complete') return done(attempt.createdSessionId);
        setError(AUTH_MESSAGES.generic);
      } catch (err) {
        showError(err, AUTH_MESSAGES.generic);
      }
    });
  };

  const title =
    step === 'ticket'
      ? 'Accepting your invite…'
      : step === 'verify'
        ? 'Check your email'
        : step === 'details'
          ? 'Finish setting up'
          : 'Create your practice account';

  return (
    <AuthCard
      title={title}
      subtitle={step === 'form' ? 'Use the email your manager added. We will email you a code to confirm it.' : undefined}
      footer={
        step === 'form' ? (
          <>
            Already have an account?{' '}
            <Link href={signInHref()} className="text-[var(--text)] underline underline-offset-2">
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
          <GoogleButton onClick={() => void google()} disabled={!isLoaded || busy} label="Sign up with Google" />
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
              invalid={Boolean(error)}
              errorId={errorId}
            />
            <FieldError id={errorId}>{error}</FieldError>
            <Button type="submit" variant="primary" disabled={!isLoaded || busy} className="mt-3 w-full">
              {busy ? 'Sending code…' : 'Email me a code'}
            </Button>
          </form>
        </>
      ) : null}

      {step === 'verify' ? (
        <form onSubmit={verify} noValidate>
          <IdentityLine
            email={email}
            onChange={() => {
              setStep('form');
              setCode('');
              setError(null);
            }}
          >
            Enter the 6-digit code we sent to <span className="font-medium text-[var(--text)]">{email}</span>.
          </IdentityLine>
          <Label htmlFor="code">Verification code</Label>
          <CodeInput id="code" value={code} onChange={setCode} invalid={Boolean(error)} errorId={errorId} />
          <FieldError id={errorId}>{error}</FieldError>
          <Button type="submit" variant="primary" disabled={busy} className="mt-3 w-full">
            {busy ? 'Checking…' : 'Verify email'}
          </Button>
          <ResendCode cooldown={cooldown} onResend={resend} disabled={busy} />
        </form>
      ) : null}

      {step === 'details' ? (
        <form onSubmit={submitDetails} noValidate>
          {email ? <IdentityLine email={email} /> : null}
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
              <Label htmlFor="password">Choose a password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                autoFocus={!missing.includes('first_name')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                invalid={Boolean(error)}
                errorId={errorId}
              />
            </div>
          ) : null}
          <FieldError id={errorId}>{error}</FieldError>
          <Button type="submit" variant="primary" disabled={busy} className="mt-3 w-full">
            {busy ? 'Saving…' : 'Continue'}
          </Button>
        </form>
      ) : null}

      <div id="clerk-captcha" />
    </AuthCard>
  );
}
