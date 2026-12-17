'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Search, X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, Input } from '@/components/ui/primitives';
import { AddContacts } from '@/components/campaigns/add-contacts';
import { DispositionBadge } from '@/components/campaigns/disposition-badge';
import { canAddContacts, STOPPED_TOPUP_NOTE, topupCaption } from '@/lib/campaigns/lifecycle';
import { dialBudget, type DialBudgetInput } from '@/lib/campaigns/goal';
import { deriveContactState } from '@/lib/campaigns/contact-state';
import { answeredByPhrase, type Tone } from '@/lib/campaigns/presentation';
import type {
  Campaign,
  CampaignContact,
  CampaignContactPage,
  CampaignContactStatus,
} from '@/lib/types';

/**
 * Who is on this campaign, and what is going to happen to each of them.
 *
 * The table answers the second question in its own column, from the *derived*
 * state rather than the raw status: `PENDING` covers a contact nobody has
 * dialled, one cooling down between retries, and one who was promised a call
 * at four o'clock, and those three want three different things done about them.
 *
 * The add panel's gate is `stoppedAt` rather than the status — see
 * `canAddContacts`. A status-keyed gate hides the panel on a stopped campaign
 * and offers it again the moment somebody marks it complete, which is a 400
 * discovered after a full CSV parse and a column mapping.
 */

/** The seven the design offers. `CALLING` is a legacy live state that no
 *  segment names: it is a moment, not a queue an operator filters for, and the
 *  page still accepts it from a hand-edited address. */
const FILTERS: { key: CampaignContactStatus | 'ALL'; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Waiting' },
  { key: 'QUEUED', label: 'Dialing' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'FAILED', label: 'Failed' },
  { key: 'SKIPPED', label: 'Skipped' },
  { key: 'EXCLUDED', label: 'Removed' },
];

/**
 * Where a lead came from, in the operator's words. "Dashboard" is the CSV
 * upload and the library pick together: to somebody reading the roster both
 * are contacts added here, and the line worth drawing is between those and the
 * ones an outside system pushed through the API.
 */
const SOURCE_FILTERS = [
  { key: 'ALL', label: 'All sources' },
  { key: 'DASHBOARD', label: 'Dashboard' },
  { key: 'API', label: 'API' },
] as const;

export type SourceFilter = (typeof SOURCE_FILTERS)[number]['key'];

const PAGE_SIZE = 50;

/** How long a pause in typing counts as a finished search. */
const SEARCH_DEBOUNCE_MS = 350;

/** Above this many total calls the pips are replaced by the two numbers they
 *  are made of: at retryCount 20 a row draws 21 circles, which is wider than
 *  the column and says less. */
const PIP_LIMIT = 6;

const DOT: Record<Tone, string> = {
  neutral: 'var(--outcome-undialed)',
  accent: 'var(--outcome-flight)',
  success: 'var(--outcome-reached)',
  warning: 'var(--outcome-none)',
  danger: 'var(--outcome-blocked)',
  faint: 'var(--outcome-undialed)',
};

export interface AttemptTally {
  spent: number;
  total: number;
  /** Whether a call has gone out at all. */
  dialed: boolean;
  /**
   * Follow-up calls consumed after partly collected conversations. Counted
   * apart from `spent`, the way callbacks already are: neither draws on the
   * retry budget the pips count, and folding them in would draw a contact as
   * over a budget it never touched.
   */
  followUps: number;
}

/**
 * How much of a contact's call budget has been used.
 *
 * `callbackCount` is part of the test on purpose: **a booked callback consumes
 * no retry**, so a contact reached on its first call who asked to be rung back
 * is still PENDING with `attempts` at 0 — and the row used to say "Callback
 * booked" beside pips reading "0 calls used", which is the one thing we know
 * for certain is false. `followUpCount` joins it for the same reason: a
 * follow-up is a dial that moves no retry counter.
 *
 * `spent` is clamped to the total: the budget can be lowered under a contact
 * that has already spent more than the new ceiling allows.
 *
 * The **campaign** is the second argument rather than its retry count alone,
 * for the shape of `dialBudget` rather than for a second setting: it used to
 * take the lower of `retryCount + 1` and the goal's own `maxTotalDials`, and a
 * row drawing nine pips against a ceiling of six drew three attempts that were
 * never placed. There is one budget now and it is `retryCount + 1`.
 */
export function attemptTally(contact: CampaignContact, campaign: DialBudgetInput): AttemptTally {
  const total = dialBudget(campaign);
  const followUps = Math.max(0, contact.followUpCount ?? 0);
  const dialed =
    contact.status !== 'PENDING' ||
    contact.attempts > 0 ||
    contact.callbackCount > 0 ||
    followUps > 0;

  return { total, dialed, followUps, spent: dialed ? Math.min(total, contact.attempts + 1) : 0 };
}

function AttemptPips({ contact, campaign }: { contact: CampaignContact; campaign: Campaign }) {
  const { spent, total, followUps } = attemptTally(contact, campaign);
  const live = contact.status === 'QUEUED' || contact.status === 'CALLING';
  const label =
    `${spent} of ${total} ${total === 1 ? 'call' : 'calls'} used` +
    (followUps > 0
      ? `, of which ${followUps} follow-up ${followUps === 1 ? 'call' : 'calls'}`
      : '');

  if (total > PIP_LIMIT) {
    return (
      <span className="tabular-nums text-[12.5px]" aria-label={label} title={label}>
        {spent} / {total}
        {followUps > 0 ? (
          <span className="text-[var(--text-muted)]"> +{followUps}</span>
        ) : null}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={label} title={label}>
      {Array.from({ length: total }, (_, index) => {
        const used = index < spent;
        const isLive = live && index === spent - 1;

        return (
          <span
            key={index}
            aria-hidden
            className="h-2 w-2 rounded-full"
            style={{
              background: used
                ? isLive
                  ? 'var(--outcome-flight)'
                  : 'var(--text-muted)'
                : 'transparent',
              boxShadow: used ? undefined : 'inset 0 0 0 1px var(--outcome-undialed-ring)',
            }}
          />
        );
      })}
      {/* Follow-ups as squares after the circles: a third shape, not a third
          colour, so the two budgets stay tellable apart whatever the reader
          can see of the hues. Never padded to a ceiling — the follow-up
          budget is the campaign's, and per-row headroom would be a guess. */}
      {Array.from({ length: Math.min(followUps, PIP_LIMIT) }, (_, index) => (
        <span
          key={`fu-${index}`}
          aria-hidden
          className="h-2 w-2 rounded-[2px]"
          style={{ background: 'var(--text-muted)' }}
        />
      ))}
    </span>
  );
}

/**
 * How the goal stands for one contact.
 *
 * The verdict leads once one exists — "Achieved" and "Settled without the
 * goal" are the two ends of a goal contact's journey — with the last call's
 * note beneath it. Before a verdict, the note is the whole story: it is
 * written on every attempt, silences included, so it is the one line that is
 * always true about where this contact got to.
 *
 * `goalAchieved === false` is worded as settled-without, never as failed:
 * they did talk to us, and the row's own status column already says
 * COMPLETED.
 *
 * The memory is last and quietest, because it is the longest. It is a
 * paragraph the agent rewrites after every conversation, so on a table row it
 * is cut in CSS rather than by slicing the string: the whole paragraph stays
 * in the DOM, so a screen reader announces all of it and never an ellipsis.
 * The `title` is a hover convenience for a pointer and nothing more — it is
 * not announced, and it is not focusable. The rest of the paragraph is
 * reached by opening the journey dialog, which draws it in full.
 *
 * All three lines are conditional, and a row with none of them draws the dash.
 * Absence arrives here in two shapes and they mean the same thing: no record
 * at all, from a backend old enough not to send the block, and — far more
 * often — a record that is *present and empty*, which is what a goal campaign
 * sends for every contact nobody has dialled yet. Only the first of those is
 * caught by testing the record for null, so the empty one used to draw an
 * empty paragraph: a blank line in the column, on every row of a campaign on
 * the day it is imported, which reads as a cell that failed to load rather
 * than as a call that has not happened.
 */
function GoalCell({ contact }: { contact: CampaignContact }) {
  const goal = contact.goal;

  const verdict =
    contact.goalAchieved === true ? (
      <p className="font-medium text-[var(--success)]">Achieved</p>
    ) : contact.goalAchieved === false ? (
      <p>Settled without the goal</p>
    ) : null;

  /**
   * Blank is absent. `lastCallNote` is typed non-nullable because Pineyard derives
   * it on every recorded attempt, silences included — so `''` is not a note
   * the agent wrote, it is "no attempt has resolved yet", exactly the nothing
   * a missing record means. Trimmed, and `memory` alongside it on the same
   * rule, so that whichever of empty, whitespace and null the wire happens to
   * carry, the column says the one thing about it. (`goalMissing` is on the
   * record too and has the same shape, but this cell does not draw it — the
   * journey dialog does, already on a truthiness test.)
   */
  const note = goal?.lastCallNote?.trim() ?? '';
  const memory = goal?.memory?.trim() ?? '';

  // A dash claims nothing, where an invented note would claim a call that
  // happened. Gated on all three lines rather than on the record, so it is
  // drawn exactly when the cell would otherwise be empty.
  if (!verdict && !note && !memory) {
    return <span className="text-[var(--text-faint)]">—</span>;
  }

  return (
    <>
      {verdict}
      {note ? (
        <p className={`text-[12px] text-[var(--text-muted)]${verdict ? ' mt-0.5' : ''}`}>
          {note}
        </p>
      ) : null}
      {/* Nothing here is a contact nobody has had a conversation with yet. An
          empty line where a paragraph belongs reads as a load that failed. */}
      {memory ? (
        <p
          title={memory}
          className={`max-w-[34ch] truncate text-[12px] text-[var(--text-faint)]${
            verdict || note ? ' mt-0.5' : ''
          }`}
        >
          {memory}
        </p>
      ) : null}
    </>
  );
}

export function ContactsTab({
  campaign,
  workspaceId,
  canEdit,
  onChanged,
  filter,
  page,
  search,
  source: sourceFilter,
  onFilter,
  onSource,
  onPage,
  onSearch,
  onOpenJourney,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit: boolean;
  onChanged: () => void;
  /**
   * The filter and the page come from the URL, so a filtered list is a link
   * and the back button walks the reader's own path. They are owned by the
   * page rather than held here: two copies of "which page am I on" is how one
   * of them comes to disagree with the address bar.
   */
  filter: CampaignContactStatus | 'ALL';
  page: number;
  /**
   * What the search box is asking, verbatim — a phone fragment however the
   * operator writes numbers, or a name. On the URL beside the filter and the
   * page for the same reason they are: a searched roster is a link, and paging
   * through the results must not lose the search that produced them.
   *
   * Sent to the server untouched. The matching is the server's, and a second
   * matcher here would be a weaker one that disagrees with the one answering.
   */
  search: string;
  /** Where the leads came from, on the URL beside the status filter and for
   *  the same reasons; the page resets the page number in the same write. */
  source: SourceFilter;
  onFilter: (next: CampaignContactStatus | 'ALL') => void;
  onSource: (next: SourceFilter) => void;
  onPage: (next: number) => void;
  onSearch: (next: string) => void;
  /**
   * The seam for the journey dialog.
   *
   * Optional, and the button is **absent** rather than disabled while nothing
   * is passed: a control that opens nothing is worse than no control, and a
   * disabled one promises a capability with no way to say when it arrives.
   */
  onOpenJourney?: (contact: CampaignContact) => void;
}) {
  const api = useApi();

  const [contacts, setContacts] = useState<CampaignContact[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  /** A background refetch, which dims the table rather than blanking it. */
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  /**
   * The search box's own text, which is not the search.
   *
   * The committed search lives on the URL; this is what has been typed since.
   * `committed` is what this component last agreed the search was, and is what
   * tells the two apart: a change arriving from the address bar — the Back
   * button, a shared link, a filter click that cleared it — is a search
   * somebody else made and must move the box, while the value coming back
   * after our own commit must not fight what is being typed.
   */
  const [draft, setDraft] = useState(search);
  const committed = useRef(search);

  useEffect(() => {
    if (search === committed.current) return;
    committed.current = search;
    setDraft(search);
  }, [search]);

  const commitSearch = useCallback(
    (next: string) => {
      /*
       * Trimmed HERE, and once. The URL is written trimmed, so committing the
       * raw draft stored a value the round trip could never return — and the
       * reconcile effect above, seeing the two differ, read its own commit as
       * an edit arriving from the address bar and pulled the box back to the
       * trimmed text. Typing "john " for "john smith" became "johnsmith",
       * silently, on the name search this box advertises.
       */
      const term = next.trim();
      if (term === committed.current) return;
      committed.current = term;
      onSearch(term);
    },
    [onSearch],
  );

  /**
   * Committed on a pause, never per keystroke.
   *
   * A half-typed number is not a question, and a request per character walks a
   * fifteen-hundred-row roster ten times to answer one. Enter commits at once,
   * for an operator who has finished before the pause has elapsed.
   */
  useEffect(() => {
    if (draft === committed.current) return;

    const timer = setTimeout(() => commitSearch(draft), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, commitSearch]);

  const campaignId = campaign.id;
  const base = `/api/workspaces/${workspaceId}/campaigns/${campaignId}/contacts`;

  /** What this table is currently *for*: switching workspaces does not unmount
   *  it, so a roster asked for under one workspace can land under another
   *  workspace's campaign. */
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  /**
   * Which request is the current one.
   *
   * The workspace check below cannot answer this: `filter`, `sourceFilter`,
   * `page` and `search` each change what was asked for without changing the campaign it
   * was asked about, so two requests for one campaign race and the LAST to
   * come back paints — not the last to be asked. Typing `98` and then `987`
   * fast enough leaves the `98` rows and the `98` total on screen under a box
   * reading `987`, with no spinner to say so.
   */
  const asking = useRef(0);

  /** Whether the roster on screen is the answer to a search. Read off the
   *  committed value, never the draft: the box is not a filter until it has
   *  been asked. */
  const searching = search.trim().length > 0;
  const bySource = sourceFilter !== 'ALL';
  const addable = canAddContacts(campaign);
  const caption = topupCaption(campaign.status);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const now = new Date();

  /**
   * Offset paging, not "Load more".
   *
   * The backend's cursor is gone: it was resolved before the `where`, so a
   * cursor id positioned a page inside another campaign's rows, and the queue
   * views sort on instants a row id cannot page. One page is on screen at a
   * time and `total` says how many there are.
   */
  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId };
    const seq = (asking.current += 1);
    const current = () =>
      seq === asking.current &&
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    try {
      setError(null);
      const query = filter === 'ALL' ? '' : `&status=${filter}`;
      const source =
        sourceFilter === 'API'
          ? '&source=API'
          : sourceFilter === 'DASHBOARD'
            ? '&source=CSV,LIBRARY'
            : '';
      // Trimmed on the way out only: the box keeps what was typed, and a
      // trailing space an operator has not finished typing is not a different
      // question from the one before it.
      const term = search.trim();
      const matching = term ? `&search=${encodeURIComponent(term)}` : '';
      const offset = (page - 1) * PAGE_SIZE;
      const data = await api<CampaignContactPage>(
        `${base}?limit=${PAGE_SIZE}&offset=${offset}${query}${source}${matching}`,
      );
      if (!current()) return;

      setContacts(data.contacts);
      setTotal(data.total);
    } catch (err) {
      if (!current()) return;
      setError(userMessage(err, 'Could not load contacts.'));
    } finally {
      if (current()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [api, base, workspaceId, campaignId, filter, sourceFilter, page, search]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const refresh = () => {
    setRefreshing(true);
    void load();
  };

  /**
   * The path id is the **assignment**, not the contact.
   *
   * `CampaignContact.id` is the row that records this person being on this
   * list; `contactId` is the person, who may be on three other campaigns. The
   * backend scopes the lookup to the campaign, so the wrong id 404s rather
   * than reaching across — but a 404 on a row that is plainly on screen is the
   * kind of bug that reads as the API being broken.
   */
  const remove = async (contact: CampaignContact) => {
    setRemoving(contact.id);
    try {
      await api(`${base}/${contact.id}`, { method: 'DELETE' });
      setContacts((current) =>
        current.map((row) =>
          row.id === contact.id ? { ...row, status: 'EXCLUDED' as const } : row,
        ),
      );
      onChanged();
    } catch (err) {
      setError(userMessage(err, 'Could not remove that contact.'));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div>
      {canEdit ? (
        addable ? (
          <>
            <AddContacts
              campaign={campaign}
              workspaceId={workspaceId}
              onAdded={() => {
                onChanged();
                refresh();
              }}
            />
            {caption ? (
              <p className="mb-5 max-w-[80ch] text-[13px] text-[var(--text-muted)]">{caption}</p>
            ) : null}
          </>
        ) : (
          <p className="mb-5 max-w-[80ch] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
            {STOPPED_TOPUP_NOTE}
          </p>
        )
      ) : null}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[13px] text-[var(--text-muted)]">
          {total.toLocaleString()} {total === 1 ? 'contact' : 'contacts'}
        </p>

        <div className="relative w-full max-w-[20rem] sm:ml-auto">
          <Search
            size={14}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-faint)]"
          />
          <Input
            value={draft}
            aria-label="Search contacts"
            placeholder="Search by phone or name"
            /*
              Whole class names on both branches, never a template literal whose
              class name runs straight into an interpolation. Tailwind scans
              this file as text, and a name butted against the interpolation is
              not a candidate it recognises: `.pl-8` was never generated at all,
              the input kept the `px-3` of the primitive, and the magnifier drew
              straight through the first character the operator typed.
            */
            className={draft ? 'pl-8 pr-8' : 'pl-8'}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              commitSearch(event.currentTarget.value);
            }}
          />
          {draft ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setDraft('');
                commitSearch('');
              }}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[var(--text-faint)] hover:text-[var(--text)]"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>

        <div
          role="group"
          aria-label="Filter contacts by status"
          className="flex flex-wrap gap-0.5 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] p-0.5"
        >
          {FILTERS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => onFilter(key)}
              className={`h-7 rounded-[5px] px-2.5 text-[12.5px] transition-colors ${
                filter === key
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          role="group"
          aria-label="Filter contacts by source"
          className="flex flex-wrap gap-0.5 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] p-0.5"
        >
          {SOURCE_FILTERS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={sourceFilter === key}
              onClick={() => onSource(key)}
              className={`h-7 rounded-[5px] px-2.5 text-[12.5px] transition-colors ${
                sourceFilter === key
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div
          role="status"
          className="mb-5 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {error}{' '}
          <button type="button" onClick={refresh} className="underline hover:no-underline">
            Try again
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="flex justify-center py-16 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : contacts.length > 0 ? (
        <>
          {/* Dimmed, never blanked: a stale row is still a row, and a table
              that empties on every refetch reads as one that lost its data. */}
          <div
            className={`overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] transition-opacity ${
              refreshing ? 'opacity-60' : ''
            }`}
          >
            <table className="w-full min-w-[52rem] text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <th className="px-3.5 py-2">Contact</th>
                  <th className="px-3.5 py-2">Attempts</th>
                  {/* Always drawn: every campaign follows a conversation up,
                      so every row has a verdict to show or a reason it has
                      none yet. It was conditional while the goal was a switch,
                      when a column of dashes would have asked every reader
                      what went wrong with it. */}
                  <th className="px-3.5 py-2">Goal</th>
                  <th className="px-3.5 py-2">Last outcome</th>
                  <th className="px-3.5 py-2">Next action</th>
                  <th className="px-3.5 py-2">
                    <span className="sr-only">Details and actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((contact) => {
                  const state = deriveContactState(contact, now);

                  return (
                    <tr
                      key={contact.id}
                      className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)]"
                    >
                      <td className="px-3.5 py-2.5">
                        <p className="font-medium">
                          {contact.name || (
                            <span className="font-normal text-[var(--text-faint)]">
                              Unnamed contact
                            </span>
                          )}
                        </p>
                        <p className="flex items-center gap-1.5">
                          <span className="font-mono text-[12.5px] text-[var(--text-muted)]">
                            {contact.phone}
                          </span>
                          {/* Only the API is marked. Absent reads as not-API:
                              an older backend sends no source, and a badge is
                              a claim about where a lead came from. */}
                          {contact.source === 'API' ? (
                            <span
                              title="Added through the API"
                              className="rounded-full border border-[var(--border-strong)] px-1.5 text-[10.5px] font-medium tracking-[0.04em] text-[var(--text-muted)]"
                            >
                              API
                            </span>
                          ) : null}
                        </p>
                      </td>

                      <td className="px-3.5 py-2.5">
                        <AttemptPips contact={contact} campaign={campaign} />
                      </td>

                      <td className="px-3.5 py-2.5">
                        <GoalCell contact={contact} />
                      </td>

                      <td className="px-3.5 py-2.5">
                        <DispositionBadge disposition={contact.disposition} />
                        {/* Only under a real outcome: "Answerer not reported"
                            beside "no outcome yet" is two ways of saying the
                            call has not happened. */}
                        {contact.disposition ? (
                          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            {answeredByPhrase(contact.answeredBy)}
                          </p>
                        ) : null}
                      </td>

                      <td className="px-3.5 py-2.5">
                        <span className="flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: DOT[state.tone] }}
                          />
                          {state.label}
                        </span>
                        {state.detail ? (
                          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            {state.detail}
                          </p>
                        ) : null}
                      </td>

                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center justify-end gap-2">
                          {onOpenJourney ? (
                            <button
                              type="button"
                              onClick={() => onOpenJourney(contact)}
                              className="text-[12.5px] text-[var(--accent)] hover:underline"
                            >
                              Journey
                            </button>
                          ) : null}

                          {/* Only while nothing has been dialled. Removing a
                              contact mid-flight would not recall the call
                              already placed, and the backend keeps the row
                              either way — so the control is absent rather than
                              offering something it cannot deliver. */}
                          {canEdit && contact.status === 'PENDING' ? (
                            <button
                              type="button"
                              onClick={() => void remove(contact)}
                              disabled={removing === contact.id}
                              aria-label={`Remove ${contact.name || contact.phone} from this campaign`}
                              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--danger)] disabled:opacity-50"
                            >
                              <X size={13} />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pageCount > 1 ? (
            <div className="mt-3 flex items-center gap-2">
              <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
                Previous
              </Button>
              <Button disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
                Next
              </Button>
              <span className="text-[12.5px] text-[var(--text-muted)]">
                Page {page} of {pageCount}
              </span>
            </div>
          ) : null}
        </>
      ) : error ? (
        // The banner above has already said what happened. A dashed "no
        // contacts yet" box beneath it would answer a question about the
        // network with a claim about the reader's own campaign.
        null
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          {/* Four different facts. "Nobody matched what you typed", "this
              campaign has nobody on it" and "this page of this filter is past
              the end" send a reader to three different places, and the search
              comes first: it is the narrowing they made most recently, and the
              one they can undo from here. */}
          <p className="text-[13.5px] font-medium">
            {total > 0
              ? 'No contacts on this page'
              : searching
                ? 'No contacts match that search'
                : filter !== 'ALL'
                  ? 'No contacts with that status'
                  : bySource
                    ? 'No contacts from that source'
                    : 'No contacts yet'}
          </p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            {total > 0
              ? 'This list has fewer pages than the address asks for.'
              : searching
                ? filter === 'ALL'
                  ? bySource
                    ? 'Nobody from that source matches. Clearing the source filter searches the whole campaign.'
                    : 'Numbers match however they are written — spaces, dashes and the country code are all optional.'
                  : bySource
                    ? 'Nobody with that status and source matches. Clearing both filters searches the whole campaign.'
                    : 'Nobody with that status matches. Clearing the status filter searches the whole campaign.'
                : filter === 'ALL'
                  ? bySource
                    ? 'Clear the source filter to see the rest of this campaign.'
                    : canEdit && addable
                      ? 'Add contacts above. A campaign cannot start with an empty list.'
                      : 'This campaign has no contacts assigned.'
                  : bySource
                    ? 'Clear the filters to see the rest of this campaign.'
                    : 'Clear the filter to see the rest of this campaign.'}
          </p>
          {total > 0 ? (
            <button
              type="button"
              onClick={() => onPage(1)}
              className="mt-4 text-[13px] text-[var(--accent)] hover:underline"
            >
              Back to the first page
            </button>
          ) : searching || filter !== 'ALL' || bySource ? (
            /*
              One way out per narrowing in force. With a status filter also
              on, the sentence above says clearing the filter searches the
              whole campaign — and the single button offered here once cleared
              the SEARCH instead, leaving the filter in force, while the
              clear-filter button was unreachable. A way out that does not do
              what the line above it promises is worse than no way out.
            */
            <span className="mt-4 flex items-center justify-center gap-4">
              {searching ? (
                <button
                  type="button"
                  onClick={() => {
                    setDraft('');
                    commitSearch('');
                  }}
                  className="text-[13px] text-[var(--accent)] hover:underline"
                >
                  {filter === 'ALL' && !bySource ? 'Show every contact' : 'Clear the search'}
                </button>
              ) : null}
              {filter !== 'ALL' ? (
                <button
                  type="button"
                  onClick={() => onFilter('ALL')}
                  className="text-[13px] text-[var(--accent)] hover:underline"
                >
                  {searching || bySource ? 'Clear the status filter' : 'Clear filter'}
                </button>
              ) : null}
              {bySource ? (
                <button
                  type="button"
                  onClick={() => onSource('ALL')}
                  className="text-[13px] text-[var(--accent)] hover:underline"
                >
                  Clear the source filter
                </button>
              ) : null}
            </span>
          ) : canEdit && addable ? (
            // The other way a list fills. Admin only, as the tab it opens is.
            <Link
              href={`/campaigns/${campaign.id}?tab=intake`}
              className="mt-4 inline-block text-[13px] text-[var(--accent)] hover:underline"
            >
              Connect your CRM
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}
