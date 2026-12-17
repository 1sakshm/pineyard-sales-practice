import Link from 'next/link';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { PendingRoute } from '@/components/ui/pending-route';
import { SortableTh } from '@/components/ui/sortable-th';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, TableToolbar, ToolbarNote } from '@/components/ui/toolbar';
import { date } from '@/lib/format';
import { paginate, PAGE_SIZE } from '@/lib/paginate';
import {
  matchesReleased,
  releaseReasonLabel,
  RELEASED_SORT_COLUMNS,
  RELEASED_SORTS,
} from '@/lib/phone-numbers';
import { parseSort, sortRows } from '@/lib/sort';
import type { ReleasedPhoneNumberRow } from '@/lib/types';

const BASE = '/phone-numbers?view=released';
/** The route's own row cap. Reaching it means the history is cut short. */
const RELEASED_CAP = 2000;

/**
 * `?view=released`: every number that has left a workspace, newest first.
 *
 * `GET /api/admin/phone-numbers/released` answers with the whole history (up
 * to 2,000 rows), so search, sort and paging run here, as on the inventory. A
 * row with no workspace is a number the carrier released while it sat in the
 * pool — there was no tenancy to close, so there is nobody to name.
 */
export function ReleasedView({
  rows,
  pending,
  chips,
  search,
  sortParam,
  page,
}: {
  /** `null` when the API does not serve the route — see `pending`. */
  rows: ReleasedPhoneNumberRow[] | null;
  pending: string | null;
  chips: React.ReactNode;
  search: string | undefined;
  sortParam: string | undefined;
  page: string | undefined;
}) {
  if (rows === null) {
    return (
      <>
        <TableToolbar>{chips}</TableToolbar>
        <PendingRoute
          endpoint="GET /api/admin/phone-numbers/released"
          wouldShow="An empty table here would read as “no number has ever been released”, which nobody has said."
          reason={pending}
        />
      </>
    );
  }

  const term = search?.trim().toLowerCase() ?? '';
  // The API's own order is newest release first, which is also the default here.
  const asked = parseSort(sortParam, RELEASED_SORTS);
  const sort = asked ?? { key: 'released' as const, dir: 'desc' as const };
  const matched = sortRows(
    rows.filter((row) => matchesReleased(row, term)),
    sort,
    RELEASED_SORT_COLUMNS,
  );
  const shown = paginate(matched, page);

  const sortHref = (value: string) => {
    const query = new URLSearchParams({ view: 'released' });
    if (search) query.set('search', search);
    query.set('sort', value);
    return `/phone-numbers?${query}`;
  };

  return (
    <>
      <TableToolbar>
        {chips}
        {term ? <ClearFilters href={BASE} /> : null}
      </TableToolbar>

      {rows.length >= RELEASED_CAP ? (
        <ToolbarNote>
          The API returns at most {RELEASED_CAP.toLocaleString('en')} released numbers, newest
          first — older releases are not listed, and search covers only these.
        </ToolbarNote>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <SortableTh column="number" sort={sort} href={sortHref}>
              Number
            </SortableTh>
            <Th>Workspace</Th>
            <Th>Rented on</Th>
            <SortableTh column="released" sort={sort} href={sortHref} firstDir="desc">
              Released on
            </SortableTh>
            <Th>Reason</Th>
          </tr>
        </thead>
        <tbody>
          {shown.items.length === 0 ? (
            <EmptyTableRow
              colSpan={5}
              title={
                rows.length === 0
                  ? 'No number has been released yet'
                  : matched.length === 0
                    ? `No released number matches “${search}”`
                    : `No released numbers on page ${shown.page}`
              }
              hint={
                rows.length === 0
                  ? 'A number is listed here once a workspace gives it back, misses a renewal, is removed by staff, or is released by the carrier.'
                  : matched.length === 0
                    ? 'Search matches a DID or the workspace that rented it.'
                    : `${matched.length} released in all — the list is shorter than this page. Use Previous below to go back.`
              }
              action={term ? <ClearFilters href={BASE}>Show every released number</ClearFilters> : null}
            />
          ) : (
            shown.items.map((row) => (
              <Tr key={row.id}>
                <Td className="font-medium whitespace-nowrap">{row.did}</Td>
                <Td>
                  {row.workspace ? (
                    <Link
                      href={`/workspaces/${row.workspace.id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      {row.workspace.name}
                    </Link>
                  ) : (
                    <span className="text-[var(--text-faint)]">—</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap">
                  {row.rented_at ? (
                    date(row.rented_at)
                  ) : (
                    <span className="text-[var(--text-faint)]">—</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap">{date(row.released_at)}</Td>
                <Td>{releaseReasonLabel(row.reason)}</Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <Pagination
        page={shown.page}
        limit={PAGE_SIZE}
        total={matched.length}
        basePath="/phone-numbers"
        params={{ view: 'released', search, sort: asked ? sortParam : undefined }}
      />

    </>
  );
}
