'use client';

import { useId, useState } from 'react';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useLoad } from '@/components/evals/use-load';
import { usePracticeApi } from '@/lib/practice/api';
import { personaLabel } from '@/lib/practice/format';
import type { AssignmentInput, PersonaBasic } from '@/lib/practice/types';
import { dayString, parseDay } from './filters';
import { practiceMessage } from './states';

/**
 * Assign practice to one or more reps: a persona, how many calls, optionally a
 * pass count or score to reach, a due date and a note (PRD: the manager
 * loop). Reps see the persona, the due date, the note and the call count in
 * the practice app — never the score target, which is the lead's measure.
 *
 * Opened from the Reps table (bulk), a rep's report, a Gaps row (pre-filled
 * with the persona and the point) or the Bottom 3; `prefill` carries what the
 * opener already knows.
 */
export interface AssignPrefill {
  personaId?: string;
  criterionKey?: string;
  criterionQuestion?: string;
  note?: string;
}

/** The due day as the instant it ends locally — "due Friday" means by the end of Friday. */
export function dueInstant(day: string): string | null {
  const date = parseDay(day);
  if (!date) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59).toISOString();
}

export function assignmentBody(input: {
  personaId: string;
  agentIds: string[];
  due: string;
  calls: string;
  passes: string;
  score: string;
  note: string;
  criterionKey?: string;
}): { body: AssignmentInput | null; error: string | null } {
  if (!input.personaId) return { body: null, error: 'Choose a persona.' };
  if (input.agentIds.length === 0) return { body: null, error: 'Choose at least one rep.' };
  const toInt = (text: string) => (text.trim() === '' ? null : Number(text));
  const calls = toInt(input.calls);
  const passes = toInt(input.passes);
  const score = toInt(input.score);
  if (calls !== null && (!Number.isInteger(calls) || calls < 1 || calls > 50)) return { body: null, error: 'Calls must be a whole number from 1 to 50.' };
  if (passes !== null && (!Number.isInteger(passes) || passes < 1 || passes > 50)) return { body: null, error: 'Passes must be a whole number from 1 to 50.' };
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) return { body: null, error: 'The score must be from 0 to 100.' };
  if (calls === null && passes === null && score === null) return { body: null, error: 'Set at least one target: calls, passes or a score.' };
  let dueAt: string | null = null;
  if (input.due) {
    dueAt = dueInstant(input.due);
    if (!dueAt) return { body: null, error: 'That due date is not a real day.' };
    if (new Date(dueAt).getTime() < Date.now()) return { body: null, error: 'The due date is in the past.' };
  }
  const note = input.note.trim();
  return {
    body: {
      personaId: input.personaId,
      agentIds: input.agentIds,
      ...(dueAt ? { dueAt } : {}),
      ...(calls !== null ? { targetCalls: calls } : {}),
      ...(passes !== null ? { targetPasses: passes } : {}),
      ...(score !== null ? { targetScore: score } : {}),
      ...(input.criterionKey ? { criterionKey: input.criterionKey } : {}),
      ...(note ? { note } : {}),
    },
    error: null,
  };
}

export function AssignDialog({
  agentIds,
  agentLabel,
  prefill,
  onClose,
  onAssigned,
}: {
  agentIds: string[];
  /** "Priya Sharma" or "4 reps", for the title. */
  agentLabel: string;
  prefill?: AssignPrefill;
  onClose: () => void;
  onAssigned?: () => void;
}) {
  const api = usePracticeApi();
  const personas = useLoad<PersonaBasic[]>(api.workspaceId ? `practice-personas-basic|${api.workspaceId}` : null, () =>
    api.personasBasic(),
  );
  const ids = { persona: useId(), due: useId(), calls: useId(), passes: useId(), score: useId(), note: useId() };
  const [personaId, setPersonaId] = useState(prefill?.personaId ?? '');
  const [due, setDue] = useState('');
  const [calls, setCalls] = useState('1');
  const [passes, setPasses] = useState('');
  const [score, setScore] = useState('');
  const [note, setNote] = useState(prefill?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const published = (personas.data ?? []).filter((p) => p.published !== false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const { body, error: problem } = assignmentBody({
      personaId,
      agentIds,
      due,
      calls,
      passes,
      score,
      note,
      criterionKey: prefill?.personaId === personaId ? prefill?.criterionKey : undefined,
    });
    if (!body) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.createAssignment(body);
      toast.success('Practice assigned', `${agentLabel} will see it first in the practice app.`);
      onAssigned?.();
      onClose();
    } catch (err) {
      setError(practiceMessage(err, 'The practice could not be assigned. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal title={`Assign practice to ${agentLabel}`} onClose={onClose} dirty={note.trim().length > 0 || due !== ''}>
      <form onSubmit={(event) => void submit(event)} className="space-y-3">
        <div>
          <Label htmlFor={ids.persona}>Persona</Label>
          <Select id={ids.persona} value={personaId} onChange={(event) => setPersonaId(event.target.value)}>
            <option value="">{personas.loading ? 'Loading personas…' : 'Choose a persona…'}</option>
            {published.map((persona) => (
              <option key={persona.id} value={persona.id}>
                {personaLabel(persona.name, persona.difficulty)}
              </option>
            ))}
            {personaId && personas.data && !published.some((p) => p.id === personaId) ? (
              <option value={personaId}>A persona that is not published</option>
            ) : null}
          </Select>
          {personas.data && published.length === 0 ? (
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">Publish a persona first — reps only see published ones.</p>
          ) : null}
          {prefill?.criterionQuestion && prefill.personaId === personaId ? (
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">Focus: {prefill.criterionQuestion}</p>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor={ids.calls}>Calls</Label>
            <Input id={ids.calls} type="number" min={1} max={50} inputMode="numeric" value={calls} onChange={(event) => setCalls(event.target.value)} />
          </div>
          <div>
            <Label htmlFor={ids.passes}>Passes (optional)</Label>
            <Input id={ids.passes} type="number" min={1} max={50} inputMode="numeric" value={passes} onChange={(event) => setPasses(event.target.value)} />
          </div>
          <div>
            <Label htmlFor={ids.score}>Score to reach (optional)</Label>
            <Input id={ids.score} type="number" min={0} max={100} inputMode="numeric" value={score} onChange={(event) => setScore(event.target.value)} />
          </div>
        </div>
        <p className="-mt-1 text-[12px] text-[var(--text-faint)]">Reps see the number of calls. Passes and score are for you; reps never see a score.</p>
        <div>
          <Label htmlFor={ids.due}>Due (optional)</Label>
          <Input id={ids.due} type="date" min={dayString(new Date())} value={due} onChange={(event) => setDue(event.target.value)} className="w-[180px]" />
        </div>
        <div>
          <Label htmlFor={ids.note}>Note to the rep (optional)</Label>
          <Textarea id={ids.note} rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Work on handling the price objection." />
        </div>
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel="Assign" pending={busy} />
      </form>
    </FormModal>
  );
}
