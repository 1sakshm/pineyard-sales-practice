'use client';

import {
  Bell,
  Bot,
  ChevronDown,
  CreditCard,
  Hash,
  LayoutDashboard,
  Megaphone,
  PhoneCall,
  Users,
} from 'lucide-react';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { Button } from '@/components/ui/primitives';
import type { Workspace } from '@/lib/types';
import { LAB_ACCOUNT, LAB_HOME_EMPTY_FACTS, LAB_HOME_FACTS, LAB_WORKSPACE, type HomeFacts } from './fixtures';
import { LabDecisions, LabFrame, LabPage } from './auth';

/**
 * Surface lab: home (the overview page inside the dash shell). The shell's
 * Sidebar, WorkspaceSwitcher and NotificationBell all read the workspace
 * provider's private context and the API hook, so the shell is mirrored here
 * from app/(dash)/layout.tsx and components/shell/sidebar.tsx with fixture
 * data. AvatarBadge and the primitives are the real ones. No sky: this page
 * is operational (design decision 3).
 */

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/agents', label: 'Agents', icon: Bot },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/calls', label: 'Calls', icon: PhoneCall },
];

const SETTINGS_NAV = [
  { href: '/settings/members', label: 'Members', icon: Users },
  { href: '/settings/phone-numbers', label: 'Phone numbers', icon: Hash },
  { href: '/settings/billing', label: 'Billing', icon: CreditCard, adminOnly: true },
];

const NAV_ITEM = 'flex items-center gap-2.5 rounded-[var(--radius)] px-2 py-1.5 text-[13.5px] transition-colors';
const NAV_ACTIVE = 'bg-[var(--surface-hover)] text-[var(--text)]';
const NAV_IDLE = 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]';

function roleLabel(w: Workspace): string {
  return w.isOwner ? 'Owner' : w.role === 'ADMIN' ? 'Admin' : 'Member';
}

/** components/shell/sidebar.tsx with the switcher's closed trigger, pathname "/". */
function LabSidebar({ workspace }: { workspace: Workspace }) {
  const settingsNav = SETTINGS_NAV.filter((e) => !e.adminOnly || workspace.role === 'ADMIN');
  return (
    <aside className="flex w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]">
      <div className="p-2.5">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={false}
          className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
        >
          <AvatarBadge name={workspace.name} color={workspace.color} size={22} />
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{workspace.name}</span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
        </button>
      </div>

      <nav className="flex-1 px-2.5">
        <ul className="space-y-0.5">
          {NAV.map(({ href, label, icon: Icon }) => (
            <li key={href}>
              <a
                href={href}
                aria-current={href === '/' ? 'page' : undefined}
                onClick={(e) => e.preventDefault()}
                className={`${NAV_ITEM} ${href === '/' ? NAV_ACTIVE : NAV_IDLE}`}
              >
                <Icon size={15} className="shrink-0" />
                {label}
              </a>
            </li>
          ))}
        </ul>
        <div className="my-3 h-px bg-[var(--border)]" />
        <ul className="space-y-0.5">
          {settingsNav.map(({ href, label, icon: Icon }) => (
            <li key={href}>
              <a href={href} onClick={(e) => e.preventDefault()} className={`${NAV_ITEM} ${NAV_IDLE}`}>
                <Icon size={15} className="shrink-0" />
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="border-t border-[var(--border)] px-3.5 py-2.5">
        <p className="text-[11.5px] text-[var(--text-faint)]">{roleLabel(workspace)}</p>
      </div>
    </aside>
  );
}

/** app/(dash)/layout.tsx: sidebar, the slim chrome bar with the bell, the page. */
function LabShell({ workspace, children }: { workspace: Workspace; children: React.ReactNode }) {
  return (
    <div className="flex h-[560px] bg-[var(--bg)]">
      <LabSidebar workspace={workspace} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-end border-b border-[var(--border)] px-8">
          <button
            type="button"
            aria-label="Notifications"
            className="relative flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <Bell size={16} />
          </button>
        </div>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

/** app/(dash)/page.tsx header block, unchanged in both compositions. */
function OverviewHeader({ workspace }: { workspace: Workspace }) {
  return (
    <header className="mb-7 flex items-center gap-3">
      <AvatarBadge name={workspace.name} color={workspace.color} size={30} />
      <div>
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{workspace.name}</h1>
        <p className="text-[13px] text-[var(--text-muted)]">
          Signed in as {LAB_ACCOUNT.email} · {roleLabel(workspace)}
        </p>
      </div>
    </header>
  );
}

/** app/(dash)/page.tsx as it ships. */
function CurrentOverview({ workspace }: { workspace: Workspace }) {
  return (
    <div className="px-8 py-7">
      <OverviewHeader workspace={workspace} />
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <p className="text-[13.5px] font-medium">Workspace ready</p>
        <p className="mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          Agents, campaigns and call history land here as those surfaces are built. Use the
          switcher above to move between workspaces, or Members to invite your team.
        </p>
      </div>
    </div>
  );
}

const nf = new Intl.NumberFormat('en-US');

function Fact({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-5 py-3.5 first:pl-5">
      <span className="text-[20px] font-semibold leading-none tabular-nums tracking-[-0.01em] text-[var(--text)]">
        {nf.format(value)}
      </span>
      <span className="text-[12px] text-[var(--text-muted)]">{label}</span>
    </div>
  );
}

/**
 * Proposed: the "Workspace ready" card becomes a status strip — three facts in
 * one dense row on --surface, a hairline between them, and one next-step line
 * underneath. Existing primitives only; nothing animates and nothing fetches.
 */
function StatusStrip({ facts }: { facts: HomeFacts }) {
  const empty = facts.agents === 0;
  return (
    <div data-testid="status-strip" className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex divide-x divide-[var(--border)]">
        <Fact value={facts.agents} label="Agents" />
        <Fact value={facts.activeCampaigns} label="Active campaigns" />
        <Fact value={facts.callsThisWeek} label="Calls this week" />
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-2.5">
        <p className="text-[13px] text-[var(--text-muted)]">
          {empty ? (
            <>
              <span className="font-medium text-[var(--text)]">Next step:</span> create your first
              agent, then attach it to a campaign to start calling.
            </>
          ) : (
            <>
              <span className="font-medium text-[var(--text)]">Next step:</span> review this
              week&apos;s calls, or invite your team from Members.
            </>
          )}
        </p>
        <Button variant={empty ? 'primary' : 'secondary'} className="shrink-0">
          {empty ? 'Create an agent' : 'Open calls'}
        </Button>
      </div>
    </div>
  );
}

function ProposedOverview({ workspace, facts }: { workspace: Workspace; facts: HomeFacts }) {
  return (
    <div className="px-8 py-7">
      <OverviewHeader workspace={workspace} />
      <StatusStrip facts={facts} />
    </div>
  );
}

export function HomeSurface() {
  return (
    <LabPage
      title="Surface: home"
      note="The overview page inside the dash shell (sidebar, chrome bar, page). The shell and the workspace switcher are identical in both; only the page body changes. Every value is a fixture — the page is operational and shows static data, so no visualizer and no sky."
    >
      <LabFrame label="Current">
        <LabShell workspace={LAB_WORKSPACE}>
          <CurrentOverview workspace={LAB_WORKSPACE} />
        </LabShell>
      </LabFrame>

      <LabFrame label="Proposed">
        <LabShell workspace={LAB_WORKSPACE}>
          <ProposedOverview workspace={LAB_WORKSPACE} facts={LAB_HOME_FACTS} />
        </LabShell>
      </LabFrame>
      <LabDecisions
        components="Existing primitives only: the Button, AvatarBadge, the token block. No HeroUI, no ElevenLabs visualizer, no SkyHero — the page is operational and its numbers are static."
        changes="The “Workspace ready” card becomes a status strip: three facts (agents, active campaigns, calls this week) as one dense row on --surface, divided by --border hairlines, with a single next-step line and one action on a --bg footer. The three counts come from the existing agents, campaigns and calls list endpoints; nothing new is added."
        stays="The shell: sidebar, workspace switcher (untouched), notification bell, the h-11 chrome bar. The page header with AvatarBadge, workspace name and the signed-in line. Spacing (px-8 py-7, mb-7)."
      />

      <LabFrame label="Proposed · empty workspace">
        <LabShell workspace={LAB_WORKSPACE}>
          <ProposedOverview workspace={LAB_WORKSPACE} facts={LAB_HOME_EMPTY_FACTS} />
        </LabShell>
      </LabFrame>
      <LabDecisions
        components="The same strip with zero counts; the primary Button for the one action that matters."
        changes="With no agents the strip shows zeros rather than hiding, and the next-step line points at creating the first agent, with the action promoted to a primary button. SkyHero is deliberately not used here: the sky is reserved for auth and onboarding (decision 3)."
        stays="Everything else — the shell, the header, the strip's layout — so the empty state and the working state are the same surface at different numbers."
      />
    </LabPage>
  );
}
