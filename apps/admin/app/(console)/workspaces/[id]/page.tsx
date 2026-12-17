import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shell/page-header';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { PendingRoute } from '@/components/ui/pending-route';
import { Value } from '@/components/ui/primitives';
import { Field, FieldGrid, Section, SectionStack } from '@/components/ui/section';
import { PlatformStatus, StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { ApiError, RouteNotServedError, segment } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { date } from '@/lib/format';
import { staffFetch } from '@/lib/staff';
import type {
  PracticeAuditPage,
  PracticeBilling,
  PracticeHealth,
  PracticeLead,
  PracticeLiveCall,
  PracticePersonaSummary,
  WorkspaceDetail,
  WorkspacePractice,
} from '@/lib/types';
import { practiceDashboardUrl } from '@/lib/dashboard';
import { practiceView } from '@/lib/practice';
import { MoveCampaign } from './move-campaign';
import { PracticeAuditLog } from './practice-audit';
import { PracticeEraseAgent } from './practice-erase';
import {
  PracticeBillingPanel,
  PracticeHealthPanel,
  PracticeLiveCalls,
  PracticePersonas,
} from './practice-ops';
import { SalesLeads, SalesPracticeSection } from './sales-practice-section';

/**
 * A Sales Practice read, fetched beside the workspace rather than inside it.
 *
 * Three outcomes, kept apart: the data; an API that does not serve the route
 * (`pending`, rendered as `PendingRoute`, never as "off" or as an empty
 * table); and any other API failure, stated inline so one panel's read cannot
 * take the whole workspace page down. A rejected token still goes to the login
 * screen via `staffFetch`, and a non-API failure still reaches the error
 * boundary.
 */
type Read<T> = { state: 'ok'; data: T } | { state: 'pending' } | { state: 'error'; message: string };

async function read<T>(path: string, failure: string): Promise<Read<T>> {
  try {
    return { state: 'ok', data: await staffFetch<T>(path) };
  } catch (err) {
    if (err instanceof RouteNotServedError) return { state: 'pending' };
    if (err instanceof ApiError) return { state: 'error', message: userMessage(err, failure) };
    throw err;
  }
}

export const metadata = { title: 'Workspace — Pineyard staff console' };

export default async function WorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let workspace: WorkspaceDetail;
  try {
    workspace = await staffFetch<WorkspaceDetail>(`/api/admin/workspaces/${segment(id)}`);
  } catch (err) {
    // Not `RouteNotServedError`: that is a 404 on the wire too, but it means
    // this API has no such endpoint, which is a fault to report rather than a
    // workspace that does not exist.
    if (err instanceof ApiError && err.status === 404 && !(err instanceof RouteNotServedError)) {
      notFound();
    }
    throw err;
  }

  const base = `/api/admin/workspaces/${segment(workspace.id)}/practice`;
  const [practice, leads, billing, health, liveCalls, personas, audit] = await Promise.all([
    read<WorkspacePractice>(base, 'Sales Practice could not be read.'),
    read<PracticeLead[]>(`${base}/leads?status=all`, 'The sales leads could not be read.'),
    read<PracticeBilling>(`${base}/billing`, 'Practice usage could not be read.'),
    read<PracticeHealth>(`${base}/health`, 'Practice health could not be read.'),
    read<PracticeLiveCall[]>(`${base}/live-calls`, 'The live calls could not be read.'),
    read<PracticePersonaSummary[]>(`${base}/personas`, 'The personas could not be read.'),
    read<PracticeAuditPage>(`${base}/audit?limit=25`, 'The activity log could not be read.'),
  ]);
  // Stamped here, on the server, and handed to the poller as a string: a
  // client clock read during render would differ between the two renders.
  const liveReadAt = new Date().toISOString();
  const status = practice.state === 'ok' ? practiceView(practice.data).status : undefined;
  const dashboardUrl = practiceDashboardUrl(workspace.id);

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/workspaces" className="text-[var(--accent)] hover:underline">
            ← Workspaces
          </Link>
        }
        title={workspace.name}
        subtitle="A workspace is where agents, numbers and campaigns live. Its owner's account carries the credits it spends."
      />

      <SectionStack>
        <Section
          title="Identity"
          action={
            <Link
              href={`/super-admin-activity?${new URLSearchParams({ workspaceId: workspace.id })}`}
              className="text-[var(--accent)] hover:underline"
            >
              Super admin activity →
            </Link>
          }
        >
          <FieldGrid>
            <Field label="Slug">
              <code className="text-[12px]">{workspace.slug}</code>
            </Field>
            <Field label="Owner">
              {workspace.owner ? (
                <Link
                  href={`/accounts/${workspace.owner.id}`}
                  className="text-[var(--accent)] hover:underline"
                >
                  {workspace.owner.email}
                </Link>
              ) : (
                // Stated, not smoothed over: a workspace whose owner row is
                // gone has nobody to bill and nobody who can administer it.
                <span className="text-[var(--danger)]">
                  An account that no longer exists
                </span>
              )}
            </Field>
            <Field label="Created">
              <Value>{date(workspace.created_at)}</Value>
            </Field>
            <Field label="Workspace id">
              <code className="text-[12px]">{workspace.id}</code>
            </Field>
          </FieldGrid>
        </Section>

        <Section
          title="Sales Practice"
          description="The AI role-play product: sales agents practise calls against personas, and sales leads run it from the dashboard. Staff set it up, choose its sales leads and set its limits."
          action={
            dashboardUrl ? (
              <a
                href={dashboardUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent)] hover:underline"
                title="Opens the lead dashboard. It needs a super admin sign-in there; the staff token grants nothing in the dashboard."
              >
                Open in dashboard →
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <span
                className="text-[var(--text-faint)]"
                title="Set DASHBOARD_URL for this console to link to the dashboard."
              >
                Dashboard link not configured
              </span>
            )
          }
        >
          <ReadOr
            read={practice}
            endpoint="GET /api/admin/workspaces/:id/practice"
            wouldShow="Without it this section cannot say whether Sales Practice is on for this workspace, so it shows neither on nor off rather than guessing."
          >
            {(data) => <SalesPracticeSection workspaceId={workspace.id} practice={data} />}
          </ReadOr>

          <Sub title="Sales leads">
            <ReadOr
              read={leads}
              endpoint="GET /api/admin/workspaces/:id/practice/leads"
              wouldShow="Without it this section cannot list who runs Sales Practice for this workspace, so it shows no list rather than an empty one."
            >
              {(data) => <SalesLeads workspaceId={workspace.id} leads={data} status={status} />}
            </ReadOr>
          </Sub>

          <Sub title="Usage and credits">
            <ReadOr
              read={billing}
              endpoint="GET /api/admin/workspaces/:id/practice/billing"
              wouldShow="Without it the console cannot say what practice has cost, so it shows nothing rather than zero."
            >
              {(data) => <PracticeBillingPanel billing={data} />}
            </ReadOr>
          </Sub>

          <Sub title="Health">
            <ReadOr
              read={health}
              endpoint="GET /api/admin/workspaces/:id/practice/health"
              wouldShow="Without it the console cannot say whether calls are failing or going unscored."
            >
              {(data) => <PracticeHealthPanel workspaceId={workspace.id} health={data} />}
            </ReadOr>
          </Sub>

          <Sub title="Live calls">
            <ReadOr
              read={liveCalls}
              endpoint="GET /api/admin/workspaces/:id/practice/live-calls"
              wouldShow="An empty table here would claim nobody is on a call."
            >
              {(data) => (
                <PracticeLiveCalls workspaceId={workspace.id} initial={data} readAt={liveReadAt} />
              )}
            </ReadOr>
          </Sub>

          <Sub title="Personas">
            <ReadOr
              read={personas}
              endpoint="GET /api/admin/workspaces/:id/practice/personas"
              wouldShow="An empty table here would claim the workspace has no personas."
            >
              {(data) => <PracticePersonas personas={data} />}
            </ReadOr>
          </Sub>

          {practice.state === 'ok' ? (
            <Sub title="Data erasure">
              <PracticeEraseAgent workspaceId={workspace.id} />
            </Sub>
          ) : null}

          <Sub title="Activity log">
            <ReadOr
              read={audit}
              endpoint="GET /api/admin/workspaces/:id/practice/audit"
              wouldShow="An empty log here would claim nobody has changed anything."
            >
              {(data) => <PracticeAuditLog workspaceId={workspace.id} initial={data} />}
            </ReadOr>
          </Sub>
        </Section>

        <Section title="Members" shown={workspace.members.length} total={workspace.member_count}>
          <TableFrame>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th>Name</Th>
                <Th>Role</Th>
                <Th>Joined</Th>
              </tr>
            </thead>
            <tbody>
              {workspace.members.length === 0 ? (
                <EmptyTableRow
                  colSpan={4}
                  title="This workspace has no members"
                  hint="Not even its owner, which means nobody can reach it from the product."
                />
              ) : (
                workspace.members.map((member) => (
                  <Tr key={member.id}>
                    <Td>
                      <Link
                        href={`/accounts/${member.account.id}`}
                        className="text-[var(--accent)] hover:underline"
                      >
                        {member.account.email}
                      </Link>
                    </Td>
                    <Td>
                      <Value>{member.account.name}</Value>
                    </Td>
                    <Td>
                      <span className="inline-flex items-center gap-1.5">
                        <StatusPill tone={member.role === 'ADMIN' ? 'accent' : 'quiet'}>
                          {member.role === 'ADMIN' ? 'Admin' : 'Member'}
                        </StatusPill>
                        {member.account.id === workspace.owner?.id ? (
                          <StatusPill>Owner</StatusPill>
                        ) : null}
                      </span>
                    </Td>
                    <Td>
                      <Value>{date(member.joined_at)}</Value>
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>
        </Section>

        <Section
          title="Agents"
          shown={workspace.agents.length}
          total={workspace.agent_count}
          action={
            <Link href="/agents" className="text-[var(--accent)] hover:underline">
              Assign from the pool
            </Link>
          }
        >
          <TableFrame>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Status</Th>
                <Th>Language</Th>
                <Th>Voice</Th>
                <Th>Platform id</Th>
              </tr>
            </thead>
            <tbody>
              {workspace.agents.length === 0 ? (
                <EmptyTableRow
                  colSpan={5}
                  title="No agent is assigned to this workspace"
                  hint="Agents live in one platform-wide pool; assignment is what makes one visible here."
                  action={
                    <Link
                      href="/agents?filter=pool"
                      className="text-[13px] text-[var(--accent)] hover:underline"
                    >
                      Assign one from the pool
                    </Link>
                  }
                />
              ) : (
                workspace.agents.map((agent) => (
                  <Tr key={agent.id}>
                    <Td className="font-medium">{agent.name}</Td>
                    <Td>
                      <PlatformStatus status={agent.status} />
                    </Td>
                    <Td>
                      <Value>{agent.language}</Value>
                    </Td>
                    <Td>
                      <Value>{agent.voice}</Value>
                    </Td>
                    <Td>
                      <code className="text-[12px]">{agent.external_id}</code>
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </TableFrame>
        </Section>

        <Section
          title="Campaigns"
          shown={workspace.campaigns.length}
          total={workspace.campaign_count}
        >
          <TableFrame>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Status</Th>
                <Th>Created</Th>
                <Th>Move</Th>
              </tr>
            </thead>
            <tbody>
              {workspace.campaigns.length === 0 ? (
                <EmptyTableRow
                  colSpan={4}
                  title="This workspace has no campaigns"
                  hint="Campaigns are created by the workspace's own members. Staff can move one in from another workspace."
                />
              ) : (
                workspace.campaigns.map((campaign) => (
                  <Tr key={campaign.id}>
                    <Td className="font-medium">{campaign.name}</Td>
                    <Td>
                      <PlatformStatus status={campaign.status} />
                    </Td>
                    <Td>
                      <Value>{date(campaign.created_at)}</Value>
                    </Td>
                    <Td>
                      <MoveCampaign campaign={campaign} sourceWorkspaceId={workspace.id} />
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

/** A sub-heading inside the Sales Practice section. */
function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 space-y-3">
      <h3 className="text-[13.5px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/** A read's data, or why there is none: a pending route or an inline error. */
function ReadOr<T>({
  read,
  endpoint,
  wouldShow,
  children,
}: {
  read: Read<T>;
  endpoint: string;
  wouldShow: string;
  children: (data: T) => React.ReactNode;
}) {
  if (read.state === 'ok') return <>{children(read.data)}</>;
  if (read.state === 'pending') {
    return (
      <PendingRoute
        endpoint={endpoint}
        wouldShow={wouldShow}
        reason="This needs a backend that serves the Sales Practice v2 staff routes."
      />
    );
  }
  return (
    <p role="alert" className="text-[13px] text-[var(--danger)]">
      {read.message}
    </p>
  );
}
