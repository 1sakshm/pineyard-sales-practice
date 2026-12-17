'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Check, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/toast';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { lifecycleMessage } from '@/lib/campaigns/lifecycle';
import type { Campaign } from '@/lib/types';
import { Button } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { agentState } from '@/components/campaigns/agent-cell';
import { daysFromStored, windowSummary } from '@/lib/dialing-window';

/**
 * The last screen before a campaign dials anybody.
 *
 * **Why it is a page and not a dialog.** It is the only door to `start`, so it
 * has to survive a reload and answer the Back button like anywhere else; and a
 * modal that lists six rows and a set of blockers is a modal nobody reads.
 *
 * **Why it is unskippable.** An operator set a campaign up on the Settings tab
 * and pressed Start. The form remounts on the status change, so everything
 * typed was discarded and the campaign dialled its whole list on the defaults
 * it had been created with — including the agent, the numbers and the dialing
 * window, none of which can be changed once a campaign is running. Start now
 * commits that form and comes here, where what it saved is on screen before
 * anything is dialled.
 *
 * **What it does not claim.** The report covers the local gates only. Making
 * the caller number outbound-ready is a write against a shared partner
 * account, so a preview must not do it, which means a start can still be
 * refused after a clean report. The refusal is shown here rather than
 * pretended away.
 */

interface PreflightCheck {
  key: string;
  label: string;
  status: 'ok' | 'blocked';
  detail: string | null;
  code: string | null;
}

interface Preflight {
  ok: boolean;
  checks: PreflightCheck[];
}

/** Where an operator goes to clear each gate. Kept here rather than sent by
 *  the API: which tab holds which control is this app's business, not the
 *  server's. */
const FIX: Record<string, { href: (id: string) => string; label: string } | undefined> = {
  caller_number: { href: (id) => `/campaigns/${id}?tab=settings`, label: 'Choose a number' },
  dialing_window: { href: (id) => `/campaigns/${id}?tab=settings`, label: 'Set the window' },
  credits: { href: () => '/settings/billing', label: 'Top up' },
};

/** The statuses this screen is the door for. Anything else has already
 *  started, and re-starting it is not what the reader meant. */
const STARTABLE = ['DRAFT', 'SCHEDULED'];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
      <div className="w-[150px] shrink-0 text-[13px] text-[var(--text-muted)]">{label}</div>
      <div className="min-w-0 flex-1 text-[13px]">{children}</div>
    </div>
  );
}

/** An absence stated rather than left blank. A row that simply renders
 *  nothing reads as a value that failed to load, on the one screen where
 *  every row is being checked. */
function Absent({ children }: { children: React.ReactNode }) {
  return <span className="text-[var(--text-faint)]">{children}</span>;
}

export default function StartCampaignPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = params.id;

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;

    setLoadError(null);
    try {
      // Together: neither is useful without the other, and two waterfalls
      // would show the rows a beat before the blockers that contradict them.
      const [next, report] = await Promise.all([
        api<Campaign>(`/api/workspaces/${workspaceId}/campaigns/${id}`),
        api<Preflight>(`/api/workspaces/${workspaceId}/campaigns/${id}/preflight`),
      ]);

      setCampaign(next);
      setPreflight(report);
    } catch (err) {
      setLoadError(userMessage(err, 'Could not read this campaign.'));
    }
  }, [api, id, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const start = async () => {
    setStarting(true);
    setRefusal(null);
    try {
      await api(`/api/workspaces/${workspaceId}/campaigns/${id}/start`, { method: 'POST' });
      toast.success('Campaign started', 'Calls will be placed inside its dialing window.');
      router.push(`/campaigns/${id}`);
    } catch (err) {
      /**
       * Shown beside the button that was pressed. The report cannot cover the
       * upstream readiness step, so this is a real outcome rather than a
       * fallback — and `lifecycleMessage`, not `userMessage`, because the
       * refusals for that step are seven different customer-facing sentences
       * the API writes itself. A generic "could not start this campaign" would
       * drop the only part an operator can act on.
       */
      setRefusal(lifecycleMessage(err, 'Could not start this campaign.'));
      await load();
    } finally {
      setStarting(false);
    }
  };

  if (!activeWorkspace) return null;

  if (loadError) {
    return (
      <div className="mx-auto max-w-[760px] px-6 py-10">
        <p className="text-[13px] text-[var(--danger)]">{loadError}</p>
      </div>
    );
  }

  if (!campaign || !preflight) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="animate-spin text-[var(--text-faint)]" size={18} aria-label="Loading" />
      </div>
    );
  }

  const back = `/campaigns/${campaign.id}`;

  if (!STARTABLE.includes(campaign.status)) {
    return (
      <div className="mx-auto max-w-[760px] px-6 py-10">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">
          {campaign.name} has already started
        </h1>
        <p className="mt-2 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          This campaign is {campaign.status.toLowerCase()}. There is nothing left to review here.
        </p>
        <Link href={back} className="mt-4 inline-block text-[13px] underline">
          Back to the campaign
        </Link>
      </div>
    );
  }

  const contacts = campaign.totalContacts ?? campaign.contactCount ?? 0;

  /**
   * Two client-side gates the server has no opinion on, and one it does.
   *
   * The agent and the empty roster are already mirrored in the header's own
   * Start button, so they are stated here in the same terms rather than as new
   * rules. Everything else comes from the report.
   */
  const localBlocks: { label: string; detail: string; fix?: { href: string; label: string } }[] = [];

  const agent = agentState(campaign);
  if (agent === 'unset' || agent === 'unavailable') {
    localBlocks.push({
      label: 'Agent',
      detail:
        agent === 'unset'
          ? 'This campaign has no agent yet.'
          : 'Its agent is no longer available in this workspace.',
      fix: { href: `${back}?tab=settings`, label: 'Choose an agent' },
    });
  }

  if (contacts === 0) {
    localBlocks.push({
      label: 'Contacts',
      detail: 'There is nobody to call yet.',
      fix: { href: `${back}?tab=contacts`, label: 'Add contacts' },
    });
  }

  const serverBlocks = preflight.checks.filter((check) => check.status === 'blocked');
  const blocked = localBlocks.length > 0 || serverBlocks.length > 0;

  return (
    <div className="mx-auto max-w-[760px] px-6 py-8">
      <Link
        href={back}
        className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} aria-hidden />
        {campaign.name}
      </Link>

      <h1 className="mt-4 text-[17px] font-semibold tracking-[-0.01em]">Review before starting</h1>
      <p className="mt-1.5 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
        Once this campaign starts, its agent, numbers and dialing window are fixed for the rest of
        its life. Check them now — the agent in particular cannot be swapped later. Retries and
        goal follow-ups stay editable whenever the campaign is paused.
      </p>

      {blocked ? (
        <section className="mt-6 rounded-[var(--radius)] border border-[var(--danger)]">
          <h2 className="flex items-center gap-2 border-b border-[var(--danger)] px-4 py-2.5 text-[12px] font-medium tracking-[0.04em] uppercase">
            <AlertTriangle size={13} aria-hidden />
            Needs attention before this can start
          </h2>
          <ul>
            {[
              ...localBlocks,
              ...serverBlocks.map((check) => {
                const fix = FIX[check.key];

                return {
                  label: check.label,
                  detail: check.detail ?? 'This needs attention before the campaign can start.',
                  fix: fix ? { href: fix.href(campaign.id), label: fix.label } : undefined,
                };
              }),
            ].map((block) => (
              <li
                key={`${block.label}:${block.detail}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-[var(--border)] px-4 py-3 last:border-b-0"
              >
                <span className="w-[150px] shrink-0 text-[13px] font-medium">{block.label}</span>
                <span className="min-w-0 flex-1 text-[13px] text-[var(--text-muted)]">
                  {block.detail}
                </span>
                {block.fix ? (
                  <Link href={block.fix.href} className="text-[13px] underline">
                    {block.fix.label}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-6 rounded-[var(--radius)] border border-[var(--border)]">
        <h2 className="border-b border-[var(--border)] px-4 py-2.5 text-[12px] font-medium tracking-[0.04em] text-[var(--text-faint)] uppercase">
          What this campaign will do
        </h2>

        {/* Stated rather than conditional: every campaign follows a
            conversation up. This screen is read by somebody deciding whether
            to dial a list, and the fact they need is what will happen. */}
        <Row label="Follow-ups">
          <span>
            A conversation the agent marks incomplete is followed up, out of the same budget as the
            retries. What counts as complete is written in the agent&rsquo;s own prompt.
          </span>
        </Row>

        <Row label="Agent">
          {campaign.agent ? campaign.agent.name : <Absent>Not set</Absent>}
        </Row>

        <Row label="Contacts">
          {contacts > 0 ? (
            `${contacts.toLocaleString()} to call`
          ) : (
            <Absent>Nobody yet</Absent>
          )}
        </Row>

        <Row label="Dialing window">
          {windowSummary({
            // `windowSummary` states the "any time" case itself, and reads an
            // absent bound as exactly that; the type wants strings.
            fromTime: campaign.fromTime ?? '',
            toTime: campaign.toTime ?? '',
            timezone: campaign.timezone ?? '',
            dialDays: daysFromStored(campaign.dialDays),
          })}
        </Row>

        <Row label="Caller number">
          {campaign.phoneNumber ? (
            campaign.phoneNumber.did
          ) : campaign.phoneNumberId ? (
            <Absent>No longer available</Absent>
          ) : (
            <Absent>Not set</Absent>
          )}
        </Row>

        <Row label="Calls at once">{campaign.concurrencyLimit}</Row>
      </section>

      {refusal ? (
        <p role="status" className="mt-5 text-[13px] text-[var(--danger)]">
          {refusal}
        </p>
      ) : null}

      <div className="mt-6 flex items-center gap-3">
        <Link href={back} className="text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">
          Back
        </Link>

        {isAdmin ? (
          <Button
            variant="primary"
            loading={starting}
            // aria-disabled rather than disabled, the rule the header's own
            // Start follows: a disabled button leaves the tab order, so a
            // screen-reader user never reaches it and never hears why.
            aria-disabled={blocked ? true : undefined}
            className={blocked ? 'cursor-not-allowed opacity-55' : ''}
            onClick={() => {
              if (blocked) return;

              void start();
            }}
          >
            <Check size={14} aria-hidden />
            Start campaign
          </Button>
        ) : null}
      </div>

      {blocked ? (
        <p className="mt-2 text-[13px] text-[var(--text-muted)]">
          Clear everything above to start this campaign.
        </p>
      ) : null}

      {/* A start readies the voice platform before the first dial, which takes
          seconds; the spinner alone read as a button that had not taken. */}
      {starting ? (
        <PendingNotice className="mt-2">
          Starting the campaign. This can take a few seconds while the voice platform gets ready.
        </PendingNotice>
      ) : null}
    </div>
  );
}
