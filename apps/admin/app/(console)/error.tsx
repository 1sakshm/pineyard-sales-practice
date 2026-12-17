'use client';

/**
 * The console's failure surface.
 *
 * It renders the error rather than an empty page. A blank table and a failed
 * request look identical to a reader, and only one of them means the platform
 * needs looking at.
 *
 * But Next replaces a server-side error's message with a generic sentence in a
 * production build, keeping only the digest — so rendering `error.message` and
 * calling it "the error" showed staff a placeholder and told them nothing. The
 * digest is what identifies the failure in the server log, so it is given the
 * weight it actually carries, and the message is shown only when it is the
 * real one.
 */

/** Next's stand-in for a redacted server error. Matched loosely: the exact
 *  wording is Next's to change, and a false positive here costs a sentence. */
function isRedacted(message: string): boolean {
  return (
    message === '' ||
    /^An error occurred in the Server Components render/.test(message) ||
    /server-side exception/i.test(message)
  );
}

export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const redacted = isRedacted(error.message);

  return (
    <div className="mx-auto mt-16 max-w-[440px] text-center">
      <p className="text-[13.5px] font-medium">Something went wrong</p>

      {redacted ? (
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          The server did not say what, which is what a production build does with
          an error’s message. The digest below identifies it in the API’s log.
        </p>
      ) : (
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">{error.message}</p>
      )}

      {error.digest ? (
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">
          Digest <code className="font-mono">{error.digest}</code>
        </p>
      ) : redacted ? (
        // No message and no digest is worth saying, rather than leaving the
        // page looking like it simply had nothing to add.
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">
          No digest was attached to this failure.
        </p>
      ) : null}

      <button
        type="button"
        onClick={reset}
        className="mt-4 rounded-[var(--radius)] border border-[var(--border-control)] px-3 py-1.5 text-[13px] hover:bg-[var(--surface-hover)]"
      >
        Try again
      </button>
    </div>
  );
}
