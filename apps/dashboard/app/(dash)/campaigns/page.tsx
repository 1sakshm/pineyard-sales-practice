'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { buttonClass } from '@/components/ui/primitives';
import type { Campaign, CampaignLeadBuckets, CampaignStatus } from '@/lib/types';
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
import { CampaignFunnelLine } from '@/components/campaigns/campaign-funnel';
import { isInboundOnly } from '@/lib/campaigns/inbound';
import { PagePager } from '@/components/campaigns/page-pager';
import { StatusPill } from './status-pill';

/**
 * The workspace's campaigns.
 *
 * The filter and the page live in the **query string**, so a filtered view is
 * a link somebody can send and the back button walks the reader's own path —
 * the rule the calls page already keeps.
 *
 * Defaults are omitted from the URL rather than written into it, so the
 * canonical address of this page is a bare `/campaigns` and two readers
 * looking at the same thing have the same link.
 */

const FILTERS: { label: string; value: CampaignStatus | 'ALL' }[] = [
  { label: 'All', value: 'ALL' },
  { label: 'Draft', value: 'DRAFT' },
  { label: 'Running', value: 'RUNNING' },
  { label: 'Paused', value: 'PAUSED' },
  // Its own filter, not folded into Paused. Nobody chose this one and the
  // remedy is on another page, so a reader looking for the campaigns that
  // stopped on their own must be able to ask for exactly those.
  { label: 'Out of credits', value: 'CREDIT_EXHAUSTED' },
  { label: 'Completed', value: 'COMPLETED' },
  { label: 'Stopped', value: 'STOPPED' },
];

const FILTER_VALUES = FILTERS.map((filter) => filter.value);

/** Client-side: the list endpoint answers the whole workspace in one query
 *  and deliberately does not page, so the page is a slice of what arrived. */
const PAGE_SIZE = 25;

/** The lead-bucket readout's first computation of the day can outlast the
 *  default timeout; once computed it is shared and answers at once. */
const LEAD_BUCKETS_TIMEOUT_MS = 60_000;

/** While the readout says it is refreshing: ask again this often, this many
 *  times at most. A recount takes up to about half a minute. */
const LEAD_BUCKETS_RECHECK_MS = 15_000;
const LEAD_BUCKETS_RECHECKS = 3;

function CampaignsPageInner() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();

  /**
   * Validated before it is accepted, and an unknown value falls back rather
   * than refusing to render: this arrives from a URL somebody may have shared
   * or hand-edited, and a page that will not draw punishes a reader who never
   * typed it.
   */
  const raw = params.get('status');
  const filter = (FILTER_VALUES as string[]).includes(raw ?? '')
    ? (raw as CampaignStatus | 'ALL')
    : 'ALL';

  // Floored as well as clamped: `?page=2.7` would otherwise slice on a
  // fractional offset and show a page nobody asked for.
  const page = Math.max(1, Math.floor(Number(params.get('page') ?? '1')) || 1);

  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  /**
   * The workspace a response must still be for to be painted. Switching
   * workspaces does not navigate, so this component is never unmounted and a
   * request for the workspace just left can resolve afterwards and paint its
   * campaigns under the new one.
   */
  const current = useRef<string | undefined>(workspaceId);
  current.current = workspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const requested = workspaceId;

    try {
      setError(null);
      // Filtered server-side rather than in the browser, so the rows and the
      // count are the same answer. `include=outcomes` leaves the lead buckets
      // out of this request — see the effect below for where they come from.
      const search = new URLSearchParams();
      if (filter !== 'ALL') search.set('status', filter);
      search.set('include', 'outcomes');
      const data = await api<{ campaigns: Campaign[] }>(
        `/api/workspaces/${requested}/campaigns?${search}`,
      );
      if (current.current !== requested) return;
      setCampaigns(data.campaigns);
    } catch (err) {
      if (current.current !== requested) return;
      setCampaigns(null);
      setError(userMessage(err, 'Could not load campaigns.'));
    } finally {
      if (current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, filter]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  /**
   * The lead-bucket chips, read apart from the rows.
   *
   * Asked for with the list, they re-read the extraction of every reached call
   * in every sorting campaign, and on a workspace that dials thousands of
   * reached calls a day that ran past the request timeout — taking the whole
   * table with it. The backend now keeps them as one readout per workspace,
   * shared by everyone looking and refreshed behind the scenes, so this is
   * usually instant. The first computation can still be slow, so it gets a
   * minute rather than the default twenty seconds, and the rows never wait
   * for it.
   *
   * Silent on failure: the chips are a summary beside the table, the rows are
   * already drawn, and a banner for the side cell would read as the page
   * having failed. Every status tab draws from the same readout, so this
   * follows the workspace, not the filter.
   *
   * The readout may be a few minutes old, served at once while the backend
   * recounts behind it; it says `refreshing` when so. The page then asks again
   * shortly, a few times at most, rather than leave the old counts beside a
   * live outcome bar until somebody reloads.
   *
   * Aborted when the workspace changes or the page is left: with a minute's
   * budget, a request for the workspace the reader just left would otherwise
   * keep its socket until it answered. The `active` flag stops the write; the
   * abort stops the request.
   */
  const [leadBuckets, setLeadBuckets] = useState<Record<string, CampaignLeadBuckets> | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    const requested = workspaceId;
    const controller = new AbortController();
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLeadBuckets(null);

    const read = (retriesLeft: number) => {
      api<{ leadBuckets: Record<string, CampaignLeadBuckets>; refreshing?: boolean }>(
        `/api/workspaces/${requested}/campaigns/lead-buckets`,
        { timeoutMs: LEAD_BUCKETS_TIMEOUT_MS, signal: controller.signal },
      ).then(
        (data) => {
          if (!active || current.current !== requested) return;
          setLeadBuckets(data?.leadBuckets ?? null);
          if (data?.refreshing && retriesLeft > 0) {
            timer = setTimeout(() => read(retriesLeft - 1), LEAD_BUCKETS_RECHECK_MS);
          }
        },
        () => {},
      );
    };
    read(LEAD_BUCKETS_RECHECKS);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [api, workspaceId]);

  /**
   * `replace` for a filter edit — a change to the view the reader is already
   * looking at, where pushing would bury the page they arrived from. `push`
   * for turning a page, which is somewhere to come back from.
   */
  const navigate = useCallback(
    (next: { filter: CampaignStatus | 'ALL'; page: number }, mode: 'push' | 'replace') => {
      const search = new URLSearchParams();
      if (next.filter !== 'ALL') search.set('status', next.filter);
      if (next.page > 1) search.set('page', String(next.page));

      const url = `/campaigns${search.toString() ? `?${search}` : ''}`;
      if (mode === 'push') router.push(url);
      else router.replace(url);
    },
    [router],
  );

  if (!activeWorkspace) return null;

  const total = campaigns?.length ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = (campaigns ?? []).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="px-8 py-7">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Campaigns</h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {isAdmin
              ? 'Build a contact list, set the dialing window, and control when a campaign runs.'
              : 'Campaigns in this workspace. Only admins can make changes.'}
          </p>
        </div>
        {/* A link, not a button that opens a dialog: creating a campaign is a
            page of decisions with consequences, so it is addressable, it
            survives a reload, and it can be sent to somebody. */}
        {isAdmin ? (
          <Link href="/campaigns/new" className={buttonClass('primary')}>
            New campaign
          </Link>
        ) : null}
      </header>

      <div className="mb-4 flex flex-wrap gap-1">
        {FILTERS.map(({ label, value }) => (
          <button
            key={value}
            // Back to page one: page 4 of the old filter names nothing under
            // the new one and would render as an empty page.
            onClick={() => navigate({ filter: value, page: 1 }, 'replace')}
            aria-pressed={filter === value}
            className={`h-8 rounded-[var(--radius)] px-2.5 text-[13px] transition-colors ${
              filter === value
                ? 'bg-[var(--surface-hover)] font-medium text-[var(--text)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="status"
          className="mb-5 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {error}{' '}
          <button type="button" onClick={() => void load()} className="underline underline-offset-2">
            Try again
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="flex justify-center py-16 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : error ? null : rows.length > 0 ? (
        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          {/* The row is wider than the viewport and that is not a fault to
              design away — nine facts about a campaign is what the row is for.
              `overflow-hidden` on the card clipped the overflow instead of
              offering it, so `Created` was unreachable at every width and
              nothing on screen said a column had been cut off. The scroll
              lives on this inner element so the card keeps its rounded corners
              and the legend below stays put while the columns move. */}
          <div className="overflow-x-auto">
            {/* Below this the columns would compress to the point of wrapping
                every cell onto four lines, which is the shape the scroll
                exists to replace. */}
            <table className="w-full min-w-[1040px] text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
                {/* Name and status are one column, and agent and number are
                    another. Both pairs identify rather than measure, and a
                    status pill or a DID is narrow enough that its own column
                    was mostly the padding either side of it. Stacking the
                    quieter half under the louder one buys back the width the
                    columns that carry numbers were being squeezed out of. */}
                <th className="px-3.5 py-2 font-medium">Campaign</th>
                <th className="px-3.5 py-2 font-medium">Agent</th>
                <th className="px-3.5 py-2 text-right font-medium">Contacts</th>
                {/* The outcome mix, its progress, and the policy that decides
                    how many times each contact hears from us. */}
                <th className="w-[200px] px-3.5 py-2 font-medium">Outcome</th>
                <th className="px-3.5 py-2 font-medium">Progress</th>
                {/* Empty on every row of a workspace that sorts nothing, which
                    is the common case — but a column that appeared and
                    disappeared would move every heading beside it between two
                    otherwise identical pages. */}
                <th className="hidden px-3.5 py-2 font-medium xl:table-cell">Leads</th>
                {/* First to go on a narrow screen: it is the only column that
                    describes configuration rather than what has happened. */}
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
                  <td className="px-3.5 py-2.5 align-top">
                    <div className="flex flex-col items-start gap-1">
                      {/* One line, because the column now scrolls rather than
                          compresses. Wrapped, the longest name in a workspace
                          set the height of every row beside it. */}
                      <Link
                        href={`/campaigns/${campaign.id}`}
                        className="whitespace-nowrap font-medium hover:text-[var(--accent)]"
                      >
                        {campaign.name}
                      </Link>
                      <StatusPill status={campaign.status} />
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 align-top text-[var(--text-muted)]">
                    <div className="flex flex-col items-start gap-0.5 whitespace-nowrap">
                      <AgentCell campaign={campaign} />
                      {/* Under the agent rather than beside it: the pair reads
                          as "this agent, from this number", which is one fact
                          about how the campaign dials. */}
                      <span className="text-[12px]">
                        <PhoneCell campaign={campaign} />
                      </span>
                    </div>
                  </td>
                  {/* `rosterOf`, not `contactCount`: that counts every
                      CampaignContact row including the ones an operator
                      removed, while the ring and the progress fraction beside
                      it both partition `totalContacts`, which a removal
                      decrements. Two roster sizes on one row — 1500 here and
                      456/1498 three columns along — is a row nobody can
                      check against itself. */}
                  <td className="px-3.5 py-2.5 text-right align-top tabular-nums">
                    {rosterOf(campaign)}
                  </td>
                  <td className="px-3.5 py-2.5 align-top">
                    <OutcomeCell outcomes={campaign.outcomes} total={rosterOf(campaign)} type={campaign.type} />
                    {/* The funnel in one line, under the ring it extends. Not on a
                        campaign that only answers: it dials nobody. Qualified
                        and Won come from the shared readout, the same one the
                        chips read: the list's own rows carry no `leadBuckets`
                        (`?include=outcomes`), so read off the row alone the
                        line ends at Connected on every campaign. */}
                    {isInboundOnly(campaign) ? null : (
                      <CampaignFunnelLine
                        roster={rosterOf(campaign)}
                        connect={campaign.outcomes?.connect}
                        leadBuckets={leadBuckets?.[campaign.id] ?? campaign.leadBuckets}
                        wonBuckets={campaign.wonBuckets ?? []}
                      />
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 align-top text-[var(--text-muted)]">
                    <ProgressCell outcomes={campaign.outcomes} total={rosterOf(campaign)} type={campaign.type} />
                  </td>
                  {/* Capped, because the chip list is the one cell whose width
                      is set by how many answers a model produced. Uncapped it
                      took whatever the other columns needed and still wrapped
                      to four lines. */}
                  <td className="hidden max-w-[280px] px-3.5 py-2.5 align-top xl:table-cell">
                    <BucketChips
                      leadBuckets={leadBuckets?.[campaign.id] ?? campaign.leadBuckets}
                      wonBuckets={campaign.wonBuckets ?? []}
                    />
                  </td>
                  <td className="hidden px-3.5 py-2.5 align-top lg:table-cell">
                    {/* A retry ladder describes calls that go out; a campaign
                        that only answers has one and never reads it. */}
                    {isInboundOnly(campaign) ? (
                      <span className="text-[var(--text-muted)]">Answers calls</span>
                    ) : (
                      <RetryPolicySummary policy={campaign} />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 align-top text-[var(--text-muted)]">
                    {new Date(campaign.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          {/* Once for the whole column, not once per row: fifty rows would
              carry fifty copies of the same five words. Outside the scroll
              container, so the words explaining the ring do not slide away
              from the ring while somebody reads the columns to its right. */}
          <div className="border-t border-[var(--border)] px-3.5 py-2.5">
            <OutcomeLegend />
          </div>
        </div>
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          {/* Three different facts, and conflating any two says something
              untrue about the reader's own workspace: they have no campaigns,
              none match this filter, or this page of the filter is past the
              end. Only the last one comes with a way back. */}
          <p className="text-[13.5px] font-medium">
            {total > 0
              ? 'No campaigns on this page'
              : filter === 'ALL'
                ? 'No campaigns yet'
                : `No ${FILTERS.find((f) => f.value === filter)?.label.toLowerCase()} campaigns`}
          </p>
          <p className="mx-auto mt-1 max-w-[48ch] text-[13px] text-[var(--text-muted)]">
            {total > 0
              ? 'This filter has fewer pages than the address asks for.'
              : `A campaign is a list of contacts to call, with an agent and a dialing window.${
                  isAdmin && filter === 'ALL' ? ' Create one to get started.' : ''
                }`}
          </p>
          {total > 0 ? (
            <button
              type="button"
              onClick={() => navigate({ filter, page: 1 }, 'replace')}
              className="mt-4 text-[13px] text-[var(--accent)] hover:underline"
            >
              Back to the first page
            </button>
          ) : null}
        </div>
      )}

      {pageCount > 1 ? (
        /* One control for the whole of paging — Previous, every page by
           number, Next — with the count beside it. Wraps on a narrow screen
           rather than squeezing: the count is a sentence, the control is a
           row of buttons, and neither reads well cut in half. */
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[12.5px] text-[var(--text-muted)]">
            {total} campaigns · page {page} of {pageCount}
          </span>
          <PagePager
            page={page}
            pageCount={pageCount}
            label="Campaign pages"
            onPage={(next) => navigate({ filter, page: next }, 'push')}
          />
        </div>
      ) : null}
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary to keep the route statically
 *  renderable; without one the whole page opts into dynamic rendering. */
export default function CampaignsPage() {
  return (
    <Suspense fallback={null}>
      <CampaignsPageInner />
    </Suspense>
  );
}
