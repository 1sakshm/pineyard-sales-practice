/**
 * A page whose endpoint this API does not serve.
 *
 * Said in words, naming the route it wants. An empty table in its place would
 * read as "the platform owns none of these", which is a different and much more
 * alarming claim than "this console is ahead of this backend" — and the two are
 * acted on very differently.
 *
 * Only `RouteNotServedError` reaches here. A 404 carrying the API's own
 * envelope means something else, and every other failure belongs on the error
 * boundary rather than under a reassuring heading.
 */
export function PendingRoute({
  endpoint,
  wouldShow,
  reason,
}: {
  /** The route, written as the reader would type it into a client. */
  endpoint: string;
  /** What an empty table here would have wrongly claimed. */
  wouldShow: string;
  reason?: string | null;
}) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
      <p className="text-[13.5px] font-medium">Pending backend</p>
      <p className="mt-1 max-w-[76ch] text-[13px] [overflow-wrap:anywhere] text-[var(--text-muted)]">
        This page reads <code>{endpoint}</code>, which the API this console is pointed at does
        not serve yet. {wouldShow}
      </p>
      {reason ? <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">{reason}</p> : null}
    </div>
  );
}
