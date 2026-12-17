'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Input, buttonClass } from '@/components/ui/primitives';
import { formatTalkTime } from '@/lib/campaigns/inbound';
import { formatInstant } from '@/lib/campaigns/presentation';
import type { Campaign, CampaignContact, CampaignContactPage } from '@/lib/types';

/**
 * Everyone who has called an inbound campaign's number.
 *
 * The same contacts endpoint the outbound roster reads, read as PEOPLE rather
 * than as a dial list: no attempt pips, no next action, no status chips and
 * no upload panel, because none of those describe somebody who rang us. Each
 * row is the per-contact `inbound` summary the backend carries on
 * inbound-facing campaigns — calls, last call, talk time — and a way into the
 * journey, which already lists the inbound calls on its timeline.
 *
 * Callers are enrolled by the backend after their first call settles, so this
 * list grows on its own; the sentence above the table says so, or a reader
 * goes looking for the upload panel the outbound tab has.
 */

const PAGE_SIZE = 50;

export function InboundCallersTab({
  campaign,
  workspaceId,
  page,
  search,
  onPage,
  onSearch,
  onOpenJourney,
}: {
  campaign: Campaign;
  workspaceId: string;
  page: number;
  search: string;
  onPage: (next: number) => void;
  onSearch: (next: string) => void;
  onOpenJourney: (contact: CampaignContact) => void;
}) {
  const api = useApi();
  const [data, setData] = useState<CampaignContactPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(search);

  // The address is the source of truth, so a shared or hand-edited link, and
  // the back button, both move the box.
  useEffect(() => {
    setDraft(search);
  }, [search]);

  const campaignId = campaign.id;
  const showing = useRef({ workspaceId, campaignId, page, search });
  showing.current = { workspaceId, campaignId, page, search };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId, page, search };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId &&
      showing.current.page === asked.page &&
      showing.current.search === asked.search;

    setLoading(true);
    try {
      const matching = search ? `&search=${encodeURIComponent(search)}` : '';
      const next = await api<CampaignContactPage>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/contacts?limit=${PAGE_SIZE}&offset=${(page - 1) * PAGE_SIZE}${matching}`,
      );
      if (!current()) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (!current()) return;
      setError(userMessage(err, 'Could not load the callers.'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId, page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        Loading callers…
      </p>
    );
  }

  if (error && !data) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-4 py-3 text-[13px]"
      >
        <p className="text-[var(--danger)]">{error}</p>
        <button type="button" className={`${buttonClass('secondary')} mt-2`} onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const contacts = data?.contacts ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const searching = search.length > 0;

  const commit = (next: string) => {
    const term = next.trim().slice(0, 100);
    if (term !== search) onSearch(term);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* "Everyone who has called" was false whenever a stranger's call had
            not settled yet: this list is the ENROLLED callers, which is the
            same population the header counts, and the Overview's caller tile
            is the wider one. Saying which is which is what stops the two
            numbers on this page reading as a contradiction. */}
        <p className="text-[13px] text-[var(--text-muted)]">
          Everyone whose call has been recorded against this campaign. A new caller is added
          automatically once their first call ends.
        </p>
        <Input
          value={draft}
          aria-label="Search callers"
          placeholder="Search by phone or name"
          className="w-full sm:w-64"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setDraft('');
              commit('');
              return;
            }
            if (event.key !== 'Enter') return;
            event.preventDefault();
            commit(event.currentTarget.value);
          }}
        />
      </div>

      {contacts.length === 0 ? (
        /* Three different answers, three different ways out — the same shape
           the roster uses, because a reader on a page past the end of a
           narrowed list has no control to press otherwise. */
        <div className="py-6 text-center">
          <p className="text-[13.5px] font-medium">
            {total > 0
              ? 'No callers on this page'
              : searching
                ? 'No callers match that search'
                : 'Nobody has called yet'}
          </p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            {total > 0
              ? 'This list has fewer pages than the address asks for.'
              : searching
                ? 'Numbers match however they are written — spaces, dashes and the country code are all optional.'
                : 'Callers appear here once their first call ends.'}
          </p>
          {total > 0 ? (
            <button
              type="button"
              onClick={() => onPage(1)}
              className="mt-4 text-[13px] text-[var(--accent)] hover:underline"
            >
              Back to the first page
            </button>
          ) : searching ? (
            <button
              type="button"
              onClick={() => {
                setDraft('');
                commit('');
              }}
              className="mt-4 text-[13px] text-[var(--accent)] hover:underline"
            >
              Clear the search
            </button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
          <table className="w-full min-w-[40rem] text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                <th scope="col" className="px-3.5 py-2">Caller</th>
                <th scope="col" className="px-3.5 py-2 text-right">Calls</th>
                <th scope="col" className="px-3.5 py-2">Last call</th>
                <th scope="col" className="px-3.5 py-2">Talk time</th>
                <th scope="col" className="px-3.5 py-2">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((contact) => (
                <tr
                  key={contact.id}
                  className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)]"
                >
                  <td className="px-3.5 py-2.5">
                    <p className="font-medium">
                      {contact.name || (
                        <span className="font-normal text-[var(--text-faint)]">Unnamed caller</span>
                      )}
                    </p>
                    <p className="font-mono text-[12.5px] text-[var(--text-muted)]">{contact.phone}</p>
                  </td>
                  {/* Absent `inbound` is an older backend; it reads as missing,
                      never as a caller who has never called. */}
                  <td className="px-3.5 py-2.5 text-right tabular-nums">
                    {contact.inbound ? contact.inbound.calls.toLocaleString() : <Faint />}
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap text-[var(--text-muted)]">
                    {contact.inbound ? (formatInstant(contact.inbound.lastCallAt) ?? <Faint />) : <Faint />}
                  </td>
                  <td className="px-3.5 py-2.5 tabular-nums">
                    {contact.inbound ? formatTalkTime(contact.inbound.talkSecs) : <Faint />}
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    <button
                      type="button"
                      className="text-[12.5px] text-[var(--accent)] hover:underline"
                      onClick={() => onOpenJourney(contact)}
                    >
                      Journey
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 ? (
        <nav aria-label="Callers pages" className="flex items-center justify-between text-[13px]">
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </button>
          <span className="text-[var(--text-muted)]">
            Page {page} of {pages}
          </span>
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
          >
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}

function Faint() {
  return <span className="text-[var(--text-faint)]">—</span>;
}
