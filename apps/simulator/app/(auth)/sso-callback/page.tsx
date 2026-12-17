'use client';

import { AuthenticateWithRedirectCallback } from '@clerk/nextjs';

export default function SsoCallbackPage() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <p className="text-[13px] text-[var(--text-muted)]">Completing sign-in…</p>
      {/*
        A Google sign-in by somebody without an account becomes a sign-up
        transfer, so the callback needs both entry points spelled out —
        without them it stalls on this screen.
      */}
      <AuthenticateWithRedirectCallback
        signInUrl="/sign-in"
        signUpUrl="/sign-up"
        signInFallbackRedirectUrl="/"
        signUpFallbackRedirectUrl="/"
        continueSignUpUrl="/sign-up"
      />
    </main>
  );
}
