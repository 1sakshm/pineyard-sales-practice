'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Upload } from 'lucide-react';
import { useApi } from '@/lib/api';
import { Button } from '@/components/ui/primitives';
import { CsvUpload } from '@/components/campaigns/csv-upload';
import { buildSampleCsv } from '@/lib/campaigns/csv-import';
import { filenameSafe, saveTextFile } from '@/lib/download-csv';
import type { AgentDetail, Campaign } from '@/lib/types';

/**
 * Putting people on a campaign: a file, and only a file.
 *
 * This panel used to offer three ways in — pick contacts out of the workspace
 * library, add everyone carrying a tag, upload a CSV — with the picker open
 * first. Nobody builds a campaign that way. The library is a by-product of
 * earlier uploads, its rows are mostly unnamed numbers, and ticking twenty-five
 * boxes at a time out of fifteen hundred is not a thing an operator wants to
 * do; the mode sitting open made it look like the tab's purpose.
 *
 * The endpoint still takes `contactIds`, `tagFilter` and `{ selectAll, search }`
 * — nothing on the backend was removed — but this app no longer sends any of
 * them. The upload does both halves in one transaction: rows land in the
 * library and on this campaign together.
 *
 * There is no "Manage contacts" link in the header. The library has no page in
 * this app — its only writer is the upload below — so a link would lead
 * nowhere, and a disabled one promises a page that is not coming.
 */
export function AddContacts({
  campaign,
  workspaceId,
  onAdded,
}: {
  campaign: Campaign;
  workspaceId: string;
  /** The contacts list and the campaign's counters are both stale afterwards. */
  onAdded: () => void;
}) {
  const api = useApi();

  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentFailed, setAgentFailed] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);

  const campaignId = campaign.id;
  const agentId = campaign.agentId;

  /**
   * The agent, read as soon as the panel is on screen.
   *
   * The dialog's destination dropdown is built from the agent's declared
   * variables, and opening it while this is in flight would show a mapper
   * claiming the agent has none — which is a different and false statement
   * from "we have not looked yet". It used to wait for the operator to switch
   * to the CSV mode; there is no other mode to be in now, so the read starts
   * with the panel and "Choose file" is live by the time it is reached.
   *
   * Keyed on the agent it is *for*, rather than gated on `agent` being unset:
   * a change of agent, campaign or workspace must re-read, and a reply already
   * in flight for the previous one must not install itself afterwards. The
   * mapper writes column mappings automatically, so a stale agent is a wrong
   * value in a live prompt rather than a wrong option in a list.
   */
  const requestedAgent = useRef<string | null>(null);

  useEffect(() => {
    if (!agentId) return;

    const key = `${workspaceId}\u0000${campaignId}\u0000${agentId}`;
    if (requestedAgent.current === key) return;
    requestedAgent.current = key;

    setAgent(null);
    setAgentFailed(false);
    setAgentLoading(true);
    void (async () => {
      try {
        const data = await api<AgentDetail>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}`,
        );
        if (requestedAgent.current === key) setAgent(data);
      } catch {
        if (requestedAgent.current === key) setAgentFailed(true);
      } finally {
        if (requestedAgent.current === key) setAgentLoading(false);
      }
    })();
  }, [agentId, api, workspaceId, campaignId]);

  const sampleReasonId = `sample-unavailable-${campaignId}`;

  /**
   * The file this campaign would accept without a single correction.
   *
   * Built here rather than fetched: the panel already holds the agent — it
   * reads it for the mapper's dropdown — and `campaign.variableMap` is on the
   * page, so a route would add a deploy-skew hazard for no new information.
   *
   * **Refused while the agent is unread.** A `phone,name` file would look
   * complete while silently omitting every variable column, and nothing on it
   * would say the agent was never read. The button stays in the tab order and
   * says why instead.
   */
  const downloadSample = () => {
    if (agentFailed) return;

    saveTextFile(
      buildSampleCsv(agent?.variables ?? [], campaign.variableMap),
      `${filenameSafe(campaign.name)}_sample_contacts.csv`,
    );
  };

  return (
    <section className="mb-5 rounded-[var(--radius-lg)] border border-[var(--border)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <h3 className="text-[13.5px] font-medium">Add contacts</h3>
        <p className="mt-0.5 max-w-[62ch] text-[12.5px] text-[var(--text-muted)]">
          Upload a CSV. Rows land in your contact library and on this campaign together, and
          contacts already dialled are never called again.
        </p>
      </header>

      <div className="px-4 py-3.5">
        <div className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-5 py-7 text-center">
          <p className="text-[13.5px] font-medium">Import a file and add it in one step</p>
          <p className="mx-auto mt-1 max-w-[56ch] text-[13px] text-[var(--text-muted)]">
            Rows land in your contact library and on this campaign together. Any column you point at
            an agent variable is saved as this campaign’s mapping — no need to retype it under
            Settings.
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {agentLoading ? (
              <span className="inline-flex h-9 items-center gap-2 text-[13px] text-[var(--text-muted)]">
                <Loader2 size={14} className="animate-spin" />
                Reading this campaign’s agent…
              </span>
            ) : (
              <>
                <Button type="button" variant="primary" onClick={() => setCsvOpen(true)}>
                  <Upload size={14} aria-hidden />
                  Choose file
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  /**
                   * `aria-disabled`, never `disabled`: a disabled button leaves
                   * the tab order, so the reader who most needs the sentence
                   * below never reaches the control it explains.
                   */
                  aria-disabled={agentFailed ? true : undefined}
                  aria-describedby={agentFailed ? sampleReasonId : undefined}
                  className={agentFailed ? 'cursor-not-allowed opacity-55' : ''}
                  onClick={downloadSample}
                >
                  <Download size={14} aria-hidden />
                  Download sample CSV
                </Button>
              </>
            )}
          </div>
          {agentLoading ? null : (
            <p
              id={agentFailed ? sampleReasonId : undefined}
              className="mx-auto mt-2 max-w-[56ch] text-[12.5px] text-[var(--text-muted)]"
            >
              {agentFailed
                ? 'This agent’s variables could not be read, so a sample would be missing every column but the phone number and the name.'
                : 'The sample has a column for every variable this agent declares — add your rows under its header row and each one maps itself.'}
            </p>
          )}
        </div>
      </div>

      {csvOpen ? (
        <CsvUpload
          campaign={campaign}
          workspaceId={workspaceId}
          agentVariables={agent?.variables ?? []}
          variablesUnavailable={agentFailed}
          onClose={() => setCsvOpen(false)}
          onImported={onAdded}
        />
      ) : null}
    </section>
  );
}
