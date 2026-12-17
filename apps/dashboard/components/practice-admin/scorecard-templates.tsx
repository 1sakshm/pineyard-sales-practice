'use client';

import { useId, useState } from 'react';
import { BookOpen, LayoutTemplate } from 'lucide-react';
import { useLoad } from '@/components/evals/use-load';
import { SkeletonRows } from '@/components/evals/states';
import { Button, Checkbox, Select } from '@/components/ui/primitives';
import { routeNotServed } from '@/lib/errors';
import { usePracticeApi } from '@/lib/practice/api';
import type { Criterion, LibraryPersona, ScorecardTemplate } from '@/lib/practice/types';
import { practiceMessage } from './states';

/**
 * Scorecard builder shortcuts (bigger bet "Scorecard builder", PRD A12):
 * start from one of Pineyard's templates — cold call, discovery, objection,
 * closing — or lift individual points from a library persona. Either way the
 * points are ADDED to the scorecard on screen (skipping questions already on
 * it), never sent on their own: the lead still reviews and saves.
 *
 * Both lists load only when the panel is opened; most edits never need them.
 */
export function ScorecardShortcuts({
  onAdd,
  disabled = false,
}: {
  /** Adds the points; returns how many were added and skipped, for the status line. */
  onAdd: (criteria: Criterion[]) => { added: number; skipped: number };
  disabled?: boolean;
}) {
  const [mode, setMode] = useState<'template' | 'library' | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const add = (criteria: Criterion[], from: string) => {
    const { added, skipped } = onAdd(criteria);
    const parts = [`Added ${added} point${added === 1 ? '' : 's'} from ${from}.`];
    if (skipped > 0) parts.push(`${skipped} skipped (already on the scorecard, or the scorecard is full).`);
    setStatus(parts.join(' '));
  };

  return (
    <div className="rounded-[var(--radius)] border border-dashed border-[var(--border-control)] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
        <span>Start faster:</span>
        <Button
          type="button"
          variant={mode === 'template' ? 'primary' : 'secondary'}
          disabled={disabled}
          aria-expanded={mode === 'template'}
          onClick={() => setMode(mode === 'template' ? null : 'template')}
        >
          <LayoutTemplate size={14} aria-hidden />
          Use a template
        </Button>
        <Button
          type="button"
          variant={mode === 'library' ? 'primary' : 'secondary'}
          disabled={disabled}
          aria-expanded={mode === 'library'}
          onClick={() => setMode(mode === 'library' ? null : 'library')}
        >
          <BookOpen size={14} aria-hidden />
          Import from the library
        </Button>
      </div>
      {mode === 'template' ? <TemplatePicker onPick={(t) => add(t.criteria, `“${t.name}”`)} /> : null}
      {mode === 'library' ? <LibraryCriteriaPicker onPick={(c, name) => add(c, name)} /> : null}
      {status ? (
        <p role="status" className="mt-2 text-[12.5px] text-[var(--text-muted)]">
          {status}
        </p>
      ) : null}
    </div>
  );
}

function TemplatePicker({ onPick }: { onPick: (template: ScorecardTemplate) => void }) {
  const api = usePracticeApi();
  const templates = useLoad<ScorecardTemplate[]>(
    api.workspaceId ? `practice-scorecard-templates|${api.workspaceId}` : null,
    () => api.scorecardTemplates(),
  );

  if (templates.error) {
    return (
      <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
        {routeNotServed(templates.error)
          ? 'Templates need a newer server. Write the points by hand for now.'
          : practiceMessage(templates.error, 'The templates could not be loaded.')}{' '}
        {!routeNotServed(templates.error) ? (
          <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={templates.reload}>
            Try again
          </button>
        ) : null}
      </p>
    );
  }
  if (templates.loading || !templates.data) return <SkeletonRows rows={2} label="Loading templates" />;
  if (templates.data.length === 0) {
    return <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">No templates are available yet.</p>;
  }
  return (
    <ul className="mt-2 grid gap-2 sm:grid-cols-2">
      {templates.data.map((t) => (
        <li key={t.key} className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-[var(--border)] p-3">
          <p className="text-[13px] font-medium">{t.name}</p>
          <p className="text-[12px] text-[var(--text-muted)]">{t.description}</p>
          <ul className="list-disc pl-4 text-[12px] text-[var(--text-muted)]">
            {t.criteria.slice(0, 4).map((c, i) => (
              <li key={c.key ?? i}>{c.question}</li>
            ))}
            {t.criteria.length > 4 ? <li>and {t.criteria.length - 4} more</li> : null}
          </ul>
          <div>
            <Button type="button" onClick={() => onPick(t)}>
              Add {t.criteria.length} point{t.criteria.length === 1 ? '' : 's'}
              <span className="sr-only"> from {t.name}</span>
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function LibraryCriteriaPicker({ onPick }: { onPick: (criteria: Criterion[], from: string) => void }) {
  const api = usePracticeApi();
  const base = useId();
  const library = useLoad<LibraryPersona[]>(api.workspaceId ? `practice-library|${api.workspaceId}` : null, () =>
    api.personaLibrary(),
  );
  const [key, setKey] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  if (library.error) {
    return (
      <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
        {practiceMessage(library.error, 'The library could not be loaded.')}{' '}
        <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={library.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (library.loading || !library.data) return <SkeletonRows rows={2} label="Loading the library" />;

  const entry = library.data.find((e) => e.key === key) ?? null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      <label className="flex max-w-[360px] flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
        Library persona
        <Select
          value={key}
          onChange={(event) => {
            setKey(event.target.value);
            const next = library.data?.find((e) => e.key === event.target.value);
            setPicked(new Set(next?.criteria.map((c) => c.key) ?? []));
          }}
        >
          <option value="">Pick one…</option>
          {library.data.map((e) => (
            <option key={e.key} value={e.key}>
              {e.name} · {e.criteria.length} points
            </option>
          ))}
        </Select>
      </label>
      {entry ? (
        <fieldset>
          <legend className="sr-only">Points to import from {entry.name}</legend>
          <ul className="flex flex-col gap-1">
            {entry.criteria.map((c) => (
              <li key={c.key}>
                <label className="flex items-start gap-2 text-[13px]">
                  <Checkbox
                    id={`${base}-${c.key}`}
                    checked={picked.has(c.key)}
                    onChange={(event) =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (event.target.checked) next.add(c.key);
                        else next.delete(c.key);
                        return next;
                      })
                    }
                    className="mt-0.5"
                  />
                  <span>
                    {c.question}{' '}
                    <span className="text-[12px] text-[var(--text-muted)]">
                      · {c.type === 'yes_no' ? 'Yes / No' : '0–10'} · weight {c.weight}
                      {c.fatal ? ' · must-pass' : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            className="mt-2"
            disabled={picked.size === 0}
            onClick={() => onPick(entry.criteria.filter((c) => picked.has(c.key)), entry.name)}
          >
            Add {picked.size} point{picked.size === 1 ? '' : 's'}
          </Button>
        </fieldset>
      ) : null}
    </div>
  );
}
