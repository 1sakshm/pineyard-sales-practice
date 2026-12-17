import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { RouteNotServedError } from '@/lib/api';
import { onboardableNumbers } from '@/lib/phone-numbers';
import { staffFetch } from '@/lib/staff';
import type { AgentRow, PhoneNumberRow, TierRow } from '@/lib/types';
import { OnboardForm, type AssignableTier, type PoolAgent, type PoolNumber } from './onboard-form';

export const metadata = { title: 'Onboard a customer — Pineyard staff console' };

/**
 * Everything a new customer needs, in one form and one transaction.
 *
 * The three pickers read the endpoints that already exist — the unassigned
 * agent pool, the free DIDs, the tier catalogue — so this page introduces no
 * new read surface. What it introduces is the guarantee that the six writes
 * behind it land together.
 *
 * A backend that does not serve one of the pool listings is stated rather than
 * rendered as an empty picker: "nothing is available" and "this console cannot
 * see what is available" are very different, and only one of them means the
 * operator should go and free something up.
 */
export default async function OnboardPage() {
  const [agents, numbers, tiers] = await Promise.all([
    pool<AgentRow[]>('/api/admin/agents?assigned=false'),
    pool<PhoneNumberRow[]>('/api/admin/phone-numbers?assigned=false'),
    pool<TierRow[]>('/api/admin/tiers'),
  ]);

  const unavailable = [
    agents.served ? null : 'the agent pool',
    numbers.served ? null : 'the phone number inventory',
    tiers.served ? null : 'the tier catalogue',
  ].filter(Boolean) as string[];

  return (
    <>
      <PageHeader
        title="Onboard a customer"
        subtitle="Creates the account, its workspace, the owner’s membership, the agents and numbers they were sold, an opening balance and a tier — in one transaction. Either all of it lands or none of it does."
        breadcrumb={
          <Link href="/accounts" className="text-[var(--text-muted)] hover:text-[var(--text)]">
            ← Accounts
          </Link>
        }
      />

      {unavailable.length ? (
        <p className="mb-4 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
          This API does not serve {unavailable.join(' or ')}, so {unavailable.length === 1
            ? 'that picker is'
            : 'those pickers are'}{' '}
          empty for a reason that is not “nothing is available”.
        </p>
      ) : null}

      <OnboardForm
        agents={(agents.data ?? []).map(toPoolAgent)}
        // Only what is genuinely free. `assigned=false` already excludes every
        // rented number, and a PAST_DUE one still belongs to whoever holds it.
        // A number the carrier released is unrented too, and onboarding
        // refuses it, so it is not offered. Reserved numbers stay: staff may
        // hand those out.
        numbers={onboardableNumbers(numbers.data ?? []).map(toPoolNumber)}
        // A retired tier keeps the accounts already on it and cannot be given
        // to anybody new — the rule the tiers API enforces, applied here so it
        // is not offered and then refused.
        tiers={(tiers.data ?? []).filter((tier) => tier.status === 'ACTIVE').map(toTier)}
      />
    </>
  );
}

/** Reads a pool listing, telling "served an empty list" apart from "does not
 *  serve this route at all". Every other failure is left to `error.tsx`. */
async function pool<T>(path: string): Promise<{ data: T | null; served: boolean }> {
  try {
    return { data: await staffFetch<T>(path), served: true };
  } catch (err) {
    if (err instanceof RouteNotServedError) return { data: null, served: false };
    throw err;
  }
}

const toPoolAgent = (agent: AgentRow): PoolAgent => ({
  id: agent.id,
  name: agent.name,
  status: agent.status,
});

const toPoolNumber = (number: PhoneNumberRow): PoolNumber => ({
  id: number.id,
  did: number.did,
  monthly_price_credits: number.monthly_price_credits,
  status: number.status,
  reserved: number.reserved,
});

const toTier = (tier: TierRow): AssignableTier => ({
  id: tier.id,
  name: tier.name,
  rate: tier.default_price_credits_per_min,
});
