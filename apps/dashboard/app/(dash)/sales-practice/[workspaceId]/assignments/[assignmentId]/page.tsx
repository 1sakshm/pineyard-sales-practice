'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { EmptyRow } from '@/components/agents/grid-list';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Pill } from '@/components/evals/score';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, Input, Label, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { dayString } from '@/components/practice-admin/filters';
import { DifficultyBadge } from '@/components/practice-admin/marks';
import { nudgeOutcome } from '@/components/practice-admin/nudges-panel';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { practicePath, readIdParam, usePracticeApi } from '@/lib/practice/api';
import {
  ASSIGNMENT_STATE_LABEL,
  assignmentPatch,
  assignmentState,
  completionText,
  dueDay,
  dueText,
  sortProgress,
  targetsText,
  unfinishedReps,
} from '@/lib/practice/assignments';
import { formatDate, formatScore, repName } from '@/lib/practice/format';
import type { AssignmentDetail } from '@/lib/practice/types';
import { titleOf, useDocumentTitle } from '@/lib/use-document-title';

/**
 * One assignment: what was asked, and how far each rep has got — calls made,
 * passes, best score, done or not — with Remind for the reps still short of
 * it, Edit (due date, note, targets) and Cancel. Each rep links to their
 * report and to the calls they made for this assignment.
 */

const TH = 'border-b border-[var(--border)] px-3 py-2 text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase whitespace-nowrap';
const TD = 'border-b border-[var(--border)] px-3 py-2.5 align-middle';

function EditDialog({ assignment, onClose, onSaved }: { assignment: AssignmentDetail; onClose: () => void; onSaved: () => void }) {
  const api = usePracticeApi();
  const ids = { due: useId(), calls: useId(), passes: useId(), score: useId(), note: useId() };
  const initial = {
    due: dueDay(assignment.dueAt),
    note: assignment.note ?? '',
    calls: assignment.targetCalls === null ? '' : String(assignment.targetCalls),
    passes: assignment.targetPasses === null ? '' : String(assignment.targetPasses),
    score: assignment.targetScore === null ? '' : String(assignment.targetScore),
  };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = (Object.keys(initial) as Array<keyof typeof initial>).some((k) => initial[k] !== form[k]);
  const set = (key: keyof typeof initial) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const { body, error: problem } = assignmentPatch(assignment, form);
    if (!body) {
      setError(problem);
      return;
    }
    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.updateAssignment(assignment.id, body);
      toast.success('Assignment updated');
      onSaved();
      onClose();
    } catch (err) {
      setError(practiceMessage(err, 'The assignment could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal title="Edit assignment" onClose={onClose} dirty={dirty}>
      <form onSubmit={(event) => void submit(event)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor={ids.calls}>Calls</Label>
            <Input id={ids.calls} type="number" min={1} max={50} inputMode="numeric" value={form.calls} onChange={set('calls')} />
          </div>
          <div>
            <Label htmlFor={ids.passes}>Passes (optional)</Label>
            <Input id={ids.passes} type="number" min={1} max={50} inputMode="numeric" value={form.passes} onChange={set('passes')} />
          </div>
          <div>
            <Label htmlFor={ids.score}>Score to reach (optional)</Label>
            <Input id={ids.score} type="number" min={0} max={100} inputMode="numeric" value={form.score} onChange={set('score')} />
          </div>
        </div>
        <div>
          <Label htmlFor={ids.due}>Due (optional)</Label>
          <Input id={ids.due} type="date" min={dayString(new Date())} value={form.due} onChange={set('due')} className="w-[180px]" />
        </div>
        <div>
          <Label htmlFor={ids.note}>Note to the rep (optional)</Label>
          <Textarea id={ids.note} rows={3} maxLength={500} value={form.note} onChange={set('note')} />
        </div>
        <p className="text-[12px] text-[var(--text-faint)]">Progress is counted again against the new targets.</p>
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel="Save" pending={busy} />
      </form>
    </FormModal>
  );
}

export default function PracticeAssignmentPage() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const params = useParams<{ assignmentId?: string | string[] }>();
  const assignmentId = readIdParam(params?.assignmentId);
  const detail = useLoad<AssignmentDetail>(
    api.workspaceId && assignmentId ? `practice-assignment|${api.workspaceId}|${assignmentId}` : null,
    () => api.assignment(assignmentId as string),
  );
  const data = detail.data;
  useDocumentTitle(data ? titleOf(data.personaName, 'Assignments', 'Sales Practice') : null, 2);
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState<'cancel' | 'remind' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const back = (
    <Link
      href={practicePath(workspaceId, 'assignments')}
      className="mb-4 inline-flex items-center gap-1 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={13} aria-hidden />
      Assignments
    </Link>
  );

  if (!assignmentId) {
    return (
      <>
        {back}
        <p role="alert" className="text-[13.5px] text-[var(--text-muted)]">
          This link does not name an assignment.
        </p>
      </>
    );
  }
  if (detail.error) {
    return (
      <>
        {back}
        <PracticeLoadError error={detail.error} what="the assignment" onRetry={detail.reload} />
      </>
    );
  }
  if (!data) {
    return (
      <>
        {back}
        <SkeletonRows rows={5} label="Loading the assignment" />
      </>
    );
  }

  const state = assignmentState(data);
  const open = state === 'OPEN' || state === 'OVERDUE';
  const unfinished = unfinishedReps(data);
  const rows = sortProgress(data.progress);
  const callsHref = (agentId: string) =>
    `${practicePath(workspaceId, 'calls')}?agent=${encodeURIComponent(agentId)}&assignment=${encodeURIComponent(data.id)}`;

  const remind = async () => {
    setBusy('remind');
    try {
      const outcome = nudgeOutcome(await api.nudgeAgents(unfinished.map((r) => r.agentId)));
      if (outcome.ok) toast.success(outcome.title, outcome.description);
      else toast.danger(outcome.title, outcome.description);
    } catch (err) {
      toast.danger('Reminders not sent', practiceMessage(err, 'Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    setBusy('cancel');
    setError(null);
    try {
      await api.cancelAssignment(data.id);
      toast.success('Assignment cancelled');
      setCancelling(false);
      detail.reload();
    } catch (err) {
      setError(practiceMessage(err, 'The assignment could not be cancelled. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {back}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-[16px] font-semibold">
            {data.personaName}
            <DifficultyBadge difficulty={data.difficulty} />
            <Pill tone={state === 'OVERDUE' ? 'negative' : state === 'COMPLETED' ? 'positive' : state === 'CANCELLED' ? 'muted' : 'active'}>
              {ASSIGNMENT_STATE_LABEL[state]}
            </Pill>
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {targetsText(data)} · {dueText(data.dueAt)} · {completionText(data)}
          </p>
          {data.criterionQuestion ? <p className="mt-1 text-[13px]">Focus: {data.criterionQuestion}</p> : null}
          {data.note ? (
            <p className="mt-2 max-w-[72ch] whitespace-pre-wrap rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px]">
              {data.note}
            </p>
          ) : null}
          <p className="mt-2 text-[12px] text-[var(--text-faint)]">
            Set by {data.createdByEmail} on {formatDate(data.createdAt, { withTime: false })}
            {data.cancelledAt ? ` · cancelled ${formatDate(data.cancelledAt, { withTime: false })}` : ''}
          </p>
        </div>
        {open ? (
          <div className="flex flex-wrap gap-2">
            {unfinished.length > 0 ? (
              <Button onClick={() => void remind()} loading={busy === 'remind'} disabled={busy !== null}>
                Remind {unfinished.length === 1 ? 'the rep' : `${unfinished.length} reps`}
              </Button>
            ) : null}
            <Button onClick={() => setEditing(true)} disabled={busy !== null}>
              Edit
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setError(null);
                setCancelling(true);
              }}
              disabled={busy !== null}
            >
              Cancel assignment
            </Button>
          </div>
        ) : null}
      </div>

      <Panel>
        <PanelHeader title="Progress" meta="Reps see their call count, never a score" />
        {rows.length === 0 ? (
          <EmptyRow>No reps on this assignment.</EmptyRow>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-[13px]">
              <caption className="sr-only">Progress per rep</caption>
              <thead>
                <tr>
                  <th scope="col" className={TH}>Rep</th>
                  <th scope="col" className={`${TH} text-right`}>Calls</th>
                  {data.targetPasses !== null ? <th scope="col" className={`${TH} text-right`}>Passes</th> : null}
                  <th scope="col" className={`${TH} text-right`}>Best</th>
                  <th scope="col" className={TH}>Done</th>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Calls</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.agentId}>
                    <td className={TD}>
                      <Link
                        href={practicePath(workspaceId, `agents/${encodeURIComponent(row.agentId)}`)}
                        className="font-medium hover:underline"
                      >
                        {repName(row.agent)}
                      </Link>
                      {row.agent.name?.trim() ? <span className="block text-[12px] text-[var(--text-muted)]">{row.agent.email}</span> : null}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>
                      {row.callsDone}
                      {data.targetCalls !== null ? <span className="text-[var(--text-muted)]"> / {data.targetCalls}</span> : null}
                    </td>
                    {data.targetPasses !== null ? (
                      <td className={`${TD} text-right tabular-nums`}>
                        {row.passesDone}
                        <span className="text-[var(--text-muted)]"> / {data.targetPasses}</span>
                      </td>
                    ) : null}
                    <td className={`${TD} text-right tabular-nums`}>{formatScore(row.bestScore)}</td>
                    <td className={`${TD} whitespace-nowrap`}>
                      {row.completedAt ? (
                        <span className="text-[var(--success)]">Done {formatDate(row.completedAt, { withTime: false })}</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">Not yet</span>
                      )}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-right`}>
                      {row.callsDone > 0 ? (
                        <Link href={callsHref(row.agentId)} className="text-[12.5px] font-medium text-[var(--accent)] hover:underline">
                          Calls<span className="sr-only"> by {repName(row.agent)} for this assignment</span>
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {editing ? <EditDialog assignment={data} onClose={() => setEditing(false)} onSaved={() => detail.reload()} /> : null}

      {cancelling ? (
        <ConfirmDialog
          title="Cancel this assignment?"
          confirmLabel="Cancel assignment"
          tone="danger"
          busy={busy === 'cancel'}
          error={error}
          onConfirm={() => void cancel()}
          onCancel={() => setCancelling(false)}
        >
          <p className="text-[13px]">
            It comes off every rep&apos;s list in the practice app. Calls they already made stay in your reports.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
