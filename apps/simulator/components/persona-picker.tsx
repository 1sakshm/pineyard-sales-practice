'use client';

import { CalendarClock, Search } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { DifficultyBadge } from './ui';
import { DIFFICULTY_LABEL, DIFFICULTY_ORDER, dueLabel } from '@/lib/format';
import { NO_PERSONAS } from '@/lib/messages';
import type { Persona, RepAssignment } from '@/lib/types';

/** Search appears only once the list is long enough to need it. */
export const SEARCH_THRESHOLD = 8;

/** Filters by what the agent sees — the label and the brief's situation line. Never by id. */
export function filterPersonas(personas: Persona[], query: string): Persona[] {
  const q = query.trim().toLowerCase();
  if (!q) return personas;
  return personas.filter(
    (p) => p.label.toLowerCase().includes(q) || (p.brief?.scenario ?? '').toLowerCase().includes(q),
  );
}

function practisedLabel(count: number): string {
  return count > 0 ? `Practised ${count}×` : 'Not practised yet';
}

/** "Assigned to you": what the manager asked for, first. Progress is a call count only. */
function AssignedList({
  assignments,
  personas,
  selectedId,
  onSelect,
  disabled,
}: {
  assignments: RepAssignment[];
  personas: Persona[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mb-5">
      <h3 id={headingId} className="text-[13px] font-semibold text-[var(--text-muted)]">
        Assigned to you
      </h3>
      <ul className="mt-2 grid gap-2">
        {assignments.map((a) => {
          const available = personas.some((p) => p.id === a.personaId);
          const due = dueLabel(a.dueAt, a.overdue);
          const selected = a.personaId === selectedId;
          return (
            <li
              key={a.id}
              className={`rounded-[var(--radius)] border px-3 py-2.5 ${
                a.overdue ? 'border-[var(--warning)]' : 'border-[var(--border)]'
              } ${selected ? 'bg-[var(--surface-hover)]' : 'bg-[var(--bg)]'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14px] font-medium">
                    {a.personaName}
                    {due ? (
                      <span
                        className={`ml-2 inline-flex items-center gap-1 text-[12.5px] font-normal ${
                          a.overdue ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <CalendarClock aria-hidden className="h-3.5 w-3.5" />
                        {due}
                      </span>
                    ) : null}
                  </p>
                  {a.targetCalls ? (
                    <p className="text-[12.5px] text-[var(--text-muted)]">
                      {Math.min(a.callsDone, a.targetCalls)} of {a.targetCalls} {a.targetCalls === 1 ? 'call' : 'calls'} done
                    </p>
                  ) : a.callsDone > 0 ? (
                    <p className="text-[12.5px] text-[var(--text-muted)]">
                      {a.callsDone} {a.callsDone === 1 ? 'call' : 'calls'} so far
                    </p>
                  ) : null}
                  {a.note ? <p className="mt-1 text-[13px] text-[var(--text)]">{a.note}</p> : null}
                </div>
                {available ? (
                  <button
                    type="button"
                    onClick={() => onSelect(a.personaId)}
                    disabled={disabled || selected}
                    className="inline-flex h-11 items-center rounded-[var(--radius)] border border-[var(--border-control)] px-3 text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-default disabled:opacity-60 sm:h-8"
                  >
                    {selected ? 'Selected' : 'Choose'}
                  </button>
                ) : (
                  <span className="text-[12.5px] text-[var(--text-faint)]">Not available right now</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * "Choose a customer to practise with": radio rows grouped by difficulty, each
 * with the brief's situation line and how often the agent practised it.
 * Never an id, never anything about how earlier calls went.
 */
export function PersonaPicker({
  personas,
  assignments = [],
  suggestedPersonaId = null,
  selectedId,
  onSelect,
  disabled,
}: {
  personas: Persona[];
  assignments?: RepAssignment[];
  suggestedPersonaId?: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');
  const searchable = personas.length > SEARCH_THRESHOLD;
  const shown = useMemo(() => (searchable ? filterPersonas(personas, query) : personas), [personas, query, searchable]);
  const groups = useMemo(
    () =>
      DIFFICULTY_ORDER.map((difficulty) => ({
        difficulty,
        personas: shown.filter((p) => p.difficulty === difficulty),
      })).filter((g) => g.personas.length > 0),
    [shown],
  );
  const headingId = useId();
  const searchId = useId();

  return (
    <section aria-labelledby={headingId}>
      {assignments.length > 0 ? (
        <AssignedList
          assignments={assignments}
          personas={personas}
          selectedId={selectedId}
          onSelect={onSelect}
          disabled={disabled}
        />
      ) : null}

      <h2 id={headingId} className="text-[14px] font-semibold">
        Choose a customer to practise with
      </h2>

      {personas.length === 0 ? (
        <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center text-[13.5px] text-[var(--text-muted)]">
          {NO_PERSONAS}
        </p>
      ) : (
        <>
          {searchable ? (
            <div className="relative mt-3">
              <label htmlFor={searchId} className="sr-only">
                Search customers
              </label>
              <Search
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-faint)]"
              />
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                className="h-11 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] pl-9 pr-3 text-[13.5px] outline-none focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:h-9"
              />
            </div>
          ) : null}

          {shown.length === 0 ? (
            <p className="mt-3 text-[13.5px] text-[var(--text-muted)]">No customers match that search.</p>
          ) : (
            <div role="radiogroup" aria-labelledby={headingId} className="mt-3 grid gap-4">
              {groups.map((group) => (
                <div key={group.difficulty}>
                  <p className="mb-1.5 text-[12px] uppercase tracking-[0.08em] text-[var(--text-faint)]">
                    {DIFFICULTY_LABEL[group.difficulty]}
                  </p>
                  <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
                    {group.personas.map((persona) => {
                      const checked = persona.id === selectedId;
                      const metaId = `${headingId}-${persona.id}-meta`;
                      return (
                        <li key={persona.id}>
                          <label
                            className={`flex min-h-11 cursor-pointer items-start gap-3 px-4 py-3 text-[14px] has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--accent)] ${
                              checked ? 'bg-[var(--surface-hover)]' : 'hover:bg-[var(--surface)]'
                            } ${disabled ? 'cursor-not-allowed opacity-70' : ''}`}
                          >
                            <input
                              type="radio"
                              name="persona"
                              value={persona.id}
                              checked={checked}
                              disabled={disabled}
                              onChange={() => onSelect(persona.id)}
                              aria-label={persona.label}
                              aria-describedby={metaId}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)] outline-none"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className={checked ? 'font-semibold' : 'font-medium'}>{persona.name}</span>
                                <DifficultyBadge difficulty={persona.difficulty} />
                                {persona.id === suggestedPersonaId ? (
                                  <span className="inline-flex h-5 items-center rounded-full bg-[var(--accent)] px-2 text-[11.5px] font-medium text-[var(--accent-fg)]">
                                    Suggested next
                                  </span>
                                ) : null}
                              </span>
                              <span id={metaId} className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">
                                {persona.brief?.scenario ? <span className="line-clamp-2">{persona.brief.scenario}</span> : null}
                                <span className="text-[var(--text-faint)]">{practisedLabel(persona.practisedCount)}</span>
                              </span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
