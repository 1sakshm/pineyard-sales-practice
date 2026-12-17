'use client';

import { useState } from 'react';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Button, FieldError } from '@/components/ui/primitives';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { date } from '@/lib/format';
import { auditActionLabel, auditActorType, auditDetails } from '@/lib/practice';
import type { PracticeAuditPage, PracticeAuditRow } from '@/lib/types';
import { readPracticeAudit } from './practice-actions';

/**
 * Every Sales Practice write in this workspace — staff, super admins, leads
 * and the system — newest first. The first page is read with the page; older
 * rows load on request, and the table says whether there are more rather than
 * ending where the page happened to.
 */
export function PracticeAuditLog({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: PracticeAuditPage;
}) {
  const [rows, setRows] = useState<PracticeAuditRow[]>(initial.items);
  const [cursor, setCursor] = useState(initial.next_cursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const result = await readPracticeAudit(workspaceId, cursor);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setRows((current) => [...current, ...result.page.items]);
      setCursor(result.page.next_cursor);
    } catch {
      setError('The older entries could not be read.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <TableFrame>
        <thead>
          <tr>
            <Th>When (UTC)</Th>
            <Th>Who</Th>
            <Th>What</Th>
            <Th>Details</Th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <EmptyTableRow
              colSpan={4}
              title="Nothing recorded yet"
              hint="Status and limit changes, lead and agent changes, persona edits and score overrides all land here."
            />
          ) : (
            rows.map((row) => {
              const details = auditDetails(row.details);
              return (
                <Tr key={row.id}>
                  <Td className="whitespace-nowrap">{date(row.created_at)}</Td>
                  <Td>
                    <span className="block">{row.actor_label}</span>
                    <span className="block text-[12px] text-[var(--text-faint)]">
                      {auditActorType(row.actor_type)}
                    </span>
                  </Td>
                  <Td>
                    <span className="block font-medium">{auditActionLabel(row.action)}</span>
                    {row.target_type ? (
                      <span className="block text-[12px] text-[var(--text-faint)]">
                        {row.target_type.toLowerCase()}
                        {row.target_id ? (
                          <>
                            {' '}
                            <code className="text-[11.5px]">{row.target_id}</code>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    {details.length === 0 ? (
                      <span className="text-[var(--text-faint)]">None</span>
                    ) : (
                      <ul className="max-w-[48ch] space-y-0.5 text-[12px] break-words text-[var(--text-muted)]">
                        {details.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    )}
                  </Td>
                </Tr>
              );
            })
          )}
        </tbody>
      </TableFrame>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
        <span>
          {rows.length} {rows.length === 1 ? 'entry' : 'entries'} shown
          {cursor ? '; older ones exist' : rows.length > 0 ? ' — that is all of them' : ''}.
        </span>
        {cursor ? (
          <Button type="button" size="sm" loading={busy} disabled={busy} onClick={() => void more()}>
            Load older entries
          </Button>
        ) : null}
      </div>
      <FieldError>{error}</FieldError>
    </div>
  );
}
