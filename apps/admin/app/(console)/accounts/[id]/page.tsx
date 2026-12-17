import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { Value } from '@/components/ui/primitives';
import { Field, FieldGrid, Section, SectionStack } from '@/components/ui/section';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ApiError, RouteNotServedError, segment } from '@/lib/api';
import { credits, date, signedCredits } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type { AccountDetail, AccountTiers, TierRow } from '@/lib/types';
import { CreditForm } from './credit-form';
import { SuperAdminForm } from './super-admin-form';
import { TiersForm } from './tiers-form';

export const metadata = { title: 'Account — Pineyard staff console' };

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let account: AccountDetail;
  try {
    account = await staffFetch<AccountDetail>(`/api/admin/accounts/${segment(id)}`);
  } catch (err) {
    // A missing account is a 404 page, not the console's error box: the id is
    // wrong or the row is gone, and neither is a fault to report. A route the
    // API does not serve is also a 404 on the wire and is neither of those —
    // it belongs on the error boundary, saying so.
    if (err instanceof ApiError && err.status === 404 && !(err instanceof RouteNotServedError)) {
      notFound();
    }
    throw err;
  }

  /**
   * The tier surface, fetched beside the account rather than inside its
   * payload.
   *
   * Tolerated as absent: an API without these routes still renders a usable
   * account page, and this section says what it is missing rather than
   * disappearing. Only `RouteNotServedError` is treated that way — every other
   * failure belongs on the error boundary.
   */
  let tiers: AccountTiers | null = null;
  let catalogue: TierRow[] | null = null;
  try {
    [tiers, catalogue] = await Promise.all([
      staffFetch<AccountTiers>(`/api/admin/accounts/${segment(id)}/tiers`),
      staffFetch<TierRow[]>('/api/admin/tiers'),
    ]);
  } catch (err) {
    if (!(err instanceof RouteNotServedError)) throw err;
  }

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/accounts" className="text-[var(--accent)] hover:underline">
            ← Accounts
          </Link>
        }
        title={account.email}
        subtitle={account.name ?? 'No name on this account'}
      />

      <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <SectionStack>
          <Section title="Identity">
            <FieldGrid>
              <Field label="Email">{account.email}</Field>
              <Field label="Name">
                <Value>{account.name}</Value>
              </Field>
              {/* Shown because it is how staff match this row to the identity
                  provider's own console. */}
              <Field label="Clerk user id">
                <code className="text-[12px]">{account.clerk_user_id}</code>
              </Field>
              <Field label="Created">
                <Value>{date(account.created_at)}</Value>
              </Field>
            </FieldGrid>
          </Section>

          <Section
            title="Super admin"
            action={
              <Link
                href={`/super-admin-activity?${new URLSearchParams({ accountId: account.id })}`}
                className="text-[var(--accent)] hover:underline"
              >
                Super admin activity →
              </Link>
            }
            description="Owner-equivalent in every workspace on the platform, without being a member. Granting takes the typed email; every write made through it is listed under Super admin activity."
          >
            {/* Tolerated as absent, like the tier block below: a backend that
                does not send the flag cannot be answered for. "This account has
                the same access as any customer" is a claim about every
                workspace on the platform, and it would be made here on nothing
                at all. */}
            {account.is_super_admin === undefined ? (
              <PendingRoute
                endpoint="GET /api/admin/accounts/:id"
                wouldShow="Whether this account is a super admin is not shown, and the flag cannot be granted or revoked from here."
                reason="This API's account payload has no is_super_admin field."
              />
            ) : (
              <SuperAdminForm
                accountId={account.id}
                email={account.email}
                enabled={account.is_super_admin}
                grantedAt={account.super_admin_granted_at ?? null}
              />
            )}
          </Section>

          <Section
            title="Workspaces owned"
            shown={account.owned_workspaces.length}
            total={account.workspace_count}
          >
            <TableFrame>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th align="right">Members</Th>
                  <Th align="right">Agents</Th>
                  <Th align="right">Campaigns</Th>
                  <Th>Created</Th>
                </tr>
              </thead>
              <tbody>
                {account.owned_workspaces.length === 0 ? (
                  <EmptyTableRow
                    colSpan={5}
                    title="This account owns no workspace"
                    hint="It may still be a member of somebody else's — see Memberships below."
                  />
                ) : (
                  account.owned_workspaces.map((workspace) => (
                    <Tr key={workspace.id}>
                      <Td>
                        <Link
                          href={`/workspaces/${workspace.id}`}
                          className="font-medium text-[var(--accent)] hover:underline"
                        >
                          {workspace.name}
                        </Link>
                      </Td>
                      <Td align="right">{workspace.member_count}</Td>
                      <Td align="right">{workspace.agent_count}</Td>
                      <Td align="right">{workspace.campaign_count}</Td>
                      <Td>
                        <Value>{date(workspace.created_at)}</Value>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </TableFrame>
          </Section>

          <Section
            title="Memberships"
            shown={account.memberships.length}
            total={account.membership_count}
          >
            <TableFrame>
              <thead>
                <tr>
                  <Th>Workspace</Th>
                  <Th>Role</Th>
                  <Th>Joined</Th>
                </tr>
              </thead>
              <tbody>
                {account.memberships.length === 0 ? (
                  <EmptyTableRow
                    colSpan={3}
                    title="This account belongs to no workspace"
                    hint="Membership is granted from inside a workspace, by its owner or an admin."
                  />
                ) : (
                  account.memberships.map((membership) => (
                    <Tr key={membership.id}>
                      <Td>
                        <Link
                          href={`/workspaces/${membership.workspace.id}`}
                          className="text-[var(--accent)] hover:underline"
                        >
                          {membership.workspace.name}
                        </Link>
                      </Td>
                      <Td>
                        <span className="inline-flex items-center gap-1.5">
                          <StatusPill tone={membership.role === 'ADMIN' ? 'accent' : 'quiet'}>
                            {membership.role === 'ADMIN' ? 'Admin' : 'Member'}
                          </StatusPill>
                          {membership.is_owner ? <StatusPill>Owner</StatusPill> : null}
                        </span>
                      </Td>
                      <Td>
                        <Value>{date(membership.joined_at)}</Value>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </TableFrame>
          </Section>

          <Section
            title="Recent ledger"
            action={
              <Link
                href={`/billing?accountId=${account.id}`}
                className="text-[var(--accent)] hover:underline"
              >
                Full history
              </Link>
            }
          >
            <TableFrame>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Type</Th>
                  <Th align="right">Amount</Th>
                  <Th>Note</Th>
                  <Th>Reference</Th>
                </tr>
              </thead>
              <tbody>
                {account.recent_transactions.length === 0 ? (
                  <EmptyTableRow
                    colSpan={5}
                    title="Nothing has moved this balance yet"
                    hint="The balance beside this table was set without a ledger row, or the account has never been charged."
                  />
                ) : (
                  account.recent_transactions.map((row) => (
                    <Tr key={row.id}>
                      <Td>
                        <Value>{date(row.created_at)}</Value>
                      </Td>
                      <Td>
                        <StatusPill tone="quiet">{row.type}</StatusPill>
                      </Td>
                      <Td
                        align="right"
                        className={
                          row.amount.startsWith('-') ? '' : 'font-medium text-[var(--success)]'
                        }
                      >
                        {signedCredits(row.amount)}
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
          </Section>
        </SectionStack>

        <aside className="space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <p className="text-[11.5px] font-semibold tracking-[0.04em] text-[var(--text-muted)] uppercase">
              Credit balance
            </p>
            <p className="mt-1.5 text-[26px] leading-none font-semibold tabular-nums">
              {credits(account.credits)}
            </p>
          </div>

          <CreditForm accountId={account.id} balance={account.credits} />

          {tiers && catalogue ? (
            <TiersForm accountId={account.id} current={tiers} catalogue={catalogue} />
          ) : (
            <PendingRoute
              endpoint="GET /api/admin/accounts/:id/tiers"
              wouldShow="Which tiers this account holds, and at what rate, is not shown."
            />
          )}
        </aside>
      </div>
    </>
  );
}
