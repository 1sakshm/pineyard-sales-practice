'use client';

import { Suspense, useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Copy } from 'lucide-react';
import { Pill } from '@/components/evals/score';
import { Skeleton } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, Select } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { DifficultyBadge, PublishedPill } from '@/components/practice-admin/marks';
import { PersonaForm, type PersonaFormHandle } from '@/components/practice-admin/persona-form';
import { draftFrom, personaPatch } from '@/components/practice-admin/persona-draft';
import { PersonaPerformance } from '@/components/practice-admin/persona-performance';
import { PersonaTestCall } from '@/components/practice-admin/persona-test-call';
import { usePracticeContext } from '@/components/practice-admin/practice-context';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { confirmDiscard } from '@/lib/unsaved';
import { practicePath, readIdParam, usePracticeApi } from '@/lib/practice/api';
import { DIFFICULTIES, DIFFICULTY_LABEL, formatDate } from '@/lib/practice/format';
import type { Difficulty, Persona, PersonaInput } from '@/lib/practice/types';

/**
 * One persona: Edit (the same form as building one, with a test call above
 * it) and Performance, plus Publish/Unpublish, Duplicate (to make an easier
 * or harder version) and Delete.
 *
 * Unsaved work is never silently dropped (Top-10 #4 / B5): while the form is
 * dirty, Publish becomes "Save & publish" (it would otherwise publish the
 * stored version under edits the lead can see), Duplicate asks first, and the
 * form guards every exit. Unpublish says how many agents lose the persona;
 * Delete is disabled, with the reason, once the persona has calls.
 *
 * Only what changed is sent: the criteria and pass score in particular,
 * because changing either starts a new scorecard version.
 *
 * The two views are both mounted and one is hidden, so switching to
 * Performance and back keeps whatever was typed.
 */

function PersonaBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const router = useRouter();
  const searchParams = useSearchParams();
  const context = usePracticeContext();
  const params = useParams<{ personaId?: string | string[] }>();
  const personaId = readIdParam(params?.personaId) ?? '';
  const persona = useLoad<Persona>(
    api.workspaceId ? `practice-persona|${api.workspaceId}|${personaId}` : null,
    () => api.persona(personaId),
  );
  const data = persona.data;
  const formRef = useRef<PersonaFormHandle>(null);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [dupDifficulty, setDupDifficulty] = useState<Difficulty | ''>('');
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const view = searchParams?.get('tab') === 'performance' ? 'performance' : 'edit';
  const onDirtyChange = useCallback((next: boolean) => setDirty(next), []);

  const saveViaForm = useCallback(async () => (formRef.current ? formRef.current.submit() : true), []);

  const back = (
    <Link
      href={practicePath(workspaceId, 'personas')}
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={14} aria-hidden />
      Personas
    </Link>
  );

  if (persona.error) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <PracticeLoadError error={persona.error} what="this persona" onRetry={persona.reload} />
      </div>
    );
  }
  if (persona.loading || !data) {
    return (
      <div role="status" aria-label="Loading the persona" className="flex flex-col gap-3">
        {back}
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const save = async (input: PersonaInput): Promise<boolean> => {
    setSaveError(null);
    const patch = personaPatch(data, input);
    if (Object.keys(patch).length === 0) return true;
    try {
      const next = await api.updatePersona(data.id, patch);
      persona.set(next);
      setFormKey((k) => k + 1);
      const bumped = next.scorecardVersion !== data.scorecardVersion;
      toast.success(
        'Persona saved',
        bumped ? `New calls use scorecard v${next.scorecardVersion}; earlier calls keep v${data.scorecardVersion}.` : undefined,
      );
      return true;
    } catch (err) {
      setSaveError(practiceMessage(err, 'The persona could not be saved. Try again.'));
      return false;
    }
  };

  const setPublished = async (published: boolean) => {
    setPublishing(true);
    setPublishError(null);
    try {
      if (published && dirty) {
        const saved = await saveViaForm();
        if (!saved) {
          setPublishError('Fix the form below and save before publishing — nothing was published.');
          return;
        }
      }
      const next = await api.setPublished(data.id, published);
      persona.set(next);
      setConfirmUnpublish(false);
      toast.success(
        next.published ? 'Published' : 'Unpublished',
        next.published
          ? next.audience === 'TEAM'
            ? 'Your team can practise on it now.'
            : 'Every sales agent in the workspace can practise on it now.'
          : 'Agents no longer see it. Past calls stay.',
      );
    } catch (err) {
      setPublishError(practiceMessage(err, 'That did not go through. Try again.'));
    } finally {
      setPublishing(false);
    }
  };

  const duplicate = async () => {
    if (!confirmDiscard(dirty)) return;
    setDuplicating(true);
    try {
      const copy = await api.duplicatePersona(data.id, dupDifficulty || undefined);
      toast.success('Persona duplicated', `${copy.name} (${DIFFICULTY_LABEL[copy.difficulty]}) is a draft.`);
      setDirty(false);
      router.push(practicePath(workspaceId, `personas/${encodeURIComponent(copy.id)}`));
    } catch (err) {
      toast.danger('Could not duplicate', practiceMessage(err, 'Try again.'));
    } finally {
      setDuplicating(false);
    }
  };

  const remove = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.deletePersona(data.id);
      toast.success('Persona deleted', data.name);
      setDirty(false);
      router.push(practicePath(workspaceId, 'personas'));
    } catch (err) {
      setDeleteError(practiceMessage(err, 'The persona could not be deleted. Try again.'));
      setDeleteBusy(false);
    }
  };

  const audienceText =
    data.audience === 'TEAM'
      ? context?.as === 'SUPER_ADMIN'
        ? `Team of ${context.leads.find((l) => l.id === data.teamLeadId)?.email ?? 'one lead'}`
        : 'Your team only'
      : 'Whole workspace';
  const tabHref = (tab: 'edit' | 'performance') =>
    practicePath(workspaceId, `personas/${encodeURIComponent(data.id)}${tab === 'performance' ? '?tab=performance' : ''}`);
  const deleteReason = data.hasCalls
    ? 'This persona has practice calls, so it can’t be deleted — its past scores stay readable. Unpublish it instead.'
    : null;

  return (
    <div className="flex flex-col gap-5">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-[17px] font-semibold">
            {data.name}
            <DifficultyBadge difficulty={data.difficulty} />
            <PublishedPill published={data.published} />
          </h2>
          <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
            {data.published
              ? data.audience === 'TEAM'
                ? 'Published to one team.'
                : 'Every sales agent in the workspace can practise on this persona.'
              : 'A draft: no agent sees it until it is published.'}{' '}
            {audienceText} · Scorecard v{data.scorecardVersion}
            {data.createdBy?.email ? ` · Created by ${data.createdBy.email}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.testedAt ? (
            <span className="text-[12.5px] text-[var(--text-muted)]">Tested {formatDate(data.testedAt)}</span>
          ) : (
            <Pill tone="caution">Not tested yet</Pill>
          )}
          {data.published ? (
            <Button
              variant="secondary"
              loading={publishing}
              onClick={() => {
                setPublishError(null);
                setConfirmUnpublish(true);
              }}
            >
              Unpublish
            </Button>
          ) : (
            <Button variant="primary" loading={publishing} onClick={() => void setPublished(true)}>
              {dirty ? 'Save & publish' : 'Publish'}
            </Button>
          )}
        </div>
      </div>
      {publishError && !confirmUnpublish ? (
        <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px] text-[var(--danger)]">
          {publishError}
        </p>
      ) : null}

      <nav aria-label="Persona views" className="flex gap-1 border-b border-[var(--border)]">
        {(['edit', 'performance'] as const).map((tab) => (
          <Link
            key={tab}
            href={tabHref(tab)}
            replace
            aria-current={view === tab ? 'page' : undefined}
            className={`-mb-px h-9 border-b-2 px-3 text-[13px] leading-9 ${
              view === tab
                ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {tab === 'edit' ? 'Edit & test' : 'Performance'}
          </Link>
        ))}
      </nav>

      <div hidden={view !== 'performance'}>
        {view === 'performance' ? <PersonaPerformance personaId={data.id} workspaceId={workspaceId} /> : null}
      </div>

      <div hidden={view !== 'edit'} className="flex flex-col gap-5">
        <PersonaTestCall
          personaId={data.id}
          workspaceId={workspaceId}
          testedAt={data.testedAt}
          dirty={dirty}
          onBeforeStart={saveViaForm}
          onTested={() => void persona.refresh()}
        />

        <PersonaForm
          key={formKey}
          ref={formRef}
          workspaceId={workspaceId}
          initial={draftFrom(data, data.passScore)}
          submitLabel="Save changes"
          pendingNotice="Saving to the voice platform. This can take a few seconds."
          error={saveError}
          onSubmit={save}
          onDirtyChange={onDirtyChange}
          requireChanges
          meta={{
            scorecardVersion: data.scorecardVersion,
            hasCalls: data.hasCalls,
            createdByEmail: data.createdBy?.email ?? null,
          }}
        />

        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
              Duplicate as
              <Select
                value={dupDifficulty}
                onChange={(event) => setDupDifficulty(event.target.value as Difficulty | '')}
                className="w-[160px]"
              >
                <option value="">Same difficulty</option>
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {DIFFICULTY_LABEL[d]}
                  </option>
                ))}
              </Select>
            </label>
            <Button loading={duplicating} onClick={() => void duplicate()}>
              {duplicating ? null : <Copy size={14} aria-hidden />}
              Duplicate
            </Button>
          </div>
          <div className="flex max-w-[420px] flex-col items-end gap-1">
            <Button
              variant="danger"
              aria-disabled={deleteReason ? true : undefined}
              aria-describedby={deleteReason ? 'persona-delete-why' : undefined}
              className={deleteReason ? 'cursor-not-allowed opacity-55' : ''}
              onClick={() => {
                if (deleteReason) return;
                setDeleteError(null);
                setDeleting(true);
              }}
            >
              Delete persona
            </Button>
            {deleteReason ? (
              <p id="persona-delete-why" className="text-right text-[12px] text-[var(--text-muted)]">
                {deleteReason}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {confirmUnpublish ? (
        <ConfirmDialog
          title={`Unpublish ${data.name}?`}
          confirmLabel="Unpublish"
          busy={publishing}
          error={publishError}
          onConfirm={() => void setPublished(false)}
          onCancel={() => setConfirmUnpublish(false)}
        >
          <p className="text-[13px]">
            {typeof data.audienceAgents === 'number'
              ? data.audienceAgents === 0
                ? 'No agent can practise on it right now, so nobody loses it.'
                : `${data.audienceAgents} agent${data.audienceAgents === 1 ? '' : 's'} will no longer see it.`
              : 'Your agents will no longer see it.'}{' '}
            Past calls and scores stay. You can publish it again at any time.
          </p>
        </ConfirmDialog>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={`Delete ${data.name}?`}
          confirmLabel="Delete persona"
          tone="danger"
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void remove()}
          onCancel={() => setDeleting(false)}
        >
          <p className="text-[13px]">
            It has no practice calls, so nothing is lost but the persona itself and its test calls. This can’t be undone.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

export default function PersonaPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <PersonaBody />
    </Suspense>
  );
}
