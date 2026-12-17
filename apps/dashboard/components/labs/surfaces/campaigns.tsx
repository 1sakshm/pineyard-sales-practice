'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Pagination } from '@heroui/react';
import CampaignsPage from '@/app/(dash)/campaigns/page';
import { StatusPill } from '@/app/(dash)/campaigns/status-pill';
import { AgentCell } from '@/components/campaigns/agent-cell';
import { PhoneCell } from '@/components/campaigns/phone-cell';
import {
  OutcomeCell,
  OutcomeLegend,
  ProgressCell,
  rosterOf,
} from '@/components/campaigns/outcome-cell';
import { RetryPolicySummary } from '@/components/campaigns/retry-policy-detail';
import { BucketChips } from '@/components/campaigns/bucket-chips';
import { buttonClass } from '@/components/ui/primitives';
import type { Campaign } from '@/lib/types';
import {
  CAMPAIGNS_PAGED,
  DecisionList,
  LabFrame,
  LabGroup,
  LabHeader,
  WS_PAGED_ID,
  useLabFetch,
} from './ops-fixtures';

/**
 * Lab: the campaigns list, Current beside Proposed. Dev only.
 *
 * Current frames render the shipped page against fixtures. The Proposed
 * frame is the same table — every cell is the real component — with the
 * page's Previous/Next pair replaced by HeroUI Pagination. The list has no
 * date filter today, so there is no DateRangePicker to show: the design adds
 * no features, and a filter the page does not have is a feature.
 */

/** Six a page here, so the control has pages to show without a 25-row frame;
 *  the app's page size is 25 and is not what this frame is about. */
const LAB_PAGE_SIZE = 6;

/** The list's table, verbatim from `app/(dash)/campaigns/page.tsx`, with the
 *  pager swapped. Cells are the shipped components. */
function ProposedList({ campaigns }: { campaigns: Campaign[] }) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(campaigns.length / LAB_PAGE_SIZE));
  const rows = campaigns.slice((page - 1) * LAB_PAGE_SIZE, page * LAB_PAGE_SIZE);

  return (
    <div className="px-8 py-7">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Campaigns</h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            Build a contact list, set the dialing window, and control when a campaign runs.
          </p>
        </div>
        <Link href="/campaigns/new" className={buttonClass('primary')}>
          New campaign
        </Link>
      </header>

      <div className="mb-4 flex flex-wrap gap-1">
        {['All', 'Draft', 'Running', 'Paused', 'Out of credits', 'Completed', 'Stopped'].map(
          (label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={i === 0}
              className={`h-8 rounded-[var(--radius)] px-2.5 text-[13px] transition-colors ${
                i === 0
                  ? 'bg-[var(--surface-hover)] font-medium text-[var(--text)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ),
        )}
      </div>

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
              <th className="px-3.5 py-2 font-medium">Name</th>
              <th className="px-3.5 py-2 font-medium">Status</th>
              <th className="px-3.5 py-2 font-medium">Agent</th>
              <th className="px-3.5 py-2 font-medium">Number</th>
              <th className="px-3.5 py-2 text-right font-medium">Contacts</th>
              <th className="w-[200px] px-3.5 py-2 font-medium">Outcome</th>
              <th className="px-3.5 py-2 font-medium">Progress</th>
              <th className="hidden px-3.5 py-2 font-medium xl:table-cell">Leads</th>
              <th className="hidden px-3.5 py-2 font-medium lg:table-cell">Retries</th>
              <th className="px-3.5 py-2 font-medium">Created</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((campaign) => (
              <tr
                key={campaign.id}
                className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)]"
              >
                <td className="px-3.5 py-2.5">
                  <Link
                    href={`/campaigns/${campaign.id}`}
                    className="font-medium hover:text-[var(--accent)]"
                  >
                    {campaign.name}
                  </Link>
                </td>
                <td className="px-3.5 py-2.5">
                  <StatusPill status={campaign.status} />
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  <AgentCell campaign={campaign} />
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  <PhoneCell campaign={campaign} />
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  {campaign.contactCount ?? 0}
                </td>
                <td className="px-3.5 py-2.5 align-middle">
                  <OutcomeCell outcomes={campaign.outcomes} total={rosterOf(campaign)} />
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  <ProgressCell outcomes={campaign.outcomes} total={rosterOf(campaign)} />
                </td>
                <td className="hidden px-3.5 py-2.5 xl:table-cell">
                  <BucketChips
                    leadBuckets={campaign.leadBuckets}
                    wonBuckets={campaign.wonBuckets ?? []}
                  />
                </td>
                <td className="hidden px-3.5 py-2.5 lg:table-cell">
                  <RetryPolicySummary policy={campaign} />
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  {new Date(campaign.createdAt).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t border-[var(--border)] px-3.5 py-2.5">
          <OutcomeLegend />
        </div>
      </div>

      {/* The swap: HeroUI Pagination where Previous / Next / "Page n of m" sat. */}
      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-[12.5px] text-[var(--text-muted)]">
          {campaigns.length} campaigns · page {page} of {pageCount}
        </span>
        <Pagination aria-label="Campaign pages">
          <Pagination.Content>
            <Pagination.Item>
              <Pagination.Previous
                isDisabled={page === 1}
                onPress={() => setPage((p) => Math.max(1, p - 1))}
              >
                <Pagination.PreviousIcon />
                Previous
              </Pagination.Previous>
            </Pagination.Item>
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <Pagination.Item key={n}>
                <Pagination.Link
                  isActive={n === page}
                  aria-label={`Page ${n}`}
                  aria-current={n === page ? 'page' : undefined}
                  onPress={() => setPage(n)}
                >
                  {n}
                </Pagination.Link>
              </Pagination.Item>
            ))}
            <Pagination.Item>
              <Pagination.Next
                isDisabled={page === pageCount}
                onPress={() => setPage((p) => Math.min(pageCount, p + 1))}
              >
                Next
                <Pagination.NextIcon />
              </Pagination.Next>
            </Pagination.Item>
          </Pagination.Content>
        </Pagination>
      </div>
    </div>
  );
}

export function CampaignsSurface() {
  useLabFetch();

  return (
    <div className="px-8 py-7">
      <LabHeader
        title="Surface: campaigns list"
        note="The shipped list against fixtures, then the same table with HeroUI Pagination. Every request is answered by the lab; nothing reaches the backend."
      />

      <LabGroup title="Current" note="app/(dash)/campaigns/page.tsx as shipped." />

      <LabFrame label="Current — six campaigns, ADMIN" pathname="/campaigns">
        <CampaignsPage />
      </LabFrame>

      <LabFrame label="Current — same list, MEMBER" pathname="/campaigns" role="MEMBER">
        <CampaignsPage />
      </LabFrame>

      <LabFrame
        label="Current — the pager as shipped (28 campaigns, page 2 of 2)"
        pathname="/campaigns"
        workspaceId={WS_PAGED_ID}
        search="page=2"
      >
        <CampaignsPage />
      </LabFrame>

      <LabFrame label="Current — empty state (filter with no matches)" pathname="/campaigns" search="status=STOPPED">
        <CampaignsPage />
      </LabFrame>

      <LabGroup
        title="Proposed"
        note="Same table, same cells. The pager is HeroUI Pagination. No Bar Visualizer: the list carries counts, not audio, and the design allows the visualizer only on a live signal."
      />

      <LabFrame label="Proposed — HeroUI Pagination under the shipped table" pathname="/campaigns">
        <ProposedList campaigns={CAMPAIGNS_PAGED} />
      </LabFrame>

      <DecisionList
        used={[
          'HeroUI Pagination (Previous, numbered pages, Next), controlled by the page state the URL already carries.',
          'StatusPill, AgentCell, PhoneCell, OutcomeCell, ProgressCell, BucketChips, RetryPolicySummary, OutcomeLegend — the shipped cells, unchanged.',
        ]}
        changes={[
          'The Previous / Next pair and the "Page n of m" caption become one Pagination control; the count moves to its left.',
          'Lab only: six rows a page so the control has pages to show. The app keeps 25.',
        ]}
        stays={[
          'The table, its columns and its responsive hiding rules (Leads at xl, Retries at lg).',
          'The status filter chips, the URL-carried filter and page, the empty states, the MEMBER copy.',
          'The running campaign’s progress: the outcome bar and the counts as today. No Bar Visualizer — there is no live audio signal on a list.',
          'No date filter is added: the list has none today and the wave adds no features.',
        ]}
      />
    </div>
  );
}
