'use client';

import { Suspense, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ClipboardList, Plus } from 'lucide-react';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { FormModal, ModalFooter, FormError } from '@/components/agents/form-modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, Checkbox, Input, Select } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { Pill } from '@/components/evals/score';
import { AssignDialog } from '@/components/practice-admin/assign-dialog';
import { DifficultyBadge } from '@/components/practice-admin/marks';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { useAgentList } from '@/components/practice-admin/use-practice';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import {
  ASSIGNMENT_FILTERS,
  ASSIGNMENT_STATE_LABEL,
  assignmentState,
  completionText,
  dueText,
  readAssignmentFilter,
  targetsText,
  type AssignmentState,
} from '@/lib/practice/assignments';
import { formatDate, repName } from '@/lib/practice/format';
import type { Assignment, AssignmentStatusFilter } from '@/lib/practice/types';

/**
 * Assignments (bigger bet "the core manager loop"): practice a lead set for
 * reps — a persona, a number of calls, optionally passes or a score to reach,
 * a due date. Open first; the status filter is in the URL (`?status=`) so the
 * Overview's "N assignments are overdue" lands on exactly those.
 *
 * New assignments start here by choosing reps, or from the Reps table, a
 * rep's report, a Gaps row or the Bottom 3. Reps see the persona, due date,
 * note and call count in the practice app — never a score target.
 */

const STATE_TONE: Record<AssignmentState, 'positive' | 'negative' | 'muted' | 'active'> = {
  OPEN: 'active',
  OVERDUE: 'negative',
  COMPLETED: 'positive',
  CANCELLED: 'muted',
};

const TH = 'border-b border-[var(--border)] px-3 py-2 text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase whitespace-nowrap';
const TD = 'border-b border-[var(--border)] px-3 py-2.5 align-middle';

const EMPTY_TEXT: Record<AssignmentStatusFilter, string> = {
  open: 'No open assignments. Assign practice to reps to give them a persona to work on, with a due date.',
  overdue: 'Nothing is overdue.',
  completed: 'No assignment has been completed yet.',
  cancelled: 'No cancelled assignments.',
  all: 'No assignments yet. Assign practice to reps to give them a persona to work on, with a due date.',
};

/** Step one of a new assignment from this page: which reps. Step two is the shared AssignDialog. */
function PickRepsDialog({ onClose, onPicked }: { onClose: () => void; onPicked: (ids: string[], label: string) => void }) {
  const agents = useAgentList();
  const workspaceId = usePracticeApi().workspaceId ?? '';
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const live = useMemo(() => (agents.data ?? []).filter((a) => a.status !== 'REMOVED'), [agents.data]);
  const needle = search.trim().toLowerCase();
  const shown = needle
    ? live.filter((a) => a.email.toLowerCase().includes(needle) || (a.name ?? '').toLowerCase().includes(needle))
    : live;
  const allShown = shown.length > 0 && shown.every((a) => picked.has(a.id));

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (picked.size === 0) {
      setError('Choose at least one rep.');
      return;
    }
    const ids = [...picked];
    const label = ids.length === 1 ? repName(live.find((a) => a.id === ids[0]) ?? { email: '1 rep' }) : `${ids.length} reps`;
    onPicked(ids, label);
  };

  return (
    <FormModal title="Assign practice: choose reps" onClose={onClose} dirty={picked.size > 0}>
      <form onSubmit={submit}>
        {agents.error ? (
          <PracticeLoadError error={agents.error} what="the team" onRetry={agents.reload} />
        ) : !agents.data ? (
          <SkeletonRows rows={4} label="Loading the team" />
        ) : live.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            No reps on the team yet.{' '}
            <Link href={practicePath(workspaceId, 'agents')} className="font-medium text-[var(--accent)] hover:underline">
              Add reps
            </Link>{' '}
            first.
          </p>
        ) : (
          <>
            <label htmlFor={searchId} className="sr-only">
              Find a rep
            </label>
            <Input id={searchId} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a rep by name or email" />
            <div className="mt-2 flex items-center justify-between text-[12.5px] text-[var(--text-muted)]">
              <span aria-live="polite">{picked.size} selected</span>
              <button
                type="button"
                className="font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                disabled={shown.length === 0}
                onClick={() =>
                  setPicked((prev) => {
                    const next = new Set(prev);
                    for (const a of shown) {
                      if (allShown) next.delete(a.id);
                      else next.add(a.id);
                    }
                    return next;
                  })
                }
              >
                {allShown ? 'Clear these' : needle ? 'Select these' : 'Select everyone'}
              </button>
            </div>
            <ul className="mt-2 max-h-[300px] divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]" aria-label="Reps">
              {shown.length === 0 ? (
                <li className="px-3 py-3 text-[13px] text-[var(--text-muted)]">Nobody matches “{search.trim()}”.</li>
              ) : (
                shown.map((agent) => (
                  <li key={agent.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px] hover:bg-[var(--surface-hover)]">
                      <Checkbox checked={picked.has(agent.id)} onChange={() => toggle(agent.id)} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{repName(agent)}</span>
                        {agent.name?.trim() ? <span className="block truncate text-[12px] text-[var(--text-muted)]">{agent.email}</span> : null}
                      </span>
                    </label>
                  </li>
                ))
              )}
            </ul>
          </>
        )}
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel="Next" pending={false} />
      </form>
    </FormModal>
  );
}

function AssignmentsBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const status = readAssignmentFilter(params?.get('status'));
  const list = useLoad<Assignment[]>(api.workspaceId ? `practice-assignments|${api.workspaceId}|${status}` : null, () =>
    api.assignments({ status }),
  );
  const [picking, setPicking] = useState(false);
  const [assignTo, setAssignTo] = useState<{ ids: string[]; label: string } | null>(null);
  const [cancelling, setCancelling] = useState<Assignment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setStatus = (next: AssignmentStatusFilter) => {
    const search = new URLSearchParams(params?.toString() ?? '');
    if (next === 'open') search.delete('status');
    else search.set('status', next);
    const text = search.toString();
    router.replace(text ? `${pathname}?${text}` : (pathname ?? ''), { scroll: false });
  };

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    setError(null);
    try {
      await api.cancelAssignment(cancelling.id);
      toast.success('Assignment cancelled', `${cancelling.personaName} is off the reps' lists.`);
      setCancelling(null);
      list.reload();
    } catch (err) {
      setError(practiceMessage(err, 'The assignment could not be cancelled. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const detailHref = (a: Assignment) => practicePath(workspaceId, `assignments/${encodeURIComponent(a.id)}`);
  const rows = list.data ?? [];

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Show
          <Select value={status} onChange={(event) => setStatus(event.target.value as AssignmentStatusFilter)} className="w-[180px]">
            {ASSIGNMENT_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </label>
        <Button variant="primary" onClick={() => setPicking(true)}>
          <Plus size={14} aria-hidden />
          Assign practice
        </Button>
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {list.data ? `${rows.length} ${rows.length === 1 ? 'assignment' : 'assignments'} shown` : ''}
      </p>

      {list.error ? (
        <PracticeLoadError error={list.error} what="the assignments" onRetry={list.reload} />
      ) : !list.data ? (
        <SkeletonRows rows={5} label="Loading the assignments" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={status === 'open' || status === 'all' ? 'No assignments yet' : 'Nothing here'}
          action={
            status === 'open' || status === 'all' ? (
              <Button variant="primary" onClick={() => setPicking(true)}>
                Assign practice
              </Button>
            ) : undefined
          }
        >
          {EMPTY_TEXT[status]}
        </EmptyState>
      ) : (
        <>
          {/* Phones: one card per assignment. */}
          <ul className="flex flex-col gap-2 sm:hidden" aria-label="Assignments">
            {rows.map((a) => {
              const state = assignmentState(a);
              return (
                <li key={a.id} className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={detailHref(a)} className="min-w-0 font-medium hover:underline">
                      {a.personaName}
                    </Link>
                    <Pill tone={STATE_TONE[state]}>{ASSIGNMENT_STATE_LABEL[state]}</Pill>
                  </div>
                  <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
                    {targetsText(a)} · {dueText(a.dueAt)}
                  </p>
                  <p className="mt-0.5 text-[12.5px]">{completionText(a)}</p>
                </li>
              );
            })}
          </ul>

          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[860px] border-separate border-spacing-0 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] text-[13px]">
              <caption className="sr-only">Practice assignments</caption>
              <thead className="bg-[var(--surface)]">
                <tr>
                  <th scope="col" className={TH}>Persona</th>
                  <th scope="col" className={TH}>Target</th>
                  <th scope="col" className={TH}>Progress</th>
                  <th scope="col" className={TH}>Due</th>
                  <th scope="col" className={TH}>Status</th>
                  <th scope="col" className={TH}>Set by</th>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const state = assignmentState(a);
                  return (
                    <tr key={a.id} className={state === 'CANCELLED' ? 'text-[var(--text-muted)]' : undefined}>
                      <td className={TD}>
                        <span className="flex items-center gap-2">
                          <Link href={detailHref(a)} className="font-medium hover:underline">
                            {a.personaName}
                          </Link>
                          <DifficultyBadge difficulty={a.difficulty} />
                        </span>
                        {a.criterionQuestion ? (
                          <span className="block max-w-[320px] truncate text-[12px] text-[var(--text-muted)]" title={a.criterionQuestion}>
                            Focus: {a.criterionQuestion}
                          </span>
                        ) : null}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>{targetsText(a)}</td>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>{completionText(a)}</td>
                      <td className={`${TD} whitespace-nowrap ${state === 'OVERDUE' ? 'text-[var(--danger)]' : ''}`}>
                        {a.dueAt ? formatDate(a.dueAt, { withTime: false }) : '—'}
                      </td>
                      <td className={TD}>
                        <Pill tone={STATE_TONE[state]}>{ASSIGNMENT_STATE_LABEL[state]}</Pill>
                      </td>
                      <td className={`${TD} max-w-[200px] truncate text-[var(--text-muted)]`} title={a.createdByEmail}>
                        {a.createdByEmail}
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right`}>
                        <Link href={detailHref(a)} className="mr-1 text-[12.5px] font-medium text-[var(--accent)] hover:underline">
                          Progress<span className="sr-only"> of {a.personaName}</span>
                        </Link>
                        {!a.cancelledAt && state !== 'COMPLETED' ? (
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setError(null);
                              setCancelling(a);
                            }}
                          >
                            Cancel<span className="sr-only"> {a.personaName} assignment</span>
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {picking ? (
        <PickRepsDialog
          onClose={() => setPicking(false)}
          onPicked={(ids, label) => {
            setPicking(false);
            setAssignTo({ ids, label });
          }}
        />
      ) : null}

      {assignTo ? (
        <AssignDialog
          agentIds={assignTo.ids}
          agentLabel={assignTo.label}
          onClose={() => setAssignTo(null)}
          onAssigned={() => list.reload()}
        />
      ) : null}

      {cancelling ? (
        <ConfirmDialog
          title={`Cancel the ${cancelling.personaName} assignment?`}
          confirmLabel="Cancel assignment"
          tone="danger"
          busy={busy}
          error={error}
          onConfirm={() => void cancel()}
          onCancel={() => setCancelling(null)}
        >
          <p className="text-[13px]">
            It comes off every rep&apos;s list in the practice app. Calls they already made stay in your reports.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export default function PracticeAssignmentsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} label="Loading the assignments" />}>
      <AssignmentsBody />
    </Suspense>
  );
}
