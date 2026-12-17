'use client';

import { ShieldAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/workspace-provider';

/**
 * Shown the whole time a super admin is inside a workspace they are not a
 * member of. Persistent, not dismissable: every page here is a customer's, and
 * the reader should not be able to forget which one.
 */
export function VisitingBanner() {
  const { isVisiting, activeWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const router = useRouter();

  if (!isVisiting || !activeWorkspace) return null;

  // The first own workspace is home; a shared one is somebody else's too.
  const home = workspaces.find((w) => w.isOwner) ?? workspaces[0];

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-[var(--warning)]/35 bg-[var(--warning)]/10 px-8 py-1.5 text-[12.5px] text-[var(--warning)]"
    >
      <ShieldAlert size={14} className="shrink-0" />
      {/* Only the name may be clipped. Truncating the paragraph took the
          sentence with it at narrow widths, and the half that went first was
          the half that matters — a banner that stops warning on a laptop with
          a panel open is not doing the one job it has. */}
      <p className="min-w-0 flex-1">
        Viewing{' '}
        <span className="inline-block max-w-[22ch] truncate align-bottom font-medium">
          {activeWorkspace.name}
        </span>{' '}
        as super admin. Every change you make here is recorded.
      </p>
      <button
        type="button"
        onClick={() => (home ? switchWorkspace(home.id) : router.replace('/onboarding'))}
        className="shrink-0 font-medium underline-offset-2 hover:underline"
      >
        Back to my workspaces
      </button>
    </div>
  );
}
