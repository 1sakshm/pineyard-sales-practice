'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Input, Label } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { CopyButton } from '@/components/calls/copy-button';
import type { ApiKeyCreated, ApiKeySummary } from '@/lib/types';

/** The backend's own bounds on a key's name. */
const NAME_MAX = 100;

/**
 * Names a new API key, creates it, and shows the secret — the one time it is
 * ever shown.
 *
 * The secret lives in this component's state and nowhere else: not in the
 * page's list, not in storage, not in a URL, not in a log line. The page gets
 * the summary only, and closing the dialog unmounts the one place the key was
 * held, so it is gone from the page the moment the reader says they are done.
 *
 * Two phases, two dismissal rules. While naming, Escape, the backdrop and
 * Cancel all close it — nothing has happened yet. Once the key is on screen
 * only **Done** does: a stray key or click there would throw away a secret the
 * reader may not have copied, and nothing can show it again.
 *
 * The same rule decides what a workspace switch does. While naming, the
 * dialog closes — the key would belong to a workspace no longer on screen.
 * A create already in flight finishes where it started, and a key on screen
 * stays until **Done**, because it was made and can only be copied now.
 */
export function CreateApiKeyDialog({
  onCreate,
  onCreated,
  onClose,
  workspaceLeft,
}: {
  /** Throws with the sentence to render; the dialog stays open on failure. */
  onCreate: (name: string) => Promise<ApiKeyCreated>;
  /** The new key's summary, without the secret. */
  onCreated: (summary: ApiKeySummary) => void;
  onClose: () => void;
  /** The reader has switched away from the workspace the dialog was opened in. */
  workspaceLeft: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  const dismissable = !busy && secret === null;
  useModalFocus(panel, dismissable ? onClose : null);

  useEffect(() => {
    if (workspaceLeft && dismissable) onClose();
  }, [workspaceLeft, dismissable, onClose]);

  // The form, and the Create button that held focus, unmount when the key
  // appears. Left alone, focus falls to the body and a screen reader hears
  // nothing of a secret it is about to lose; the copy button is the one thing
  // to do next.
  useEffect(() => {
    if (secret !== null) copy.current?.focus();
  }, [secret]);

  const trimmed = name.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { key, ...summary } = await onCreate(trimmed);
      setSecret(key);
      onCreated(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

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
        aria-labelledby="create-key-title"
        tabIndex={-1}
        className="w-full max-w-[480px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)] outline-none"
      >
        <h2 id="create-key-title" className="text-[15px] font-semibold tracking-[-0.01em]">
          {secret === null ? 'Create an API key' : 'Your new API key'}
        </h2>

        {secret === null ? (
          <form onSubmit={submit} className="mt-3">
            <Label htmlFor="api-key-name">Name</Label>
            <Input
              id="api-key-name"
              value={name}
              maxLength={NAME_MAX}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              placeholder="CRM sync"
              autoComplete="off"
            />
            <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
              Something that says where the key is used, so it can be told apart later.
            </p>

            {/* Rendered where the click happened, and the name stays in the
                field: a refusal names something to fix, and retyping it to
                try again is a second chance to get it wrong. */}
            {error ? (
              <p role="alert" className="mt-3.5 text-[12.5px] text-[var(--danger)]">
                {error}
              </p>
            ) : null}

            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={busy} disabled={!trimmed}>
                Create
              </Button>
            </div>
          </form>
        ) : (
          <div className="mt-3">
            <p role="status" className="text-[13px] text-[var(--text-muted)]">
              Copy it now and keep it somewhere safe. It won’t be shown again — if it is
              lost, revoke it and create another.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--surface)] px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-[12.5px] break-all">{secret}</code>
              <CopyButton ref={copy} value={secret} label="Copy" className="shrink-0" />
            </div>
            <div className="mt-5 flex justify-end">
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
