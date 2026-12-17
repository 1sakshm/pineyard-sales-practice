'use client';

import Link from 'next/link';
import { Sidebar } from '@/components/shell/sidebar';
import { AccountMenu } from '@/components/shell/account-menu';
import { MobileNavButton } from '@/components/shell/mobile-nav';
import { PendingInvitesNotice } from '@/components/shell/pending-invites';
import { NotificationBell } from '@/components/shell/notification-bell';
import { VisitingBanner } from '@/components/shell/visiting-banner';
import { LeadOnlyRedirect, PracticeOnly } from '@/components/shell/practice-only';
import { useWorkspace } from '@/components/workspace-provider';
import { ToastRegion } from '@/components/ui/toast';
import { isPracticeOnly, leadWorkspaces, safePracticeAppUrl } from '@/lib/practice/access';

export default function DashLayout({ children }: { children: React.ReactNode }) {
  const { loading, error, activeWorkspace, me } = useWorkspace();

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-[13px] text-[var(--text-muted)]">Loading your workspaces…</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center px-5">
        <div className="max-w-[380px] text-center">
          <p className="text-[13.5px] font-medium">Could not load your account</p>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">{error}</p>
        </div>
      </main>
    );
  }

  // No workspace role. A sales lead still has Sales Practice, so they get the
  // shell with that alone; a sales agent gets the practice-only page. Anyone
  // else is being sent to /onboarding by the provider.
  const leadOnly = !activeWorkspace && leadWorkspaces(me).length > 0;
  if (!activeWorkspace && !leadOnly) {
    if (isPracticeOnly(me)) return <PracticeOnly appUrl={safePracticeAppUrl(me?.products?.practiceAppUrl)} />;
    return null;
  }

  const page = <main className="min-w-0 flex-1">{children}</main>;

  // A lead with no workspace role: no side rail at any width — it held a
  // single link — and a top bar that says who is signed in and offers the
  // way out, which the switcher (their only Sign out) never rendered for them.
  if (leadOnly) {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 sm:px-8">
          <Link href="/sales-practice" className="flex items-baseline gap-1.5 text-[14px] font-semibold">
            Pineyard <span className="font-normal text-[var(--text-muted)]">Sales Practice</span>
          </Link>
          <AccountMenu />
        </header>
        <PendingInvitesNotice />
        <LeadOnlyRedirect>{page}</LeadOnlyRedirect>
        <ToastRegion />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      {/* A slim chrome bar, not a page header: each page still draws its own
          title block, and this holds only what belongs to the whole app.
          Below md it also carries the button that opens the navigation. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <VisitingBanner />
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 md:justify-end md:px-8">
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <MobileNavButton />
            <span className="truncate text-[13.5px] font-medium">{activeWorkspace?.name ?? 'Pineyard'}</span>
          </div>
          {/* Notifications belong to a workspace. */}
          {activeWorkspace ? <NotificationBell /> : null}
        </div>
        {page}
      </div>
      {/* Once, for the whole app, and after the page so it paints above a
          page's own modal at the same z-index. */}
      <ToastRegion />
    </div>
  );
}
