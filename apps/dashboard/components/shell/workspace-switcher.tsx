'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useClerk } from '@clerk/nextjs';
import { Check, ChevronDown, ChevronRight, Globe, LogOut, Plus, Settings, UserPlus } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { SuperAdminPicker } from '@/components/shell/super-admin-picker';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import type { Workspace } from '@/lib/types';

type Menu = 'closed' | 'main' | 'switch' | 'all';

export function WorkspaceSwitcher() {
  const { me, workspaces, activeWorkspace, switching, switchWorkspace } = useWorkspace();
  const { signOut } = useClerk();
  const router = useRouter();

  const [menu, setMenu] = useState<Menu>('closed');
  /** The row the reader clicked, until that switch has settled. */
  const [pending, setPending] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  /**
   * Owned workspaces first, then the ones this account was invited into.
   *
   * This is the single source of display order: the list below and the digit
   * shortcuts both index into it. Grouping only the rendered output would make
   * the number beside a row address a different workspace than pressing that
   * number does.
   */
  const ordered = useMemo(() => {
    const owned = workspaces.filter((w) => w.isOwner);
    const shared = workspaces.filter((w) => !w.isOwner);
    return { owned, shared, all: [...owned, ...shared] };
  }, [workspaces]);

  // A heading earns its space only when there is something to tell apart.
  const grouped = ordered.owned.length > 0 && ordered.shared.length > 0;

  const close = useCallback(() => setMenu('closed'), []);

  /**
   * A pick is not finished when the click is.
   *
   * An own workspace switches within the render, so this closes on the first
   * pass and the menu behaves as it always did. A foreign one is a request
   * with a 20 second ceiling behind it: closing on the click said it was done,
   * and the operator went back to reading a page that then swapped underneath
   * them. So the menu stays open, under the eye that is waiting, and closes
   * only once the switch has landed. A switch that answers without landing
   * here failed, or was overtaken — the menu stays open for that too, because
   * that is where the toast saying so will be read.
   */
  useEffect(() => {
    if (!pending) return;
    if (activeWorkspace?.id === pending) {
      setPending(null);
      close();
      return;
    }
    if (switching !== pending) setPending(null);
  }, [pending, activeWorkspace, switching, close]);

  // Click-away dismisses. Escape belongs to the panel below, along with the
  // rest of what an open surface owes a keyboard reader.
  useEffect(() => {
    if (menu === 'closed') return;

    const onClick = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };

    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menu, close]);

  // Digits 1–9 pick a workspace while the switch submenu is open.
  useEffect(() => {
    if (menu !== 'switch') return;

    const onKey = (e: KeyboardEvent) => {
      // Cmd/Ctrl/Alt+digit belongs to the browser — it is how people reach
      // their other tabs. Claiming it (and calling preventDefault on it)
      // meant changing your mind about switching workspace, pressing Cmd+2 to
      // go back to a tab, and silently landing in a different workspace with
      // everything on screen now scoped to it. The sibling handler below
      // already guards this; this one did not.
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const index = Number(e.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < Math.min(ordered.all.length, 9)) {
        e.preventDefault();
        switchWorkspace(ordered.all[index].id);
        close();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menu, ordered, switchWorkspace, close]);

  // Global "O then W" opens the switch submenu, Linear-style.
  useEffect(() => {
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable
      );
    };

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();

      if (armed && key === 'w') {
        e.preventDefault();
        armed = false;
        setMenu('switch');
        return;
      }

      armed = key === 'o';
      if (timer) clearTimeout(timer);
      if (armed) timer = setTimeout(() => { armed = false; }, 1200);
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!activeWorkspace) return null;

  const isAdmin = activeWorkspace.role === 'ADMIN';

  const go = (path: string) => {
    close();
    router.push(path);
  };

  const pick = (id: string) => {
    switchWorkspace(id);
    setPending(id);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setMenu((m) => (m === 'closed' ? 'main' : 'closed'))}
        aria-haspopup={menu === 'all' ? 'dialog' : 'menu'}
        aria-expanded={menu !== 'closed'}
        className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
      >
        <AvatarBadge name={activeWorkspace.name} color={activeWorkspace.color} size={22} />
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
          {activeWorkspace.name}
        </span>
        <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
      </button>

      {menu !== 'closed' ? (
        <SwitcherPanel dialog={menu === 'all'} onDismiss={close}>
          {menu === 'all' ? (
            <SuperAdminPicker onPick={pick} onClose={close} pendingId={pending} />
          ) : menu === 'main' ? (
            <>
              <MenuItem icon={<Settings size={14} />} onClick={() => go('/settings/members')}>
                Settings
              </MenuItem>
              {isAdmin ? (
                <MenuItem icon={<UserPlus size={14} />} onClick={() => go('/settings/members')}>
                  Invite and manage members
                </MenuItem>
              ) : null}
              <MenuItem
                icon={<ChevronRight size={14} />}
                onClick={() => setMenu('switch')}
                trailing={<ChevronRight size={13} className="text-[var(--text-faint)]" />}
              >
                Switch workspace
              </MenuItem>
              <Separator />
              <MenuItem icon={<LogOut size={14} />} onClick={() => void signOut({ redirectUrl: '/sign-in' })}>
                Log out
              </MenuItem>
            </>
          ) : (
            <>
              <p className="truncate px-3 py-1.5 text-[11.5px] text-[var(--text-faint)]">
                {me?.account.email}
              </p>
              {grouped ? (
                <>
                  <WorkspaceGroup
                    label="Your workspaces"
                    workspaces={ordered.owned}
                    offset={0}
                    activeId={activeWorkspace.id}
                    onPick={pick}
                  />
                  <WorkspaceGroup
                    label="Shared with you"
                    workspaces={ordered.shared}
                    offset={ordered.owned.length}
                    activeId={activeWorkspace.id}
                    onPick={pick}
                  />
                </>
              ) : (
                ordered.all.map((workspace, index) => (
                  <WorkspaceRow
                    key={workspace.id}
                    workspace={workspace}
                    index={index}
                    active={workspace.id === activeWorkspace.id}
                    onPick={pick}
                  />
                ))
              )}
              <Separator />
              <MenuItem icon={<Plus size={14} />} onClick={() => go('/onboarding')}>
                Create or join a workspace…
              </MenuItem>
              {me?.account.isSuperAdmin ? (
                <MenuItem icon={<Globe size={14} />} onClick={() => setMenu('all')}>
                  All accounts…
                </MenuItem>
              ) : null}
            </>
          )}
        </SwitcherPanel>
      ) : null}
    </div>
  );
}

/**
 * The open dropdown, as its own component so that `useModalFocus` mounts and
 * unmounts with it.
 *
 * The hook captures whatever had focus when the panel opened and hands it back
 * when it closes; called from the switcher's own body it would capture that on
 * page load instead, and give it back only when the sidebar unmounts. Escape
 * dropped a keyboard reader onto `<body>` with their place lost, and Tab from
 * the last row walked into the page behind, which is still rendered and still
 * clickable with nothing to say they had left.
 *
 * The panel takes focus itself on open, which is why it needs `tabIndex`; the
 * picker's search box then claims it as the picker mounts.
 *
 * The picker holds a search box, which a menu may not: a menu promises
 * arrow-key navigation over menuitem children only — hence the two roles.
 */
function SwitcherPanel({
  dialog,
  onDismiss,
  children,
}: {
  dialog: boolean;
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(panel, onDismiss);

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role={dialog ? 'dialog' : 'menu'}
      aria-label={dialog ? 'All accounts' : undefined}
      style={{ boxShadow: 'var(--shadow-menu)' }}
      className={`absolute left-0 top-full z-30 mt-1 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] py-1 outline-none ${
        dialog ? 'w-auto' : 'w-[248px]'
      }`}
    >
      {children}
    </div>
  );
}

/**
 * One labelled run of workspaces.
 *
 * `offset` is where this group starts in the full display order, so the digit
 * beside a row keeps matching the key that selects it across both groups.
 */
function WorkspaceGroup({
  label,
  workspaces,
  offset,
  activeId,
  onPick,
}: {
  label: string;
  workspaces: Workspace[];
  offset: number;
  activeId: string;
  onPick: (id: string) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <p
        aria-hidden="true"
        className="px-3 pb-0.5 pt-1.5 text-[10.5px] font-medium uppercase tracking-[0.04em] text-[var(--text-faint)]"
      >
        {label}
      </p>
      {workspaces.map((workspace, index) => (
        <WorkspaceRow
          key={workspace.id}
          workspace={workspace}
          index={offset + index}
          active={workspace.id === activeId}
          onPick={onPick}
        />
      ))}
    </div>
  );
}

function WorkspaceRow({
  workspace,
  index,
  active,
  onPick,
}: {
  workspace: Workspace;
  index: number;
  active: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => onPick(workspace.id)}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13.5px] transition-colors hover:bg-[var(--surface-hover)]"
    >
      <AvatarBadge name={workspace.name} color={workspace.color} size={18} />
      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
      {active ? <Check size={14} className="shrink-0 text-[var(--text-muted)]" /> : null}
      {index < 9 ? (
        <span className="w-3 shrink-0 text-right text-[11.5px] text-[var(--text-faint)]">
          {index + 1}
        </span>
      ) : null}
    </button>
  );
}

function MenuItem({
  icon,
  children,
  onClick,
  trailing,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13.5px] transition-colors hover:bg-[var(--surface-hover)]"
    >
      <span className="text-[var(--text-faint)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </button>
  );
}

function Separator() {
  return <div className="my-1 h-px bg-[var(--border)]" />;
}
