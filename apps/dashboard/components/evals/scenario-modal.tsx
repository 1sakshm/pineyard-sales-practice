'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Input, Textarea } from '@/components/ui/primitives';
import type { ScenarioDraft } from '@/lib/evals/types';

/**
 * Add or edit one test scenario: who calls, what they want, and how to tell
 * the agent handled it.
 *
 * Success criteria are a list of plain sentences, each checked on its own
 * after the call, so a failed run says which one the agent missed.
 */
export function ScenarioModal({
  initial,
  onClose,
  onSave,
}: {
  initial: ScenarioDraft | null;
  onClose: () => void;
  /** Resolves on success; rejects with the sentence to show. */
  onSave: (scenario: ScenarioDraft) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [persona, setPersona] = useState(initial?.persona ?? '');
  const [goal, setGoal] = useState(initial?.goal ?? '');
  const [criteria, setCriteria] = useState<string[]>(
    initial?.success_criteria.length ? initial.success_criteria : [''],
  );
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filled = criteria.map((c) => c.trim()).filter(Boolean);
  const missing = {
    name: !name.trim(),
    persona: !persona.trim(),
    goal: !goal.trim(),
    criteria: filled.length === 0,
  };
  const dirty =
    name !== (initial?.name ?? '') ||
    persona !== (initial?.persona ?? '') ||
    goal !== (initial?.goal ?? '') ||
    JSON.stringify(filled) !== JSON.stringify(initial?.success_criteria ?? []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    setError(null);
    if (Object.values(missing).some(Boolean)) return;
    setSaving(true);
    try {
      await onSave({
        ...(initial?.id ? { id: initial.id } : {}),
        name: name.trim(),
        persona: persona.trim(),
        goal: goal.trim(),
        success_criteria: filled,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The scenario could not be saved.');
      setSaving(false);
    }
  };

  const label = 'mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]';
  const hint = 'mt-1 text-[12px] text-[var(--danger)]';

  return (
    <FormModal title={initial?.id ? 'Edit scenario' : 'Add scenario'} onClose={onClose} dirty={dirty && !saving}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <div>
          <label htmlFor="sc-name" className={label}>
            Scenario name
          </label>
          <Input
            id="sc-name"
            autoFocus
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Price objection"
          />
          {attempted && missing.name ? <p className={hint}>Name the scenario.</p> : null}
        </div>
        <div>
          <label htmlFor="sc-persona" className={label}>
            Who is calling
          </label>
          <Textarea
            id="sc-persona"
            rows={3}
            maxLength={2000}
            value={persona}
            onChange={(event) => setPersona(event.target.value)}
            placeholder="A first-time home buyer in Pune, polite but in a hurry. Speaks Hinglish."
          />
          {attempted && missing.persona ? <p className={hint}>Describe the caller.</p> : null}
        </div>
        <div>
          <label htmlFor="sc-goal" className={label}>
            What they want
          </label>
          <Textarea
            id="sc-goal"
            rows={2}
            maxLength={2000}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="Find out the price, then push back that it is too expensive."
          />
          {attempted && missing.goal ? <p className={hint}>Say what the caller is trying to do.</p> : null}
        </div>
        <fieldset>
          <legend className={label}>The agent passes if it…</legend>
          <ul className="space-y-2">
            {criteria.map((criterion, index) => (
              <li key={index} className="flex items-center gap-2">
                <label htmlFor={`sc-criterion-${index}`} className="sr-only">
                  Check {index + 1}
                </label>
                <Input
                  id={`sc-criterion-${index}`}
                  maxLength={300}
                  value={criterion}
                  onChange={(event) =>
                    setCriteria((all) => all.map((c, i) => (i === index ? event.target.value : c)))
                  }
                  placeholder="Acknowledges the concern before answering"
                />
                <button
                  type="button"
                  aria-label={`Remove check ${index + 1}`}
                  disabled={criteria.length === 1}
                  onClick={() => setCriteria((all) => all.filter((_, i) => i !== index))}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--text-faint)] hover:bg-[var(--surface-hover)] hover:text-[var(--danger)] disabled:opacity-40"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          {criteria.length < 20 ? (
            <button
              type="button"
              onClick={() => setCriteria((all) => [...all, ''])}
              className="mt-2 inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)]"
            >
              <Plus size={13} aria-hidden />
              Add a check
            </button>
          ) : null}
          {attempted && missing.criteria ? <p className={hint}>Add at least one check.</p> : null}
        </fieldset>
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel={initial?.id ? 'Save scenario' : 'Add scenario'} pending={saving} />
      </form>
    </FormModal>
  );
}
