import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, FilterTabs, TableToolbar, ToolbarNote } from '@/components/ui/toolbar';
import { Value } from '@/components/ui/primitives';
import { apiFetchPage, RouteNotServedError, UnauthorizedError } from '@/lib/api';
import { date } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { Page, ResourceRow, WorkspaceRow } from '@/lib/types';
import { AssignmentCell } from './assignment-cell';
import { MapForm } from './map-form';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Resources — Pineyard staff console' };

const KINDS = [
  { key: 'all', label: 'All', query: '' },
  { key: 'CONNECTION', label: 'Connections', query: '?kind=CONNECTION' },
  { key: 'DOCUMENT', label: 'Documents', query: '?kind=DOCUMENT' },
  { key: 'DICTIONARY', label: 'Dictionaries', query: '?kind=DICTIONARY' },
  { key: 'FUNCTION', label: 'Functions', query: '?kind=FUNCTION' },
] as const;

/**
 * Which workspace each pooled resource belongs to.
 *
 * Documents, dictionaries and functions map themselves when a workspace
 * creates one, so for those this page is a way to see and correct that. **Tool
 * connections are different and are the reason this page exists**: connecting
 * an integration is an OAuth flow outside this platform, so a workspace can
 * never map one for itself. Until staff map a connection here it is visible to
 * nobody — which is why every customer's integrations tab has been reporting
 * that none are available.
 *
 * The table lists mappings, not candidates. A resource nobody has mapped
 * cannot appear in it, which is exactly the state every connection starts in —
 * hence the form above it.
 */
export default async function ResourcesPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; cursor?: string }>;
}) {
  const { kind, cursor } = await searchParams;
  const active = KINDS.find((option) => option.key === kind) ?? KINDS[0];

  let resources: ResourceRow[] | null = null;
  let nextCursor: string | null = null;
  let pendingReason: string | null = null;

  const query = new URLSearchParams();
  if (active.key !== 'all') query.set('kind', active.key);
  if (cursor) query.set('cursor', cursor);
  const suffix = query.toString() ? `?${query.toString()}` : '';

  try {
    const page = await apiFetchPage<ResourceRow[]>(`/api/admin/resources${suffix}`);
    resources = page.data;
    nextCursor = typeof page.meta.next_cursor === 'string' ? page.meta.next_cursor : null;
  } catch (err) {
    // `apiFetchPage` is used directly here rather than through `staffFetch`,
    // so the login redirect it normally provides is repeated by hand.
    if (err instanceof UnauthorizedError) redirect('/login');
    if (err instanceof RouteNotServedError) {
      pendingReason = err.message;
    } else {
      throw err;
    }
  }

  // Fetched at its cap for the same reason the agents pool fetches it: the
  // picker has to be able to offer every workspace a resource could go to.
  const workspaces = await staffFetch<Page<WorkspaceRow>>('/api/admin/workspaces?limit=100');
  const options = workspaces.items.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
  }));

  const href = (key: string) => (key === 'all' ? '/resources' : `/resources?kind=${key}`);

  return (
    <>
      <PageHeader
        title="Resources"
        subtitle="Documents, dictionaries, functions and tool connections — and the workspace each belongs to. A resource with no mapping is visible to nobody."
      />

      {resources === null ? (
        <PendingRoute
          endpoint="GET /api/admin/resources"
          wouldShow="Whether anything is mapped at all cannot be answered from here."
          reason={pendingReason}
        />
      ) : (
        <>
          <TableToolbar>
            <FilterTabs
              label="Filter resources by kind"
              options={KINDS.map((option) => ({ key: option.key, label: option.label }))}
              active={active.key}
              href={href}
            />
            {active.key === 'all' ? null : <ClearFilters href="/resources">Show every kind</ClearFilters>}
          </TableToolbar>

          {workspaces.total > options.length ? (
            <ToolbarNote>
              The workspace pickers are showing the first {options.length} of {workspaces.total}{' '}
              workspaces. A resource cannot be mapped from here to one that is not listed.
            </ToolbarNote>
          ) : null}

          <MapForm workspaces={options} />

          <TableFrame>
            <thead>
              <tr>
                <Th>Kind</Th>
                <Th>Name</Th>
                <Th>Platform id</Th>
                <Th>Workspace</Th>
                <Th>Mapped</Th>
              </tr>
            </thead>
            <tbody>
              {resources.length === 0 ? (
                <EmptyTableRow
                  colSpan={5}
                  title={
                    active.key === 'all'
                      ? 'Nothing is mapped yet'
                      : `No ${active.label.toLowerCase()} are mapped`
                  }
                  hint={
                    active.key === 'CONNECTION'
                      ? 'A tool connection is born unmapped and stays invisible to every workspace until it is mapped here — this is the only place that can be done.'
                      : 'This table lists mappings, not candidates: a resource nobody has mapped cannot appear in it. Map one by its platform id above.'
                  }
                  action={
                    active.key === 'all' ? null : (
                      <ClearFilters href="/resources">Show every kind</ClearFilters>
                    )
                  }
                />
              ) : (
                resources.map((resource) => (
                  <Tr key={`${resource.kind}:${resource.external_id}`}>
                    <Td>
                      <StatusPill tone={resource.kind === 'CONNECTION' ? 'accent' : 'quiet'}>
                        {KIND_LABEL[resource.kind] ?? resource.kind}
                      </StatusPill>
                    </Td>
                    <Td className="font-medium">
                      <Value>{resource.name}</Value>
                    </Td>
                    <Td>
                      <code className="text-[12px]">{resource.external_id}</code>
                    </Td>
                    <Td>
                      <AssignmentCell
                        kind={resource.kind}
                        externalId={resource.external_id}
                        name={resource.name}
                        workspaceId={resource.workspace?.id ?? null}
                        workspaceName={resource.workspace?.name ?? null}
                        workspaces={options}
                      />
                    </Td>
                    <Td>
                      <Value>{date(resource.created_at)}</Value>
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>

          {/* Said rather than silently ended. The listing is cursor-paginated
              at 100 rows and there is no total to show, so the only honest
              signal that more exist is this link. */}
          {nextCursor ? (
            <p className="mt-3 text-[13px]">
              <Link
                href={`${href(active.key)}${active.key === 'all' ? '?' : '&'}cursor=${encodeURIComponent(nextCursor)}`}
                className="text-[var(--accent)] hover:underline"
              >
                More resources →
              </Link>
            </p>
          ) : null}
        </>
      )}
    </>
  );
}

/** The kinds in words. The API's enum is a wire value, not a label. */
const KIND_LABEL: Record<string, string> = {
  DOCUMENT: 'Document',
  DICTIONARY: 'Dictionary',
  FUNCTION: 'Function',
  CONNECTION: 'Connection',
};
