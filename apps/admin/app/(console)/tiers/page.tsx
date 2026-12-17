import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { Value } from '@/components/ui/primitives';
import { PlatformStatus } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ToolbarNote } from '@/components/ui/toolbar';
import { RouteNotServedError } from '@/lib/api';
import { credits, date } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { TierRow } from '@/lib/types';
import { DefaultCell } from './default-cell';
import { IncrementCell } from './increment-cell';
import { PriceCell } from './price-cell';
import { SyncButton } from './sync-button';

export const metadata = { title: 'Tiers — Pineyard staff console' };

/**
 * The voice tier catalogue and what it costs.
 *
 * The catalogue itself is the platform's — synced, never authored here. What
 * this page owns is everything the platform does not send: the per-minute list
 * price, and which tier an account with no plan of its own falls back to.
 *
 * A tier carries two numbers, and neither describes a bill without the other:
 * the list price per minute, and the **billing increment** a call's duration is
 * rounded up to before that price is applied. They sit side by side for that
 * reason. An unset increment is per-second billing — the increment of one —
 * and is rendered in words rather than left blank.
 *
 * The one banner worth having is the missing default. With no default tier,
 * every account that was never explicitly assigned one holds **nothing** — no
 * tiered voice is offered to them at all. That is deliberate (the alternative
 * prices somebody's calls off an arbitrary row) but it is invisible from the
 * customer's side, so it is stated here, above the table, where the person who
 * can fix it is looking.
 */
export default async function TiersPage() {
  let tiers: TierRow[] | null = null;
  let pendingReason: string | null = null;

  try {
    tiers = await staffFetch<TierRow[]>('/api/admin/tiers');
  } catch (err) {
    // Only "this API has no such route" reads as pending. Everything else
    // belongs on the error boundary rather than under a reassuring heading —
    // an empty catalogue and a missing endpoint are very different facts.
    if (err instanceof RouteNotServedError) {
      pendingReason = err.message;
    } else {
      throw err;
    }
  }

  if (tiers === null) {
    return (
      <>
        <PageHeader
          title="Tiers"
          subtitle="What the platform sells, what Pineyard charges for it, and who falls back to what."
        />
        <PendingRoute
          endpoint="GET /api/admin/tiers"
          wouldShow="An empty table here would read as “the platform sells nothing”, which is a different and much more alarming claim."
          reason={pendingReason}
        />
      </>
    );
  }

  const currentDefault = tiers.find((tier) => tier.is_default) ?? null;
  const priced = (tier: TierRow) =>
    tier.default_price_credits_per_min !== null && tier.status === 'ACTIVE';

  return (
    <>
      <PageHeader
        title="Tiers"
        subtitle="What the platform sells, what Pineyard charges for it, and who falls back to what. An unpriced tier is not free — it cannot be used at all."
        actions={<SyncButton mirrored={tiers.length} />}
      />

      {tiers.length > 0 && !currentDefault ? (
        <ToolbarNote>
          No default tier is set. Every account without a tier of its own is offered no tiered
          voices at all — pick a default below.
        </ToolbarNote>
      ) : null}

      <TableFrame>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Slug</Th>
            <Th>Status</Th>
            <Th>List price (credits / min)</Th>
            <Th>Billing increment</Th>
            <Th align="right">Accounts</Th>
            <Th>Fallback</Th>
            <Th>Last synced</Th>
          </tr>
        </thead>
        <tbody>
          {tiers.length === 0 ? (
            <EmptyTableRow
              colSpan={8}
              title="No tiers are mirrored yet"
              hint="The catalogue is the platform's and is never authored here. Sync it to pull the tiers this platform offers."
            />
          ) : (
            tiers.map((tier) => (
              <Tr key={tier.id}>
                <Td className="font-medium">{tier.name}</Td>
                <Td>
                  <code className="text-[12px]">{tier.slug}</code>
                </Td>
                <Td>
                  {/* Words, not colour alone. A retired tier keeps its accounts
                      and its price; what it loses is the ability to be assigned
                      to anybody new. */}
                  <PlatformStatus status={tier.status} />
                </Td>
                <Td>
                  <PriceCell
                    tierId={tier.id}
                    tierName={tier.name}
                    price={tier.default_price_credits_per_min}
                    accountCount={tier.account_count}
                  />
                </Td>
                <Td>
                  <IncrementCell
                    tierId={tier.id}
                    tierName={tier.name}
                    increment={tier.billing_increment_secs}
                    accountCount={tier.account_count}
                  />
                </Td>
                <Td align="right">{tier.account_count}</Td>
                <Td>
                  <DefaultCell
                    tierId={tier.id}
                    tierName={tier.name}
                    isDefault={tier.is_default}
                    priceable={priced(tier)}
                    currentDefaultName={currentDefault?.name ?? null}
                    // No endpoint counts accounts holding no tier of their own —
                    // summing `account_count` would count an account twice for
                    // every tier it holds. A wrong number in a confirm step is
                    // worse than no number, so the dialog says "every account
                    // with no tier of its own" and leaves it at that.
                    unassignedAccounts={null}
                  />
                </Td>
                <Td>
                  <Value>{date(tier.last_synced_at)}</Value>
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>

      <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        A list price is what an account pays unless it has been given its own rate on the
        account page. Changing it moves everyone on the tier who has not. An unpriced tier
        reads <Value>{null}</Value> and cannot be used at all — it is not free.
      </p>
      <p className="mt-1 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        A billing increment rounds a call&rsquo;s duration <strong className="font-medium text-[var(--text)]">up</strong>{' '}
        before the rate is applied, so a 47-second call on a 60-second increment bills a full
        minute. Per second means no rounding. Like the price, it is a standing setting: changing
        it moves everyone on the tier without an increment of their own, and an account that must
        not move is given one on its account page.
      </p>
      <p className="mt-1 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        Both are charged: calls are priced against the tier they were launched under, and every
        charge records the seconds it was billed for alongside the seconds the call ran. Rates are
        formatted as {credits('1234.5')} credits.
      </p>
    </>
  );
}
