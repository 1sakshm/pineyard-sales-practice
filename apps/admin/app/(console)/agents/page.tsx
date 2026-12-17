import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { SearchField } from '@/components/ui/search-field';
import { Value } from '@/components/ui/primitives';
import { PlatformStatus } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, FilterTabs, TableToolbar, ToolbarNote } from '@/components/ui/toolbar';
import { date } from '@/lib/format';
import { paginate, PAGE_SIZE } from '@/lib/paginate';
import { staffFetch } from '@/lib/staff';
import type { AgentRow, Page, WorkspaceRow } from '@/lib/types';
import { AssignmentCell } from './assignment-cell';
import { SyncButton } from './sync-button';

export const metadata = { title: 'Agents — Pineyard staff console' };

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'pool', label: 'Unassigned' },
] as const;

/**
 * The agent pool.
 *
 * `GET /api/admin/agents` returns the whole pool as an array — it is one
 * partner account's agents, and staff assign from the whole list — so the
 * search and the paging here happen over the complete set rather than over one
 * page of it. That is what makes them honest: a box that filtered only the
 * rows in hand would answer "no such agent" about a pool that has one.
 */
export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; search?: string; page?: string }>;
}) {
  const { filter, search, page } = await searchParams;
  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];

  // The workspace list is fetched at its cap for the same reason: the select
  // must offer every workspace an agent could go to.
  const [agents, workspaces] = await Promise.all([
    staffFetch<AgentRow[]>('/api/admin/agents'),
    staffFetch<Page<WorkspaceRow>>('/api/admin/workspaces?limit=100'),
  ]);

  const options = workspaces.items.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
  }));

  const term = search?.trim().toLowerCase() ?? '';
  // Searched over what a reader would paste in: the name, the platform id, or
  // the workspace it landed in. The search narrows the set the filter chips
  // count too, so a chip's number is always the row count clicking it shows.
  const searched = agents.filter((agent) => {
    if (!term) return true;
    return (
      agent.name.toLowerCase().includes(term) ||
      agent.external_id.toLowerCase().includes(term) ||
      (agent.workspace?.name.toLowerCase().includes(term) ?? false)
    );
  });

  const matched = searched.filter((agent) => {
    if (active.key === 'assigned') return Boolean(agent.workspace);
    if (active.key === 'pool') return !agent.workspace;
    return true;
  });

  const shown = paginate(matched, page);
  const filtered = Boolean(term) || active.key !== 'all';

  const href = (key: string, keepSearch = true) => {
    const query = new URLSearchParams();
    if (key !== 'all') query.set('filter', key);
    if (keepSearch && search) query.set('search', search);
    // `page` is dropped: page 4 of the previous filter is not page 4 of this one.
    return query.toString() ? `/agents?${query}` : '/agents';
  };

  return (
    <>
      <PageHeader
        title="Agents"
        subtitle="One platform-wide pool. Assignment is what makes an agent visible to a workspace — an agent in the pool can take no calls."
        actions={
          <div className="flex items-center gap-3">
            <SyncButton mirrored={agents.length} />
            <SearchField basePath="/agents" placeholder="Search name, id or workspace" />
          </div>
        }
      />

      <TableToolbar>
        <FilterTabs
          label="Filter agents by assignment"
          options={FILTERS.map((option) => ({
            key: option.key,
            label: option.label,
            count:
              option.key === 'all'
                ? searched.length
                : option.key === 'assigned'
                  ? searched.filter((agent) => agent.workspace).length
                  : searched.filter((agent) => !agent.workspace).length,
          }))}
          active={active.key}
          href={(key) => href(key)}
        />
        {filtered ? <ClearFilters href="/agents" /> : null}
      </TableToolbar>

      {workspaces.total > options.length ? (
        // Said out loud rather than silently truncated: a picker missing the
        // workspace someone is looking for reads as a bug in assignment.
        <ToolbarNote>
          The workspace picker is showing the first {options.length} of {workspaces.total}{' '}
          workspaces. An agent cannot be assigned from here to one that is not listed.
        </ToolbarNote>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Status</Th>
            <Th>Language</Th>
            <Th>Voice</Th>
            <Th>Platform id</Th>
            <Th>Last synced</Th>
            <Th>Workspace</Th>
          </tr>
        </thead>
        <tbody>
          {shown.items.length === 0 ? (
            <EmptyTableRow
              colSpan={7}
              title={
                agents.length === 0
                  ? 'No agents are mirrored yet'
                  : term
                    ? `No agent matches “${search}”`
                    : `No ${active.label.toLowerCase()} agents`
              }
              hint={
                agents.length === 0
                  ? 'The pool is populated by syncing from the voice platform.'
                  : term
                    ? 'Search matches an agent name, its platform id, or the workspace holding it.'
                    : active.key === 'pool'
                      ? 'Every agent on the platform is assigned to a workspace.'
                      : 'No agent has been assigned to a workspace yet.'
              }
              action={
                filtered ? <ClearFilters href="/agents">Show every agent</ClearFilters> : null
              }
            />
          ) : (
            shown.items.map((agent) => (
              <Tr key={agent.id}>
                <Td className="font-medium">{agent.name}</Td>
                <Td>
                  <PlatformStatus status={agent.status} />
                </Td>
                <Td>
                  <Value>{agent.language}</Value>
                </Td>
                <Td>
                  <Value>{agent.voice}</Value>
                </Td>
                <Td>
                  <code className="text-[12px]">{agent.external_id}</code>
                </Td>
                <Td>
                  <Value>{date(agent.last_synced_at)}</Value>
                </Td>
                <Td>
                  <AssignmentCell
                    agentId={agent.id}
                    agentName={agent.name}
                    workspaceId={agent.workspace?.id ?? null}
                    workspaceName={agent.workspace?.name ?? null}
                    workspaces={options}
                  />
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <Pagination
        page={shown.page}
        limit={PAGE_SIZE}
        total={matched.length}
        basePath="/agents"
        params={{ filter: active.key === 'all' ? undefined : active.key, search }}
      />
    </>
  );
}
