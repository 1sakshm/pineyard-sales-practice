'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * The Evals section: one title block and five tabs, shared by every page
 * under `/evals`.
 *
 * The tabs are routes rather than `?tab=`, because one of them (Calls) has a
 * page under it, and a call's detail must keep the Calls tab marked while it
 * is open. Real links, so a tab opens in a new window and Back walks them.
 */
const TABS = [
  { href: '/evals', label: 'Overview' },
  { href: '/evals/calls', label: 'Calls' },
  { href: '/evals/scorecards', label: 'Scorecards' },
  { href: '/evals/test-callers', label: 'Test callers' },
  { href: '/evals/reports', label: 'Reports' },
] as const;

function activeTab(pathname: string): string {
  const match = [...TABS]
    .reverse()
    .find((tab) => tab.href !== '/evals' && (pathname === tab.href || pathname.startsWith(`${tab.href}/`)));
  return match?.href ?? '/evals';
}

export default function EvalsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/evals';
  const active = activeTab(pathname);

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-7">
      <header className="mb-4">
        <h1 className="text-[19px] font-semibold">Evals</h1>
        <p className="mt-1 max-w-[72ch] text-[13.5px] text-[var(--text-muted)]">
          Every call scored against your scorecard, with the proof behind each answer. Test agents
          before they go live, and send the results to your team on a schedule.
        </p>
      </header>

      <nav
        aria-label="Evals sections"
        className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-[var(--border)] px-4 sm:mx-0 sm:px-0"
      >
        {TABS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={active === href ? 'page' : undefined}
            className={`-mb-px h-9 shrink-0 border-b-2 px-3 text-[13px] leading-9 whitespace-nowrap transition-colors ${
              active === href
                ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {children}
    </div>
  );
}
