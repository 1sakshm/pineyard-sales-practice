'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button, Checkbox, Input, Select, Textarea } from '@/components/ui/primitives';
import { Switch } from '@/components/agents/switch';
import { FormError } from '@/components/agents/form-modal';
import { Frozen } from '@/components/agents/tab-state';
import { useUnsavedGuard } from '@/lib/unsaved';
import {
  cleanSections,
  deriveKey,
  SCORECARD_NAME_MAX,
  scorecardProblems,
  TYPE_LABEL,
  weightShare,
  weightTotal,
} from '@/lib/evals/format';
import type { CriterionType, ScorecardInput, Section } from '@/lib/evals/types';
import type { Agent } from '@/lib/types';

/**
 * The scorecard builder: name and pass mark, sections of questions, and the
 * agents whose calls it scores.
 *
 * **Weights are relative, and the panel says so live.** A score is earned
 * points over possible points, so weights need not add to 100; what a
 * reviewer needs to see is each question's share of the whole, updated as
 * they type, and the total beside the save button.
 *
 * **A saved question keeps its key** even when its wording changes. The key
 * is what an override names and what reports group by, so renaming a
 * question must not split its history in two. Only new questions get a key,
 * derived from their wording at save time.
 *
 * Validation waits for a save to be attempted, then names every problem
 * beside its own control: a form that turns red while somebody is halfway
 * through typing a question is scolding them for a state they are passing
 * through.
 */

interface DraftCriterion {
  uid: string;
  key: string;
  question: string;
  type: CriterionType;
  weight: number;
  fatal: boolean;
}

interface DraftSection {
  uid: string;
  name: string;
  criteria: DraftCriterion[];
}

export interface BuilderInitial {
  name: string;
  description: string | null;
  pass_score: number;
  sections: Section[];
  agent_ids: string[];
}

let uidCounter = 0;
const uid = () => `u${++uidCounter}`;

function toDraft(sections: Section[]): DraftSection[] {
  return sections.map((section) => ({
    uid: uid(),
    name: section.name,
    criteria: section.criteria.map((c) => ({ uid: uid(), ...c })),
  }));
}

function blankCriterion(): DraftCriterion {
  return { uid: uid(), key: '', question: '', type: 'yes_no', weight: 10, fatal: false };
}

function fromDraft(sections: DraftSection[]): Section[] {
  const taken = new Set(sections.flatMap((s) => s.criteria.map((c) => c.key).filter(Boolean)));
  return sections.map((section) => ({
    name: section.name,
    criteria: section.criteria.map((c) => {
      let key = c.key;
      if (!key) {
        key = deriveKey(c.question, taken);
        taken.add(key);
      }
      return { key, question: c.question, type: c.type, weight: c.weight, fatal: c.fatal };
    }),
  }));
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  tone,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  tone?: 'danger';
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--text-faint)] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        tone === 'danger'
          ? 'hover:bg-[var(--surface-hover)] hover:text-[var(--danger)]'
          : 'hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
      }`}
    >
      {children}
    </button>
  );
}

function FieldMessage({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-[12px] text-[var(--danger)]">{message}</p>;
}

export function ScorecardBuilder({
  initial,
  agents,
  agentsError,
  canEdit,
  saveLabel,
  onSave,
  footer,
}: {
  initial: BuilderInitial;
  agents: Agent[] | null;
  agentsError?: boolean;
  canEdit: boolean;
  saveLabel: string;
  /** Resolves on success; rejects with the sentence to show. */
  onSave: (input: ScorecardInput) => Promise<void>;
  /** Extra controls under the summary, e.g. delete. */
  footer?: React.ReactNode;
}) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description ?? '');
  const [passScore, setPassScore] = useState(String(initial.pass_score));
  const [sections, setSections] = useState<DraftSection[]>(() => toDraft(initial.sections));
  const [agentIds, setAgentIds] = useState<string[]>(initial.agent_ids);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const baseline = useRef(
    JSON.stringify({
      name: initial.name,
      description: initial.description ?? '',
      passScore: String(initial.pass_score),
      sections: initial.sections,
      agentIds: [...initial.agent_ids].sort(),
    }),
  );
  const snapshot = JSON.stringify({
    name,
    description,
    passScore,
    sections: sections.map((s) => ({
      name: s.name,
      criteria: s.criteria.map(({ key, question, type, weight, fatal }) => ({ key, question, type, weight, fatal })),
    })),
    agentIds: [...agentIds].sort(),
  });
  const dirty = canEdit && snapshot !== baseline.current;
  useUnsavedGuard(dirty && !saving);

  const plain: Section[] = sections.map((s) => ({ name: s.name, criteria: s.criteria }));
  const total = weightTotal(plain);
  const questionCount = sections.reduce((n, s) => n + s.criteria.length, 0);
  const mustPass = sections.reduce((n, s) => n + s.criteria.filter((c) => c.fatal && c.type === 'yes_no').length, 0);
  const pass = Number(passScore);

  const problems = useMemo(
    () => (attempted ? scorecardProblems({ name, pass_score: pass, sections: plain, agent_ids: agentIds }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attempted, name, pass, snapshot],
  );
  const problemAt = (path: string) => problems.find((p) => p.path === path)?.message;

  const usableAgents = (agents ?? []).filter((agent) => (agent.status ?? '').toLowerCase() !== 'removed');
  // An attached agent the list does not carry (retired, or not yet synced)
  // stays attached and listed, so saving the card as shown does not detach it.
  const strayAgents = agentIds.filter((id) => !usableAgents.some((a) => a.id === id));

  // A workspace with exactly one agent has only one answer to "whose calls",
  // so it is ticked for them. Once, when the agents arrive, and only on a card
  // attached to nothing; it is part of the starting point, not an edit, so it
  // moves the baseline too and an untouched form stays clean.
  const preselected = useRef(false);
  const onlyAgentId = agents !== null && usableAgents.length === 1 ? usableAgents[0].id : null;
  useEffect(() => {
    if (preselected.current || agents === null) return;
    preselected.current = true;
    if (!canEdit || onlyAgentId === null || initial.agent_ids.length > 0) return;
    setAgentIds((ids) => (ids.length === 0 ? [onlyAgentId] : ids));
    const start = JSON.parse(baseline.current) as { agentIds: string[] };
    baseline.current = JSON.stringify({ ...start, agentIds: [onlyAgentId] });
  }, [agents, onlyAgentId, canEdit, initial.agent_ids.length]);

  const editSection = (sectionUid: string, mutate: (section: DraftSection) => DraftSection) =>
    setSections((all) => all.map((s) => (s.uid === sectionUid ? mutate(s) : s)));

  const editCriterion = (sectionUid: string, criterionUid: string, patch: Partial<DraftCriterion>) =>
    editSection(sectionUid, (s) => ({
      ...s,
      criteria: s.criteria.map((c) => (c.uid === criterionUid ? { ...c, ...patch } : c)),
    }));

  const move = <T,>(list: T[], from: number, to: number): T[] => {
    if (to < 0 || to >= list.length) return list;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    setError(null);
    const found = scorecardProblems({ name, pass_score: pass, sections: plain, agent_ids: agentIds });
    if (found.length > 0) {
      setError(
        found.length === 1
          ? found[0].message
          : `${found.length} things need fixing before this can be saved. Each is marked below.`,
      );
      return;
    }
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim() || null,
        pass_score: pass,
        sections: cleanSections(fromDraft(sections)),
        agent_ids: agentIds,
      });
      baseline.current = snapshot;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The scorecard could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <Frozen frozen={saving}>
          <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-4">
            <section className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
                <div>
                  <label htmlFor="sc-name" className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                    Scorecard name
                  </label>
                  <Input
                    id="sc-name"
                    value={name}
                    maxLength={SCORECARD_NAME_MAX}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Sales call audit"
                    aria-invalid={Boolean(problemAt('name')) || undefined}
                  />
                  <FieldMessage message={problemAt('name')} />
                </div>
                <div>
                  <label htmlFor="sc-pass" className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                    Pass mark
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="sc-pass"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      value={passScore}
                      onChange={(event) => setPassScore(event.target.value)}
                      aria-describedby="sc-pass-hint"
                      aria-invalid={Boolean(problemAt('pass_score')) || undefined}
                      className="w-[84px] tabular-nums"
                    />
                    <span className="text-[12.5px] text-[var(--text-faint)]">/ 100</span>
                  </div>
                  <FieldMessage message={problemAt('pass_score')} />
                </div>
              </div>
              <p id="sc-pass-hint" className="mt-2 text-[12px] text-[var(--text-faint)]">
                A call passes when it scores at least the pass mark and no must-pass question is
                answered No.
              </p>
              <label htmlFor="sc-description" className="mt-4 mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                Description <span className="font-normal text-[var(--text-faint)]">(optional)</span>
              </label>
              <Textarea
                id="sc-description"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What this scorecard audits, and for which calls"
              />
            </section>

            {sections.map((section, s) => {
              const sectionWeight = section.criteria.reduce((n, c) => n + (Number.isFinite(c.weight) ? c.weight : 0), 0);
              return (
                <section
                  key={section.uid}
                  aria-label={section.name || `Section ${s + 1}`}
                  className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
                >
                  <header className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                    <span className="text-[11.5px] font-medium tabular-nums text-[var(--text-faint)]">{s + 1}</span>
                    <div className="min-w-[160px] flex-1">
                      <label htmlFor={`${section.uid}-name`} className="sr-only">
                        Section name
                      </label>
                      <Input
                        id={`${section.uid}-name`}
                        value={section.name}
                        maxLength={100}
                        onChange={(event) => editSection(section.uid, (x) => ({ ...x, name: event.target.value }))}
                        placeholder="Section name, e.g. Opening"
                        className="h-8 bg-[var(--bg)] font-medium"
                        aria-invalid={Boolean(problemAt(`s${s}.name`)) || undefined}
                      />
                      <FieldMessage message={problemAt(`s${s}.name`) ?? problemAt(`s${s}.criteria`)} />
                    </div>
                    <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                      {Math.round(weightShare(sectionWeight, total) * 100)}% of the score
                    </span>
                    {canEdit ? (
                      <span className="flex">
                        <IconButton label="Move section up" onClick={() => setSections((all) => move(all, s, s - 1))} disabled={s === 0}>
                          <ArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          label="Move section down"
                          onClick={() => setSections((all) => move(all, s, s + 1))}
                          disabled={s === sections.length - 1}
                        >
                          <ArrowDown size={14} />
                        </IconButton>
                        <IconButton
                          label={`Remove section ${section.name || s + 1}`}
                          tone="danger"
                          onClick={() => setSections((all) => all.filter((x) => x.uid !== section.uid))}
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </span>
                    ) : null}
                  </header>

                  <ol className="divide-y divide-[var(--border)]">
                    {section.criteria.map((criterion, c) => {
                      const base = `s${s}.c${c}`;
                      const share = weightShare(criterion.weight, total);
                      return (
                        <li key={criterion.uid} className="px-3 py-3">
                          <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <label htmlFor={`${criterion.uid}-q`} className="sr-only">
                                Question {c + 1}
                              </label>
                              <Textarea
                                id={`${criterion.uid}-q`}
                                rows={1}
                                maxLength={300}
                                value={criterion.question}
                                onChange={(event) =>
                                  editCriterion(section.uid, criterion.uid, { question: event.target.value })
                                }
                                placeholder="Did the agent…?"
                                className="min-h-9 resize-y"
                                aria-invalid={Boolean(problemAt(`${base}.question`)) || undefined}
                              />
                              <FieldMessage message={problemAt(`${base}.question`)} />
                            </div>
                            {canEdit ? (
                              <IconButton
                                label={`Remove question ${c + 1}`}
                                tone="danger"
                                onClick={() =>
                                  editSection(section.uid, (x) => ({
                                    ...x,
                                    criteria: x.criteria.filter((y) => y.uid !== criterion.uid),
                                  }))
                                }
                              >
                                <Trash2 size={14} />
                              </IconButton>
                            ) : null}
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                              Answer
                              <Select
                                value={criterion.type}
                                onChange={(event) =>
                                  editCriterion(section.uid, criterion.uid, {
                                    type: event.target.value as CriterionType,
                                    fatal: event.target.value === 'yes_no' ? criterion.fatal : false,
                                  })
                                }
                                className="h-8 w-[130px]"
                              >
                                <option value="yes_no">{TYPE_LABEL.yes_no}</option>
                                <option value="scale_0_10">{TYPE_LABEL.scale_0_10}</option>
                              </Select>
                            </label>
                            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                              Weight
                              <Input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={100}
                                value={Number.isFinite(criterion.weight) ? criterion.weight : ''}
                                onChange={(event) =>
                                  editCriterion(section.uid, criterion.uid, {
                                    weight: event.target.value === '' ? NaN : Math.round(Number(event.target.value)),
                                  })
                                }
                                className="h-8 w-[72px] tabular-nums"
                                aria-invalid={Boolean(problemAt(`${base}.weight`)) || undefined}
                              />
                              <span className="w-10 text-[11.5px] tabular-nums text-[var(--text-faint)]">
                                {Math.round(share * 100)}%
                              </span>
                            </label>
                            <span
                              className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]"
                              title={criterion.type === 'yes_no' ? undefined : 'Only Yes / No questions can be must-pass'}
                            >
                              <Switch
                                label="Must-pass"
                                checked={criterion.fatal && criterion.type === 'yes_no'}
                                disabled={!canEdit || criterion.type !== 'yes_no'}
                                onChange={(next) => editCriterion(section.uid, criterion.uid, { fatal: next })}
                              />
                              Must-pass
                            </span>
                          </div>
                          <FieldMessage message={problemAt(`${base}.weight`)} />
                        </li>
                      );
                    })}
                  </ol>

                  {canEdit ? (
                    <div className="border-t border-[var(--border)] px-3 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          editSection(section.uid, (x) => ({ ...x, criteria: [...x.criteria, blankCriterion()] }))
                        }
                        className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-2 py-1 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)]"
                      >
                        <Plus size={14} aria-hidden />
                        Add question
                      </button>
                    </div>
                  ) : null}
                </section>
              );
            })}

            {problemAt('sections') ? <FieldMessage message={problemAt('sections')} /> : null}

            {canEdit ? (
              <button
                type="button"
                onClick={() =>
                  setSections((all) => [...all, { uid: uid(), name: '', criteria: [blankCriterion()] }])
                }
                className="flex items-center justify-center gap-1.5 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-4 py-3 text-[13px] font-medium text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Plus size={15} aria-hidden />
                Add section
              </button>
            ) : null}
          </fieldset>
        </Frozen>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-4">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">Summary</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <dt className="text-[11.5px] text-[var(--text-muted)]">Total weight</dt>
                <dd className="text-[20px] font-semibold tabular-nums" aria-live="polite">
                  {total}
                </dd>
              </div>
              <div>
                <dt className="text-[11.5px] text-[var(--text-muted)]">Questions</dt>
                <dd className="text-[20px] font-semibold tabular-nums">{questionCount}</dd>
              </div>
              <div>
                <dt className="text-[11.5px] text-[var(--text-muted)]">Must-pass</dt>
                <dd className="text-[20px] font-semibold tabular-nums">{mustPass}</dd>
              </div>
              <div>
                <dt className="text-[11.5px] text-[var(--text-muted)]">Pass mark</dt>
                <dd className="text-[20px] font-semibold tabular-nums">{Number.isFinite(pass) ? pass : '—'}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[12px] text-[var(--text-faint)]">
              Weights are relative. Each question counts for its share of the total{total !== 100 && total > 0 ? ', so they need not add up to 100' : ''}.
            </p>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
            <h2 className="text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
              Score calls from
            </h2>
            {agentsError ? (
              <p className="mt-2 text-[12.5px] text-[var(--danger)]">The agents could not be loaded.</p>
            ) : agents === null ? (
              <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">Loading agents…</p>
            ) : usableAgents.length === 0 && strayAgents.length === 0 ? (
              <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">This workspace has no agents yet. Create one before setting up a scorecard.</p>
            ) : (
              <ul className="mt-2 max-h-[240px] space-y-1 overflow-y-auto">
                {usableAgents.map((agent) => (
                  <li key={agent.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-[var(--radius)] px-1.5 py-1.5 text-[13px] hover:bg-[var(--surface)]">
                      <Checkbox
                        checked={agentIds.includes(agent.id)}
                        disabled={!canEdit || saving}
                        onChange={(event) =>
                          setAgentIds((ids) =>
                            event.target.checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id),
                          )
                        }
                      />
                      <span className="truncate">{agent.name}</span>
                    </label>
                  </li>
                ))}
                {strayAgents.map((id) => (
                  <li key={id} className="px-1.5 py-1.5 text-[12.5px] text-[var(--text-muted)]">
                    An agent no longer in this workspace (kept attached)
                  </li>
                ))}
              </ul>
            )}
            {problemAt('agents') ? (
              <p id="sc-agents-error" className="mt-2 text-[12px] text-[var(--danger)]">
                {problemAt('agents')}
              </p>
            ) : (
              <p className="mt-2 text-[12px] text-[var(--text-faint)]">
                {agentIds.length === 0
                  ? 'Choose at least one agent. A scorecard scores the calls of the agents it is attached to.'
                  : `Calls by ${agentIds.length === 1 ? 'this agent' : `these ${agentIds.length} agents`} are scored once they end.`}
              </p>
            )}
          </section>

          {canEdit ? (
            <div>
              <FormError>{error}</FormError>
              <Button type="submit" variant="primary" loading={saving} className="mt-3 w-full">
                {saveLabel}
              </Button>
              {footer}
            </div>
          ) : (
            <p className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-3 text-[12.5px] text-[var(--text-muted)]">
              Only workspace admins can change scorecards.
            </p>
          )}
        </aside>
      </div>
    </form>
  );
}
