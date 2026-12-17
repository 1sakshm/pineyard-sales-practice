'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Search } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';
import { Button, Select } from '@/components/ui/primitives';
import { isInboundOnly } from '@/lib/campaigns/inbound';
import type { Campaign, LeadDetail, LeadTab, LeadsPage } from '@/lib/types';
import { LeadTabs } from '@/components/leads/lead-tabs';
import { LeadsTable } from '@/components/leads/leads-table';
import { LeadsExport } from '@/components/leads/leads-export';
import type { LeadDetailState } from '@/components/leads/lead-detail';
import { leadTabId, tiersOf } from '@/components/leads/format';
import { DurationFilter } from '@/components/ui/duration-filter';
import { hasDuration, readDurationRange, setDurationParams } from '@/lib/duration-filter';

/**
 * Every lead in the workspace, once each, at the best bucket any of its calls
 * reached — merged across campaigns unless one is picked.
 *
 * The URL is the page's state: the tab (`bucket`), the search (`q`), the
 * campaign and the page. A filtered view is therefore a link, and Back walks
 * the reader's own path. Nothing on the page sends anything to a lead; it
 * reads, and it exports.
 *
 * The tab the server served is the selected one, never the one the URL
 * asked for: with no `bucket` the server picks the first tab that has
 * leads, and that choice is only known from its answer.
 *
 * A bucket belongs to a scope. A tier one campaign has and another does not
 * is a 400 from the server, so changing the campaign drops the bucket, and a
 * link naming a bucket the scope lacks falls back to the default tab once, by
 * `replace`. Otherwise the page would sit on an error whose "Try again" asks
 * the same impossible question forever.
 */

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;
const PANEL_ID = 'leads-panel';

function LeadsPageInner() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();

  const workspaceId = activeWorkspace?.id;

  const bucket = params.get('bucket') ?? '';
  const q = (params.get('q') ?? '').trim();
  const campaignId = params.get('campaignId') ?? '';
  // The longest answered call, in whole seconds; like the search, it narrows
  // the tab and never its count.
  const { min: minDur, max: maxDur } = readDurationRange(params);
  const duration = useMemo(() => ({ min: minDur, max: maxDur }), [minDur, maxDur]);
  // Floored as well as clamped: a hand-edited ?page=2.7 would otherwise be a
  // request the backend refuses and "Try again" could never fix.
  const page = Math.max(1, Math.floor(Number(params.get('page') ?? '1')) || 1);

  const [result, setResult] = useState<LeadsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [details, setDetails] = useState<Record<string, LeadDetailState>>({});
  const [draft, setDraft] = useState(q);
  /** The last tabs the server sent, and the campaign scope they were for. A
   *  failed request keeps them on screen for that scope, so the reader can
   *  still move to another tab rather than only retry the one that failed. */
  const [lastTabs, setLastTabs] = useState<{ campaignId: string; tabs: LeadTab[] } | null>(null);
  /** Any answer — rows or an error — has landed for this workspace. Until one
   *  has, the page is a spinner; after, the controls stay while it reloads. */
  const [settled, setSettled] = useState(false);

  /**
   * What a response must still be for to be painted: this workspace and this
   * query. Switching workspaces does not navigate, and a debounced search or
   * a run of arrow presses issues requests faster than they return, so an
   * earlier answer can land after a later one.
   */
  const issued = useRef(0);
  const current = useRef<string | undefined>(workspaceId);
  current.current = workspaceId;

  /**
   * Set on a workspace switch while the URL still carries the old workspace's
   * bucket, campaign or page. No request goes out until the URL has dropped
   * them: workspace B asked about workspace A's campaign is a 404, and its
   * tier a 400, neither of which is anything the reader did.
   */
  const staleFilters = useRef(false);
  const shownWorkspace = useRef(workspaceId);

  const query = useMemo(() => {
    const search = new URLSearchParams();
    if (bucket) search.set('bucket', bucket);
    if (q) search.set('q', q);
    if (campaignId) search.set('campaignId', campaignId);
    setDurationParams(search, duration);
    search.set('page', String(page));
    search.set('pageSize', String(PAGE_SIZE));
    return search.toString();
  }, [bucket, q, campaignId, duration, page]);

  const navigate = useCallback(
    (changes: Record<string, string | null>, mode: 'push' | 'replace') => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (next.get('page') === '1') next.delete('page');
      const url = `/leads${next.toString() ? `?${next}` : ''}`;
      if (mode === 'push') router.push(url);
      else router.replace(url);
    },
    [params, router],
  );
  // Read by the load and the workspace reset, which must not re-run — and
  // re-request — every time the URL object changes identity.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  /** What the URL's `q` last said, so the search box can tell its own typing
   *  from a Back or a link. */
  const committed = useRef(q);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    if (staleFilters.current) {
      if (bucket || campaignId || page > 1) return;
      staleFilters.current = false;
    }
    const ticket = ++issued.current;
    const requested = workspaceId;

    setLoading(true);
    setError(null);
    setUnavailable(false);
    try {
      const data = await api<LeadsPage>(`/api/workspaces/${requested}/leads?${query}`);
      if (issued.current !== ticket || current.current !== requested) return;
      setResult(data);
      setSettled(true);
      if (Array.isArray(data?.tabs)) setLastTabs({ campaignId, tabs: data.tabs });
    } catch (err) {
      if (issued.current !== ticket || current.current !== requested) return;
      // A bucket this scope does not have: a stale link, or a tier the
      // campaign just picked lacks. Once, to the tab the server picks — the
      // retry carries no bucket, so it cannot be refused for one again.
      if (
        bucket &&
        err instanceof ApiError &&
        err.code === 'VALIDATION_ERROR' &&
        /bucket/i.test(err.message)
      ) {
        navigateRef.current({ bucket: null, page: null }, 'replace');
        return;
      }
      setResult(null);
      setSettled(true);
      // A backend that predates this page does not serve the route, and
      // Express answers with its HTML 404 whatever the filter. The backend's
      // own NOT_FOUND with a campaign in the filter means the campaign, which
      // is a different sentence.
      if (routeNotServed(err) || (err instanceof ApiError && err.code === 'NOT_FOUND' && !campaignId)) {
        setUnavailable(true);
      } else {
        setError(
          userMessage(err, 'Leads could not be loaded.', {
            NOT_FOUND: 'That campaign is not in this workspace.',
          }),
        );
      }
    } finally {
      if (issued.current === ticket && current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, query, campaignId, bucket, page]);

  // Everything on screen belongs to one workspace: rows, tabs, the campaign
  // list, the fetched details and the open rows. A switch does not navigate,
  // so none of it goes on its own, and the export and the expand would then
  // ask workspace B's endpoints about workspace A's keys. Declared before the
  // load effect so the guard is up before that effect runs.
  useEffect(() => {
    if (shownWorkspace.current === workspaceId) return;
    shownWorkspace.current = workspaceId;
    setResult(null);
    setLastTabs(null);
    setSettled(false);
    setError(null);
    setUnavailable(false);
    setCampaigns(null);
    setDetails({});
    setExpanded(new Set());
    // Uncommitted typing was meant for the workspace just left.
    setDraft(committed.current);
    // The bucket and the campaign name that workspace's things; the search is
    // just words and stays.
    if (bucket || campaignId || page > 1) {
      staleFilters.current = true;
      navigateRef.current({ bucket: null, campaignId: null, page: null }, 'replace');
    }
  }, [workspaceId, bucket, campaignId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  // A different list closes whatever was open: the rows it pointed at are no
  // longer on screen.
  useEffect(() => {
    setExpanded(new Set());
  }, [query]);

  // The campaign filter names local campaigns, so a failure here costs the
  // filter and nothing else — the list still loads, searches and exports.
  useEffect(() => {
    if (!workspaceId) return;
    const requested = workspaceId;
    void api<{ campaigns: Campaign[] }>(`/api/workspaces/${requested}/campaigns?include=none`)
      .then((data) => current.current === requested && setCampaigns(data?.campaigns ?? []))
      .catch(() => current.current === requested && setCampaigns([]));
  }, [api, workspaceId]);

  // The field holds its own draft while typing, or it lags behind fast typing
  // as each navigation resolves. It follows the URL when the URL moves on its
  // own — Back, or a link.
  useEffect(() => {
    if (q !== committed.current) {
      committed.current = q;
      setDraft(q);
    }
  }, [q]);

  useEffect(() => {
    const value = draft.trim();
    if (value === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = value;
      // Back to page one: page 4 of the old search names nothing under the new.
      navigate({ q: value || null, page: null }, 'replace');
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, navigate]);

  const fetchDetail = useCallback(
    async (id: string) => {
      if (!workspaceId) return;
      const requested = workspaceId;
      setDetails((prev) => ({ ...prev, [id]: { status: 'loading' } }));
      try {
        const data = await api<LeadDetail>(
          `/api/workspaces/${requested}/leads/${encodeURIComponent(id)}`,
        );
        if (current.current !== requested) return;
        setDetails((prev) => ({ ...prev, [id]: { status: 'ready', data } }));
      } catch (err) {
        if (current.current !== requested) return;
        setDetails((prev) => ({
          ...prev,
          [id]: { status: 'error', message: userMessage(err, 'This lead could not be loaded.') },
        }));
      }
    },
    [api, workspaceId],
  );

  const toggle = (id: string) => {
    const opening = !expanded.has(id);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    // Fetched on the first open only. A failed one is retried by its own
    // button, not by closing and reopening the row.
    if (opening && !details[id]) void fetchDetail(id);
  };

  const selectTab = (key: string) => {
    setExpanded(new Set());
    navigate({ bucket: key, page: null }, 'push');
  };

  const dialling = useMemo(
    () => (campaigns ?? []).filter((campaign) => !isInboundOnly(campaign)),
    [campaigns],
  );

  if (!activeWorkspace || !workspaceId) return null;

  // The tabs the server sent with these rows, or — while a request is out or
  // has failed — the last ones it sent for this same campaign scope, so a
  // failed tab is one click from a working one. Another scope's tabs would
  // offer tiers this one may not have, which is the dead end this avoids.
  const tabs =
    result?.tabs ?? (!result && lastTabs?.campaignId === campaignId ? lastTabs.tabs : null);
  const served = result ? (result.bucket ?? null) : bucket || null;
  const servedTab = tabs?.find((tab) => tab.key === served) ?? null;
  const labelledBy = servedTab ? leadTabId(servedTab.key) : undefined;
  const tiers = tabs ? tiersOf(tabs) : [];
  const items = result?.items ?? [];
  const pageSize = result?.pageSize ?? PAGE_SIZE;
  const shownPage = result?.page ?? page;
  const total = result?.total ?? items.length;
  const totalPages = result?.totalPages ?? Math.max(1, Math.ceil(total / pageSize));
  const from = (shownPage - 1) * pageSize + 1;
  const to = from + items.length - 1;
  const allCount = (result?.tabs ?? []).reduce((sum, tab) => sum + (tab.count ?? 0), 0);
  const noTabs = result !== null && !result.tabs;

  return (
    <div className="px-8 py-7">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Leads</h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            Each lead once, at the best bucket any of its calls reached.
          </p>
        </div>
        {/* Only over an answer: the counts that gate both buttons are the
            served payload's, and a failed request has none to offer. */}
        {result?.tabs ? (
          <LeadsExport
            workspaceId={workspaceId}
            bucket={servedTab?.key ?? null}
            bucketName={servedTab?.name ?? 'this bucket'}
            bucketCount={servedTab?.count ?? 0}
            totalCount={allCount}
            q={q}
            campaignId={campaignId}
            duration={duration}
          />
        ) : null}
      </header>

      {unavailable || noTabs ? (
        // An older backend. Said as a fact about the server, never as "no
        // leads", which would be a claim about the reader's campaigns.
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] text-[var(--text-muted)]">
            Leads are not available from this server yet.
          </p>
        </div>
      ) : !settled ? (
        <div className="flex justify-center py-16 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
          <span className="sr-only">Loading leads</span>
        </div>
      ) : (
        <>
          {tabs ? (
            <LeadTabs tabs={tabs} selected={servedTab?.key ?? null} panelId={PANEL_ID} onSelect={selectTab} />
          ) : null}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] max-w-[380px] flex-[1_1_260px]">
              <Search
                aria-hidden
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
              />
              <input
                type="search"
                aria-label="Search leads"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Search name, business, city, phone or category"
                maxLength={80}
                className="h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] pl-8 pr-3 text-[13px] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
              />
            </label>
            <Select
              aria-label="Campaign"
              value={campaignId}
              // The bucket goes with the old campaign: a tier it has may be one
              // the new scope lacks, and the server refuses a bucket it does not
              // know rather than answering an empty tab.
              onChange={(event) =>
                navigate({ campaignId: event.target.value || null, bucket: null, page: null }, 'replace')
              }
              className="!w-auto max-w-[260px] text-[13px]"
            >
              <option value="">All campaigns</option>
              {dialling.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
              {/* A campaign named by the URL that the list does not hold —
                  not loaded yet, or not a dialling one — is still what the
                  page is filtered by, so the control has to be able to say so. */}
              {campaignId && !dialling.some((campaign) => campaign.id === campaignId) ? (
                <option value={campaignId}>Selected campaign</option>
              ) : null}
            </Select>
            {/* A lead's duration is its longest answered call, so the label
                says so: "1 min or more" here means a conversation that long,
                and a lead nobody reached is never in a duration range. */}
            <DurationFilter
              label="Longest call"
              anyLabel="Longest call: any"
              value={duration}
              onChange={(next) => navigate({ minDur: next.min || null, maxDur: next.max || null, page: null }, 'replace')}
              className="h-9 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
            />
          </div>

          {error ? (
            // A fact about the request. The tabs and the filters above stay,
            // so the reader has somewhere to go besides the same retry.
            <div
              id={tabs ? PANEL_ID : undefined}
              role={tabs ? 'tabpanel' : undefined}
              aria-labelledby={tabs ? labelledBy : undefined}
              className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-5 py-8 text-center"
            >
              <p role="alert" className="text-[13.5px] text-[var(--danger)]">
                {error}
              </p>
              <Button className="mt-3" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : !result ? (
            <div className="flex justify-center py-16 text-[var(--text-faint)]">
              <Loader2 size={18} className="animate-spin" />
              <span className="sr-only">Loading leads</span>
            </div>
          ) : items.length > 0 ? (
            <LeadsTable
              workspaceId={workspaceId}
              rows={items}
              offset={from - 1}
              tiers={tiers}
              expanded={expanded}
              details={details}
              panelId={PANEL_ID}
              labelledBy={labelledBy}
              onToggle={toggle}
              onRetry={(id) => void fetchDetail(id)}
              busy={loading}
            />
          ) : (
            <div
              id={PANEL_ID}
              role="tabpanel"
              aria-labelledby={labelledBy}
              className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center"
            >
              <p className="text-[13.5px] text-[var(--text-muted)]">
                {shownPage > 1
                  ? 'There is nothing beyond the previous page.'
                  : q && hasDuration(duration)
                    ? 'No leads in this bucket match that search and call length.'
                    : q
                      ? 'No leads in this bucket match that search.'
                      : hasDuration(duration)
                        ? 'No leads in this bucket had a call of that length.'
                        : 'No leads in this bucket yet.'}
              </p>
            </div>
          )}

          {result && !error && (items.length > 0 || shownPage > 1) ? (
            <nav
              aria-label="Pages"
              className="mt-3 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px] text-[var(--text-muted)]"
            >
              <span className="tabular-nums">
                {items.length > 0
                  ? `Showing ${from.toLocaleString('en-IN')}–${to.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}`
                  : `Page ${shownPage.toLocaleString('en-IN')}`}
              </span>
              <span className="flex gap-1.5">
                <Button
                  className="h-8 text-[12.5px]"
                  disabled={shownPage <= 1}
                  onClick={() => navigate({ page: String(shownPage - 1) }, 'push')}
                >
                  ← Previous
                </Button>
                <Button
                  className="h-8 text-[12.5px]"
                  disabled={shownPage >= totalPages}
                  onClick={() => navigate({ page: String(shownPage + 1) }, 'push')}
                >
                  Next →
                </Button>
              </span>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function LeadsPageRoute() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <LeadsPageInner />
    </Suspense>
  );
}
