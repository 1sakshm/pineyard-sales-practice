'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useClerk } from '@clerk/nextjs';
import { MessageCircle } from 'lucide-react';
import { Button, buttonClass } from '@/components/ui/primitives';
import { useWorkspace } from '@/components/workspace-provider';
import { PendingInvitesNotice } from './pending-invites';
import { supportWhatsAppUrl } from './support';

/**
 * A sales rep who opens the dashboard: they practise in a separate app
 * (pineyard-agent-simulator) and never see scores here. No workspace is created
 * for them, and they are never sent to onboarding.
 *
 * It says which account this is and offers Sign out — a rep who signed in
 * here with the wrong Google account had no way to leave but clearing
 * cookies — plus support, and any pending workspace invitation (S27).
 */
export function PracticeOnly({ appUrl }: { appUrl: string | null }) {
  const { me } = useWorkspace();
  const { signOut } = useClerk();
  const [signingOut, setSigningOut] = useState(false);

  const doSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut({ redirectUrl: '/sign-in' });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PendingInvitesNotice />
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className="max-w-[420px] text-center">
          <h1 className="text-[17px] font-semibold">This account is for practice only</h1>
          <p className="mt-2 text-[13.5px] text-[var(--text-muted)]">
            Your manager added you to Sales Practice. Practice calls happen in the practice app, not in this
            dashboard.
          </p>
          {appUrl ? (
            <a href={appUrl} className={`${buttonClass('primary')} mt-5 inline-flex`}>
              Open the practice app
            </a>
          ) : (
            <p className="mt-4 text-[13px] text-[var(--text-muted)]">
              Ask your manager for the practice app&apos;s link.
            </p>
          )}
          <div className="mt-8 border-t border-[var(--border)] pt-4 text-[12.5px] text-[var(--text-muted)]">
            {me ? (
              <p>
                Signed in as <span className="font-medium text-[var(--text)]">{me.account.email}</span>
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Button variant="secondary" onClick={() => void doSignOut()} loading={signingOut}>
                Sign out
              </Button>
              <a
                href={supportWhatsAppUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2 text-[12.5px] hover:text-[var(--text)]"
              >
                <MessageCircle size={13} aria-hidden />
                For support, WhatsApp us
              </a>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * A sales lead with no workspace role sees Sales Practice only: the
 * voice-agent pages need a workspace they do not hold, so any other path is
 * sent to `/sales-practice`.
 */
export function LeadOnlyRedirect({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const inside = pathname === '/sales-practice' || pathname.startsWith('/sales-practice/');

  useEffect(() => {
    if (!inside) router.replace('/sales-practice');
  }, [inside, router]);

  if (!inside) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-[13px] text-[var(--text-muted)]">Opening Sales Practice…</p>
      </main>
    );
  }
  return <>{children}</>;
}
