'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { useRunPolling } from '@/components/evals/use-run-polling';
import { routeNotServed, userMessage } from '@/lib/errors';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { TabError, TabLoading } from '@/components/agents/tab-state';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { HookUrlDialog } from '@/components/campaigns/lead-intake/hook-url-dialog';
import { LeadMapper } from '@/components/campaigns/lead-intake/lead-mapper';
import {
  PayloadFormatToggle,
  type PayloadFormat,
} from '@/components/campaigns/lead-intake/payload-format';
import { RecentDeliveries } from '@/components/campaigns/lead-intake/recent-deliveries';
import { SecretUrlCard } from '@/components/campaigns/lead-intake/secret-url-card';
import { StepHeading } from '@/components/campaigns/lead-intake/step-heading';
import type { Campaign, LeadHookCreated, LeadIntake, LeadMapping } from '@/lib/types';

/**
 * Campaign → Lead intake tab: how leads reach this campaign from outside the
 * dashboard, as three numbered steps.
 *
 * **ADMIN only, and a MEMBER sees nothing** — not a read-only copy. Every
 * route it reads is ADMIN, and what it would show a member (where a secret
 * URL ends, what a CRM sent) is not theirs to act on. It saves on its own,
 * with no form around it.
 *
 * Every write goes to the workspace it was started in, never whichever is
 * active when it is sent: switching workspaces does not navigate, so a
 * confirmation left open across a switch is withdrawn, and a create already in
 * flight finishes where it began.
 */

/**
 * FORBIDDEN here is an admin demoted while the page was open — still a member,
 * so the shared "no access to this workspace" sentence would be false.
 */
const WRITE_REFUSALS: Record<string, string> = {
  FORBIDDEN: 'Only workspace admins can change how leads arrive.',
  RATE_LIMITED: 'Too many attempts — wait a moment and try again.',
  CAMPAIGN_CONTACTS_LOCKED: 'This campaign was stopped, so how it takes leads can no longer change.',
};

export const STOPPED_NOTE =
  'This campaign was stopped, so it no longer takes leads and none of this can be changed.';

/**
 * A URL is new for this long after the server made it, and a new URL nobody
 * has used is watched for its first lead this often. Newness is by the
 * server's stamp, not by whether this session made it: a reload right after
 * still watches, and a URL made weeks ago and never used is not watched on
 * every visit — the command it would point the reader at was shown once, long
 * gone.
 */
const FIRST_LEAD_POLL_MS = 5_000;
const FIRST_LEAD_WATCH_MS = 10 * 60_000;

const isNewHook = (hook: { createdAt: string }) => Date.now() - Date.parse(hook.createdAt) < FIRST_LEAD_WATCH_MS;

const campaignPath = (workspaceId: string, campaignId: string) =>
  `/api/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}`;

/** Fills in what an older or partial response leaves out, so nothing reads `undefined`. */
function readIntake(data: Partial<LeadIntake> | null | undefined): LeadIntake {
  return {
    mapping: data?.mapping ?? null,
    hook: data?.hook ?? null,
    sampleReceivedAt: data?.sampleReceivedAt ?? null,
  };
}

type Confirming = { kind: 'regenerate' | 'turnOff' | 'standard' | 'discard'; openedIn: string };

export function LeadIntakeSection({
  campaign,
  workspaceId,
  canEdit,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit: boolean;
}) {
  const api = useApi();
  const campaignId = campaign.id;
  const stopped = campaign.stoppedAt != null;

  const [intake, setIntake] = useState<LeadIntake | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notServed, setNotServed] = useState(false);

  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  /**
   * Custom chosen with nothing saved yet. Choosing it writes nothing — it
   * opens the mapper — so the format on screen is the saved one unless this
   * says otherwise, and the saved one is `mapping !== null`.
   */
  const [customChosen, setCustomChosen] = useState(false);

  /**
   * The mapper has a draft that differs from what is saved. Choosing Standard
   * unmounts the mapper, and with it the draft and the pasted sample, so this
   * is what decides whether that click asks first.
   */
  const [mapperDirty, setMapperDirty] = useState(false);
  // Stable: the mapper reports from an effect keyed on it.
  const mapperDirtyChanged = useCallback((dirty: boolean) => setMapperDirty(dirty), []);

  /**
   * Bumped when the mapper's listen lands a test lead. The test is a delivery,
   * so the log on screen is stale the moment it arrives; the log re-reads on
   * a change rather than the section reaching into it.
   */
  const [deliveriesRefresh, setDeliveriesRefresh] = useState(0);
  const testReceived = useCallback(() => setDeliveriesRefresh((n) => n + 1), []);

  // Stable: the URL dialog's focus hook re-subscribes whenever its dismiss
  // callback changes, and a fresh function every render would do that on
  // every render of this section.
  const closeCreating = useCallback(() => setCreating(null), []);

  /** The workspace an open URL dialog is creating in, or null when closed. */
  const [creating, setCreating] = useState<{ openedIn: string; regenerate: boolean } | null>(null);

  // Read at await boundaries, so a request spanning a workspace switch can
  // tell it has been superseded.
  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;

  const load = useCallback(
    async (guard: () => boolean) => {
      if (!canEdit) return;
      setLoading(true);
      setError(null);
      try {
        const data = await api<Partial<LeadIntake>>(`${campaignPath(workspaceId, campaignId)}/lead-intake`);
        if (!guard()) return;
        setIntake(readIntake(data));
      } catch (err) {
        if (!guard()) return;
        setIntake(null);
        // A backend that predates the routes is a fact about the deployment,
        // not about this campaign: the section stays out of the way.
        if (routeNotServed(err)) setNotServed(true);
        else setError(userMessage(err, 'The request did not come back with an answer.'));
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, campaignId, canEdit, workspaceId],
  );

  useEffect(() => {
    let active = true;
    setIntake(null);
    setNotServed(false);
    setCustomChosen(false);
    void load(() => active && shownRef.current === workspaceId);
    return () => {
      active = false;
    };
  }, [load, workspaceId]);

  // A confirmation names this workspace's URL; after a switch it is not the
  // one on screen, so the question is withdrawn. An open URL dialog is not:
  // it may be holding a URL that was made and can only be copied now.
  useEffect(() => {
    setConfirming(null);
    setConfirmError(null);
  }, [workspaceId]);

  /**
   * A new URL nobody has used yet is watched for its first lead: right after
   * it is made, "did my test arrive?" is the question, and the answer should
   * not wait for a Refresh. One cheap read of the intake every few seconds —
   * the deliveries are re-read once the URL has been used — while this
   * section is mounted on the workspace it started in. A stopped campaign
   * takes nothing, so it is not watched.
   *
   * The watch ends when the URL stops being new, and the card then stops
   * saying it is watching: a lead that lands later is Refresh's to show.
   * Both the end and an arrival are remembered per URL, so a regenerated one
   * starts afresh.
   */
  const hookKey = intake?.hook ? `${intake.hook.createdAt}/${intake.hook.lastFour}` : null;
  const [arrivedFor, setArrivedFor] = useState<string | null>(null);
  const [endedFor, setEndedFor] = useState<string | null>(null);
  const watching =
    !!intake?.hook &&
    !intake.hook.lastUsedAt &&
    !stopped &&
    canEdit &&
    isNewHook(intake.hook) &&
    endedFor !== hookKey;
  const pollFirstLead = useCallback(async () => {
    const hook = intake?.hook;
    if (!hook) return;
    if (!isNewHook(hook)) {
      setEndedFor(hookKey);
      return;
    }
    const startedIn = workspaceId;
    const data = await api<Partial<LeadIntake>>(`${campaignPath(startedIn, campaignId)}/lead-intake`);
    if (shownRef.current !== startedIn) return;
    const next = readIntake(data);
    if (next.hook?.lastUsedAt) {
      setIntake(next);
      setArrivedFor(hookKey);
      setDeliveriesRefresh((n) => n + 1);
    } else if (!next.hook) {
      setIntake(next);
    }
  }, [api, campaignId, hookKey, intake?.hook, workspaceId]);
  useRunPolling(watching, pollFirstLead, FIRST_LEAD_POLL_MS);

  if (!canEdit || notServed) return null;

  const createIn = (openedIn: string) => async (): Promise<LeadHookCreated> => {
    try {
      return await api<LeadHookCreated>(`${campaignPath(openedIn, campaignId)}/lead-hook`, {
        method: 'POST',
      });
    } catch (err) {
      throw new Error(userMessage(err, 'Could not create the URL.', WRITE_REFUSALS));
    }
  };

  // A create that lands after a switch was made in the workspace it was
  // started in, which is no longer the one on screen. One that lands here is
  // read back rather than written in: the response carries no `createdAt`,
  // and the browser's clock is not the server's stamp on the URL.
  const created = (openedIn: string) => () => {
    if (shownRef.current !== openedIn) return;
    void load(() => shownRef.current === openedIn);
  };

  const confirm = async () => {
    if (!confirming) return;
    const { kind, openedIn } = confirming;
    if (openedIn !== shownRef.current) {
      setConfirming(null);
      return;
    }

    if (kind === 'regenerate') {
      setConfirming(null);
      setCreating({ openedIn, regenerate: true });
      return;
    }
    // Nothing on the server changes; the reader has agreed to lose the draft.
    if (kind === 'discard') {
      setConfirming(null);
      setCustomChosen(false);
      setMapperDirty(false);
      return;
    }

    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (kind === 'turnOff') {
        await api(`${campaignPath(openedIn, campaignId)}/lead-hook`, { method: 'DELETE' });
        if (shownRef.current === openedIn) {
          setIntake((prev) => (prev ? { ...prev, hook: null } : prev));
        }
      } else {
        await api(`${campaignPath(openedIn, campaignId)}/lead-mapping`, {
          method: 'PUT',
          body: { mapping: null },
        });
        if (shownRef.current === openedIn) {
          setIntake((prev) => (prev ? { ...prev, mapping: null } : prev));
          setCustomChosen(false);
          setMapperDirty(false);
        }
      }
      setConfirming(null);
    } catch (err) {
      // Rendered in the dialog. A write the reader believes went through is
      // the costly outcome: a URL that goes on taking leads wherever it is, or
      // a mapping still reading payloads after the reader chose Standard.
      setConfirmError(
        userMessage(
          err,
          kind === 'turnOff' ? 'Could not turn the URL off.' : 'Could not switch back to the standard format.',
          WRITE_REFUSALS,
        ),
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  const ask = (kind: Confirming['kind']) => {
    setConfirmError(null);
    setConfirming({ kind, openedIn: workspaceId });
  };

  const format: PayloadFormat = intake?.mapping || customChosen ? 'custom' : 'standard';

  // Leaving a SAVED mapping is a write and changes how the next lead is read,
  // so it asks. Leaving a Custom nobody saved discards nothing the server has,
  // but it does discard a draft and a pasted sample, so with edits in it that
  // asks too. An untouched mapper closes freely.
  const chooseFormat = (next: PayloadFormat) => {
    if (next === 'custom') setCustomChosen(true);
    else if (intake?.mapping) ask('standard');
    else if (mapperDirty) ask('discard');
    else setCustomChosen(false);
  };

  const mapperSaved = (mapping: LeadMapping) => {
    setIntake((prev) => (prev ? { ...prev, mapping } : prev));
  };

  return (
    <Panel>
      <PanelHeader title="Lead intake" />
      <PanelBody className="space-y-5">
        {stopped ? (
          <p className="text-[13px] text-[var(--text-muted)]">{STOPPED_NOTE}</p>
        ) : null}

        {loading && !intake ? <TabLoading what="lead intake" /> : null}

        {!loading && error ? (
          <TabError
            title="Could not load lead intake"
            message={error}
            onRetry={() => void load(() => shownRef.current === workspaceId)}
          />
        ) : null}

        {/* In the order a CRM is connected: the shape first, because the
            URL's test command and the mapper both follow from it; then the
            URL; then what arrived. */}
        {intake ? (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StepHeading step={1}>How leads arrive</StepHeading>
              <PayloadFormatToggle value={format} disabled={stopped} onChange={chooseFormat} />
            </div>
            {format === 'standard' ? (
              <p className="mt-1.5 max-w-[68ch] text-[13px] text-[var(--text-muted)]">
                Leads arrive as{' '}
                <code className="font-mono text-[12.5px]">{'{ "leads": [...] }'}</code>, each
                with a phone and optionally a name, email, tags and agent variables — the
                format the API keys page documents.
              </p>
            ) : (
              <div className="mt-3">
                <LeadMapper
                  campaign={campaign}
                  workspaceId={workspaceId}
                  mapping={intake.mapping}
                  sampleReceivedAt={intake.sampleReceivedAt}
                  disabled={stopped}
                  onSaved={mapperSaved}
                  onDirtyChange={mapperDirtyChanged}
                  onTestReceived={testReceived}
                />
              </div>
            )}
          </div>
        ) : null}

        {intake ? (
          <div className="border-t border-[var(--border)] pt-4">
            <StepHeading step={2}>Your secret URL</StepHeading>
            <SecretUrlCard
              hook={intake.hook}
              waiting={watching ? 'waiting' : arrivedFor !== null && arrivedFor === hookKey ? 'arrived' : null}
              disabled={stopped}
              onCreate={() => setCreating({ openedIn: workspaceId, regenerate: false })}
              onRegenerate={() => ask('regenerate')}
              onTurnOff={() => ask('turnOff')}
            />
          </div>
        ) : null}

        <div className="border-t border-[var(--border)] pt-4">
          <RecentDeliveries
            heading={<StepHeading step={3}>Recent deliveries</StepHeading>}
            workspaceId={workspaceId}
            campaignId={campaignId}
            skipRules={intake?.mapping?.skipIf ?? []}
            refreshKey={deliveriesRefresh}
            canReplay={!stopped}
          />
        </div>
      </PanelBody>

      {creating ? (
        <HookUrlDialog
          regenerate={creating.regenerate}
          mapping={intake?.mapping ?? null}
          onCreate={createIn(creating.openedIn)}
          onCreated={created(creating.openedIn)}
          onClose={closeCreating}
        />
      ) : null}

      {confirming?.kind === 'regenerate' ? (
        <ConfirmDialog
          title="Regenerate the secret URL?"
          confirmLabel="Regenerate URL"
          tone="danger"
          busy={false}
          error={null}
          onConfirm={() => void confirm()}
          onCancel={() => setConfirming(null)}
        >
          <p>The current URL stops working immediately.</p>
          <p>
            Every tool posting to it needs the new one, which is shown once, on the next
            screen.
          </p>
        </ConfirmDialog>
      ) : null}

      {confirming?.kind === 'standard' ? (
        <ConfirmDialog
          title="Go back to the standard format?"
          confirmLabel="Use standard format"
          tone="danger"
          busy={confirmBusy}
          error={confirmError}
          onConfirm={() => void confirm()}
          onCancel={() => {
            setConfirming(null);
            setConfirmError(null);
          }}
        >
          <p>
            The saved field mapping is removed, and the next lead is read in the standard
            format. A tool still sending its own payload will have its leads turned away.
          </p>
          {mapperDirty ? <p>The unsaved changes in the mapper are discarded as well.</p> : null}
        </ConfirmDialog>
      ) : null}

      {confirming?.kind === 'discard' ? (
        <ConfirmDialog
          title="Discard the unsaved mapping?"
          confirmLabel="Discard changes"
          tone="danger"
          busy={false}
          error={null}
          onConfirm={() => void confirm()}
          onCancel={() => setConfirming(null)}
        >
          <p>
            The mapper has unsaved changes. Going back to the standard format throws them
            away, along with any sample pasted into it. Nothing saved is affected.
          </p>
        </ConfirmDialog>
      ) : null}

      {confirming?.kind === 'turnOff' ? (
        <ConfirmDialog
          title="Turn off the secret URL?"
          confirmLabel="Turn off URL"
          tone="danger"
          busy={confirmBusy}
          error={confirmError}
          onConfirm={() => void confirm()}
          onCancel={() => {
            setConfirming(null);
            setConfirmError(null);
          }}
        >
          <p>
            Anything still posting to the URL ending in {intake?.hook?.lastFour} stops working
            immediately. Leads sent with an API key are not affected.
          </p>
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}
