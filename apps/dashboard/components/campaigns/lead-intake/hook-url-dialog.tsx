'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { PendingNotice } from '@/components/agents/tab-state';
import { CopyButton } from '@/components/calls/copy-button';
import { curlCommand, exampleBody } from '@/lib/lead-intake/example';
import type { LeadHookCreated, LeadMapping } from '@/lib/types';

/**
 * Creates (or regenerates) a campaign's secret intake URL and shows it — the
 * one time it is ever shown.
 *
 * The URL lives in this component's state and nowhere else: not in the
 * section's intake, not in storage, not in the address bar, not in a log line.
 * The section is told the last four only, and closing the dialog unmounts the
 * one place the URL was held. The URL is the credential — anyone holding it
 * can add leads — so this is the same rule the API key dialog keeps.
 *
 * The request starts when the dialog mounts: the reader already chose to make
 * one, by pressing Create URL or confirming Regenerate. Three phases, three
 * dismissal rules. While the request is out, nothing closes it — a stray key
 * must not leave the reader unsure whether a URL was made. A refusal can be
 * closed any way at all, since nothing was made. Once the URL is on screen
 * only **Done** closes it: Escape or a stray click on the backdrop would throw
 * away a secret the reader may not have copied, and nothing can show it again.
 */
export function HookUrlDialog({
  regenerate,
  mapping,
  onCreate,
  onCreated,
  onClose,
}: {
  /** Whether this replaces an existing URL, which only changes the words. */
  regenerate: boolean;
  /** The saved mapping, which shapes the test command's body; null for the standard format. */
  mapping: LeadMapping | null;
  /** Throws with the sentence to render. */
  onCreate: () => Promise<LeadHookCreated>;
  /** The new URL's last four, without the URL. */
  onCreated: (lastFour: string) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  // Read at resolution rather than captured, so that development's double
  // effect run — mount, unmount, mount, with state and refs kept — sends one
  // request and still lands its answer.
  const started = useRef(false);
  const mounted = useRef(false);
  const create = useRef(onCreate);
  const created = useRef(onCreated);
  created.current = onCreated;

  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      void (async () => {
        try {
          const result = await create.current();
          if (!mounted.current) return;
          setUrl(result.url);
          created.current(result.lastFour);
        } catch (err) {
          if (!mounted.current) return;
          setError(err instanceof Error ? err.message : 'That did not work.');
        } finally {
          if (mounted.current) setBusy(false);
        }
      })();
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  // Built from the URL, so it lives and dies with it: closing the dialog drops both.
  const command = url === null ? null : curlCommand(url, exampleBody(mapping));

  const dismissable = !busy && url === null;
  useModalFocus(panel, dismissable ? onClose : null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && dismissable) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hook-url-title"
        aria-busy={busy || undefined}
        tabIndex={-1}
        className="w-full max-w-[520px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)] outline-none"
      >
        <h2 id="hook-url-title" className="text-[15px] font-semibold tracking-[-0.01em]">
          {regenerate ? 'Your new secret URL' : 'Your secret URL'}
        </h2>

        {busy ? (
          <PendingNotice className="mt-3">
            {regenerate ? 'Regenerating the URL…' : 'Creating the URL…'}
          </PendingNotice>
        ) : null}

        {!busy && error ? (
          <>
            <p role="alert" className="mt-3 text-[12.5px] text-[var(--danger)]">
              {error}
            </p>
            <div className="mt-5 flex justify-end">
              <Button onClick={onClose}>Close</Button>
            </div>
          </>
        ) : null}

        {url !== null ? (
          <div className="mt-3">
            <p className="text-[13px] text-[var(--text-muted)]">
              Paste it into the tool that sends your leads. You won’t see this URL again — if
              it is lost, regenerate it and update the tool.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--surface)] px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-[12.5px] break-all">{url}</code>
              <CopyButton value={url} label="Copy" className="shrink-0" />
            </div>
            <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">
              Anyone holding it can add leads to this campaign, so treat it like a password.
            </p>

            <h3 className="mt-4 text-[13px] font-medium">Try it</h3>
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              Run this in a terminal to send a test lead — placeholders only, shaped the way
              this campaign reads leads. It shows up under Recent deliveries.
            </p>
            <div className="relative mt-2">
              <pre
                aria-label="Command to send a test lead"
                className="max-h-[180px] overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 pr-28 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap break-all"
              >
                {command}
              </pre>
              <CopyButton value={command ?? ''} label="Copy command" className="absolute top-2 right-2" />
            </div>
            <div className="mt-5 flex justify-end">
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
