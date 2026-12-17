'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { TabError } from '@/components/agents/tab-state';
import { useWorkspace } from '@/components/workspace-provider';
import { FORBIDDEN_MESSAGE } from '@/components/practice-admin/states';
import { canSeeSalesPractice, practiceHomeWorkspace } from '@/lib/practice/access';
import { practicePath } from '@/lib/practice/api';

/**
 * `/sales-practice` with no workspace: the active workspace when the person
 * is a super admin or a lead there, else their first lead workspace.
 */
export default function SalesPracticeIndex() {
  const { me, activeWorkspace } = useWorkspace();
  const router = useRouter();
  const target = practiceHomeWorkspace(me, activeWorkspace);

  useEffect(() => {
    if (target) router.replace(practicePath(target));
  }, [router, target]);

  if (target) {
    return <p className="px-8 py-7 text-[13px] text-[var(--text-muted)]">Opening Sales Practice…</p>;
  }
  return (
    <div className="px-4 py-6 sm:px-8 sm:py-7">
      <h1 className="mb-4 text-[19px] font-semibold">Sales Practice</h1>
      {canSeeSalesPractice(me) ? (
        <TabError title="Open a workspace first" message="Pick a workspace with the switcher, then open Sales Practice." />
      ) : (
        <TabError title="No access" message={FORBIDDEN_MESSAGE} />
      )}
    </div>
  );
}
