import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { staffFetch } from '@/lib/staff';
import type { AccountRow, Page } from '@/lib/types';
import { TransferForm } from './transfer-form';

export const metadata = { title: 'Transfer an account — Pineyard staff console' };

/**
 * Moving a whole book of business from one account to another.
 *
 * For the customer who changes the address they sign in with, and for the day
 * one entity buys another. Everything workspace-scoped comes along on its own —
 * only ownership, membership, the balance and the tier entitlements are
 * actually written — which is why this is one endpoint rather than a morning's
 * careful clicking.
 */
export default async function TransferPage() {
  const accounts = await staffFetch<Page<AccountRow>>('/api/admin/accounts?limit=100');

  return (
    <>
      <PageHeader
        title="Transfer an account"
        subtitle="Moves every workspace one account owns — with its campaigns, contacts, agents and numbers — plus the whole credit balance, to another account. One transaction, and no undo."
        breadcrumb={
          <Link href="/accounts" className="text-[var(--text-muted)] hover:text-[var(--text)]">
            ← Accounts
          </Link>
        }
      />

      <TransferForm
        accounts={accounts.items.map((account) => ({
          id: account.id,
          email: account.email,
        }))}
        total={accounts.total}
      />
    </>
  );
}
