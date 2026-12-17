'use client';

import { Button } from '@/components/ui/primitives';
import { reasonSentence } from '@/lib/lead-intake/reasons';
import type { LeadPreview } from '@/lib/types';

/**
 * What the mapping makes of the sample, before anything is saved: the leads it
 * would add and, for each one it would not, why — in a sentence, never a code.
 *
 * Presentational. The mapper owns the request, because it is the one that
 * knows which sample is in hand and whether the workspace has moved since.
 */

export const PREVIEW_ROWS = 5;

export function MappingPreview({
  result,
  busy,
  error,
  canRun,
  onRun,
}: {
  result: LeadPreview | null;
  busy: boolean;
  error: string | null;
  /** False while the mapping has no phone field: there is nothing to preview. */
  canRun: boolean;
  onRun: () => void;
}) {
  const rows = result?.rows ?? [];
  const invalid = result?.invalid ?? [];
  const more = rows.length - PREVIEW_ROWS;

  return (
    <section aria-label="Preview">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-[13px] font-medium">Preview</h4>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
            What this mapping makes of the sample. Nothing is added to the campaign.
          </p>
        </div>
        <Button onClick={onRun} loading={busy} disabled={!canRun}>
          Preview
        </Button>
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      {result && !error ? (
        <div className="mt-2 space-y-2">
          {rows.length > 0 ? (
            <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)]">
              <table className="w-full min-w-[560px] text-left">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[11.5px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
                    <th className="px-3 py-2 font-medium">Phone</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Tags</th>
                    <th className="px-3 py-2 font-medium">Variables</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PREVIEW_ROWS).map((row, i) => {
                    const variables = Object.entries(row.variables ?? {});
                    return (
                      <tr key={i} className="border-b border-[var(--border)] align-top text-[13px] last:border-b-0">
                        <td className="px-3 py-2 font-mono text-[12.5px] whitespace-nowrap">{row.phone}</td>
                        <td className="px-3 py-2">{row.name ?? <Absent />}</td>
                        <td className="px-3 py-2">{row.email ?? <Absent />}</td>
                        <td className="px-3 py-2">{row.tags?.length ? row.tags.join(', ') : <Absent />}</td>
                        <td className="px-3 py-2">
                          {variables.length ? (
                            <ul>
                              {variables.map(([name, value]) => (
                                <li key={name} className="text-[12.5px]">
                                  <code className="font-mono">{name}</code>: {value}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <Absent />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--text-muted)]">This sample would add no leads.</p>
          )}
          {more > 0 ? (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              And {more} more {more === 1 ? 'lead' : 'leads'}.
            </p>
          ) : null}

          {invalid.length > 0 ? (
            <ul className="space-y-0.5 text-[13px]">
              {invalid.map((entry, i) => (
                <li key={i}>
                  <span className="text-[var(--text-muted)]">Lead {entry.index + 1}:</span>{' '}
                  {reasonSentence(entry.reason)}
                  {entry.reason === 'SKIPPED_BY_RULE' && typeof entry.rule === 'number'
                    ? ` (rule ${entry.rule + 1})`
                    : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Absent() {
  return <span className="text-[var(--text-faint)]">—</span>;
}
