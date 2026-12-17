'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/workspace-provider';
import { useLoad } from '@/components/evals/use-load';
import { SkeletonRows } from '@/components/evals/states';
import { Select } from '@/components/ui/primitives';
import { PracticeContextProvider, PracticeContextReloadProvider } from '@/components/practice-admin/practice-context';
import { PracticeLoadError } from '@/components/practice-admin/states';
import { PRACTICE_TABS, PracticeBanners, activeTab } from '@/components/practice-admin/section-chrome';
import { leadWorkspaces } from '@/lib/practice/access';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import type { PracticeContext } from '@/lib/practice/types';
import { titleOf, useDocumentTitle } from '@/lib/use-document-title';

/**
 * The Sales Practice section for one workspace: title block, a workspace
 * picker when the person leads more than one, route tabs, and the banners
 * that are true of the whole section (setup mode, paused, out of credits).
 * The workspace is in the URL rather than taken from the active workspace,
 * because a sales lead usually holds no workspace role at all.
 *
 * `GET .../context` is read once here (and quietly re-read after writes that
 * move what it carries); a refusal (`PRACTICE_NOT_ENABLED`, `FORBIDDEN`)
 * replaces every page under it, with no retry.
 *
 * Tabs and banners: `components/practice-admin/section-chrome.tsx`.
 */
function WorkspacePicker({ current, context }: { current: string; context: PracticeContext | null }) {
  const { me, activeWorkspace } = useWorkspace();
  const router = useRouter();
  const options = new Map<string, string>();
  // A workspace still being set up says so (`status` is optional: an older backend omits it).
  for (const w of leadWorkspaces(me)) options.set(w.workspaceId, w.status === 'SETUP' ? `${w.name} (Setup)` : w.name);
  if (me?.account.isSuperAdmin && activeWorkspace) options.set(activeWorkspace.id, activeWorkspace.name);
  if (context) {
    options.set(
      context.workspace.id,
      context.status === 'SETUP' ? `${context.workspace.name} (Setup)` : context.workspace.name,
    );
  }
  if (options.size < 2) return null;
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
      Workspace
      <Select value={current} onChange={(event) => router.push(practicePath(event.target.value))} className="w-[220px]">
        {[...options.entries()].map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
}

export default function SalesPracticeLayout({ children }: { children: React.ReactNode }) {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const root = practicePath(workspaceId);
  const pathname = usePathname() ?? root;
  const active = activeTab(pathname, root);
  const context = useLoad<PracticeContext>(workspaceId ? `practice-context|${workspaceId}` : null, () => api.context());
  const tab = PRACTICE_TABS.find((t) => t.sub === active);
  useDocumentTitle(titleOf(tab?.label, 'Sales Practice'), 0);

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-7">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[19px] font-semibold">
            Sales Practice
            {context.data ? (
              <span className="font-normal text-[var(--text-muted)]"> · {context.data.workspace.name}</span>
            ) : null}
          </h1>
          {active === '' ? (
            <p className="mt-1 max-w-[72ch] text-[13.5px] text-[var(--text-muted)]">
              Your reps practise calls against AI customers (personas) in the practice app. Every call is scored here,
              for you only — reps never see a score.
            </p>
          ) : null}
        </div>
        <WorkspacePicker current={workspaceId} context={context.data} />
      </header>

      {!api.workspaceId ? (
        <p role="alert" className="text-[13.5px] text-[var(--text-muted)]">
          This link does not name a workspace. Open Sales Practice from the side rail.
        </p>
      ) : context.error ? (
        <PracticeLoadError error={context.error} what="Sales Practice" onRetry={context.reload} />
      ) : context.loading || !context.data ? (
        <SkeletonRows rows={5} label="Loading Sales Practice" />
      ) : (
        <PracticeContextProvider value={context.data}>
          <PracticeContextReloadProvider value={context.refresh}>
            <PracticeBanners context={context.data} />
            <nav
              aria-label="Sales Practice sections"
              className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-[var(--border)] px-4 sm:mx-0 sm:px-0"
            >
              {PRACTICE_TABS.map(({ sub, label }) => {
                const count = sub === 'review' ? (context.data?.reviewQueue ?? 0) : 0;
                return (
                  <Link
                    key={sub || 'overview'}
                    href={practicePath(workspaceId, sub)}
                    aria-current={active === sub ? 'page' : undefined}
                    className={`-mb-px inline-flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[13px] whitespace-nowrap transition-colors ${
                      active === sub
                        ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                        : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                    {count > 0 ? (
                      <span className="rounded-full bg-[var(--surface-hover)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--text)]">
                        {count > 99 ? '99+' : count}
                        <span className="sr-only"> waiting</span>
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </nav>
            {children}
          </PracticeContextReloadProvider>
        </PracticeContextProvider>
      )}
    </div>
  );
}
