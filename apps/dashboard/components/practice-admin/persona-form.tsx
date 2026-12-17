'use client';

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { PendingNotice } from '@/components/agents/tab-state';
import { VoicePicker } from '@/components/agents/voice-picker';
import { Button, Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { confirmDiscard, useUnsavedGuard } from '@/lib/unsaved';
import { DIFFICULTIES, DIFFICULTY_HELP, DIFFICULTY_LABEL } from '@/lib/practice/format';
import type { Criterion, PersonaInput, PromptFields } from '@/lib/practice/types';
import { BriefEditor, BriefPreview } from './brief-card';
import { CriteriaEditor } from './criteria-editor';
import {
  LIMITS,
  PROMPT_FIELDS,
  blankBrief,
  draftErrors,
  draftToInput,
  importCriteria,
  isDraftDirty,
  scorecardChanged,
  withUids,
  type DraftErrors,
  type PersonaDraft,
} from './persona-draft';
import { usePracticeContext } from './practice-context';
import { ScorePreview } from './score-preview';
import { ScorecardShortcuts } from './scorecard-templates';
import { DifficultyBadge } from './marks';
import { usePracticeVoices } from './use-voices';

/**
 * Build a persona from scratch, or edit one (PRD A4, A6, A7): name,
 * difficulty, voice, the five hidden prompt fields, the brief agents read,
 * who sees it, and the scorecard.
 *
 * Unsaved work is protected (Top-10 #4 / B5): dirtiness is computed by
 * comparing what would be sent against what was loaded, never flagged; while
 * dirty a sticky footer says so with Discard and Save, every exit is guarded
 * (`useUnsavedGuard`: `beforeunload` plus in-app links), and the page reaches
 * the form through a handle so its header can offer "Save & publish" and "Save
 * & test" without a second copy of the draft.
 *
 * Validation shows after a save is attempted, never while typing. A failed
 * save moves focus to the first field that needs fixing, and the summary is a
 * list of buttons that go to each one; the summary is the only live
 * announcement (not up to thirty per-row alerts).
 */

export interface PersonaFormHandle {
  /** Validates and submits; resolves true when the save landed. */
  submit: () => Promise<boolean>;
  /** Whether anything differs from what was loaded. */
  isDirty: () => boolean;
}

export interface PersonaFormMeta {
  /** Existing persona: drives the scorecard-version note and the shared-edit warning. */
  scorecardVersion: number;
  hasCalls: boolean;
  createdByEmail: string | null;
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  voiceId: 'Voice',
  passScore: 'Pass score',
  callCapMins: 'Call length',
  teamLeadId: 'Team',
  criteria: 'Scorecard',
  'brief.roleCompany': 'Brief: who they are',
  'brief.scenario': 'Brief: scenario',
  'brief.goal': 'Brief: goal',
};

/** The order fields appear on the page, for "first invalid field". */
function fieldOrder(draft: PersonaDraft): string[] {
  return [
    'name',
    'voiceId',
    'brief.roleCompany',
    'brief.scenario',
    'brief.goal',
    'teamLeadId',
    'callCapMins',
    ...PROMPT_FIELDS.map((f) => `promptFields.${f.key}`),
    ...draft.criteria.flatMap((_, i) => [`criteria.${i}.question`, `criteria.${i}.fatal`, `criteria.${i}.appliesWhen`]),
    'criteria',
    'passScore',
  ];
}

function labelFor(key: string): string {
  if (FIELD_LABEL[key]) return FIELD_LABEL[key];
  const prompt = /^promptFields\.(\w+)$/.exec(key);
  if (prompt) return PROMPT_FIELDS.find((f) => f.key === prompt[1])?.label ?? 'Prompt';
  const point = /^criteria\.(\d+)\./.exec(key);
  if (point) return `Point ${Number(point[1]) + 1}`;
  return key;
}

function normalise(draft: PersonaDraft): PersonaDraft {
  return {
    ...draft,
    brief: draft.brief ?? blankBrief(),
    audience: draft.audience ?? 'WORKSPACE',
    teamLeadId: draft.teamLeadId ?? null,
    callCapMins: draft.callCapMins ?? '',
    criteria: withUids(draft.criteria),
  };
}

export const PersonaForm = forwardRef<
  PersonaFormHandle,
  {
    workspaceId: string;
    initial: PersonaDraft;
    submitLabel: string;
    pendingNotice: string;
    error: string | null;
    /** Resolves true (or nothing) when the save landed, false when it was refused. */
    onSubmit: (input: PersonaInput) => Promise<boolean | void>;
    onCancel?: () => void;
    /** Reports dirtiness up, for the page's own buttons. */
    onDirtyChange?: (dirty: boolean) => void;
    /** Present when editing a stored persona. */
    meta?: PersonaFormMeta;
    /** Save is disabled while nothing changed (edit). A create form can always submit. */
    requireChanges?: boolean;
    /** Guard exits while dirty. Default true. */
    guard?: boolean;
  }
>(function PersonaForm(
  {
    workspaceId,
    initial,
    submitLabel,
    pendingNotice,
    error,
    onSubmit,
    onCancel,
    onDirtyChange,
    meta,
    requireChanges = false,
    guard = true,
  },
  ref,
) {
  const base = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const context = usePracticeContext();
  const isSuperAdmin = context?.as === 'SUPER_ADMIN';
  const workspaceCapSecs = context?.settings.callCapSecs ?? null;

  // The baseline is what was loaded when this form mounted; the page remounts
  // the form (a new `key`) after a save, which is what re-baselines it.
  const [baseline] = useState<PersonaDraft>(() => normalise(initial));
  const [draft, setDraft] = useState<PersonaDraft>(baseline);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const { voices, error: voicesError } = usePracticeVoices(workspaceId);

  const rules = useMemo(
    () => ({ maxCallCapSecs: workspaceCapSecs ?? undefined, requireTeamLead: isSuperAdmin }),
    [workspaceCapSecs, isSuperAdmin],
  );
  const errors: DraftErrors = attempted ? draftErrors(draft, rules) : {};
  const dirty = isDraftDirty(baseline, draft);
  const versionBump = Boolean(meta) && scorecardChanged(baseline, draft);

  useUnsavedGuard(guard && dirty && !busy);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const set = (patch: Partial<PersonaDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const setField = (key: keyof PromptFields, value: string) =>
    setDraft((prev) => ({ ...prev, promptFields: { ...prev.promptFields, [key]: value } }));

  const focusField = useCallback((key: string) => {
    const form = formRef.current;
    if (!form) return;
    const target = form.querySelector<HTMLElement>(`[data-field="${key}"]`);
    if (!target) return;
    const focusable = target.matches('input,select,textarea,button,[tabindex]')
      ? target
      : target.querySelector<HTMLElement>('input,select,textarea,button,[tabindex]');
    (focusable ?? target).focus();
    (focusable ?? target).scrollIntoView?.({ block: 'center' });
  }, []);

  const submitDraft = useCallback(async (): Promise<boolean> => {
    setAttempted(true);
    const found = draftErrors(draft, rules);
    const keys = Object.keys(found);
    if (keys.length > 0) {
      const first = fieldOrder(draft).find((k) => found[k]) ?? keys[0];
      // After the render that shows the errors.
      requestAnimationFrame(() => focusField(first));
      return false;
    }
    setBusy(true);
    try {
      const result = await onSubmit(draftToInput(draft));
      return result !== false;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }, [draft, rules, onSubmit, focusField]);

  useImperativeHandle(ref, () => ({ submit: submitDraft, isDirty: () => dirty }), [submitDraft, dirty]);

  const discard = () => {
    if (!confirmDiscard(true)) return;
    setDraft(baseline);
    setAttempted(false);
  };

  const cancel = () => {
    if (!onCancel) return;
    if (!confirmDiscard(dirty)) return;
    onCancel();
  };

  const addCriteria = (incoming: Criterion[]) => {
    const result = importCriteria(draft.criteria, incoming);
    set({ criteria: result.criteria });
    return { added: result.added, skipped: result.skipped };
  };

  const problems = fieldOrder(draft)
    .filter((k) => errors[k])
    .concat(Object.keys(errors).filter((k) => !fieldOrder(draft).includes(k)));
  const passNumber = Number(draft.passScore);
  const capSecsShown =
    draft.callCapMins.trim() && /^\d+$/.test(draft.callCapMins.trim()) ? Number(draft.callCapMins) * 60 : workspaceCapSecs;
  const maxMins = workspaceCapSecs ? Math.floor(workspaceCapSecs / 60) : null;

  return (
    <form ref={formRef} onSubmit={(event) => { event.preventDefault(); void submitDraft(); }} noValidate className="flex flex-col gap-5">
      <Panel>
        <PanelHeader title="The customer" />
        <PanelBody className="flex flex-col gap-4">
          <div>
            <div className="flex max-w-[320px] items-baseline justify-between">
              <Label htmlFor={`${base}-name`}>Name</Label>
              <span id={`${base}-name-n`} className="text-[11.5px] tabular-nums text-[var(--text-faint)]">
                {draft.name.length}/{LIMITS.name}
              </span>
            </div>
            <Input
              id={`${base}-name`}
              data-field="name"
              value={draft.name}
              maxLength={LIMITS.name}
              onChange={(event) => set({ name: event.target.value })}
              placeholder="Manoj"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={`${base}-name-n${errors.name ? ` ${base}-name-e` : ''}`}
              className="max-w-[320px]"
            />
            {errors.name ? (
              <p id={`${base}-name-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                {errors.name}
              </p>
            ) : null}
          </div>

          <fieldset>
            <legend className="mb-1.5 text-[12.5px] font-medium">Difficulty</legend>
            <div className="flex flex-wrap gap-2">
              {DIFFICULTIES.map((difficulty) => (
                <label
                  key={difficulty}
                  className={`flex min-w-[170px] cursor-pointer items-start gap-2 rounded-[var(--radius)] border px-3 py-2 text-[13px] ${
                    draft.difficulty === difficulty
                      ? 'border-[var(--accent)] bg-[var(--surface-hover)]'
                      : 'border-[var(--border-control)]'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${base}-difficulty`}
                    value={difficulty}
                    checked={draft.difficulty === difficulty}
                    onChange={() => set({ difficulty })}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-medium">{DIFFICULTY_LABEL[difficulty]}</span>
                    <span className="block text-[12px] text-[var(--text-muted)]">{DIFFICULTY_HELP[difficulty]}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--text-faint)]">
              Shown as {draft.name.trim() || 'Manoj'} <DifficultyBadge difficulty={draft.difficulty} />
            </p>
          </fieldset>

          <div data-field="voiceId" tabIndex={-1} aria-describedby={errors.voiceId ? `${base}-voice-e` : undefined}>
            <p className="mb-1.5 text-[12.5px] font-medium">Voice</p>
            <p className="mb-2 text-[12px] text-[var(--text-faint)]">The language the persona speaks follows the voice.</p>
            <VoicePicker
              voices={voices}
              error={voicesError}
              value={draft.voiceId || null}
              onChange={(voiceId) => set({ voiceId })}
            />
            {errors.voiceId ? (
              <p id={`${base}-voice-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                {errors.voiceId}
              </p>
            ) : null}
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="What your agents see" meta="Shown before every call. The prompt below stays hidden." />
        <PanelBody className="grid gap-5 lg:grid-cols-2">
          <BriefEditor brief={draft.brief} onChange={(brief) => set({ brief })} errors={errors} />
          <BriefPreview name={draft.name} difficulty={draft.difficulty} brief={draft.brief} capSecs={capSecsShown} />
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Who practises on it"
          meta={meta?.createdByEmail ? `Created by ${meta.createdByEmail}` : undefined}
        />
        <PanelBody className="flex flex-col gap-4">
          <fieldset>
            <legend className="mb-1.5 text-[12.5px] font-medium">Audience</legend>
            <div className="flex flex-wrap gap-2">
              {(['WORKSPACE', 'TEAM'] as const).map((audience) => (
                <label
                  key={audience}
                  className={`flex min-w-[220px] cursor-pointer items-start gap-2 rounded-[var(--radius)] border px-3 py-2 text-[13px] ${
                    draft.audience === audience ? 'border-[var(--accent)] bg-[var(--surface-hover)]' : 'border-[var(--border-control)]'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${base}-audience`}
                    value={audience}
                    checked={draft.audience === audience}
                    onChange={() => set({ audience, teamLeadId: audience === 'TEAM' ? draft.teamLeadId : null })}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-medium">
                      {audience === 'WORKSPACE' ? 'Everyone in the workspace' : isSuperAdmin ? 'One lead’s team' : 'Only my team'}
                    </span>
                    <span className="block text-[12px] text-[var(--text-muted)]">
                      {audience === 'WORKSPACE'
                        ? 'Every team’s agents can practise on it once published.'
                        : 'Only that lead’s agents see it, and only that lead can edit it.'}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {meta && draft.audience === 'WORKSPACE' ? (
              <p className="mt-2 text-[12.5px] text-[var(--warning)]">
                Shared with the whole workspace: other leads’ teams practise on this persona too, so your edits change it
                for them as well.
              </p>
            ) : null}
          </fieldset>

          {draft.audience === 'TEAM' && isSuperAdmin ? (
            <div className="max-w-[320px]" data-field="teamLeadId">
              <Label htmlFor={`${base}-lead`}>Lead</Label>
              <Select
                id={`${base}-lead`}
                value={draft.teamLeadId ?? ''}
                aria-invalid={errors.teamLeadId ? true : undefined}
                aria-describedby={errors.teamLeadId ? `${base}-lead-e` : undefined}
                onChange={(event) => set({ teamLeadId: event.target.value || null })}
              >
                <option value="">Pick a lead…</option>
                {(context?.leads ?? [])
                  .filter((lead) => !lead.removedAt)
                  .map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name ? `${lead.name} (${lead.email})` : lead.email}
                    </option>
                  ))}
              </Select>
              {errors.teamLeadId ? (
                <p id={`${base}-lead-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                  {errors.teamLeadId}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="max-w-[320px]" data-field="callCapMins">
            <Label htmlFor={`${base}-cap`}>Call length</Label>
            <Select
              id={`${base}-cap`}
              value={draft.callCapMins}
              aria-invalid={errors.callCapMins ? true : undefined}
              aria-describedby={`${base}-cap-help${errors.callCapMins ? ` ${base}-cap-e` : ''}`}
              onChange={(event) => set({ callCapMins: event.target.value })}
            >
              <option value="">
                Workspace default{maxMins ? ` (${maxMins} min)` : ''}
              </option>
              {maxMins
                ? Array.from({ length: Math.max(0, maxMins - LIMITS.minCallCapMins + 1) }, (_, i) => i + LIMITS.minCallCapMins).map(
                    (m) => (
                      <option key={m} value={String(m)}>
                        Up to {m} min
                      </option>
                    ),
                  )
                : null}
              {draft.callCapMins && maxMins !== null && Number(draft.callCapMins) > maxMins ? (
                <option value={draft.callCapMins}>Up to {draft.callCapMins} min (over the workspace cap)</option>
              ) : null}
            </Select>
            <p id={`${base}-cap-help`} className="mt-1 text-[12px] text-[var(--text-faint)]">
              A shorter cap suits a quick objection drill. It cannot exceed the workspace cap.
            </p>
            {errors.callCapMins ? (
              <p id={`${base}-cap-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                {errors.callCapMins}
              </p>
            ) : null}
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="How they behave" meta="These five answers become the persona's hidden prompt." />
        <PanelBody className="flex flex-col gap-4">
          {PROMPT_FIELDS.map((field) => {
            const fieldId = `${base}-${field.key}`;
            const key = `promptFields.${field.key}`;
            const fieldError = errors[key];
            const limit = LIMITS[field.key];
            const length = draft.promptFields[field.key].length;
            return (
              <div key={field.key}>
                <div className="flex items-baseline justify-between">
                  <Label htmlFor={fieldId}>{field.label}</Label>
                  <span
                    id={`${fieldId}-n`}
                    className={`text-[11.5px] tabular-nums ${length >= limit ? 'text-[var(--warning)]' : 'text-[var(--text-faint)]'}`}
                  >
                    {length}/{limit}
                    {length >= limit ? ' · at the limit' : ''}
                  </span>
                </div>
                <p id={`${fieldId}-help`} className="mb-1.5 text-[12px] text-[var(--text-faint)]">
                  {field.help}
                </p>
                <Textarea
                  id={fieldId}
                  data-field={key}
                  rows={field.rows}
                  value={draft.promptFields[field.key]}
                  maxLength={limit}
                  placeholder={field.placeholder}
                  aria-describedby={`${fieldId}-help ${fieldId}-n${fieldError ? ` ${fieldId}-e` : ''}`}
                  aria-invalid={fieldError ? true : undefined}
                  onChange={(event) => setField(field.key, event.target.value)}
                />
                {fieldError ? (
                  <p id={`${fieldId}-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                    {fieldError}
                  </p>
                ) : null}
              </div>
            );
          })}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="Scorecard" meta={`${draft.criteria.length} of ${LIMITS.maxCriteria} points`} />
        <PanelBody>
          <p className="mb-2 max-w-[72ch] text-[12.5px] text-[var(--text-muted)]">
            Each point is answered from the call&apos;s transcript and becomes the score. Write it about the sales
            agent, e.g. &lsquo;Did the agent ask about budget?&rsquo;
          </p>
          <ScorecardShortcuts onAdd={addCriteria} />
          <CriteriaEditor
            criteria={draft.criteria}
            onChange={(criteria) => set({ criteria })}
            errors={errors}
            passScore={Number.isFinite(passNumber) ? passNumber : 0}
          />
          <div className="mt-4 max-w-[200px]">
            <Label htmlFor={`${base}-pass`}>Pass score (0–100)</Label>
            <Input
              id={`${base}-pass`}
              data-field="passScore"
              inputMode="numeric"
              value={draft.passScore}
              onChange={(event) => set({ passScore: event.target.value })}
              aria-invalid={errors.passScore ? true : undefined}
              aria-describedby={errors.passScore ? `${base}-pass-e` : undefined}
            />
            {errors.passScore ? (
              <p id={`${base}-pass-e`} className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                {errors.passScore}
              </p>
            ) : null}
          </div>
          <ScorePreview criteria={draft.criteria} passScore={Number.isFinite(passNumber) ? passNumber : 0} />
          {versionBump && meta ? (
            <p className="mt-3 text-[12.5px] text-[var(--warning)]">
              {meta.hasCalls
                ? `Saving starts scorecard v${meta.scorecardVersion + 1}; earlier calls keep v${meta.scorecardVersion}.`
                : `Saving starts scorecard v${meta.scorecardVersion + 1}.`}
            </p>
          ) : null}
        </PanelBody>
      </Panel>

      {busy ? <PendingNotice>{pendingNotice}</PendingNotice> : null}
      {error ? (
        <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {problems.length > 0 ? (
        <div role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px]">
          <p className="font-medium text-[var(--danger)]">
            {problems.length === 1 ? 'One thing needs fixing:' : `${problems.length} things need fixing:`}
          </p>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  className="text-left text-[var(--danger)] underline underline-offset-2"
                  onClick={() => focusField(key)}
                >
                  {labelFor(key)} — {errors[key]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div
        className={`flex flex-wrap items-center justify-end gap-2 ${
          dirty
            ? 'sticky bottom-0 z-10 -mx-4 border-t border-[var(--border)] bg-[var(--bg)] px-4 py-3 shadow-[0_-4px_12px_-8px_rgb(24_24_27/0.2)] sm:mx-0 sm:rounded-[var(--radius-lg)] sm:border'
            : ''
        }`}
      >
        {dirty ? (
          <p className="mr-auto text-[13px] font-medium" role="status">
            Unsaved changes
            {versionBump && meta ? (
              <span className="ml-2 font-normal text-[var(--text-muted)]">· starts scorecard v{meta.scorecardVersion + 1}</span>
            ) : null}
          </p>
        ) : null}
        {dirty && requireChanges ? (
          <Button type="button" variant="ghost" onClick={discard} disabled={busy}>
            Discard
          </Button>
        ) : null}
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={cancel} disabled={busy}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" variant="primary" loading={busy} disabled={requireChanges && !dirty}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
});
