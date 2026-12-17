import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { PendingRoute } from '@/components/ui/pending-route';
import { Value } from '@/components/ui/primitives';
import { SearchField } from '@/components/ui/search-field';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, TableToolbar } from '@/components/ui/toolbar';
import { ApiError, RouteNotServedError } from '@/lib/api';
import { date } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { Page, SuperAdminActionRow } from '@/lib/types';

export const metadata = { title: 'Super admin activity — Pineyard staff console' };

const ENDPOINT = '/api/admin/super-admin-actions';

/**
 * The audit trail of the super admin flag.
 *
 * Read-only. One row per write a super admin made inside a workspace they are
 * not a member of, plus one per grant or revoke of the flag itself. Reads are
 * not recorded, and neither is a write inside a workspace the account is an
 * ordinary member of — that is ordinary use.
 *
 * Tolerated as absent: this console can be deployed ahead of the backend that
 * serves the route, and in that window the page says so rather than rendering
 * an empty table — "nobody has done anything" is a very different claim from
 * "this API cannot tell us". Only `RouteNotServedError` is treated that way.
 */
export default async function SuperAdminActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; accountId?: string; workspaceId?: string; q?: string }>;
}) {
  const { page, accountId, workspaceId, q } = await searchParams;
  const filtered = Boolean(accountId || workspaceId || q);

  const query = new URLSearchParams();
  if (page) query.set('page', page);
  if (accountId) query.set('accountId', accountId);
  if (workspaceId) query.set('workspaceId', workspaceId);
  // `q` matches the account's email or the workspace's name, and the API ANDs
  // it with the id filters — so a search narrows a scoped page, never widens it.
  if (q) query.set('q', q);

  let rows: Page<SuperAdminActionRow> | null = null;
  /**
   * The API's own sentence when it refused the filter rather than answering it
   * — `q` is capped at 200 characters, and staff search this page by pasting
   * log lines. A 400 thrown out of an async server component takes the whole
   * page with it, search box included, and the only way back from the error
   * boundary is hand-editing the URL. A refused filter is an empty result with
   * a reason, which is a thing this table can already say.
   */
  let refusedFilter: string | null = null;
  try {
    rows = await staffFetch<Page<SuperAdminActionRow>>(
      `${ENDPOINT}${query.toString() ? `?${query}` : ''}`,
    );
  } catch (err) {
    if (err instanceof RouteNotServedError) {
      // Left null: the route is not served at all, which the page says in words.
    } else if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
      refusedFilter = err.message;
    } else {
      throw err;
    }
  }

  const routeNotServed = rows === null && refusedFilter === null;
  // A refused filter has no rows to walk, and no rows is what it means.
  const items = rows?.items ?? [];

  return (
    <>
      <PageHeader
        title="Super admin activity"
        subtitle="Every write a super admin made inside a workspace they are not a member of, and every grant or revoke of the flag. Reads are not recorded."
        actions={
          routeNotServed ? undefined : (
            <SearchField
              basePath="/super-admin-activity"
              placeholder="Search account email or workspace name"
              param="q"
              keep={['accountId', 'workspaceId']}
              maxLength={200}
            />
          )
        }
      />

      {routeNotServed ? (
        <PendingRoute
          endpoint={`GET ${ENDPOINT}`}
          wouldShow="Whether any super admin has written into a customer's workspace is not shown — an empty table here would have claimed that none has."
        />
      ) : (
        <>
          {filtered ? (
            <TableToolbar>
              {/* The id is what the URL carries; the name is what the reader
                  came here knowing. Every row on a page filtered by one id
                  shares that account or workspace, so the first row can name
                  it — and with no rows, the id stands alone. */}
              <p className="text-[13px] text-[var(--text-muted)]">
                Showing activity
                {accountId ? (
                  <>
                    {' '}
                    by account{' '}
                    {rows?.items[0] ? (
                      <span className="text-[var(--text)]">{rows.items[0].account?.email}</span>
                    ) : null}{' '}
                    <code className="text-[12px] text-[var(--text)]">{accountId}</code>
                  </>
                ) : null}
                {workspaceId ? (
                  <>
                    {' '}
                    in workspace{' '}
                    {rows?.items[0]?.workspace ? (
                      <span className="text-[var(--text)]">{rows.items[0].workspace.name}</span>
                    ) : null}{' '}
                    <code className="text-[12px] text-[var(--text)]">{workspaceId}</code>
                  </>
                ) : null}
                {q ? (
                  <>
                    {' '}
                    matching <span className="text-[var(--text)]">&ldquo;{q}&rdquo;</span>
                  </>
                ) : null}
              </p>
              <ClearFilters href="/super-admin-activity">Show all activity</ClearFilters>
            </TableToolbar>
          ) : null}

          <TableFrame>
            <thead>
              <tr>
                {/* Named, because the same instant is rendered again on the
                    account page from a client component: both are UTC, and a
                    column that does not say so is read as the reader's own. */}
                <Th>When (UTC)</Th>
                <Th>Who</Th>
                <Th>What</Th>
                <Th>Workspace</Th>
                <Th align="right">Status</Th>
              </tr>
            </thead>
            <tbody>
              {refusedFilter ? (
                // Nothing was searched, so nothing is claimed about the
                // platform — only about the term. The API's wording is shown
                // as it arrived: the reader here is the person who operates
                // that API, and it names which parameter and which limit.
                <EmptyTableRow
                  colSpan={5}
                  title="The API refused this filter"
                  hint={`${refusedFilter}. Nothing was searched — shorten the term and search again.`}
                  action={
                    <ClearFilters href="/super-admin-activity">Show all activity</ClearFilters>
                  }
                />
              ) : items.length === 0 ? (
                <EmptyTableRow
                  colSpan={5}
                  title={
                    filtered ? 'No super admin activity matches this filter' : 'No super admin activity yet'
                  }
                  hint={
                    filtered
                      ? 'The list holds every recorded write on the platform; none matches this account, workspace or search.'
                      : 'A row appears when a super admin writes inside a workspace they are not a member of, or when the flag is granted or revoked.'
                  }
                  action={
                    filtered ? (
                      <ClearFilters href="/super-admin-activity">Show all activity</ClearFilters>
                    ) : null
                  }
                />
              ) : (
                items.map((row) => (
                  <Tr key={row.id}>
                    <Td className="whitespace-nowrap">
                      <Value>{date(row.created_at)}</Value>
                    </Td>
                    {/* Two kinds of row meet in this column. A bypassed request has
                        an actor; a grant has none — one shared staff token, so the
                        request names nobody — and carries the account it was done
                        TO instead. Rendering the second as the first credited the
                        grant to the person who received it. */}
                    <Td>
                      {row.account ? (
                        <Link
                          href={`/accounts/${row.account.id}`}
                          className="text-[var(--accent)] hover:underline"
                        >
                          {row.account.email}
                        </Link>
                      ) : row.subject_account ? (
                        <>
                          <Value>Staff console</Value>
                          <div className="text-[12px] text-[var(--text-muted)]">
                            {row.method === 'REVOKE' ? 'revoked from' : 'granted to'}{' '}
                            <Link
                              href={`/accounts/${row.subject_account.id}`}
                              className="text-[var(--accent)] hover:underline"
                            >
                              {row.subject_account.email}
                            </Link>
                          </div>
                        </>
                      ) : (
                        <Value>Not recorded</Value>
                      )}
                    </Td>
                    <Td>
                      <code className="text-[12px]">
                        {row.method} {row.path}
                      </code>
                    </Td>
                    <Td>
                      {row.workspace ? (
                        <Link
                          href={`/workspaces/${row.workspace.id}`}
                          className="text-[var(--accent)] hover:underline"
                        >
                          {row.workspace.name}
                        </Link>
                      ) : (
                        // A grant or revoke has no workspace. Workspaces are
                        // soft-deleted, so today a null workspace on a write
                        // does not happen — the row keeps pointing at the
                        // deleted one. The branch stays for a backend that
                        // ever hard-deletes, and says so rather than "—".
                        <span className="text-[var(--text-faint)]">
                          {row.method === 'GRANT' || row.method === 'REVOKE'
                            ? 'Platform-wide'
                            : 'No longer exists'}
                        </span>
                      )}
                    </Td>
                    {/* A 4xx is still an attempt worth seeing, so the status
                        is a word as well as a number. */}
                    <Td align="right">
                      <StatusPill tone={row.status >= 400 ? 'danger' : 'quiet'}>
                        {row.status}
                      </StatusPill>
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>

          {/* No page footer under a refused filter: there is no result set to
              be on page 2 of. */}
          {rows ? (
            <Pagination
              page={rows.page}
              limit={rows.limit}
              total={rows.total}
              basePath="/super-admin-activity"
              params={{ accountId, workspaceId, q }}
            />
          ) : null}
        </>
      )}
    </>
  );
}
