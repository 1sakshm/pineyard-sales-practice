'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import type { Campaign, CampaignContact, CampaignContactStatus } from '@/lib/types';
import { AgentCell } from '@/components/campaigns/agent-cell';
import { PhoneCell } from '@/components/campaigns/phone-cell';
import { rosterOf } from '@/components/campaigns/outcome-cell';
import { LifecycleActions, LifecycleNotes } from '@/components/campaigns/lifecycle-actions';
import { ContactJourney } from '@/components/campaigns/contact-journey';
import { CallDetail } from '@/components/calls/call-detail';
import { CampaignExportMenu } from '@/components/campaigns/export-menu';
import { StatusPill } from '../status-pill';
import { OverviewTab } from './overview-tab';
import { InboundOverviewTab } from './inbound-overview-tab';
import { InboundCallsTab } from './inbound-calls-tab';
import { InboundCallersTab } from './inbound-callers-tab';
import { isInboundFacing, isInboundOnly } from '@/lib/campaigns/inbound';
import { ContactsTab, type SourceFilter } from './contacts-tab';
import { AnalyticsTab } from './analytics-tab';
import { InboundAnalyticsTab } from './inbound-analytics-tab';
import { QueueTab } from './queue-tab';
import { SettingsTab } from './settings-tab';
import { LeadIntakeSection } from '@/components/campaigns/lead-intake/lead-intake-section';
import { pathSegment } from '@/lib/safe-path';

/**
 * The tabs, and the value each carries in `?tab=`.
 *
 * On the URL rather than in component state, so a tab is addressable: an
 * operator can send somebody the contacts of a campaign rather than the
 * campaign and a sentence about which tab to press, and the back button walks
 * their own path through the page.
 */
const TABS = [
  // No 'Stats': it said the same things Overview now says, one click away from
  // where an operator was already looking. Its dialer banner, its figures and
  // its attempts feed all moved rather than being dropped.
  { key: 'overview', label: 'Overview' },
  { key: 'contacts', label: 'Contacts' },
  // Between the roster and the numbers: the queue is the roster again, split
  // by what each contact is waiting for.
  { key: 'queue', label: 'Queue' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'settings', label: 'Settings' },
] as const;

/**
 * A campaign that only answers gets the tabs that describe calls received and
 * none of the ones that describe dialling: no roster to upload and no queue to
 * wait in. Settings stays, for the agent and the number. A dialling tab named
 * in a shared link falls back to Overview.
 *
 * **Analytics is back, and it is a different tab.** It was dropped because the
 * campaign report is built on `CallAttempt` — a row that exists only for a call
 * the dialer PLACED — so every figure it produced here was a truthful zero
 * about dialing that said nothing about the calls the campaign took. It now
 * renders the backend's `inbound` block instead: calls received per day by
 * arrival, the agent's verdict on each conversation, the carrier's
 * dispositions, and how many callers rang more than once.
 */
const INBOUND_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'calls', label: 'Calls' },
  { key: 'callers', label: 'Callers' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'settings', label: 'Settings' },
] as const;

/**
 * How leads reach the campaign from outside the dashboard — the payload
 * format, the secret URL, the delivery log. A tab of its own rather than a
 * section at the foot of Settings, because connecting a CRM is a task somebody
 * comes here to do. ADMIN only, as every route it reads is; and not on a
 * campaign that only answers, which turns every lead away.
 */
const INTAKE_TAB = { key: 'intake', label: 'Lead intake' } as const;

type TabKey =
  | (typeof TABS)[number]['key']
  | (typeof INBOUND_TABS)[number]['key']
  | typeof INTAKE_TAB.key
  | 'calls';

/**
 * A `BOTH` campaign keeps every dialling tab — it still dials its list, so the
 * roster, the queue and the ladder all describe it — and gains **Calls**,
 * because the backend ships its received calls and without this tab they are
 * rendered nowhere: not the row, not the Overview, not a tab, while
 * `/inbound-calls` returns rows nobody can reach.
 *
 * Appended rather than inserted, so no dialling tab moves for a campaign that
 * already had them.
 */
function tabsFor(campaign: Campaign | null, isAdmin: boolean): readonly { key: TabKey; label: string }[] {
  if (campaign && isInboundOnly(campaign)) return INBOUND_TABS;
  // Before Settings, so Settings stays last as it is everywhere else — found
  // by name, so a tab added after it in `TABS` could not push intake astray.
  const dialling: { key: TabKey; label: string }[] = isAdmin
    ? TABS.flatMap((tab): { key: TabKey; label: string }[] => (tab.key === 'settings' ? [INTAKE_TAB, tab] : [tab]))
    : [...TABS];
  if (campaign && isInboundFacing(campaign)) return [...dialling, { key: 'calls', label: 'Calls' }];
  return dialling;
}

/** What the backend's pagination accepts before it answers 400. */
const MAX_PAGE = 1_000_000;

const CONTACT_FILTERS: (CampaignContactStatus | 'ALL')[] = [
  'ALL',
  'PENDING',
  'QUEUED',
  'CALLING',
  'COMPLETED',
  'FAILED',
  'SKIPPED',
  'EXCLUDED',
];

function CampaignDetailPageInner() {
  const { id } = useParams<{ id: string }>();
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  /**
   * The contact whose journey is open, as the row that was clicked — or, when
   * the URL names one, as an id alone.
   *
   * **One row at a time by construction.** The dialog fetches per contact, so
   * two open at once would be two requests painting over each other inside one
   * focus trap. Held on the page rather than in either tab, so the Contacts
   * and Queue tabs open the same dialog rather than one each.
   *
   * The dialog fetches everything it renders, so an id is enough; the row is
   * carried when there is one only so the header can name the contact before
   * that fetch lands.
   */
  const [journeyRow, setJourneyRow] = useState<
    (Pick<CampaignContact, 'id'> & { name?: string | null }) | null
  >(null);
  /**
   * The URL contact that has already been opened, so closing the dialog does
   * not reopen it on the next render. The ID rather than a flag: this route
   * does not unmount between campaigns, and a link to a second contact — on
   * this campaign or the next — must open it, which a latch that only knew
   * "something was opened once" would swallow.
   */
  const openedFromUrl = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  /**
   * Every value is validated before it is accepted, and an unrecognised one
   * falls back rather than refusing to render. These arrive from an address
   * somebody may have shared or hand-edited, and a page that will not draw
   * punishes a reader who never typed it.
   */
  const tabs = tabsFor(campaign, !!isAdmin);
  const rawTab = params.get('tab');
  const tab: TabKey = tabs.some((entry) => entry.key === rawTab)
    ? (rawTab as TabKey)
    : 'overview';

  const rawContactStatus = params.get('cstatus');
  const contactFilter = (CONTACT_FILTERS as string[]).includes(rawContactStatus ?? '')
    ? (rawContactStatus as CampaignContactStatus | 'ALL')
    : 'ALL';

  /**
   * Floored, and clamped at BOTH ends.
   *
   * Floored because the backend takes a whole offset, so a hand-edited
   * `?cpage=2.7` would 400 and the retry could never succeed. Clamped above for
   * the same reason at the other end: the backend rejects `page > 1_000_000`
   * with a `VALIDATION_ERROR`, which is one of the codes rendered to the reader
   * verbatim — so `?ipage=9e9` printed a raw validation string on a tab whose
   * only escape was editing the address again.
   */
  const pageParam = (key: string) =>
    Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(params.get(key) ?? '1')) || 1));

  /**
   * The roster's lead source, written lower-case on the address (`api`,
   * `dashboard`) and absent for all — the default is omitted, as `cstatus`'s
   * is. Read in any case: `cstatus` beside it is the upper-case enum, so a
   * hand-typed `csource=API` used to fall silently to all sources. Anything
   * else still does.
   */
  const rawContactSource = params.get('csource')?.toLowerCase();
  const contactSource: SourceFilter =
    rawContactSource === 'api' ? 'API' : rawContactSource === 'dashboard' ? 'DASHBOARD' : 'ALL';

  const contactPage = pageParam('cpage');
  // The inbound calls list has its own page key: it is a different list from
  // the callers, and one key for both would page them in lockstep.
  const callsPage = pageParam('ipage');

  /**
   * The received call open in the rail, if any.
   *
   * On the URL, so a call an operator found on this tab is shareable — the
   * thing `/calls/:id` gave up when the row stopped navigating there. `icall`
   * rather than `call` to sit in the same namespace as `ipage`, and so a
   * campaign page and the calls page never fight over one key.
   *
   * Deliberately NOT the journey dialog's arrangement, which reads `?contact=`
   * and never writes it. That one is a dialog over a roster the reader is
   * still working through; this replaces a navigation that WAS addressable,
   * and dropping the address to open a panel would be a link somebody used to
   * be able to send and now cannot.
   */
  const openCallId = params.get('icall');

  /**
   * The roster's search, on the URL beside its filter and its page.
   *
   * Capped at what the backend's own bound accepts, so a hand-edited address
   * narrows the roster rather than 400ing a list that then cannot be paged out
   * of. Whatever survives that is sent verbatim: the matching is the server's.
   */
  const contactSearch = (params.get('cq') ?? '').slice(0, 100);

  /**
   * A campaign contact named on the URL, which opens straight into its journey.
   *
   * This is what the leads export's `Lead Link` column points at, and the
   * reason the dialog stopped requiring a whole row: an operator arriving from
   * a spreadsheet has an id and nothing else. The dialog fetches everything it
   * renders and 404s a contact that is not on this campaign, so an id from a
   * stale or hand-edited link opens a dialog that says so rather than a blank
   * one.
   *
   * Deliberately NOT written back when the reader opens a row by clicking it.
   * The address stays the canonical `/campaigns/:id`, so two readers looking
   * at the same campaign hold the same link — the rule the tab and filter keys
   * above already follow — and closing the dialog does not have to unpick a
   * history entry nobody asked for.
   */
  const linkedContactId = params.get('contact');
  useEffect(() => {
    if (!linkedContactId || openedFromUrl.current === linkedContactId) return;

    openedFromUrl.current = linkedContactId;
    setJourneyRow({ id: linkedContactId });
  }, [linkedContactId]);

  /**
   * The address of this page in some other state, with the defaults left out.
   *
   * Omitted rather than written, so the canonical address of a campaign is a
   * bare `/campaigns/:id` and two readers looking at the same thing hold the
   * same link. Unnamed keys are carried through: switching to Overview and
   * back must not silently drop the contacts filter somebody set.
   */
  const hrefWith = useCallback(
    (changes: Record<string, string | null>) => {
      const search = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) search.delete(key);
        else search.set(key, value);
      }
      return `/campaigns/${encodeURIComponent(id)}${search.toString() ? `?${search}` : ''}`;
    },
    [params, id],
  );

  /** What this page is currently *for*. A read started under one workspace can
   *  land after the reader has switched to another, and the route does not
   *  unmount when they do — only the workspace it asks under changes. */
  const showing = useRef({ workspaceId, id });
  showing.current = { workspaceId, id };

  /**
   * The Settings tab's own save, lent to the header.
   *
   * Start is a sibling of the tab, and the transition it causes remounts the
   * form and discards whatever is in it. So Start commits the form first and
   * only proceeds if that landed. Held in a ref because the tab registers on
   * mount and unregisters on unmount, and neither should re-render this page.
   */
  const settingsSave = useRef<(() => Promise<boolean>) | null>(null);

  const registerSettingsSave = useCallback((save: (() => Promise<boolean>) | null) => {
    settingsSave.current = save;
  }, []);

  /** True when there was nothing to commit, or it committed. False means the
   *  form refused and is showing why, so the caller must not navigate. */
  const commitSettings = useCallback(async () => {
    const save = settingsSave.current;
    if (!save) return true;

    const saved = await save();

    // The form reports its own refusal in place, beside the field. Bringing
    // the reader to it is the only thing left to do, and doing it silently
    // beats a toast repeating a sentence already on screen.
    //
    // `replace`, not `push`: the tab they were on is not a step anybody wants
    // the Back button to return them to mid-refusal.
    if (!saved) router.replace(hrefWith({ tab: 'settings' }));

    return saved;
  }, [hrefWith, router]);

  const load = useCallback(async () => {
    if (!workspaceId) return;

    const asked = { workspaceId, id };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId && showing.current.id === asked.id;

    // `notFound` is cleared with the error, because it is the same kind of
    // claim: it was latched by a 404 and never let go, so a round trip through
    // a workspace that does not have this campaign stranded the page on an
    // empty state no later request had asserted.
    setError(null);
    setNotFound(false);

    try {
      const next = await api<Campaign>(`/api/workspaces/${workspaceId}/campaigns/${pathSegment(id)}`);
      if (!current()) return;

      setCampaign(next);
    } catch (err) {
      if (!current()) return;

      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else setError(err instanceof ApiError ? err.message : 'Could not load this campaign.');
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, id]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  if (!activeWorkspace) return null;

  if (loading) {
    return (
      <div className="flex justify-center px-8 py-20 text-[var(--text-faint)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  if (notFound || !campaign) {
    return (
      <div className="px-8 py-7">
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">Campaign not found</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[13px] text-[var(--text-muted)]">
            It may have been deleted, or it belongs to a different workspace.
          </p>
          <Link
            href="/campaigns"
            className="mt-4 inline-block text-[13px] text-[var(--accent)] hover:underline"
          >
            Back to campaigns
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="px-8 py-7">
      <Link
        href="/campaigns"
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} />
        Campaigns
      </Link>

      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{campaign.name}</h1>
            <StatusPill status={campaign.status} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-1 text-[13px] text-[var(--text-muted)]">
            {/* Inbound: "enrolled", not "callers": this is `contactCount`, the
                rows the settle has enrolled, while the Overview tile two inches
                below counts DISTINCT NUMBERS and includes strangers not enrolled
                yet. Both are right; calling them the same thing made a page
                that contradicts itself the moment somebody new rings.
                Outbound: `rosterOf`, the roster the strip's Total contacts and
                the list's Contacts column count. `contactCount` keeps removed
                contacts, so the header read 1193 above a tile reading 1,191. */}
            <span>
              {isInboundOnly(campaign)
                ? `${campaign.contactCount ?? 0} enrolled`
                : `${rosterOf(campaign).toLocaleString()} contacts`}
            </span>
            <span aria-hidden>·</span>
            <span>
              agent <AgentCell campaign={campaign} />
            </span>
            <span aria-hidden>·</span>
            <span>
              from <PhoneCell campaign={campaign} />
            </span>
            <span aria-hidden>·</span>
            <span>created {new Date(campaign.createdAt).toLocaleDateString()}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {/* Any member, following the routes: an export is a read over the
              workspace's own calls, and a MEMBER operating campaigns is
              exactly the person who wants the file. */}
          {workspaceId ? (
            <CampaignExportMenu
              workspaceId={workspaceId}
              campaignId={campaign.id}
              campaignName={campaign.name}
              inboundOnly={isInboundOnly(campaign)}
            />
          ) : null}

          {/* ADMIN only, and absent rather than disabled for a MEMBER: a greyed-out
              Start promises a capability that is not coming for them. */}
          {isAdmin ? (
            <LifecycleActions
              campaign={campaign}
              workspaceId={workspaceId!}
              onChanged={load}
              onDeleted={() => router.push('/campaigns')}
              beforeStart={commitSettings}
            />
          ) : null}
        </div>
      </header>

      {/* The sentences the cluster has no room for: why the forward action is
          blocked, why there is none, and a scheduled start that refused. */}
      <LifecycleNotes campaign={campaign} canAct={!!isAdmin} />

      {/* A failed *read*. Every mutation reports inside the action cluster,
          beside the control that was pressed. */}
      {error ? (
        <div
          role="status"
          className="mb-5 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {error}
        </div>
      ) : null}

      {/* Real links, not buttons: a tab is an address here, so it opens in a
          new window, copies, and is announced as a link. `aria-current` marks
          the one being read — the tab pattern's own attribute, since these
          are navigations rather than a widget's own state. */}
      <nav aria-label="Campaign sections" className="mb-5 flex gap-1 border-b border-[var(--border)]">
        {tabs.map(({ key, label }) => (
          <Link
            key={key}
            href={hrefWith({ tab: key === 'overview' ? null : key })}
            // Pushed, and the scroll left alone: the agents surface's tab bar
            // sets both, and a tab the back button cannot undo is the one
            // navigation on this page a reader cannot reverse.
            scroll={false}
            aria-current={tab === key ? 'page' : undefined}
            className={`-mb-px h-9 border-b-2 px-3 text-[13px] leading-9 transition-colors ${
              tab === key
                ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {/* Keyed by the campaign, because moving between two campaigns is a soft
          navigation on one route: without this the tab component is reused and
          the contacts of the campaign just left stay on screen under the new
          one's name. */}
      {tab === 'overview' && isInboundOnly(campaign) ? (
        <InboundOverviewTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          canEdit={!!isAdmin}
          // The same rail and the same key the Calls tab writes, so a call
          // opened from the Overview is the shareable address it is there.
          onOpenCall={(callId) => router.push(hrefWith({ icall: callId }), { scroll: false })}
          onSeeAllCalls={() => router.push(hrefWith({ tab: 'calls' }), { scroll: false })}
        />
      ) : tab === 'overview' ? (
        <OverviewTab key={campaign.id} campaign={campaign} workspaceId={workspaceId!} />
      ) : tab === 'calls' ? (
        <InboundCallsTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          page={callsPage}
          onPage={(next) =>
            router.push(hrefWith({ ipage: next <= 1 ? null : String(next) }), { scroll: false })
          }
          onOpenCall={(callId) => router.push(hrefWith({ icall: callId }), { scroll: false })}
        />
      ) : tab === 'callers' ? (
        <InboundCallersTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          page={contactPage}
          search={contactSearch}
          onPage={(next) =>
            router.push(hrefWith({ cpage: next <= 1 ? null : String(next) }), { scroll: false })
          }
          // A new search starts at page one: keeping the page would land the
          // reader past the end of a list they have just narrowed.
          onSearch={(next) =>
            router.push(hrefWith({ cq: next || null, cpage: null }), { scroll: false })
          }
          onOpenJourney={setJourneyRow}
        />
      ) : tab === 'contacts' ? (
        <ContactsTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          canEdit={!!isAdmin}
          onChanged={load}
          filter={contactFilter}
          page={contactPage}
          search={contactSearch}
          source={contactSource}
          onFilter={(next) =>
            // Back to page one: page 4 of the old filter names nothing under
            // the new one. `replace`, because this is an edit to the view the
            // reader is already looking at.
            router.replace(hrefWith({ cstatus: next === 'ALL' ? null : next, cpage: null }), {
              scroll: false,
            })
          }
          // The status filter's rules exactly: one `replace` that drops the
          // page, so a source change is one navigation and one request.
          onSource={(next) =>
            router.replace(
              hrefWith({ csource: next === 'ALL' ? null : next.toLowerCase(), cpage: null }),
              { scroll: false },
            )
          }
          // `push`: a page is somewhere to come back from, so Back steps
          // through the pages rather than leaving the campaign.
          onPage={(next) =>
            router.push(hrefWith({ cpage: next <= 1 ? null : String(next) }), { scroll: false })
          }
          // Back to page one with it, for the reason the filter goes back:
          // page 4 of the old roster names nothing under the new one.
          // `replace`, because a search is an edit to the view in front of the
          // reader — and typed in pieces, so pushing would bury the campaign
          // under a history entry per pause in typing.
          // Capped on the way out as well as on the way in: the box and the
          // request already hold 100 characters, and a URL holding more is a
          // `cq` that disagrees with both for as long as the page is open.
          // `scroll: false`, like the tab links: a roster that jumps to the top
          // of the page on every pause in typing is unusable to search with.
          onSearch={(next) =>
            router.replace(
              hrefWith({ cq: next.trim() ? next.trim().slice(0, 100) : null, cpage: null }),
              { scroll: false },
            )
          }
          onOpenJourney={setJourneyRow}
        />
      ) : tab === 'queue' ? (
        <QueueTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          settingsHref={hrefWith({ tab: 'settings' })}
          onOpenJourney={setJourneyRow}
        />
      ) : tab === 'analytics' && isInboundOnly(campaign) ? (
        /* A campaign that never dials gets the report about the calls it
           answered. A BOTH campaign keeps the dialing tab — it still dials its
           list — and the inbound block it also receives is unrendered for now,
           which is a deliberate deferral rather than an oversight. */
        <InboundAnalyticsTab
          key={campaign.id}
          campaignId={campaign.id}
          campaignName={campaign.name}
          workspaceId={workspaceId!}
          canEdit={!!isAdmin}
        />
      ) : tab === 'analytics' ? (
        <AnalyticsTab
          key={campaign.id}
          campaignId={campaign.id}
          campaignName={campaign.name}
          workspaceId={workspaceId!}
          // ADMIN only: decides whether "Send day-end summary now" is offered.
          canEdit={!!isAdmin}
        />
      ) : tab === 'intake' ? (
        <div className="max-w-[860px]">
          <LeadIntakeSection
            key={`${campaign.id}:intake`}
            campaign={campaign}
            workspaceId={workspaceId!}
            canEdit={!!isAdmin}
          />
        </div>
      ) : (
        <SettingsTab
          key={campaign.id}
          campaign={campaign}
          workspaceId={workspaceId!}
          canEdit={!!isAdmin}
          onSaved={load}
          onRegisterSave={registerSettingsSave}
        />
      )}

      {/* One received call, beside the list rather than instead of it.
          Rendered outside the tab switch so it survives whatever the reader
          does with the tabs underneath, and cleared by pushing the key away —
          `CallDetail` owns Escape, the backdrop and the focus trap, so both
          gestures arrive here as one `onClose`. */}
      {openCallId && workspaceId ? (
        <CallDetail
          workspaceId={workspaceId}
          callId={openCallId}
          onClose={() => router.push(hrefWith({ icall: null }), { scroll: false })}
          notFound="This call is not on the calls surface. Imported history, and calls settled before Pineyard recorded the platform’s own id, carry none that resolves."
        />
      ) : null}

      {journeyRow ? (
        <ContactJourney
          campaignId={campaign.id}
          workspaceId={workspaceId!}
          contact={journeyRow}
          onClose={() => setJourneyRow(null)}
        />
      ) : null}
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary to keep the route statically
 *  renderable; without one the whole page opts into dynamic rendering. */
export default function CampaignDetailPage() {
  return (
    <Suspense fallback={null}>
      <CampaignDetailPageInner />
    </Suspense>
  );
}
