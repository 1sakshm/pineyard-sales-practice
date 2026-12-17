import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { Section, SectionStack } from '@/components/ui/section';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { RouteNotServedError } from '@/lib/api';
import { date, rupees } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import { TERMINAL_TOPUP_STATUSES, type TopupConfig, type TopupRow, type Wallet } from '@/lib/types';
import { readWalletOrNull } from '@/lib/wallet';
import { AddMoney } from './add-money';
import { RemoveTopup } from './remove-topup';

export const metadata = { title: 'Platform wallet — Pineyard staff console' };

/**
 * What Pineyard holds with the voice platform, and how to add to it.
 *
 * Not `/billing`: that is Pineyard's ledger of what its customers hold. This is
 * one balance behind every one of them, and the thing that halts every
 * campaign at once when it reaches zero. The alert above the balance and the
 * banner on every other page both come from the same `low` flag the API
 * computes against `WALLET_LOW_BALANCE_INR`.
 *
 * The balance is read live and may be unavailable; that renders as
 * unavailable, never as ₹0.
 */
export default async function WalletPage() {
  const [wallet, config, topups] = await Promise.all([
    readWalletOrNull(),
    tolerate(staffFetch<TopupConfig>('/api/admin/wallet/topup-config')),
    tolerate(staffFetch<TopupRow[]>('/api/admin/wallet/topups')),
  ]);

  if (config.data === null || topups.data === null) {
    return (
      <>
        <PageHeader
          title="Platform wallet"
          subtitle="Pineyard's balance with the voice platform, and the payment links minted against it."
        />
        <PendingRoute
          endpoint="GET /api/admin/wallet/topup-config"
          wouldShow="A form here that could not create a link would read as the platform refusing money."
          reason={config.reason ?? topups.reason}
        />
      </>
    );
  }

  const open = topups.data.filter(
    (row) =>
      !TERMINAL_TOPUP_STATUSES.includes(row.status) &&
      new Date(row.expires_at).getTime() > Date.now(),
  );

  return (
    <>
      <PageHeader
        title="Platform wallet"
        subtitle="Pineyard's balance with the voice platform, and the payment links minted against it. This is not a customer's ledger."
      />

      <SectionStack>
        <Section title="Balance">
          {wallet?.low ? <LowBalancePanel wallet={wallet} /> : null}
          <p className="text-[22px] font-semibold tabular-nums">
            {wallet ? (
              rupees(wallet.balance_inr)
            ) : (
              <span className="text-[var(--text-muted)]">Unavailable</span>
            )}
          </p>
          <p className="text-[12.5px] text-[var(--text-faint)]">
            {wallet
              ? `Alert floor ${rupees(wallet.threshold_inr)}. Read live from the platform.`
              : 'The platform did not answer. The number is not zero; it is unknown.'}
          </p>
        </Section>

        <Section
          title="Add money"
          description="Mint a payment link and pay it by UPI, card, or netbanking. GST is charged on top and is not credited."
        >
          <AddMoney config={config.data} openLinks={open} />
        </Section>

        <Section title="Recent top-ups">
          <TableFrame>
            <thead>
              <tr>
                <Th>Created</Th>
                <Th>To wallet</Th>
                <Th>Charged</Th>
                <Th>Status</Th>
                <Th>Expires</Th>
                <Th>Credited</Th>
                {/* Last, and narrow: the column is an action on the row rather
                    than a fact about it, so it sits after everything being
                    read rather than interrupting the figures. */}
                <Th align="right">Remove</Th>
              </tr>
            </thead>
            <tbody>
              {topups.data.length === 0 ? (
                <EmptyTableRow
                  colSpan={7}
                  title="No payment links yet"
                  hint="A link appears here the moment it is created, and stays as the record of what was paid."
                />
              ) : (
                topups.data.map((row) => (
                  <Tr key={row.payment_order_id}>
                    <Td>{date(row.created_at)}</Td>
                    <Td>{rupees(row.amount_rupees)}</Td>
                    <Td>{rupees(row.total_rupees)}</Td>
                    <Td>
                      <StatusPill tone={toneFor(row.status)}>{row.status}</StatusPill>
                    </Td>
                    <Td>{date(row.expires_at)}</Td>
                    <Td>{row.credited_at ? date(row.credited_at) : 'Not yet'}</Td>
                    <Td align="right">
                      <RemoveTopup topup={row} />
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>
        </Section>
      </SectionStack>
    </>
  );
}

function LowBalancePanel({ wallet }: { wallet: Wallet }) {
  return (
    <div role="alert" className="mb-3 border border-[var(--danger)]/40 p-3 text-[13px]">
      <p className="font-semibold text-[var(--danger)]">Wallet balance is critically low.</p>
      <p>
        {rupees(wallet.balance_inr)} remains, under the {rupees(wallet.threshold_inr)} floor. When
        it reaches zero every campaign on the platform halts on CREDIT_EXHAUSTED and no call is
        placed until money is added.
      </p>
    </div>
  );
}

function toneFor(status: TopupRow['status']): Tone {
  switch (status) {
    case 'CREDITED':
      return 'positive';
    case 'EXPIRED':
    case 'MISMATCH':
      return 'danger';
    case 'FAILED':
      return 'warning';
    case 'ATTEMPTED':
      return 'accent';
    default:
      return 'neutral';
  }
}

/**
 * A read this page can render without.
 *
 * Only "this API has no such route" is tolerated — the same line `/concurrency`
 * draws. Every other failure belongs on the error boundary.
 */
async function tolerate<T>(read: Promise<T>): Promise<{ data: T | null; reason: string | null }> {
  try {
    return { data: await read, reason: null };
  } catch (err) {
    if (err instanceof RouteNotServedError) return { data: null, reason: err.message };
    throw err;
  }
}
