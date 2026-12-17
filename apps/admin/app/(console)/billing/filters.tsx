'use client';

import { useRouter } from 'next/navigation';
import { Select } from '@/components/ui/primitives';

/**
 * Every type the ledger can hold, so a filter offers the kinds that exist
 * rather than only the kinds that happen to be on this page.
 *
 * This has to be the whole of `CreditTransactionType`. A type missing from
 * here does not degrade the filter — it makes the ledger assert there are no
 * rows of that kind, which on a billing surface is the one wrong answer that
 * reads as a fact. Grouped the way the backend's enum is, so a new type lands
 * beside its siblings.
 */
const TYPES = [
  'ADJUSTMENT',
  'ONBOARDING_TOPUP',
  'ACCOUNT_TRANSFER_OUT',
  'ACCOUNT_TRANSFER_IN',
  'DID_PURCHASE',
  'DID_RENEWAL',
  'DID_RELEASE',
  'DID_RELEASE_NONPAYMENT',
  'CALL_USAGE',
  'CALL_USAGE_SHORTFALL',
  'TEST_SESSION_USAGE',
  'TEST_SESSION_SHORTFALL',
] as const;

export function LedgerFilters({
  accounts,
  total,
  accountId,
  type,
  source,
}: {
  accounts: Array<{ id: string; email: string }>;
  /** Accounts on the platform, which is not the same as accounts in the list
   *  below: the API caps a page at 100. */
  total: number;
  accountId?: string;
  type?: string;
  /** `practice` limits the ledger to charges for Sales Practice calls. */
  source?: string;
}) {
  const router = useRouter();

  function go(next: { accountId?: string; type?: string; source?: string }) {
    const query = new URLSearchParams();
    const account = next.accountId ?? accountId;
    const kind = next.type ?? type;
    const from = next.source ?? source;

    if (account) query.set('accountId', account);
    if (kind) query.set('type', kind);
    if (from) query.set('source', from);
    // `page` is dropped: page 3 of the previous filter is not page 3 of this one.

    const suffix = query.toString();
    router.push(suffix ? `/billing?${suffix}` : '/billing');
  }

  return (
    <div className="flex flex-wrap items-start gap-2">
      <div>
        <Select
          aria-label="Filter by account"
          value={accountId ?? ''}
          className="w-[220px]"
          onChange={(event) => go({ accountId: event.target.value })}
        >
          <option value="">All accounts</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.email}
            </option>
          ))}
        </Select>
        {/* Said out loud rather than silently truncated: an account missing
            from the picker reads as an account with no ledger rows, which is
            a different and much more alarming fact. */}
        {total > accounts.length ? (
          <p className="mt-1 text-[11.5px] text-[var(--warning)]">
            Newest {accounts.length} of {total} accounts. Open the account and
            follow “Full history” for one that is not listed.
          </p>
        ) : null}
      </div>

      <Select
        aria-label="Filter by type"
        value={type ?? ''}
        className="w-[180px]"
        onChange={(event) => go({ type: event.target.value })}
      >
        <option value="">All types</option>
        {TYPES.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </Select>

      <Select
        aria-label="Filter by source"
        value={source ?? ''}
        className="w-[170px]"
        onChange={(event) => go({ source: event.target.value })}
      >
        <option value="">All sources</option>
        <option value="practice">Sales Practice calls</option>
      </Select>
    </div>
  );
}
