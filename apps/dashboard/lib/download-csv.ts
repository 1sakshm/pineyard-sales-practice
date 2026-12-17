import { API_BASE } from '@/lib/api';

/**
 * Fetching an authenticated CSV route and saving it as a file.
 *
 * **Not a plain `<a href>`,** which is what every caller of this wants to be.
 * These routes are authenticated by the Clerk session token, and an anchor
 * cannot carry an `Authorization` header — so the file is fetched, turned into
 * a blob URL, and clicked. The same trade the recording player makes, and
 * bounded here in a way it is not there: a CSV is not an hour of audio.
 *
 * The cost is that the whole file lands in memory before it is saved, and that
 * the browser's own download progress is unavailable — which is why every
 * caller shows a pending state, the only signal a reader gets that anything is
 * happening.
 *
 * Extracted from the analytics export button rather than copied beside it: the
 * two timing rules below were each a bug, and a second copy of this would
 * eventually have only one of them.
 */
/**
 * How long a download may take before it is reported as failed.
 *
 * Longer than `useApi`'s twenty seconds by design — an export walks a whole
 * campaign — but bounded for the same reason that one is: a stalled connection
 * would otherwise leave every export control on the page disabled until a
 * reload, with nothing telling the reader why.
 */
export const DOWNLOAD_TIMEOUT_MS = 120_000;

export async function downloadCsv({
  path,
  token,
  filename,
}: {
  /** Path under the API base, query string included. */
  path: string;
  token: string | null;
  /**
   * Named by the caller rather than read from `Content-Disposition`.
   *
   * Parsing that header correctly is more work than naming the file we asked
   * for, and a mis-parse saves somebody a file called `attachment`.
   */
  filename: string;
}): Promise<void> {
  let res: Response;

  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (err) {
    // A timeout is a different fact from an unreachable backend, and the
    // message says which, as `useApi` does for the same two cases.
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error('The export took too long. Try again.');
    }

    throw err;
  }

  if (!res.ok) {
    // These routes do every check they can before writing a byte, so a
    // failure here is still a JSON envelope rather than half a CSV.
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;

    throw new Error(body?.error?.message ?? `The export failed (HTTP ${res.status}).`);
  }

  saveBlob(await res.blob(), filename);
}

/**
 * A blob, saved to the reader's disk under a name we choose.
 *
 * The revoke timing is the reason this is a function rather than six lines at
 * each call site: the object URL is released on a turn of the event loop, not
 * synchronously after the click. Several browsers begin reading the object only
 * once the click has settled, and revoking in the same tick aborts the download
 * at exactly the sizes this exists for. That was a bug once; a second copy of
 * these lines would eventually carry only one of the two rules.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** A string, saved as a file. No fetch and no token — for content this app
 *  built itself rather than asked the backend for. */
export function saveTextFile(text: string, filename: string, type = 'text/csv;charset=utf-8'): void {
  saveBlob(new Blob([text], { type }), filename);
}

/**
 * A name safe to write to disk, built from the customer's own text.
 *
 * Shared by every control on the surface that names a file after a campaign,
 * so two downloads of one campaign cannot disagree about what it is called.
 * The backend reduces its own filenames the same way for the same reason, and
 * the two need not agree because neither reads the other's.
 */
export function filenameSafe(name: string): string {
  const reduced = name.replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

  return reduced === '' ? 'campaign' : reduced;
}

/** `YYYYMMDD_HHMMSS`, so two exports of one campaign do not overwrite each
 *  other in the reader's downloads folder. */
export function downloadStamp(at: Date = new Date()): string {
  return at.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
}
