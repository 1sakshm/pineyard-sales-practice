import Link from 'next/link';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { RouteNotServedError } from '@/lib/api';
import { staffFetch } from '@/lib/staff';
import type { ConcurrencyOverview, PracticePlatform } from '@/lib/types';
import { LimitCell } from './limit-cell';

export const metadata = { title: 'Concurrency — Pineyard staff console' };

/**
 * How much calling capacity Pineyard has, and how it has been divided.
 *
 * The third resold resource, after DIDs and tiers: the platform sells Pineyard a
 * pool of simultaneous calls, and Pineyard sells slices of it to accounts.
 *
 * Two claims on this page are load-bearing rather than decorative.
 *
 * **The pool may be unavailable, and that is not an error page.** It is read
 * live from the platform; an allotment is Pineyard's own commercial decision and
 * does not need the supplier to answer, so staff must still be able to see and
 * change allotments while it is unreachable. It renders as unavailable — never
 * as zero, which would read as "the platform has no capacity".
 *
 * **Overcommitting is stated, not prevented.** Allotting 150 lines out of a
 * pool of 100 is a legitimate strategy: not every account dials at once. The
 * API does not refuse it and neither does this page — it says so, the way the
 * customer's billing projection states a shortfall rather than blocking a
 * rental.
 */
export default async function ConcurrencyPage() {
  let overview: ConcurrencyOverview | null = null;
  let pendingReason: string | null = null;

  try {
    overview = await staffFetch<ConcurrencyOverview>('/api/admin/concurrency');
  } catch (err) {
    // Only "this API has no such route" reads as pending. Everything else
    // belongs on the error boundary: an empty table and a missing endpoint are
    // very different facts about the platform.
    if (err instanceof RouteNotServedError) {
      pendingReason = err.message;
    } else {
      throw err;
    }
  }

  // Sales Practice draws its calls from the same pool, under a ceiling of its
  // own. Tolerated as unserved: the page is still the allotment page without it.
  let practice: PracticePlatform | null = null;
  let practiceMissing = false;
  try {
    practice = await staffFetch<PracticePlatform>('/api/admin/practice/platform');
  } catch (err) {
    if (err instanceof RouteNotServedError) practiceMissing = true;
    else throw err;
  }

  return (
    <>
      <PageHeader
        title="Concurrency"
        subtitle="How many calls the platform lets Pineyard run at once, and who is allotted what."
      />

      {overview === null ? (
        <PendingRoute
          endpoint="GET /api/admin/concurrency"
          wouldShow="An empty table here would read as “no account can place a call”, which is a different and much more alarming claim."
          reason={pendingReason}
        />
      ) : (
        <>
          <Pool overview={overview} />
          <PracticeRow practice={practice} missing={practiceMissing} />

          <TableFrame>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th>In use</Th>
                <Th>Simultaneous calls</Th>
              </tr>
            </thead>
            <tbody>
              {overview.accounts.length === 0 ? (
                <EmptyTableRow
                  colSpan={3}
                  title="No accounts yet"
                  hint="An account is created the first time somebody signs in to the product; there is nothing to allot capacity to."
                />
              ) : (
                overview.accounts.map((account) => (
                  <Tr key={account.id}>
                    <Td>
                      {/* Linked, as every other listing links an account: the
                          allotment and the balance are read together often
                          enough that a dead end here is a page reload. */}
                      <Link
                        href={`/accounts/${account.id}`}
                        className="block font-medium text-[var(--accent)] hover:underline"
                      >
                        {account.email}
                      </Link>
                      {account.name ? (
                        <span className="block text-[12px] text-[var(--text-faint)]">
                          {account.name}
                        </span>
                      ) : null}
                    </Td>
                    <Td>
                      <span className="tabular-nums">
                        {account.in_flight} / {account.resolved_concurrency}
                      </span>
                    </Td>
                    <Td>
                      <LimitCell
                        accountId={account.id}
                        limit={account.concurrency_limit}
                        resolved={account.resolved_concurrency}
                        defaultConcurrency={overview.default_concurrency}
                      />
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>
        </>
      )}
    </>
  );
}

function Pool({ overview }: { overview: ConcurrencyOverview }) {
  const { pool, allotted, overcommitted, headroom, default_concurrency } = overview;

  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
      {pool === null ? (
        /* Unavailable, and said as such. A zero here would be a claim about
           the platform's capacity that nobody has verified. */
        <p className="text-[13px] text-[var(--warning)]">
          The platform&rsquo;s call pool could not be read just now, so the figures below cannot be
          compared against it. Allotments are still shown and can still be changed — they are
          Pineyard&rsquo;s to set and do not depend on the platform answering.
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Figure
            label="Platform pool"
            value={pool.limit === null ? 'Unlimited' : String(pool.limit)}
            hint={pool.limit === null ? 'The partner account is uncapped' : 'Simultaneous calls'}
          />
          <Figure label="In use now" value={String(pool.active)} hint="Across the whole platform" />
          <Figure label="Allotted" value={String(allotted)} hint="Summed across every account" />
          <Figure
            label={overcommitted && overcommitted > 0 ? 'Overcommitted' : 'Unallotted'}
            value={
              overcommitted && overcommitted > 0
                ? `+${overcommitted}`
                : headroom === null
                  ? '—'
                  : String(headroom)
            }
            hint={
              overcommitted && overcommitted > 0
                ? 'More allotted than the pool holds'
                : 'Left to allot'
            }
          />
        </dl>
      )}

      {overcommitted !== null && overcommitted > 0 ? (
        <p className="mt-3 text-[12.5px] text-[var(--warning)]">
          {allotted} lines are allotted out of a pool of {pool?.limit}. That is allowed — not every
          account dials at once — but if enough of them do, the platform will start refusing calls
          and campaigns will pause rather than dial.
        </p>
      ) : null}

      <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">
        An account with no allotment of its own gets {default_concurrency}.
        {default_concurrency === 0
          ? ' That is zero, so no unallotted account can place a call at all.'
          : ''}
      </p>
    </div>
  );
}

/**
 * Sales Practice's share of the pool. Each workspace has a live-call cap, and
 * the platform has a ceiling over all of them (`PRACTICE_MAX_CONCURRENT`). The
 * caps adding up past the ceiling is stated, not prevented, for the same
 * reason allotments may overcommit the pool.
 */
function PracticeRow({
  practice,
  missing,
}: {
  practice: PracticePlatform | null;
  missing: boolean;
}) {
  if (!practice) {
    return missing ? (
      <p className="mb-4 text-[12.5px] text-[var(--text-faint)]">
        Sales Practice not shown: this API does not serve <code>GET /api/admin/practice/platform</code>.
      </p>
    ) : null;
  }

  const over = practice.live_call_cap_total - practice.max_concurrent;

  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="text-[13px] font-medium">Sales Practice</p>
      <dl className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Figure
          label="Practice ceiling"
          value={String(practice.max_concurrent)}
          hint="Practice calls at once, platform-wide"
        />
        <Figure label="Live now" value={String(practice.live_total)} hint="Practice calls in progress" />
        <Figure
          label="Workspace caps"
          value={String(practice.live_call_cap_total)}
          hint={`Summed over ${practice.workspaces.live} live ${practice.workspaces.live === 1 ? 'workspace' : 'workspaces'}`}
        />
        <Figure
          label={over > 0 ? 'Caps over ceiling' : 'Ceiling headroom'}
          value={over > 0 ? `+${over}` : String(-over)}
          hint={over > 0 ? 'Caps the ceiling cannot honour at once' : 'Unclaimed by any cap'}
        />
      </dl>
      {over > 0 ? (
        <p className="mt-3 text-[12.5px] text-[var(--warning)]">
          The live workspaces&rsquo; caps add up to {practice.live_call_cap_total} calls against a
          ceiling of {practice.max_concurrent}. That is allowed, but when enough of them practise at
          once, starts are refused with &ldquo;the platform is busy&rdquo; before any workspace reaches
          its own cap.
        </p>
      ) : null}
      {practice.kill_switch_on ? (
        <p className="mt-3 text-[12.5px] font-medium text-[var(--danger)]">
          The practice kill switch is on: every practice call is refused.
        </p>
      ) : null}
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div>
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 text-[19px] font-semibold tabular-nums tracking-[-0.01em]">{value}</dd>
      <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{hint}</p>
    </div>
  );
}
