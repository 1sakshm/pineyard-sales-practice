import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Value } from '@/components/ui/primitives';
import { Section, SectionStack } from '@/components/ui/section';
import { StatusPill } from '@/components/ui/status-pill';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { RouteNotServedError } from '@/lib/api';
import { credits, date, signedCredits } from '@/lib/format';
import { EXPIRY_WINDOW_DAYS, renewsSoon } from '@/lib/renewals';
import { staffFetch } from '@/lib/staff';
import { PracticeBackfillControl } from './workspaces/[id]/practice-backfill';
import type {
  AgentRow,
  LedgerRow,
  Overview,
  Page,
  PhoneNumberRow,
  PracticePlatform,
  TierRow,
} from '@/lib/types';

export const metadata = { title: 'Overview — Pineyard staff console' };

const RECENT_LEDGER_ROWS = 6;

/**
 * What the platform holds, and what is waiting for somebody.
 *
 * Two halves, deliberately. The counts along the top are the state of the
 * platform; the list below is the subset of that state a person has to do
 * something about. A console that only reports totals leaves the reader to work
 * out which of them is a problem, and the answer is usually none of them — the
 * problems are the twelve unassigned agents and the DID that renews on Friday.
 *
 * Every tile and every row links to the page that owns the thing it names, so
 * the overview is never where work happens, only where it is found.
 */
export default async function OverviewPage() {
  const [overview, ledger, poolAgents, numbers, tiers, practice] = await Promise.all([
    staffFetch<Overview>('/api/admin/overview'),
    staffFetch<Page<LedgerRow>>(`/api/admin/credit-transactions?limit=${RECENT_LEDGER_ROWS}`),
    staffFetch<AgentRow[]>('/api/admin/agents?assigned=false'),
    // These two are tolerated as unserved rather than fatal: the page is still
    // worth rendering without them, and it says which check it could not run.
    // Reporting "nothing needs action" because a route is missing is the one
    // answer this page must never give.
    tolerateMissingRoute(staffFetch<PhoneNumberRow[]>('/api/admin/phone-numbers')),
    tolerateMissingRoute(staffFetch<TierRow[]>('/api/admin/tiers')),
    tolerateMissingRoute(staffFetch<PracticePlatform>('/api/admin/practice/platform')),
  ]);

  const now = Date.now();

  const idle = numbers.data?.filter((number) => !number.workspace) ?? [];
  const pastDue = numbers.data?.filter((number) => number.past_due_since) ?? [];
  const expiring = numbers.data?.filter((number) => renewsSoon(number.next_renewal_at, now)) ?? [];

  const noDefaultTier = (tiers.data?.length ?? 0) > 0 && !tiers.data?.some((tier) => tier.is_default);

  const actions: Array<{ href: string; count: number; title: string; consequence: string }> = [];

  if (poolAgents.length > 0) {
    actions.push({
      href: '/agents?filter=pool',
      count: poolAgents.length,
      title: `${plural(poolAgents.length, 'agent')} unassigned`,
      consequence: 'An agent in the pool is visible to no workspace and can take no calls.',
    });
  }
  if (pastDue.length > 0) {
    actions.push({
      href: '/phone-numbers?filter=past-due',
      count: pastDue.length,
      title: `${plural(pastDue.length, 'number')} past due`,
      consequence: 'The rental was not paid. These are released if nothing changes.',
    });
  }
  if (expiring.length > 0) {
    actions.push({
      href: '/phone-numbers?filter=expiring',
      count: expiring.length,
      title: `${plural(expiring.length, 'number')} renewing within ${EXPIRY_WINDOW_DAYS} days`,
      consequence: 'Each renewal charges the renting workspace again at its captured price.',
    });
  }
  if (idle.length > 0) {
    actions.push({
      href: '/phone-numbers?filter=pool',
      count: idle.length,
      title: `${plural(idle.length, 'number')} in the pool`,
      consequence: 'Owned and paid for by the platform, rented by nobody.',
    });
  }
  if (practice.data?.kill_switch_on) {
    actions.push({
      href: '/workspaces?practice=live',
      count: 0,
      title: 'Sales Practice kill switch is on',
      consequence: 'Every practice call on the platform is refused until it is turned off in the backend environment.',
    });
  }
  if (noDefaultTier) {
    actions.push({
      href: '/tiers',
      count: 0,
      title: 'No default tier is set',
      consequence:
        'Every account without a tier of its own is offered no tiered voices at all.',
    });
  }

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="What the platform holds right now, and what is waiting for somebody."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Accounts" value={overview.accounts} href="/accounts" hint="Billing principals" />
        <Stat
          label="Workspaces"
          value={overview.workspaces}
          href="/workspaces"
          hint="Owned across every account"
        />
        <Stat
          label="Agents"
          value={overview.agents.total}
          href="/agents"
          hint={`${overview.agents.assigned} assigned · ${overview.agents.unassigned} in the pool`}
          alert={overview.agents.unassigned > 0}
        />
        <Stat
          label="Credits outstanding"
          value={credits(overview.credits_outstanding)}
          href="/billing"
          hint="Sum of every account balance"
        />
      </div>

      <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <SectionStack>
          <Section
            title="Needs action"
            action={
              actions.length > 0 ? (
                <span className="tabular-nums text-[var(--text-muted)]">
                  {actions.length} open
                </span>
              ) : null
            }
          >
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)]">
              {actions.length === 0 ? (
                <EmptyState
                  title="Nothing is waiting"
                  hint={
                    numbers.missing || tiers.missing
                      ? 'Every check this API answers came back clear. Some could not run — see below.'
                      : 'Every agent is assigned, every number is rented and paid, and a default tier is set.'
                  }
                />
              ) : (
                <ul>
                  {actions.map((action) => (
                    <li
                      key={action.href + action.title}
                      className="border-b border-[var(--border)] last:border-b-0"
                    >
                      <Link
                        href={action.href}
                        className="flex items-baseline gap-3 px-4 py-3 transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] hover:bg-[var(--surface)]"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-medium text-[var(--accent)]">
                            {action.title}
                          </span>
                          <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">
                            {action.consequence}
                          </span>
                        </span>
                        {action.count > 0 ? (
                          <span className="shrink-0 text-[15px] font-semibold tabular-nums">
                            {action.count}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              {/* A check that could not run is stated as such. "Nothing needs
                  action" and "this API does not serve the route that would
                  know" are opposite answers, and only one of them is good news. */}
              {numbers.missing || tiers.missing ? (
                <div className="border-t border-[var(--border)] px-4 py-3 text-[12.5px] text-[var(--warning)]">
                  {numbers.missing ? (
                    <p>
                      Numbers were not checked: this API does not serve{' '}
                      <code>GET /api/admin/phone-numbers</code>.
                    </p>
                  ) : null}
                  {tiers.missing ? (
                    <p>
                      The default tier was not checked: this API does not serve{' '}
                      <code>GET /api/admin/tiers</code>.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Section>

          <Section
            title="Recent credit movement"
            action={
              <Link href="/billing" className="text-[var(--accent)] hover:underline">
                Full ledger
              </Link>
            }
          >
            <TableFrame>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Account</Th>
                  <Th>Type</Th>
                  <Th align="right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {ledger.items.length === 0 ? (
                  <EmptyTableRow
                    colSpan={4}
                    title="Nothing has moved a balance yet"
                    hint="Grants, deductions and DID charges all land in this ledger."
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
                      {/* Signed as well as tinted: the direction of a movement
                          is never carried by colour alone. */}
                      <Td
                        align="right"
                        className={
                          row.amount.startsWith('-') ? '' : 'font-medium text-[var(--success)]'
                        }
                      >
                        {signedCredits(row.amount)}
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </TableFrame>
            {ledger.total > ledger.items.length ? (
              <p className="mt-2 text-[12.5px] text-[var(--text-muted)] tabular-nums">
                Newest {ledger.items.length} of {ledger.total} movements.
              </p>
            ) : null}
          </Section>
        </SectionStack>

        <SectionStack>
        <Section
          title="Sales Practice"
          action={
            <Link href="/workspaces?practice=on" className="text-[var(--accent)] hover:underline">
              Workspaces
            </Link>
          }
        >
          {practice.data ? (
            <div className="space-y-3">
              <PracticePlatformCard platform={practice.data} />
              <PracticeBackfillControl workspaceId={null} />
            </div>
          ) : (
            <p className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3 py-3 text-[12.5px] text-[var(--warning)]">
              Not checked: this API does not serve <code>GET /api/admin/practice/platform</code>.
            </p>
          )}
        </Section>

        <Section
          title="Campaigns by status"
          description="Every status the platform defines, whether or not anything is in it."
        >
          <ul className="rounded-[var(--radius-lg)] border border-[var(--border)]">
            {/* Rendered from the response's own keys, in the order the API sent
                them: a status the backend adds later appears here without a
                change, and one it reports as zero still appears rather than
                reading as nonexistent. */}
            {Object.entries(overview.campaigns).map(([status, count]) => (
              <li
                key={status}
                className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2 last:border-b-0"
              >
                <StatusPill tone={count > 0 ? 'neutral' : 'quiet'}>{status}</StatusPill>
                <span
                  className={`text-[14px] tabular-nums ${
                    count > 0 ? 'font-semibold' : 'text-[var(--text-faint)]'
                  }`}
                >
                  {count}
                </span>
              </li>
            ))}
          </ul>
        </Section>
        </SectionStack>
      </div>
    </>
  );
}

/**
 * The platform-wide practice state: the kill switch, the start throttle, and
 * live calls against the ceiling every workspace shares.
 */
function PracticePlatformCard({ platform }: { platform: PracticePlatform }) {
  const throttled = platform.starts_last_minute >= platform.starts_per_minute;
  const full = platform.live_total >= platform.max_concurrent;
  const rows: Array<{ label: string; value: React.ReactNode; warn?: boolean }> = [
    {
      label: 'Kill switch',
      value: platform.kill_switch_on ? (
        <StatusPill tone="danger">On — calls refused</StatusPill>
      ) : (
        <StatusPill tone="positive">Off</StatusPill>
      ),
    },
    {
      label: 'Live calls',
      value: `${platform.live_total} of ${platform.max_concurrent}`,
      warn: full,
    },
    {
      label: 'Starts this minute',
      value: `${platform.starts_last_minute} of ${platform.starts_per_minute}${throttled ? ' — throttled' : ''}`,
      warn: throttled,
    },
    {
      label: 'Workspaces',
      value: `${platform.workspaces.live} live · ${platform.workspaces.setup} in setup`,
    },
  ];

  return (
    <ul className="rounded-[var(--radius-lg)] border border-[var(--border)]">
      {rows.map((row) => (
        <li
          key={row.label}
          className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2 text-[13px] last:border-b-0"
        >
          <span className="text-[var(--text-muted)]">{row.label}</span>
          <span
            className={`tabular-nums ${row.warn ? 'font-medium text-[var(--warning)]' : 'font-medium'}`}
          >
            {row.value}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Stat({
  label,
  value,
  href,
  hint,
  alert = false,
}: {
  label: string;
  value: string | number;
  href: string;
  hint?: string;
  /** Marks a tile whose hint names something to act on. It is a weight change,
   *  not a colour change: the hint already says what the matter is. */
  alert?: boolean;
}) {
  return (
    <Link
      href={href}
      className="block rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
    >
      <p className="text-[11.5px] font-semibold tracking-[0.04em] text-[var(--text-muted)] uppercase">
        {label}
      </p>
      <p className="mt-1.5 text-[24px] leading-none font-semibold tabular-nums">{value}</p>
      {hint ? (
        <p
          className={`mt-1.5 text-[12px] ${
            alert ? 'font-medium text-[var(--warning)]' : 'text-[var(--text-faint)]'
          }`}
        >
          {hint}
        </p>
      ) : null}
    </Link>
  );
}

/** A route this API may not serve yet, kept apart from a route that failed.
 *  `missing` is the difference between "checked, clear" and "not checked". */
async function tolerateMissingRoute<T>(
  promise: Promise<T>,
): Promise<{ data: T | null; missing: boolean }> {
  try {
    return { data: await promise, missing: false };
  } catch (err) {
    if (err instanceof RouteNotServedError) return { data: null, missing: true };
    throw err;
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
