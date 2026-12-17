import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { Value } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, FilterTabs, TableToolbar, ToolbarNote } from '@/components/ui/toolbar';
import { date } from '@/lib/format';
import { STATUS_COPY } from '@/lib/practice';
import { staffFetch } from '@/lib/staff';
import type { Page, WorkspaceRow } from '@/lib/types';

/** `?practice=` values the API filters on (contract §6). */
const PRACTICE_FILTERS = [
  { key: 'all', label: 'All workspaces' },
  { key: 'on', label: 'Practice on' },
  { key: 'live', label: 'Live' },
  { key: 'setup', label: 'Setup' },
  { key: 'off', label: 'Practice off' },
] as const;

type PracticeFilter = (typeof PRACTICE_FILTERS)[number]['key'];

function practiceFilter(value: string | undefined): PracticeFilter {
  return PRACTICE_FILTERS.some((option) => option.key === value)
    ? (value as PracticeFilter)
    : 'all';
}

export const metadata = { title: 'Workspaces — Pineyard staff console' };

/**
 * Every workspace on the platform.
 *
 * No search box, unlike accounts: `GET /api/admin/workspaces` takes a page and
 * nothing else. A box that filtered only the page in hand would answer "no such
 * workspace" about a platform that has one, which is the kind of wrong answer
 * staff act on. Reaching a specific workspace goes through its owner's account
 * page, and the empty state says so.
 */
export default async function WorkspacesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; practice?: string }>;
}) {
  const { page, practice: rawPractice } = await searchParams;
  const practice = practiceFilter(rawPractice);

  const query = new URLSearchParams();
  if (page) query.set('page', page);
  if (practice !== 'all') query.set('practice', practice);

  const workspaces = await staffFetch<Page<WorkspaceRow>>(
    `/api/admin/workspaces${query.toString() ? `?${query}` : ''}`,
  );

  // An API older than the practice column sends rows without the key at all —
  // and ignores `?practice=`, so a "filtered" page would really be every
  // workspace. Said above the table rather than left to be believed.
  const reported = workspaces.items.length === 0 || workspaces.items.some((row) => 'practice' in row);

  return (
    <>
      <PageHeader
        title="Workspaces"
        subtitle="Every workspace on the platform, with what it holds. Search by owner from Accounts — this listing is paged, not searchable; it filters by Sales Practice."
      />

      <TableToolbar>
        <FilterTabs
          label="Filter by Sales Practice"
          options={PRACTICE_FILTERS}
          active={practice}
          href={(key) => (key === 'all' ? '/workspaces' : `/workspaces?practice=${key}`)}
        />
        {practice !== 'all' ? <ClearFilters href="/workspaces" /> : null}
      </TableToolbar>

      {!reported ? (
        <ToolbarNote>
          This API does not report Sales Practice per workspace yet
          {practice !== 'all' ? ', so the filter was not applied and every workspace is listed' : ''}.
        </ToolbarNote>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Owner</Th>
            <Th align="right">Members</Th>
            <Th align="right">Agents</Th>
            <Th align="right">Campaigns</Th>
            <Th>Sales Practice</Th>
            <Th>Created</Th>
          </tr>
        </thead>
        <tbody>
          {workspaces.items.length === 0 ? (
            <EmptyTableRow
              colSpan={7}
              title={practice === 'all' ? 'No workspaces yet' : 'No workspace matches this filter'}
              hint={
                practice === 'all'
                  ? 'An account creates its first workspace from the product; none exists until somebody does.'
                  : 'No workspace has Sales Practice in that state.'
              }
              action={practice === 'all' ? null : <ClearFilters href="/workspaces">Show every workspace</ClearFilters>}
            />
          ) : (
            workspaces.items.map((workspace) => (
              <Tr key={workspace.id}>
                <Td>
                  <Link
                    href={`/workspaces/${workspace.id}`}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    {workspace.name}
                  </Link>
                  <span className="ml-2 text-[12px] text-[var(--text-faint)]">
                    <code>{workspace.slug}</code>
                  </span>
                </Td>
                <Td>
                  {/* Never blank: a workspace whose owner row is missing is a
                      thing staff need to see, not a gap to smooth over. */}
                  {workspace.owner ? (
                    <Link
                      href={`/accounts/${workspace.owner.id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      {workspace.owner.email}
                    </Link>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Td>
                <Td align="right">{workspace.member_count}</Td>
                <Td align="right">{workspace.agent_count}</Td>
                <Td align="right">{workspace.campaign_count}</Td>
                <Td>
                  <PracticeCell practice={workspace.practice} />
                </Td>
                <Td>
                  <Value>{date(workspace.created_at)}</Value>
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <Pagination
        page={workspaces.page}
        limit={workspaces.limit}
        total={workspaces.total}
        basePath="/workspaces"
        params={{ practice: practice === 'all' ? undefined : practice }}
      />
    </>
  );
}

/** A workspace's Sales Practice in one cell: the status in words, and who is on it. */
function PracticeCell({ practice }: { practice: WorkspaceRow['practice'] }) {
  if (practice === undefined) return <span className="text-[var(--text-faint)]">Not reported</span>;
  if (practice === null) return <span className="text-[var(--text-faint)]">Never set up</span>;

  const copy = STATUS_COPY[practice.status] ?? { label: practice.status, tone: 'neutral' as const };
  return (
    <span className="whitespace-nowrap">
      <StatusPill tone={copy.tone}>{copy.label}</StatusPill>
      <span className="ml-1.5 text-[12px] text-[var(--text-muted)] tabular-nums">
        {practice.leads} {practice.leads === 1 ? 'lead' : 'leads'} · {practice.agents}{' '}
        {practice.agents === 1 ? 'agent' : 'agents'}
      </span>
    </span>
  );
}
