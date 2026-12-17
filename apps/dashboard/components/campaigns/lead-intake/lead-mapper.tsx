'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { flattenSample } from '@/lib/lead-intake/flatten';
import { firstLead, listPathSuggestions } from '@/lib/lead-intake/leads';
import {
  CONTACT_FIELDS,
  FIELD_LABELS,
  addPath,
  mappingForSave,
  mappingIssues,
  mappingProblems,
  readMapping,
  sameMapping,
  type MappingIssue,
  type SlotTarget,
} from '@/lib/lead-intake/mapping';
import { Button } from '@/components/ui/primitives';
import { FieldList } from '@/components/campaigns/lead-intake/field-list';
import { MappingPreview } from '@/components/campaigns/lead-intake/mapping-preview';
import { MappingSlots } from '@/components/campaigns/lead-intake/mapping-slots';
import { SampleSource, type LoadedSample } from '@/components/campaigns/lead-intake/sample-source';
import { SkipRules } from '@/components/campaigns/lead-intake/skip-rules';
import type { AgentDetail, Campaign, LeadMapping, LeadPreview } from '@/lib/types';

/**
 * What the Payload format control hands the mapper when Custom is chosen.
 *
 * The mapper owns its own requests — the sample, the preview, and the save
 * (`PUT .../lead-mapping`) — and reports a landed save through `onSaved`, so
 * the section's idea of which format is in force follows the server's.
 * Requests go to `workspaceId`; the mapper must discard anything that resolves
 * after it changes, as every other card on this tab does.
 */
export interface LeadMapperProps {
  campaign: Campaign;
  workspaceId: string;
  /** The saved mapping, or null when none is saved yet (Custom just chosen). */
  mapping: LeadMapping | null;
  /** When the latest stored sample arrived, from the intake read; null for none. */
  sampleReceivedAt: string | null;
  /** The campaign was stopped: show the mapping, change nothing. */
  disabled: boolean;
  /** A save landed; `mapping` is what the server now holds. */
  onSaved: (mapping: LeadMapping) => void;
  /**
   * Whether the draft differs from what is saved. The section switches formats
   * by unmounting the mapper, which throws the draft and the pasted sample
   * away, so it asks before doing that to a draft somebody has worked on.
   * Pass a stable function: it is called from an effect keyed on it.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /** A listen landed a test lead, which is a delivery the log does not show yet. */
  onTestReceived?: () => void;
}

/**
 * FORBIDDEN here is an admin demoted while the page was open — still a member,
 * so the shared "no access to this workspace" sentence would be false.
 */
const WRITE_REFUSALS: Record<string, string> = {
  FORBIDDEN: 'Only workspace admins can change how leads arrive.',
  RATE_LIMITED: 'Too many attempts — wait a moment and try again.',
  CAMPAIGN_CONTACTS_LOCKED: 'This campaign was stopped, so how it reads leads can no longer change.',
};

const PREVIEW_REFUSALS: Record<string, string> = {
  ...WRITE_REFUSALS,
  NO_SAMPLE: 'Send a test lead or paste a sample first.',
  PAYLOAD_TOO_LARGE: 'That sample is too large to preview. Try a smaller one.',
};

/**
 * The preview route's 400 for a sample with no list of leads carries the
 * reader's sentence as its message and the reader's code — `NO_LEADS` or
 * `TOO_MANY_LEADS` — in `details.reason`, for the dashboard to branch on.
 */
function previewReason(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const details = err.details;
  if (typeof details !== 'object' || details === null) return null;
  const reason = (details as { reason?: unknown }).reason;
  return typeof reason === 'string' ? reason : null;
}

/**
 * The field mapper: a sample on the left of the reader's mind, the mapping it
 * builds on the right.
 *
 * Everything is a draft until **Save mapping**; the preview runs the draft
 * through the backend's own reader rather than a copy of it here, because a
 * second implementation would agree on the easy payloads and differ on
 * exactly the ones somebody previews to check.
 *
 * Every request is tagged with the workspace it was sent from and painted only
 * if that is still the one on screen. A switch also drops the sample — it is a
 * payload from the campaign that was left — and the draft goes back to
 * whatever mapping the new props carry.
 */
export function LeadMapper({
  campaign,
  workspaceId,
  mapping,
  sampleReceivedAt,
  disabled,
  onSaved,
  onDirtyChange,
  onTestReceived,
}: LeadMapperProps) {
  const api = useApi();
  const campaignPath = `/api/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaign.id)}`;

  const [baseline, setBaseline] = useState<LeadMapping>(() => readMapping(mapping));
  const [draft, setDraft] = useState<LeadMapping>(() => readMapping(mapping));
  const [sample, setSample] = useState<LoadedSample | null>(null);
  const [declared, setDeclared] = useState<string[] | null>(null);

  const [preview, setPreview] = useState<LeadPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  /** The preview found no list at the list path: `previewError` is about that box. */
  const [previewAtListPath, setPreviewAtListPath] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** What a refused save found, each naming the control it is drawn beside. */
  const [issues, setIssues] = useState<MappingIssue[]>([]);

  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;
  /** Only the newest preview paints: an older one must not overwrite it. */
  const previewSeq = useRef(0);

  // A switch: nothing from the workspace that was left stays on screen.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setSample(null);
    setPreview(null);
    setPreviewError(null);
    setPreviewAtListPath(false);
    setPreviewBusy(false);
    setSaving(false);
    setSaveError(null);
    setIssues([]);
    setBaseline(readMapping(mapping));
    setDraft(readMapping(mapping));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resets on a switch only
  }, [workspaceId]);

  /**
   * The campaign agent's declared variables, for the "not declared" warning.
   * Silent on failure: the warning is an aid, and its absence claims nothing.
   */
  const agentId = campaign.agentId;
  useEffect(() => {
    setDeclared(null);
    if (!agentId) return;
    let active = true;
    const openedIn = workspaceId;
    void (async () => {
      try {
        const detail = await api<AgentDetail>(
          `/api/workspaces/${encodeURIComponent(openedIn)}/agents/${encodeURIComponent(agentId)}`,
        );
        if (active && shownRef.current === openedIn) {
          setDeclared(Array.isArray(detail?.variables) ? detail.variables : null);
        }
      } catch {
        if (active && shownRef.current === openedIn) setDeclared(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [api, agentId, workspaceId]);

  // Paths are read inside each lead, so the fields listed are the first
  // lead's — re-read whenever the list path changes. The skip-rule
  // suggestions come from the same leaves.
  const listPath = draft.listPath?.trim() || null;
  const lead = useMemo(() => (sample ? firstLead(sample.body, listPath) : null), [sample, listPath]);
  const { leaves, truncated } = useMemo(
    () => (lead?.found ? flattenSample(lead.lead) : { leaves: [], truncated: false }),
    [lead],
  );
  const listPaths = useMemo(
    () => (sample ? listPathSuggestions(sample.body).filter((p) => p !== listPath) : []),
    [sample, listPath],
  );

  const usedIn = useMemo(() => {
    const map = new Map<string, string[]>();
    const note = (path: string, label: string) => map.set(path, [...(map.get(path) ?? []), label]);
    for (const field of CONTACT_FIELDS) for (const p of draft.fields[field]) note(p, FIELD_LABELS[field]);
    for (const [name, paths] of Object.entries(draft.variables)) for (const p of paths) note(p, name);
    return map;
  }, [draft]);

  const edit = (next: LeadMapping) => {
    setDraft(next);
    setIssues([]);
    setSaveError(null);
  };

  const issueFor = (field: string) => issues.find((issue) => issue.field === field)?.message ?? null;

  const assign = (path: string, target: SlotTarget): string | null => {
    const result = addPath(draft, target, path);
    if ('problem' in result) return result.problem;
    edit(result.mapping);
    return null;
  };

  const loadSample = (next: LoadedSample) => {
    setSample(next);
    setPreview(null);
    setPreviewError(null);
    setPreviewAtListPath(false);
  };

  const hasPhone = draft.fields.phone.length > 0;
  const dirty = !sameMapping(draft, baseline);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const runPreview = async () => {
    const found = mappingProblems(draft);
    if (found.length > 0) {
      setPreview(null);
      setPreviewError(found.join(' '));
      return;
    }
    const mine = ++previewSeq.current;
    const openedIn = workspaceId;
    const current = () => mine === previewSeq.current && shownRef.current === openedIn;
    setPreviewBusy(true);
    setPreviewError(null);
    setPreviewAtListPath(false);
    try {
      // The sample on screen travels, received or pasted: the stored one may
      // have been replaced by a newer test since this one was loaded. With
      // none loaded, the backend falls back to whatever it holds.
      const body: { mapping: LeadMapping; sample?: unknown } = { mapping: mappingForSave(draft) };
      if (sample) body.sample = sample.body;
      const result = await api<LeadPreview>(`${campaignPath}/lead-mapping/preview`, {
        method: 'POST',
        body,
      });
      if (!current()) return;
      setPreview({ rows: result?.rows ?? [], invalid: result?.invalid ?? [] });
    } catch (err) {
      if (!current()) return;
      setPreview(null);
      setPreviewError(
        err instanceof ApiError && err.code === 'NO_SAMPLE'
          ? PREVIEW_REFUSALS.NO_SAMPLE
          : userMessage(err, 'Could not preview the mapping.', PREVIEW_REFUSALS),
      );
      // No list at the list path is the one refusal that names a control.
      setPreviewAtListPath(previewReason(err) === 'NO_LEADS');
    } finally {
      if (current()) setPreviewBusy(false);
    }
  };

  const save = async () => {
    const found = mappingIssues(draft);
    if (found.length > 0) {
      setIssues(found);
      return;
    }
    const openedIn = workspaceId;
    const outgoing = mappingForSave(draft);
    setSaving(true);
    setSaveError(null);
    try {
      const result = await api<{ mapping?: LeadMapping | null } | null>(`${campaignPath}/lead-mapping`, {
        method: 'PUT',
        body: { mapping: outgoing },
      });
      if (shownRef.current !== openedIn) return;
      const stored = result?.mapping ? readMapping(result.mapping) : outgoing;
      setBaseline(stored);
      // Edits made while the save was out are kept; they are simply unsaved.
      setDraft((d) => (sameMapping(d, outgoing) ? stored : d));
      onSaved(mappingForSave(stored));
    } catch (err) {
      if (shownRef.current !== openedIn) return;
      setSaveError(userMessage(err, 'Could not save the mapping.', WRITE_REFUSALS));
    } finally {
      if (shownRef.current === openedIn) setSaving(false);
    }
  };

  return (
    <div className="space-y-5 rounded-[var(--radius)] border border-[var(--border)] px-4 py-4">
      <SampleSource
        samplePath={`${campaignPath}/lead-sample`}
        workspaceId={workspaceId}
        sampleReceivedAt={sampleReceivedAt}
        current={sample}
        onSample={loadSample}
        onReceived={onTestReceived}
      />

      {sample ? (
        <FieldList
          leaves={leaves}
          truncated={truncated}
          usedIn={usedIn}
          declared={declared}
          disabled={disabled}
          onAssign={assign}
          fromList={listPath !== null || Array.isArray(sample.body)}
          notice={lead && !lead.found ? 'No list of leads found at that path.' : null}
          listPaths={listPaths}
          onUseListPath={(path) => edit({ ...draft, listPath: path })}
        />
      ) : null}

      <div className="border-t border-[var(--border)] pt-4">
        <MappingSlots
          mapping={draft}
          onChange={edit}
          declared={declared}
          disabled={disabled}
          listPathError={issueFor('listPath') ?? (previewAtListPath ? previewError : null)}
        />
      </div>

      <div className="border-t border-[var(--border)] pt-4">
        <SkipRules
          rules={draft.skipIf}
          paths={leaves.map((leaf) => leaf.path)}
          disabled={disabled}
          onChange={(skipIf) => edit({ ...draft, skipIf })}
          errorFor={issueFor}
        />
      </div>

      <div className="border-t border-[var(--border)] pt-4">
        <MappingPreview
          result={preview}
          busy={previewBusy}
          error={previewError}
          canRun={hasPhone}
          onRun={() => void runPreview()}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border)] pt-4">
        {issues.length > 0 ? (
          <ul role="alert" className="mr-auto text-[12.5px] text-[var(--danger)]">
            {issues.map((issue) => (
              <li key={issue.field}>{issue.message}</li>
            ))}
          </ul>
        ) : null}
        {saveError ? (
          <p role="alert" className="mr-auto text-[12.5px] text-[var(--danger)]">
            {saveError}
          </p>
        ) : null}
        {!hasPhone && !disabled ? (
          <span className="text-[12.5px] text-[var(--text-muted)]">Choose a field for Phone to save.</span>
        ) : null}
        {dirty ? <span className="text-[12.5px] text-[var(--text-muted)]">Unsaved changes</span> : null}
        <Button variant="primary" onClick={() => void save()} loading={saving} disabled={disabled || !hasPhone}>
          Save mapping
        </Button>
      </div>
    </div>
  );
}
