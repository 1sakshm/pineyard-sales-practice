'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Activity, CircleDollarSign, FileText, Loader2, Target } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { FilterCard, type LeadFilters } from '@/components/analytics/filter-card';
import { TabBar, type TabDef } from '@/components/analytics/tab-bar';
import { OutcomeTab } from './outcome-tab';
import { ActivityTab } from './activity-tab';
import { SpendTab } from './spend-tab';
import { ReportsTab } from './reports-tab';
import {
  rangeParams,
  rangeSummary,
  readWindow,
  resolveWindow,
} from '@/lib/analytics-range';
import type {
  Campaign,
  LeadActivityPayload,
  LeadOutcomePayload,
  LeadSpendPayload,
} from '@/lib/types';

/**
 * What this workspace's LEADS came to.
 *
 * Read-only. Nothing here places a call, changes a campaign or spends a
 * credit.
 *
 * **Leads, not calls.** A lead rung four times is four calls and one lead,
 * and every figure on this page counts the second. The call-level reading is
 * a different question with different answers, and neither is a correction
 * of the other.
 *
 * **The one rule, carried over from the page this replaces.** A chart
 * carries an authority a table does not — a reader scans rows and forms an
 * impression, and looks at a figure in large type and forms a belief. So
 * every failure mode here is the same failure: *rendering an absence as a
 * measurement*. None of these may appear: `0` leads when the request failed;
 * `0%` when the denominator is zero; a credits figure when calling is not
 * billed; a distribution drawn over a population the card does not name.
 *
 * **On the interest ring.** It pools bucket values across campaigns keyed on
 * different extraction keys, which adds unlike things. That is a decision
 * taken deliberately for this page rather than an oversight — see the
 * design doc — and the card states how many keys fed it so a reader is never
 * shown one ring and told it answers one question.
 */

/** A payload, with the request token that produced it. */
interface Keyed<T> {
  token: string;
  data: T;
}

/**
 * The applied filters the export route cannot carry, named for the reader.
 *
 * The filter card has six controls and the export takes two of them, so
 * narrowing to one lead state and downloading the CSV produced a file wider
 * than the screen it was read from, with nothing saying why. The Reports tab
 * says which filters its file does not honour rather than leaving the reader
 * to discover it in a spreadsheet.
 */
function unexportableFilters(applied: LeadFilters): string[] {
  const named: string[] = [];

  if (applied.campaignStatuses.length) named.push('Campaign status');
  if (applied.leadStates.length) named.push('Lead state');
  if (applied.leadCreatedFrom || applied.leadCreatedUntil) named.push('Lead created');

  return named;
}

const TABS: TabDef[] = [
  { id: 'outcome', label: 'Outcome', icon: Target },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'spend', label: 'Spend', icon: CircleDollarSign },
  { id: 'reports', label: 'Reports', icon: FileText },
];

const TAB_IDS = new Set(TABS.map((tab) => tab.id));

/** The browser's own zone, for the weekly pattern. */
function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Read every filter out of the URL, so a filtered view is a link. */
function readFilters(params: URLSearchParams): LeadFilters {
  return {
    window: readWindow(params),
    campaigns: params.getAll('campaign').filter(Boolean),
    campaignStatuses: params.getAll('campaignStatus').filter(Boolean),
    leadStates: params.getAll('leadState').filter(Boolean),
    leadCreatedFrom: params.get('leadCreatedFrom') ?? '',
    leadCreatedUntil: params.get('leadCreatedUntil') ?? '',
  };
}

function AnalyticsPageInner() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();

  const workspaceId = activeWorkspace?.id;

  const rawTab = params.get('tab');
  // An unknown tab falls back rather than rendering blank: the value arrives
  // from a URL somebody may have edited or shared, and a page that refuses
  // punishes a reader who never typed it.
  const tab = rawTab && TAB_IDS.has(rawTab) ? rawTab : 'outcome';

  const applied = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const range = useMemo(() => resolveWindow(applied.window), [applied.window]);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  /**
   * Each payload carries the token it came from, and is rendered only under a
   * matching one.
   *
   * **Without that, state outlives the question it answered.** `setLoading(true)`
   * runs in a passive effect — one commit AFTER the token changed — so there is
   * a committed frame in which the workspace switcher, the filter chips and the
   * tab all say one thing and the chart below them is still the answer to the
   * last one. Switching workspaces does not navigate, and for a super admin it
   * resolves from a `.then()`, which React commits as a non-discrete update and
   * may paint before the effect runs: one tenant's figures under another
   * tenant's name.
   *
   * The Reports tab makes the same fault reachable without any timing at all,
   * because `load` returns early there without clearing anything: sit on
   * Reports, change the filters, go back to Outcome, and the pre-Apply numbers
   * are on screen under the post-Apply chips.
   *
   * Keying the data to its token removes the timing question rather than
   * narrowing it — a stale frame now renders nothing instead of somebody
   * else's chart.
   */
  const [outcome, setOutcome] = useState<Keyed<LeadOutcomePayload> | null>(null);
  const [activity, setActivity] = useState<Keyed<LeadActivityPayload> | null>(null);
  const [spend, setSpend] = useState<Keyed<LeadSpendPayload> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * Every filter, as the query string the API takes.
   *
   * The same string is the currency token below, so nothing can be in the
   * request and missing from the guard.
   */
  const query = useMemo(() => {
    const search = new URLSearchParams(rangeParams(range));
    for (const id of applied.campaigns) search.append('campaign', id);
    for (const value of applied.campaignStatuses) search.append('campaignStatus', value);
    for (const value of applied.leadStates) search.append('leadState', value);
    if (applied.leadCreatedFrom) search.set('leadCreatedFrom', applied.leadCreatedFrom);
    if (applied.leadCreatedUntil) search.set('leadCreatedUntil', applied.leadCreatedUntil);

    return search.toString();
  }, [range, applied]);

  /**
   * The API takes `campaignId`; the URL says `campaign`.
   *
   * Two names for one thing is a smell, and the alternative is worse: the
   * query string is the reader's, and renaming it would break every link
   * already shared against the page this replaces.
   */
  const apiQuery = useMemo(() => query.replaceAll('campaign=', 'campaignId='), [query]);

  /**
   * What this component is currently showing: workspace, every filter, AND
   * the tab.
   *
   * All of it has to be in the token. Switching workspaces does not navigate,
   * so a request for the workspace just left can resolve afterwards and paint
   * over the new one; two requests over different windows both pass a
   * workspace-only guard; and the three tab payloads are different shapes, so
   * a slow Activity response landing after a switch to Spend would be written
   * into state the Spend tab never reads while `loading` has already gone
   * false. A chart is the one place where somebody else's numbers — or the
   * reader's own over a question they did not ask — look entirely plausible.
   */
  const token = `${workspaceId ?? ''}|${tab}|${apiQuery}`;
  const current = useRef(token);
  current.current = token;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    // Reports downloads on demand and reads none of these payloads.
    if (tab === 'reports') {
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    const requested = `${workspaceId}|${tab}|${apiQuery}`;
    const base = `/api/workspaces/${workspaceId}/analytics/leads`;

    try {
      if (tab === 'outcome') {
        const result = await api<LeadOutcomePayload>(`${base}/outcome?${apiQuery}`);
        if (current.current !== requested) return;
        setOutcome({ token: requested, data: result });
      } else if (tab === 'activity') {
        const result = await api<LeadActivityPayload>(
          `${base}/activity?${apiQuery}&tz=${encodeURIComponent(localZone())}`,
        );
        if (current.current !== requested) return;
        setActivity({ token: requested, data: result });
      } else {
        const result = await api<LeadSpendPayload>(`${base}/spend?${apiQuery}`);
        if (current.current !== requested) return;
        setSpend({ token: requested, data: result });
      }
    } catch (err) {
      if (current.current !== requested) return;
      /*
        Cleared, not left behind. A stale payload under a fresh error message
        is the exact shape of "rendering an absence as a measurement" — the
        numbers look like an answer to the question now on screen.
      */
      setOutcome(null);
      setActivity(null);
      setSpend(null);
      setError(userMessage(err, 'Analytics could not be loaded.'));
    } finally {
      if (current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, tab, apiQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  /*
    A campaign filter belongs to the workspace it was chosen in.

    `campaign=` lives in the URL and switching workspaces does not navigate, so
    B's request went out carrying A's campaign ids — which the backend
    deliberately 404s rather than dropping, so every tab failed, permanently,
    behind "Analytics could not be loaded", a sentence about the request that
    names nothing the reader can act on. Try again re-sent the same ids. The
    chips above read "Unknown campaign", which was the only clue.

    Cleared on the way in rather than translated: a campaign id means nothing
    in another workspace, and the honest reset is the unfiltered view of the
    workspace they just switched to. The other filters are enum values and
    dates, which mean the same thing everywhere, so they survive.

    Guarded on a ref rather than firing on mount: without it the first render
    would strip a `campaign=` out of a link somebody shared, which is the one
    case the parameter exists for.
  */
  const lastWorkspace = useRef(workspaceId);
  useEffect(() => {
    if (!workspaceId || lastWorkspace.current === workspaceId) return;
    lastWorkspace.current = workspaceId;

    if (applied.campaigns.length === 0) return;
    navigate((search) => search.delete('campaign'));
  });

  /** Every campaign, for the filter — not only those with calls in range. */
  useEffect(() => {
    if (!workspaceId) return;

    let active = true;
    setCampaignsLoading(true);

    void (async () => {
      try {
        const result = await api<{ campaigns: Campaign[] }>(
          `/api/workspaces/${workspaceId}/campaigns?include=none`,
        );
        if (active) setCampaigns(result.campaigns);
      } catch {
        /*
          An empty list. NOTE: this makes a failed read indistinguishable
          from a workspace with no campaigns, which is the defect recorded in
          the design doc's final section — `CampaignFilter` has no error
          state to render, so there is nowhere honest to put this yet. It is
          carried over deliberately rather than fixed in passing.
        */
        if (active) setCampaigns([]);
      } finally {
        if (active) setCampaignsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId]);

  /** Replace rather than push: this edits the view already on screen. */
  const navigate = (mutate: (search: URLSearchParams) => void) => {
    const search = new URLSearchParams(params.toString());
    mutate(search);

    router.replace(search.toString() ? `/analytics?${search}` : '/analytics');
  };

  const applyFilters = (next: LeadFilters) =>
    navigate((search) => {
      search.delete('days');
      search.delete('from');
      search.delete('to');
      if (next.window.kind === 'preset') {
        search.set('days', String(next.window.days));
      } else {
        search.set('from', next.window.from);
        search.set('to', next.window.to);
      }

      for (const key of ['campaign', 'campaignStatus', 'leadState']) search.delete(key);
      for (const id of next.campaigns) search.append('campaign', id);
      for (const value of next.campaignStatuses) search.append('campaignStatus', value);
      for (const value of next.leadStates) search.append('leadState', value);

      for (const [key, value] of [
        ['leadCreatedFrom', next.leadCreatedFrom],
        ['leadCreatedUntil', next.leadCreatedUntil],
      ] as const) {
        if (value) search.set(key, value);
        else search.delete(key);
      }
    });

  const filterCampaigns = useMemo(
    () => campaigns.map((campaign) => ({ id: campaign.id, name: campaign.name })),
    [campaigns],
  );

  return (
    <div className="px-8 py-7">
      <h1 className="text-[19px] font-semibold">Analytics</h1>
      <p className="mb-5 mt-1 text-[13.5px] text-[var(--text-muted)]">
        What this workspace&rsquo;s leads came to over {rangeSummary(range)}. Read-only — nothing
        on this page places a call.
      </p>

      <FilterCard
        campaigns={filterCampaigns}
        campaignsLoading={campaignsLoading}
        applied={applied}
        onApply={applyFilters}
      />

      <TabBar
        tabs={TABS}
        active={tab}
        onChange={(next) => navigate((search) => search.set('tab', next))}
      />

      {!workspaceId ? null : tab === 'reports' ? (
        /* Above the error branch: Reports reads none of these payloads, so a
           failed Outcome read has nothing to say about it — and flashing
           "Analytics could not be loaded" over a working download card is a
           fact about a request this tab never made. */
        <ReportsTab
          workspaceId={workspaceId}
          range={range}
          campaigns={applied.campaigns}
          narrowedBy={unexportableFilters(applied)}
        />
      ) : error ? (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
          <p className="text-[13.5px] font-medium">{error}</p>
          {/* A fact about the REQUEST, never "you have no leads". */}
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            Nothing about your leads could be read, so nothing is shown rather than a figure that
            might be wrong.
          </p>
          <div className="mt-4">
            <Button variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-14 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={15} className="animate-spin" aria-hidden />
          Loading analytics…
        </div>
      ) : tab === 'outcome' && outcome?.token === token ? (
        <OutcomeTab data={outcome.data} />
      ) : tab === 'activity' && activity?.token === token ? (
        <ActivityTab data={activity.data} />
      ) : tab === 'spend' && spend?.token === token ? (
        <SpendTab data={spend.data} />
      ) : null}
    </div>
  );
}

export default function AnalyticsPage() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <AnalyticsPageInner />
    </Suspense>
  );
}
