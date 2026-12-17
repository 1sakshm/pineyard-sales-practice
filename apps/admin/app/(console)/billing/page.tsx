import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { StatusPill } from '@/components/ui/status-pill';
import { ClearFilters, TableToolbar } from '@/components/ui/toolbar';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { Value } from '@/components/ui/primitives';
import { billedDuration, date, signedCredits } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { AccountRow, LedgerRow, Page } from '@/lib/types';
import { LedgerFilters } from './filters';

export const metadata = { title: 'Billing — Pineyard staff console' };

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; accountId?: string; type?: string; source?: string }>;
}) {
  const { page, accountId, type, source: rawSource } = await searchParams;
  // One source exists today. Anything else in the URL is dropped rather than
  // forwarded, so a hand-edited value cannot make the API answer a 400.
  const source = rawSource === 'practice' ? 'practice' : undefined;

  const query = new URLSearchParams();
  if (page) query.set('page', page);
  if (accountId) query.set('accountId', accountId);
  if (type) query.set('type', type);
  if (source) query.set('source', source);

  // The picker holds one page of accounts at the API's cap. Past that it is
  // showing the newest hundred, which is said out loud below rather than left
  // to read as "this account has no ledger rows".
  const [ledger, accounts] = await Promise.all([
    staffFetch<Page<LedgerRow>>(
      `/api/admin/credit-transactions${query.toString() ? `?${query}` : ''}`,
    ),
    staffFetch<Page<AccountRow>>('/api/admin/accounts?limit=100'),
  ]);

  return (
    <>
      <PageHeader
        title="Billing"
        subtitle="Every credit movement on the platform. The ledger is append-only — a correction is another row, never an edit."
        actions={
          <LedgerFilters
            accounts={accounts.items.map((account) => ({
              id: account.id,
              email: account.email,
            }))}
            total={accounts.total}
            accountId={accountId}
            type={type}
            source={source}
          />
        }
      />

      {accountId || type || source ? (
        <TableToolbar>
          <p className="text-[13px] text-[var(--text-muted)]">
            Showing{' '}
            <span className="font-medium text-[var(--text)]">
              {type ? type.toLowerCase().replace(/_/g, ' ') : 'every'} movement
            </span>
            {source ? (
              <>
                {' '}from{' '}
                <span className="font-medium text-[var(--text)]">Sales Practice calls</span>
              </>
            ) : null}
            {accountId ? (
              <>
                {' '}for{' '}
                <span className="font-medium text-[var(--text)]">
                  {accounts.items.find((account) => account.id === accountId)?.email ??
                    'one account'}
                </span>
              </>
            ) : null}
          </p>
          <ClearFilters href="/billing" />
        </TableToolbar>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <Th>When</Th>
            <Th>Account</Th>
            <Th>Type</Th>
            <Th align="right">Amount</Th>
            <Th>Call</Th>
            <Th>Note</Th>
            <Th>Reference</Th>
          </tr>
        </thead>
        <tbody>
          {ledger.items.length === 0 ? (
            <EmptyTableRow
              colSpan={7}
              title={
                accountId || type || source
                  ? 'No credit movement matches this filter'
                  : 'Nothing has moved a balance yet'
              }
              hint={
                accountId || type || source
                  ? 'The ledger holds every movement on the platform; this combination has none.'
                  : 'Grants, deductions and DID charges all land here. A balance set without one leaves no row.'
              }
              action={
                accountId || type || source ? <ClearFilters href="/billing">Show every movement</ClearFilters> : null
              }
            />
          ) : (
            ledger.items.map((row) => (
              <Tr key={row.id}>
                <Td>
                  <Value>{date(row.created_at)}</Value>
                </Td>
                <Td>
                  {row.account ? (
                    <Link
                      href={`/accounts/${row.account.id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      {row.account.email}
                    </Link>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Td>
                <Td>
                  <StatusPill tone="quiet">{row.type}</StatusPill>
                </Td>
                {/* Signed as well as tinted: the direction of a movement is
                    never carried by colour alone. */}
                <Td
                  align="right"
                  className={
                    row.amount.startsWith('-') ? 'font-medium' : 'font-medium text-[var(--success)]'
                  }
                >
                  {signedCredits(row.amount)}
                </Td>
                {/* What the charge was actually for. A pulse-billed call shows
                    both figures, because "0:47 billed as 1:00" is the sentence
                    the customer's question is about; a call billed for exactly
                    its length shows one, since repeating it would train the
                    reader to skip the column. A charge from before increments
                    were recorded says so rather than showing a zero. */}
                <Td className="whitespace-nowrap tabular-nums">
                  {/* `== null`, not `===`: against a backend that predates the
                      field, `call` is absent entirely, and one em dash beats
                      taking the whole ledger down for the deploy window. */}
                  {row.call == null ? (
                    <Value>{null}</Value>
                  ) : row.call.duration_secs === null && row.call.billed_secs === null ? (
                    <span className="text-[12.5px] text-[var(--text-muted)]">Not recorded</span>
                  ) : (
                    <>
                      {billedDuration(row.call.duration_secs, row.call.billed_secs)}
                      {row.call.billed_secs === null ? (
                        <span className="ml-1.5 text-[12px] text-[var(--text-muted)]">
                          billed seconds not recorded
                        </span>
                      ) : null}
                    </>
                  )}
                </Td>
                <Td>
                  <Value>{row.note}</Value>
                </Td>
                <Td>
                  <Value>{row.reference}</Value>
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        A call charge shows what the call ran to and what it was billed for. They differ when
        the account&rsquo;s tier bills in increments — a 47-second call on a 60-second increment
        is billed as a minute. Charges settled before increments were recorded read
        <span className="mx-1 text-[var(--text)]">Not recorded</span>rather than as zero.
      </p>

      <Pagination
        page={ledger.page}
        limit={ledger.limit}
        total={ledger.total}
        basePath="/billing"
        params={{ accountId, type, source }}
      />
    </>
  );
}
