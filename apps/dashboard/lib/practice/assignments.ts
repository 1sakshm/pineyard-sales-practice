import { formatDate } from './format';
import type { Assignment, AssignmentDetail, AssignmentStatusFilter } from './types';

/**
 * The Assignments tab's rules, pure so they are tested without a DOM: the
 * status filter in the URL, an assignment's targets and state in words, and
 * how far each rep has got.
 */

export const ASSIGNMENT_FILTERS: Array<{ value: AssignmentStatusFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

/** `?status=` as a filter the API takes; anything else is the default, Open. */
export function readAssignmentFilter(raw: string | null | undefined): AssignmentStatusFilter {
  return ASSIGNMENT_FILTERS.some((f) => f.value === raw) ? (raw as AssignmentStatusFilter) : 'open';
}

/** "3 calls · 2 passes · score 70+" — every target the lead set, nothing else. */
export function targetsText(a: Pick<Assignment, 'targetCalls' | 'targetPasses' | 'targetScore'>): string {
  const parts: string[] = [];
  if (a.targetCalls !== null && a.targetCalls !== undefined) parts.push(`${a.targetCalls} ${a.targetCalls === 1 ? 'call' : 'calls'}`);
  if (a.targetPasses !== null && a.targetPasses !== undefined) parts.push(`${a.targetPasses} ${a.targetPasses === 1 ? 'pass' : 'passes'}`);
  if (a.targetScore !== null && a.targetScore !== undefined) parts.push(`score ${a.targetScore}+`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export type AssignmentState = 'CANCELLED' | 'COMPLETED' | 'OVERDUE' | 'OPEN';

/**
 * One word for where an assignment stands. Cancelled wins (it is over whatever
 * the reps did), then completed — every rep met every target — then overdue.
 */
export function assignmentState(a: Pick<Assignment, 'cancelledAt' | 'overdue' | 'agents' | 'completed'>): AssignmentState {
  if (a.cancelledAt) return 'CANCELLED';
  if (a.agents > 0 && a.completed >= a.agents) return 'COMPLETED';
  if (a.overdue) return 'OVERDUE';
  return 'OPEN';
}

export const ASSIGNMENT_STATE_LABEL: Record<AssignmentState, string> = {
  OPEN: 'Open',
  OVERDUE: 'Overdue',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/** "Due 28 Nov", "No due date". Due dates are days, so no clock. */
export function dueText(dueAt: string | null, now: Date = new Date()): string {
  return dueAt ? `Due ${formatDate(dueAt, { withTime: false, now })}` : 'No due date';
}

/** "2 of 5 reps done". */
export function completionText(a: Pick<Assignment, 'agents' | 'completed'>): string {
  return `${a.completed} of ${a.agents} ${a.agents === 1 ? 'rep' : 'reps'} done`;
}

type ProgressRow = AssignmentDetail['progress'][number];

/** The reps on an assignment who have not met it yet — the ones a reminder is for. */
export function unfinishedReps(detail: Pick<AssignmentDetail, 'progress'>): ProgressRow[] {
  return detail.progress.filter((row) => !row.completedAt);
}

/** Progress rows with the unfinished first, then by calls made (fewest first), then by name. */
export function sortProgress(rows: ProgressRow[]): ProgressRow[] {
  const name = (row: ProgressRow) => (row.agent.name?.trim() || row.agent.email).toLowerCase();
  return [...rows].sort((a, b) => {
    const doneA = a.completedAt ? 1 : 0;
    const doneB = b.completedAt ? 1 : 0;
    if (doneA !== doneB) return doneA - doneB;
    if (a.callsDone !== b.callsDone) return a.callsDone - b.callsDone;
    return name(a).localeCompare(name(b));
  });
}

/** A `YYYY-MM-DD` as the instant that local day ends — "due Friday" means by the end of Friday — or null. */
export function endOfDayInstant(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d, 23, 59, 59);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date.toISOString();
}

export interface AssignmentEditForm {
  due: string;
  note: string;
  calls: string;
  passes: string;
  score: string;
}

/**
 * The PATCH an edit form makes: only the fields that changed, a cleared field
 * as `null`. The same bounds the create form and the API apply, checked here
 * so the lead hears which one before anything is sent. An empty body means
 * nothing changed.
 */
export function assignmentPatch(
  current: Pick<AssignmentDetail, 'dueAt' | 'note' | 'targetCalls' | 'targetPasses' | 'targetScore'>,
  form: AssignmentEditForm,
): { body: Record<string, string | number | null> | null; error: string | null } {
  const toInt = (text: string) => (text.trim() === '' ? null : Number(text));
  const calls = toInt(form.calls);
  const passes = toInt(form.passes);
  const score = toInt(form.score);
  if (calls !== null && (!Number.isInteger(calls) || calls < 1 || calls > 50)) {
    return { body: null, error: 'Calls must be a whole number from 1 to 50.' };
  }
  if (passes !== null && (!Number.isInteger(passes) || passes < 1 || passes > 50)) {
    return { body: null, error: 'Passes must be a whole number from 1 to 50.' };
  }
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) {
    return { body: null, error: 'The score must be from 0 to 100.' };
  }
  if (calls === null && passes === null && score === null) {
    return { body: null, error: 'Keep at least one target: calls, passes or a score.' };
  }
  let dueAt: string | null = null;
  if (form.due) {
    dueAt = endOfDayInstant(form.due);
    if (!dueAt) return { body: null, error: 'That due date is not a real day.' };
  }
  const note = form.note.trim() || null;
  const body: Record<string, string | number | null> = {};
  if (dueDay(current.dueAt) !== form.due) body.dueAt = dueAt;
  if ((current.note ?? null) !== note) body.note = note;
  if ((current.targetCalls ?? null) !== calls) body.targetCalls = calls;
  if ((current.targetPasses ?? null) !== passes) body.targetPasses = passes;
  if ((current.targetScore ?? null) !== score) body.targetScore = score;
  return { body, error: null };
}

/** A `YYYY-MM-DD` for a date input from a stored due instant, in local time. */
export function dueDay(dueAt: string | null): string {
  if (!dueAt) return '';
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
