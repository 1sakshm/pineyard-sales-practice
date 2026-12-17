import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { PendingRoute } from '@/components/ui/pending-route';
import { Value } from '@/components/ui/primitives';
import { SearchField } from '@/components/ui/search-field';
import { PlatformStatus, StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, FilterTabs, TableToolbar } from '@/components/ui/toolbar';
import { RouteNotServedError } from '@/lib/api';
import { credits, date } from '@/lib/format';
import { paginate, PAGE_SIZE } from '@/lib/paginate';
import { SortableTh } from '@/components/ui/sortable-th';
import { INVENTORY_SORT_COLUMNS, INVENTORY_SORTS, matchesInventory } from '@/lib/phone-numbers';
import { EXPIRY_WINDOW_DAYS, renewsSoon } from '@/lib/renewals';
import { parseSort, sortRows } from '@/lib/sort';
import { staffFetch } from '@/lib/staff';
import type { PhoneNumberRow, ReleasedPhoneNumberRow } from '@/lib/types';
import { ReleasedView } from './released-view';
import { AssignCell } from './assign-cell';
import { ReserveCell } from './reserve-cell';
import { SyncButton } from './sync-button';

export const metadata = { title: 'Phone numbers — Pineyard staff console' };

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'rented', label: 'Rented' },
  { key: 'pool', label: 'In the pool' },
  { key: 'reserved', label: 'Reserved' },
  { key: 'expiring', label: 'Renewing soon' },
  { key: 'past-due', label: 'Past due' },
] as const;

/**
 * Not a filter over the inventory but a different listing — numbers that have
 * left a workspace — so it is a `?view=` rather than a `?filter=`, and carries
 * no count: counting it would mean fetching the whole release history on
 * every visit to the inventory.
 */
const RELEASED = { key: 'released', label: 'Released' } as const;

/** Only "this API has no such route" is treated as pending. A 404 with the
 *  API's own envelope means something else, and every other failure belongs on
 *  the error boundary rather than under a reassuring heading. */
async function tolerate<T>(path: string): Promise<{ data: T | null; pending: string | null }> {
  try {
    return { data: await staffFetch<T>(path), pending: null };
  } catch (err) {
    if (err instanceof RouteNotServedError) return { data: null, pending: err.message };
    throw err;
  }
}

/**
 * DID inventory.
 *
 * `GET /api/admin/phone-numbers` answers with the whole inventory as an array,
 * so the filters and the paging below run over the complete set. The filters
 * that matter are the ones that cost money: a number in the pool is one the
 * platform pays for and nobody rents, and a number past due is one about to be
 * released out from under a customer.
 */
export default async function PhoneNumbersPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    search?: string;
    page?: string;
    sort?: string;
    view?: string;
  }>;
}) {
  const { filter, search, page, sort: sortParam, view } = await searchParams;
  const showReleased = view === RELEASED.key;
  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const activeKey = showReleased ? RELEASED.key : active.key;

  // The inventory is read on the Released view too: the chips count over it,
  // and the Sync button states how many numbers it will match.
  const [inventory, released] = await Promise.all([
    tolerate<PhoneNumberRow[]>('/api/admin/phone-numbers'),
    showReleased
      ? tolerate<ReleasedPhoneNumberRow[]>('/api/admin/phone-numbers/released')
      : Promise.resolve(null),
  ]);
  const numbers = inventory.data;
  const pendingReason = inventory.pending;

  if (numbers === null) {
    return (
      <>
        <PageHeader
          title="Phone numbers"
          subtitle="Every DID the platform owns, and the workspace renting it."
        />
        <PendingRoute
          endpoint="GET /api/admin/phone-numbers"
          wouldShow="An empty table here would read as “the platform owns no numbers”, which is a different and much more alarming claim."
          reason={pendingReason}
        />
      </>
    );
  }

  const now = Date.now();

  // The search narrows the universe the filter chips count over: a chip
  // reading "Rented 12" while clicking it shows the 2 rented rows that match
  // the term would be a count about a different table than the one on screen.
  const term = search?.trim().toLowerCase() ?? '';
  const matching = (key: string) =>
    numbers.filter((number) => matchesInventory(number, key, term, now));

  const sort = parseSort(sortParam, INVENTORY_SORTS);
  const matched = sortRows(matching(active.key), sort, INVENTORY_SORT_COLUMNS);

  const shown = paginate(matched, page);
  const filtered = Boolean(term) || active.key !== 'all';

  // A sort survives switching between inventory filters, whose columns are the
  // same, and is dropped crossing into or out of Released, whose are not.
  const href = (key: string) => {
    const query = new URLSearchParams();
    if (key === RELEASED.key) query.set('view', RELEASED.key);
    else if (key !== 'all') query.set('filter', key);
    if (search) query.set('search', search);
    if (sortParam && !showReleased && key !== RELEASED.key) query.set('sort', sortParam);
    return query.toString() ? `/phone-numbers?${query}` : '/phone-numbers';
  };

  // A new order starts at page 1: page 3 of a different order is a different
  // set of rows, not the same place in the list.
  const sortHref = (value: string) => {
    const query = new URLSearchParams();
    if (active.key !== 'all') query.set('filter', active.key);
    if (search) query.set('search', search);
    query.set('sort', value);
    return `/phone-numbers?${query}`;
  };

  const chips = (
    <FilterTabs
      label="Filter numbers by rental state"
      options={[
        ...FILTERS.map((option) => ({
          key: option.key,
          label: option.label,
          count: matching(option.key).length,
        })),
        RELEASED,
      ]}
      active={activeKey}
      href={href}
    />
  );

  const header = (
    <PageHeader
      title="Phone numbers"
      subtitle={
        showReleased
          ? 'Every number that has left a workspace, and why. A number the carrier released while it sat in the pool is listed with no workspace.'
          : 'Every DID the platform owns, and the workspace renting it. A number in the pool is paid for by the platform and rented by nobody.'
      }
      actions={
        <div className="flex items-center gap-3">
          <SyncButton mirrored={numbers.length} />
          <SearchField
            basePath="/phone-numbers"
            placeholder={
              showReleased ? 'Search number or workspace' : 'Search number, id or workspace'
            }
            keep={['filter', 'view', 'sort']}
          />
        </div>
      }
    />
  );

  if (showReleased) {
    return (
      <>
        {header}
        <ReleasedView
          rows={released?.data ?? null}
          pending={released?.pending ?? null}
          chips={chips}
          search={search}
          sortParam={sortParam}
          page={page}
        />
      </>
    );
  }

  return (
    <>
      {header}

      <TableToolbar>
        {chips}
        {filtered ? <ClearFilters href="/phone-numbers" /> : null}
      </TableToolbar>

      <TableFrame>
        <thead>
          <tr>
            <SortableTh column="number" sort={sort} href={sortHref}>
              Number
            </SortableTh>
            <Th>Status</Th>
            <Th>Workspace</Th>
            <Th align="right">Catalog price</Th>
            <Th align="right">Renter pays</Th>
            <SortableTh column="rented" sort={sort} href={sortHref} firstDir="desc">
              Rented on
            </SortableTh>
            <SortableTh column="renewal" sort={sort} href={sortHref}>
              Next renewal
            </SortableTh>
            <Th>Past due since</Th>
            <Th>Provider</Th>
            <Th>Actions</Th>
          </tr>
        </thead>
        <tbody>
          {shown.items.length === 0 ? (
            <EmptyTableRow
              colSpan={10}
              title={
                numbers.length === 0
                  ? 'The platform owns no numbers yet'
                  : matched.length > 0
                    ? `No numbers on page ${shown.page}`
                    : term
                      ? `No number matches “${search}”`
                      : emptyTitleFor(active.key)
              }
              hint={
                numbers.length === 0
                  ? 'The inventory is populated by syncing purchased DIDs from the telephony connection.'
                  : matched.length > 0
                    ? `${matched.length} in all — the list is shorter than this page. Use Previous below to go back.`
                    : term
                      ? 'Search matches a DID, its platform id, or the workspace renting it.'
                      : emptyHintFor(active.key)
              }
              action={
                filtered ? (
                  <ClearFilters href="/phone-numbers">Show every number</ClearFilters>
                ) : null
              }
            />
          ) : (
            shown.items.map((number) => (
              <Tr key={number.id}>
                <Td className="font-medium whitespace-nowrap">
                  {number.did}
                  {number.reserved ? (
                    <span className="ml-2 align-middle">
                      <StatusPill tone="accent">Internal</StatusPill>
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <PlatformStatus status={number.status} />
                </Td>
                <Td>
                  {number.workspace ? (
                    <Link
                      href={`/workspaces/${number.workspace.id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      {number.workspace.name}
                    </Link>
                  ) : (
                    // Not a pill: the status column beside this already carries
                    // one, and two pills on a row that needs no action is noise
                    // competing with the rows that do.
                    <span className="text-[var(--text-faint)]">In the pool</span>
                  )}
                </Td>
                <Td align="right">
                  {credits(number.monthly_price_credits)}
                  {number.price_is_default ? (
                    <span className="ml-1 text-[12px] text-[var(--text-faint)]">default</span>
                  ) : null}
                </Td>
                {/* A rental snapshots its price, so this is not always the
                    catalog price beside it. Both are shown or a price edit
                    looks like it did nothing. */}
                <Td align="right">
                  <Value>
                    {number.rented_price_credits ? credits(number.rented_price_credits) : null}
                  </Value>
                </Td>
                <Td className="whitespace-nowrap">
                  <Value>{date(number.rented_at)}</Value>
                </Td>
                <Td
                  className={
                    renewsSoon(number.next_renewal_at, now) ? 'font-medium text-[var(--warning)]' : ''
                  }
                >
                  <Value>{date(number.next_renewal_at)}</Value>
                </Td>
                <Td className={number.past_due_since ? 'font-medium text-[var(--danger)]' : ''}>
                  <Value>{date(number.past_due_since)}</Value>
                </Td>
                <Td>
                  <Value>{number.provider}</Value>
                </Td>
                <Td>
                  <AssignCell
                    didId={number.id}
                    did={number.did}
                    priceCredits={number.monthly_price_credits}
                    holder={
                      number.workspace
                        ? { id: number.workspace.id, name: number.workspace.name }
                        : null
                    }
                    releasedUpstream={number.status === 'RELEASED_UPSTREAM'}
                  />
                  {/* No control when the API does not report reservations:
                      offering "Reserve" on a row that might already be
                      reserved would be a guess presented as a fact. */}
                  {number.reserved === undefined ? (
                    <span className="text-[12px] text-[var(--text-faint)]">
                      Reservations not reported
                    </span>
                  ) : (
                    <ReserveCell
                      didId={number.id}
                      did={number.did}
                      reserved={number.reserved}
                      workspaceName={number.workspace?.name ?? null}
                    />
                  )}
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
        basePath="/phone-numbers"
        params={{
          filter: active.key === 'all' ? undefined : active.key,
          search,
          sort: sort ? sortParam : undefined,
        }}
      />

      <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        &ldquo;Renewing soon&rdquo; means within {EXPIRY_WINDOW_DAYS} days, measured here rather
        than by the API — each renewal charges the renting workspace again at the price its
        rental captured, not at the catalog price.
      </p>
    </>
  );
}

function emptyTitleFor(key: string): string {
  switch (key) {
    case 'pool':
      return 'No number is free to rent';
    case 'reserved':
      return 'No number is reserved for internal use';
    case 'rented':
      return 'No number is rented';
    case 'expiring':
      return `No number renews within ${EXPIRY_WINDOW_DAYS} days`;
    case 'past-due':
      return 'No number is past due';
    default:
      return 'No numbers';
  }
}

function emptyHintFor(key: string): string {
  switch (key) {
    case 'pool':
      return 'Every number is rented, reserved for internal use, or released by the carrier.';
    case 'reserved':
      return 'Reserve a number from its row to keep it out of the pool workspaces rent from.';
    case 'rented':
      return 'Every DID the platform owns is sitting in the pool.';
    case 'expiring':
      return 'Nothing is about to charge a workspace again.';
    case 'past-due':
      return 'Every rental is paid up. A past-due number is released if nothing changes.';
    default:
      return '';
  }
}
