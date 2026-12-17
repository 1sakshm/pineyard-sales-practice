'use client';

import { useId, useState } from 'react';
import { BookOpen, PencilLine } from 'lucide-react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { PendingNotice } from '@/components/agents/tab-state';
import { VoicePicker } from '@/components/agents/voice-picker';
import { Pill } from '@/components/evals/score';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { confirmDiscard, useUnsavedGuard } from '@/lib/unsaved';
import { usePracticeApi } from '@/lib/practice/api';
import { DIFFICULTIES, DIFFICULTY_LABEL } from '@/lib/practice/format';
import type { Difficulty, LibraryPersona, Persona, PersonaInput } from '@/lib/practice/types';
import { BriefPreview } from './brief-card';
import { DifficultyBadge } from './marks';
import { PROMPT_FIELDS, briefDraftFrom, draftFromLibrary } from './persona-draft';
import { PersonaForm } from './persona-form';
import { usePracticeContext } from './practice-context';
import { PracticeLoadError, practiceMessage } from './states';
import { usePracticeVoices } from './use-voices';

/**
 * Copy a ready-made persona into this workspace (PRD A5): filter by
 * difficulty, pick one, read everything it carries — the brief agents see,
 * the five prompt answers and the scorecard — pick a voice, copy.
 *
 * "Edit before copying" opens the full persona form pre-filled from the
 * entry and creates the persona in one request with the edits applied
 * (`from-library` with overrides): copying and then editing was two slow
 * platform round trips and a scorecard version bump for nothing.
 *
 * Entries already copied into this workspace say "In use"; copying again is
 * allowed (a second version for another team, say), only no longer a surprise.
 */
export function LibraryCopy({
  onCopied,
  onDirtyChange,
}: {
  onCopied: (persona: Persona) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const api = usePracticeApi();
  const base = useId();
  const context = usePracticeContext();
  const library = useLoad<LibraryPersona[]>(api.workspaceId ? `practice-library|${api.workspaceId}` : null, () =>
    api.personaLibrary(),
  );
  const { voices, error: voicesError } = usePracticeVoices(api.workspaceId);
  const [key, setKey] = useState<string | null>(null);
  const [voiceId, setVoiceId] = useState('');
  const [name, setName] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | 'ALL'>('ALL');
  const [editing, setEditing] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The preview's own choices (the form guards itself while editing).
  useUnsavedGuard(!editing && !busy && Boolean(key && (name.trim() || voiceId)));

  if (library.error) return <PracticeLoadError error={library.error} what="the persona library" onRetry={library.reload} />;
  if (library.loading || !library.data) return <SkeletonRows rows={4} label="Loading the persona library" />;
  if (library.data.length === 0) {
    return (
      <EmptyState icon={BookOpen} title="The library is empty">
        There are no ready-made personas yet. Build one from scratch instead.
      </EmptyState>
    );
  }

  const chosen = library.data.find((entry) => entry.key === key) ?? null;
  const shown = library.data.filter((entry) => difficulty === 'ALL' || entry.difficulty === difficulty);
  const counts = Object.fromEntries(
    DIFFICULTIES.map((d) => [d, library.data!.filter((e) => e.difficulty === d).length]),
  ) as Record<Difficulty, number>;

  const pick = (next: string) => {
    if (next === key) return;
    if (editing && !confirmDiscard(editDirty)) return;
    setEditing(false);
    setEditDirty(false);
    onDirtyChange?.(Boolean(name.trim() || voiceId));
    setKey(next);
  };

  const copy = async () => {
    setAttempted(true);
    if (!chosen || !voiceId) return;
    setBusy(true);
    setError(null);
    try {
      const persona = await api.copyFromLibrary({
        key: chosen.key,
        voiceId,
        ...(name.trim() ? { name: name.trim() } : {}),
      });
      onCopied(persona);
    } catch (err) {
      setError(practiceMessage(err, 'The persona could not be copied. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const copyEdited = async (input: PersonaInput): Promise<boolean> => {
    if (!chosen) return false;
    setError(null);
    try {
      const persona = await api.copyFromLibraryWith({
        key: chosen.key,
        voiceId: input.voiceId,
        name: input.name,
        difficulty: input.difficulty,
        promptFields: input.promptFields,
        criteria: input.criteria,
        passScore: input.passScore,
        brief: input.brief ?? null,
      });
      onCopied(persona);
      return true;
    } catch (err) {
      setError(practiceMessage(err, 'The persona could not be created. Try again.'));
      return false;
    }
  };

  const chip = (value: Difficulty | 'ALL', label: string, count: number) => (
    <button
      key={value}
      type="button"
      aria-pressed={difficulty === value}
      onClick={() => setDifficulty(value)}
      className={`h-7 rounded-full border px-3 text-[12.5px] ${
        difficulty === value
          ? 'border-[var(--accent)] bg-[var(--surface-hover)] font-medium text-[var(--text)]'
          : 'border-[var(--border-control)] text-[var(--text-muted)] hover:text-[var(--text)]'
      }`}
    >
      {label} <span className="tabular-nums text-[var(--text-faint)]">{count}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-5">
      <Panel>
        <PanelHeader title="Pick a persona" meta={`${library.data.length} ready-made`} />
        <div role="group" aria-label="Filter by difficulty" className="flex flex-wrap gap-1.5 border-b border-[var(--border)] px-4 py-2.5">
          {chip('ALL', 'All', library.data.length)}
          {DIFFICULTIES.map((d) => chip(d, DIFFICULTY_LABEL[d], counts[d]))}
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-3 text-[13px] text-[var(--text-muted)]">No {DIFFICULTY_LABEL[difficulty as Difficulty]} personas in the library.</p>
        ) : (
          <ul role="radiogroup" aria-label="Ready-made personas" className="divide-y divide-[var(--border)]">
            {shown.map((entry) => (
              <li key={entry.key}>
                <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-[var(--surface-hover)]">
                  <input
                    type="radio"
                    name={`${base}-library`}
                    value={entry.key}
                    checked={key === entry.key}
                    onChange={() => pick(entry.key)}
                    aria-label={`${entry.name} (${DIFFICULTY_LABEL[entry.difficulty]})${entry.inUse ? ', in use' : ''}`}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                      {entry.name}
                      <DifficultyBadge difficulty={entry.difficulty} />
                      {entry.inUse ? <Pill tone="muted">In use</Pill> : null}
                    </span>
                    <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">{entry.summary}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {attempted && !chosen ? <FieldError>Pick a persona first.</FieldError> : null}

      {chosen && editing ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] text-[var(--text-muted)]">
              Editing a copy of <span className="font-medium text-[var(--text)]">{chosen.name}</span>. The library entry
              is not changed.
            </p>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (!confirmDiscard(editDirty)) return;
                setEditing(false);
                setEditDirty(false);
                onDirtyChange?.(false);
              }}
            >
              Back to the preview
            </Button>
          </div>
          <PersonaForm
            key={chosen.key}
            workspaceId={api.workspaceId ?? ''}
            initial={{ ...draftFromLibrary(chosen), voiceId, name: name.trim() || chosen.name }}
            submitLabel="Create persona"
            pendingNotice="Creating the persona on the voice platform. This can take a few seconds."
            error={error}
            onSubmit={copyEdited}
            onDirtyChange={(next) => {
              setEditDirty(next);
              onDirtyChange?.(next);
            }}
          />
        </>
      ) : null}

      {chosen && !editing ? (
        <Panel>
          <PanelHeader
            title={chosen.name}
            meta={`${DIFFICULTY_LABEL[chosen.difficulty]} · pass score ${chosen.passScore}${chosen.inUse ? ' · already in use here' : ''}`}
          />
          <PanelBody className="flex flex-col gap-4">
            <p className="text-[13px]">{chosen.summary}</p>
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-1.5 text-[12.5px] font-medium">What your agents will see</p>
                <BriefPreview
                  name={name.trim() || chosen.name}
                  difficulty={chosen.difficulty}
                  brief={briefDraftFrom(chosen.brief)}
                  capSecs={context?.settings.callCapSecs ?? null}
                />
              </div>
              <div>
                <p className="mb-1.5 text-[12.5px] font-medium">How they behave (hidden from agents)</p>
                <dl className="flex flex-col gap-2 text-[13px]">
                  {PROMPT_FIELDS.map((field) => (
                    <div key={field.key}>
                      <dt className="text-[12px] font-medium text-[var(--text-muted)]">{field.label}</dt>
                      <dd className="whitespace-pre-line">{chosen.promptFields?.[field.key] || '—'}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
            <div>
              <p className="mb-1 text-[12.5px] font-medium">Scorecard</p>
              <ol className="list-decimal space-y-1 pl-5 text-[13px]">
                {chosen.criteria.map((c) => (
                  <li key={c.key}>
                    {c.question}{' '}
                    <span className="text-[12px] text-[var(--text-muted)]">
                      · {c.type === 'yes_no' ? 'Yes / No' : '0–10'} · weight {c.weight}
                      {c.fatal ? ' · must-pass' : ''}
                      {c.appliesWhen ? ` · only when ${c.appliesWhen}` : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="max-w-[320px]">
              <Label htmlFor={`${base}-name`}>Name (optional)</Label>
              <Input
                id={`${base}-name`}
                value={name}
                maxLength={60}
                placeholder={chosen.name}
                onChange={(event) => {
                  setName(event.target.value);
                  onDirtyChange?.(Boolean(event.target.value.trim() || voiceId));
                }}
              />
            </div>
            <div>
              <p className="mb-1.5 text-[12.5px] font-medium">Voice</p>
              <VoicePicker
                voices={voices}
                error={voicesError}
                value={voiceId || null}
                onChange={(next) => {
                  setVoiceId(next);
                  onDirtyChange?.(true);
                }}
              />
              {attempted && !voiceId ? <FieldError>Pick a voice.</FieldError> : null}
            </div>
          </PanelBody>
        </Panel>
      ) : null}

      {!editing ? (
        <>
          {busy ? <PendingNotice>Creating the persona on the voice platform. This can take a few seconds.</PendingNotice> : null}
          {error ? (
            <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px] text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {chosen ? (
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setEditing(true);
                }}
                disabled={busy}
              >
                <PencilLine size={14} aria-hidden />
                Edit before copying
              </Button>
            ) : null}
            <Button variant="primary" loading={busy} onClick={() => void copy()}>
              Copy to this workspace
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
