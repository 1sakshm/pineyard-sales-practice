'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  Bot,
  ClipboardCheck,
  CreditCard,
  GraduationCap,
  Hash,
  KeyRound,
  LayoutDashboard,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Plug,
  Settings,
  UserCheck,
  Users,
} from 'lucide-react';
import { WorkspaceSwitcher } from './workspace-switcher';
import { useWorkspace } from '@/components/workspace-provider';
import { canSeeSalesPractice } from '@/lib/practice/access';
import { supportWhatsAppUrl } from './support';

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/agents', label: 'Agents', icon: Bot },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/calls', label: 'Calls', icon: PhoneCall },
  // Every member, and directly after Calls because the two are read together:
  // Calls is every dial, Leads is each person once, at the best bucket any of
  // those dials reached. Nothing on the page is gated — it reads and exports,
  // and a MEMBER working a campaign is exactly who needs the list.
  { href: '/leads', label: 'Leads', icon: UserCheck },
  // Every member: scoring calls, testing agents and scheduling reports are
  // the team's QA work, not an admin's. A section with pages under it, so it
  // stays marked on all of them (`section`), where the entries above mark
  // their own page only.
  { href: '/evals', label: 'Evals', icon: ClipboardCheck, section: true },
  // Every member, deliberately not adminOnly: the three analytics reads are
  // member-readable and only the refresh is ADMIN, so a hidden link would make
  // a readable page unreachable — the rule Members and Phone numbers follow.
  //
  // This entry was removed once, on the argument that the rollup only repeated
  // what a campaign already shows. That argument held for a single campaign
  // and not for several: the campaign tab reads one campaign at a time, so
  // ranking this month's campaigns against each other meant opening them one
  // by one and holding the numbers in your head. That is the question this
  // page answers and the campaign tab structurally cannot.
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
];

/**
 * Settings sit below the separator.
 *
 * General, Members, Phone numbers and Integrations are visible to **every**
 * member: a MEMBER can read all four pages, and gating the link would make a
 * readable page unreachable rather than read-only. Do not add `adminOnly` to
 * any of them. General's readable half is the workspace name; only its rename
 * field and its danger zone are gated, and they are gated in the page, not
 * here. Integrations is the same shape: the list of what is connected is
 * member-readable — the agent tools tab sends readers here to find out why a
 * tool has no connection behind it — and only Connect and Disconnect are
 * ADMIN, refused by the page rather than by this link.
 *
 * Billing is different, and carries the flag. Both routes the page exists to
 * show — the balance and the transaction history — are ADMIN and answer a
 * MEMBER with 403, so it has no readable half worth showing. (It also reads
 * `/phone-numbers`, which a MEMBER *can* read; that does not give the page a
 * readable half, because everything it would be rendered beside is refused.)
 * A visible link would lead only to a dead end.
 *
 * API keys carries it for the same reason. Every route the page reads — the
 * key list, create and revoke — is ADMIN and answers a MEMBER with 403, so
 * there is nothing on it a MEMBER could read; the page says so to anybody who
 * types the URL. Hidden is UX; the backend is still the enforcement point.
 */
const SETTINGS_NAV = [
  { href: '/settings/general', label: 'General', icon: Settings },
  { href: '/settings/members', label: 'Members', icon: Users },
  { href: '/settings/phone-numbers', label: 'Phone numbers', icon: Hash },
  { href: '/settings/integrations', label: 'Integrations', icon: Plug },
  { href: '/settings/api-keys', label: 'API keys', icon: KeyRound, adminOnly: true },
  { href: '/settings/billing', label: 'Billing', icon: CreditCard, adminOnly: true },
];

/**
 * Products beside the voice platform itself, in their own group under a
 * heading so each reads as a second product rather than one more page.
 *
 * Sales Practice is for sales leads (`me.products.salesPractice`) and Pineyard
 * super admins — NOT workspace ADMIN/MEMBER as such. Its link goes to
 * `/sales-practice`, which picks the workspace. Hidden is UX; the backend
 * refuses everyone else.
 */
const PRODUCT_NAV = [{ href: '/sales-practice', label: 'Sales Practice', icon: GraduationCap }];

/**
 * The side rail. `rail` is the fixed column on md and up; `drawer` is the
 * same navigation inside the mobile drawer, full height, no fixed width.
 * Below md the rail is hidden: a fixed 240px column left about 150px for the
 * page at a phone's 390px.
 */
export function Sidebar({ variant = 'rail' }: { variant?: 'rail' | 'drawer' }) {
  const pathname = usePathname();
  const { activeWorkspace, me } = useWorkspace();

  // Voice-agent pages need a workspace role (or a super admin inside one); a
  // sales lead with none sees Sales Practice only.
  const showVoice = activeWorkspace !== null && activeWorkspace !== undefined;
  const showPractice = canSeeSalesPractice(me);

  // No workspace has resolved yet means no role to gate on. Assuming ADMIN
  // would flash a link the reader may not be entitled to follow.
  const settingsNav = SETTINGS_NAV.filter(
    (entry) => !entry.adminOnly || activeWorkspace?.role === 'ADMIN',
  );
  const productNav = showPractice ? PRODUCT_NAV : [];

  return (
    <aside
      className={
        variant === 'rail'
          ? 'hidden w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] md:flex'
          : 'flex h-full w-full flex-col bg-[var(--surface)]'
      }
    >
      <div className="p-2.5">
        {showVoice ? (
          <WorkspaceSwitcher />
        ) : (
          <p className="px-2 py-1.5 text-[13.5px] font-semibold">Pineyard Sales Practice</p>
        )}
      </div>

      <nav className="flex-1 px-2.5">
        {showVoice ? (
        <ul className="space-y-0.5">
          {NAV.map(({ href, label, icon: Icon, ...entry }) => {
            const active =
              pathname === href ||
              ('section' in entry && entry.section === true && !!pathname?.startsWith(`${href}/`));
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 rounded-[var(--radius)] px-2 py-1.5 text-[13.5px] transition-colors ${
                    active
                      ? 'bg-[var(--surface-hover)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon size={15} className="shrink-0" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        ) : null}

        {productNav.length > 0 ? (
          <>
            {showVoice ? (
              <>
                <div className="my-3 h-px bg-[var(--border)]" />
                <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]">
                  Products
                </p>
              </>
            ) : null}
            <ul className="space-y-0.5">
              {productNav.map(({ href, label, icon: Icon }) => {
                const active = pathname === href || !!pathname?.startsWith(`${href}/`);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-[var(--radius)] px-2 py-1.5 text-[13.5px] transition-colors ${
                        active
                          ? 'bg-[var(--surface-hover)] text-[var(--text)]'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Icon size={15} className="shrink-0" />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {showVoice ? (
        <>
        <div className="my-3 h-px bg-[var(--border)]" />

        <ul className="space-y-0.5">
          {settingsNav.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 rounded-[var(--radius)] px-2 py-1.5 text-[13.5px] transition-colors ${
                    active
                      ? 'bg-[var(--surface-hover)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon size={15} className="shrink-0" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        </>
        ) : null}
      </nav>

      {activeWorkspace ? (
        <div className="border-t border-[var(--border)] px-3.5 py-2.5">
          <p className="text-[11.5px] text-[var(--text-faint)]">
            {activeWorkspace.isOwner
              ? 'Owner'
              : activeWorkspace.role === 'ADMIN'
                ? 'Admin'
                : 'Member'}
          </p>
          <a
            href={supportWhatsAppUrl({ workspaceName: activeWorkspace.name })}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <MessageCircle size={12} className="shrink-0" />
            For support, WhatsApp us
          </a>
        </div>
      ) : null}
    </aside>
  );
}
