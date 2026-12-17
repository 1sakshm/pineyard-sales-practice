/**
 * What a listing says when it has nothing to show.
 *
 * Two states, never one. "Nothing exists yet" and "nothing matches what you
 * asked for" are different facts about the platform, and only one of them is
 * fixed by clearing a filter — a table that answers both with "No rows" makes
 * a stale search look like an empty database.
 *
 * Never a blank frame either: an empty table and a failed request look
 * identical, and one of them needs acting on.
 */
export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-[13.5px] font-medium text-[var(--text)]">{title}</p>
      {hint ? (
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{hint}</p>
      ) : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** The same thing inside a table body, so the header row stays put and the
 *  columns do not jump when rows arrive. */
export function EmptyTableRow({
  colSpan,
  title,
  hint,
  action,
}: {
  colSpan: number;
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="border-b border-[var(--border)] p-0">
        <EmptyState title={title} hint={hint} action={action} />
      </td>
    </tr>
  );
}
