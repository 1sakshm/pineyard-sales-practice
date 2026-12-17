import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Pagination } from '@/components/ui/pagination';
import { Value } from '@/components/ui/primitives';
import { SearchField } from '@/components/ui/search-field';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ClearFilters, TableToolbar } from '@/components/ui/toolbar';
import { credits, date } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { AccountRow, Page } from '@/lib/types';

export const metadata = { title: 'Accounts — Pineyard staff console' };

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; search?: string }>;
}) {
  const { page, search } = await searchParams;

  const query = new URLSearchParams();
  if (page) query.set('page', page);
  if (search) query.set('search', search);

  const accounts = await staffFetch<Page<AccountRow>>(
    `/api/admin/accounts${query.toString() ? `?${query}` : ''}`,
  );

  return (
    <>
      <PageHeader
        title="Accounts"
        subtitle="Every person who has signed in. An account owns the credit balance, and is what a workspace is billed through."
        actions={<SearchField basePath="/accounts" placeholder="Search email or name" />}
      />

      {search ? (
        <TableToolbar>
          <p className="text-[13px] text-[var(--text-muted)]">
            Matching <span className="font-medium text-[var(--text)]">“{search}”</span>
          </p>
          <ClearFilters href="/accounts">Clear search</ClearFilters>
        </TableToolbar>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <Th>Email</Th>
            <Th>Name</Th>
            <Th align="right">Credits</Th>
            <Th align="right">Workspaces</Th>
            <Th align="right">Memberships</Th>
            <Th>Created</Th>
          </tr>
        </thead>
        <tbody>
          {accounts.items.length === 0 ? (
            <EmptyTableRow
              colSpan={6}
              title={search ? `No account matches “${search}”` : 'No accounts yet'}
              hint={
                search
                  ? 'Search matches an email address or a name, in full or in part.'
                  : 'An account is created the first time somebody signs in to the product.'
              }
              action={
                search ? (
                  <Link href="/accounts" className="text-[13px] text-[var(--accent)] hover:underline">
                    Show every account
                  </Link>
                ) : null
              }
            />
          ) : (
            accounts.items.map((account) => (
              <Tr key={account.id}>
                <Td>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/accounts/${account.id}`}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      {account.email}
                    </Link>
                    {/* Said on the listing, not only on the detail page: an
                        account that can open every workspace is the row staff
                        most need to be able to find at a glance. */}
                    {account.is_super_admin ? (
                      <StatusPill tone="warning">super admin</StatusPill>
                    ) : null}
                  </span>
                </Td>
                <Td>
                  <Value>{account.name}</Value>
                </Td>
                <Td align="right" className="font-medium">
                  {credits(account.credits)}
                </Td>
                <Td align="right">{account.workspace_count}</Td>
                <Td align="right">{account.membership_count}</Td>
                <Td>
                  <Value>{date(account.created_at)}</Value>
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <Pagination
        page={accounts.page}
        limit={accounts.limit}
        total={accounts.total}
        basePath="/accounts"
        params={{ search }}
      />
    </>
  );
}
