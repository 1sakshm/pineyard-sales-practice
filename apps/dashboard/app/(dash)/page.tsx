'use client';

import { useWorkspace } from '@/components/workspace-provider';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { StatusStrip } from '@/components/home/status-strip';
import { useHomeFacts } from '@/components/home/use-home-facts';

export default function OverviewPage() {
  const { activeWorkspace, me } = useWorkspace();
  const { facts, error, reload } = useHomeFacts(activeWorkspace?.id);
  if (!activeWorkspace) return null;

  return (
    <div className="px-8 py-7">
      <header className="mb-7 flex items-center gap-3">
        <AvatarBadge name={activeWorkspace.name} color={activeWorkspace.color} size={30} />
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{activeWorkspace.name}</h1>
          <p className="text-[13px] text-[var(--text-muted)]">
            Signed in as {me?.account.email} ·{' '}
            {activeWorkspace.isOwner ? 'Owner' : activeWorkspace.role === 'ADMIN' ? 'Admin' : 'Member'}
          </p>
        </div>
      </header>

      <StatusStrip facts={facts} error={error} onRetry={reload} />
    </div>
  );
}
