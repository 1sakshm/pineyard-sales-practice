'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

const LINKS = [
  { href: '/', label: 'Overview' },
  { href: '/accounts', label: 'Accounts' },
  // The two writes that reach across the whole tenancy graph. Indented under
  // Accounts because that is what they act on, and listed rather than buried on
  // the accounts page because staff who need them are looking for a verb.
  { href: '/accounts/onboard', label: 'Onboard customer', indent: true },
  { href: '/accounts/transfer', label: 'Transfer account', indent: true },
  // The audit of what super admins did inside workspaces they are not members
  // of. An accounts concern, so it sits with them — but not indented, since it
  // is not a page under `/accounts`.
  { href: '/super-admin-activity', label: 'Super admin activity' },
  { href: '/workspaces', label: 'Workspaces' },
  { href: '/agents', label: 'Agents' },
  { href: '/phone-numbers', label: 'Phone numbers' },
  { href: '/tiers', label: 'Tiers' },
  { href: '/concurrency', label: 'Concurrency' },
  { href: '/wallet', label: 'Platform wallet' },
  { href: '/resources', label: 'Resources' },
  { href: '/billing', label: 'Billing' },
] as const;

/**
 * The console's frame.
 *
 * The wordmark carries the reserved staff accent and the environment badge sits
 * directly under it, so the two facts a reader needs before touching anything —
 * which app this is, and which backend it is writing to — are the first things
 * in the tab order and the top-left of every page.
 *
 * `badge` is passed in rather than read here because the environment is read on
 * the server from `API_URL`, and this component is a client component: the
 * origin has no reason to be in the browser bundle.
 */
export function Sidebar({ badge }: { badge?: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // `/` matches only itself, or every row would light up at once. Everything
  // else matches its own path or anything below it, and the longest such match
  // wins — so `/accounts/onboard` marks Onboard customer and not Accounts,
  // while `/accounts/abc` still marks Accounts.
  const activeHref = LINKS.reduce<string | null>((best, link) => {
    const matches =
      link.href === '/'
        ? pathname === '/'
        : pathname === link.href || pathname.startsWith(`${link.href}/`);

    if (!matches) return best;
    return best === null || link.href.length > best.length ? link.href : best;
  }, null);

  async function signOut() {
    setSigningOut(true);
    setError(null);

    // Checked, because the cookie is what signs the reader out. If clearing it
    // failed and we navigated anyway, the middleware would see a session and
    // send them straight back to the console — a sign-out button that looks
    // like it worked and did not, on the app that reaches every balance.
    let res: Response;
    try {
      res = await fetch('/api/session', { method: 'DELETE' });
    } catch {
      setError('Could not reach this app’s server. You are still signed in.');
      setSigningOut(false);
      return;
    }

    if (!res.ok) {
      setError('Sign-out failed. You are still signed in.');
      setSigningOut(false);
      return;
    }

    router.push('/login');
    router.refresh();
  }

  return (
    // Below `md` the shell stacks: the nav becomes a band across the top whose
    // links scroll sideways inside it, so a 390 px screen never scrolls the
    // whole page sideways (B23). From `md` up it is the 204 px rail.
    <nav className="flex w-full shrink-0 flex-col border-b border-[var(--border)] bg-[var(--surface)] px-3 py-3 md:w-[204px] md:border-r md:border-b-0 md:py-4">
      <p className="flex items-center gap-1.5 px-2 text-[12px] font-semibold tracking-wide uppercase">
        <span aria-hidden className="h-3 w-[3px] rounded-full bg-[var(--staff)]" />
        <span className="text-[var(--staff)]">Pineyard staff</span>
      </p>

      {badge ? <div className="mt-2.5">{badge}</div> : null}

      <ul className="-mx-1 mt-3 flex gap-1 overflow-x-auto px-1 pb-1 md:mx-0 md:mt-4 md:block md:flex-1 md:space-y-0.5 md:overflow-visible md:px-0 md:pb-0">
        {LINKS.map((link) => {
          // The LONGEST matching href, not every matching one. `startsWith`
          // alone marked Accounts *and* Onboard customer on `/accounts/onboard`
          // — two rows claiming to be the page, on a console whose whole job is
          // telling the operator where they are.
          const active = link.href === activeHref;

          return (
            <li key={link.href} className="shrink-0">
              <Link
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={`block rounded-[var(--radius)] py-1.5 text-[13.5px] whitespace-nowrap transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] ${
                  'indent' in link && link.indent ? 'px-2 md:pr-2 md:pl-5' : 'px-2'
                } ${
                  active
                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent-soft)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                }`}
              >
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        className="mt-2 self-start rounded-[var(--radius)] px-2 py-1.5 text-left md:mt-4 md:self-auto text-[13px] text-[var(--text-muted)] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-55"
      >
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      {error ? (
        <p role="alert" className="px-2 pb-1 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </nav>
  );
}
