'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { FormError, FormModal } from '@/components/agents/form-modal';
import { PendingNotice } from '@/components/agents/tab-state';
import { Field, MonoChip } from '@/components/agents/panel';
import { Button, Input } from '@/components/ui/primitives';
import { previewBody, previewPaths } from '@/lib/actions/preview';
import type { LifecycleHook } from '@/lib/types';

/**
 * What this action would actually send, on a call like the ones this agent
 * takes.
 *
 * **Rendered upstream, never here.** This app does not hold the platform's
 * template engine, and a second implementation of it would agree on the easy
 * cases and differ on exactly the edge ones somebody opens a preview to check
 * — a missing value, a nested path, a number formatted one way or the other.
 * A preview that is wrong is worse than no preview, because it is trusted.
 *
 * The skip verdict comes from upstream for the same reason: whether a
 * condition renders empty is the platform's judgement about its own scope.
 */
interface Preview {
  input?: Record<string, unknown>;
  /** True when the conditions mean this action would not run at all. */
  skipped?: boolean;
  /**
   * ONE path, not a list: the platform stops at the first empty condition,
   * and that is the one the editor points at. `null` when it skipped without
   * saying on what — a backend on a platform release with no verdict of its
   * own degrades to that, and the sentence must then name nothing.
   */
  skipped_on?: string | null;
}

export function PreviewModal({
  path,
  name,
  hook,
  onClose,
}: {
  path: string;
  name: string;
  /** The action being previewed: its conditions and input name the paths a
   *  reader can supply test values for. */
  hook: Pick<LifecycleHook, 'stage' | 'skip_unless' | 'input'>;
  onClose: () => void;
}) {
  const api = useApi();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const paths = useMemo(() => previewPaths(hook), [hook]);
  const [values, setValues] = useState<Record<string, string>>({});
  /** Whether the preview on screen was rendered from values the reader typed,
   *  rather than the platform's samples — which decides how a skip reads. */
  const [fromSamples, setFromSamples] = useState(true);
  /** Only the latest request may paint: a slow first render must not land
   *  over the one the reader asked for after it. */
  const issuedRef = useRef(0);
  /** True while the latest render is in flight. A re-render leaves the last
   *  preview on screen until it lands, and unmarked, the old one reads as
   *  the answer to the values just typed. */
  const [running, setRunning] = useState(false);

  const run = useCallback(
    async (typed: Record<string, string>) => {
      const ticket = ++issuedRef.current;
      const body = previewBody(typed);
      setError(null);
      setRunning(true);

      try {
        const data = await api<Preview>(path, { method: 'POST', body });
        if (issuedRef.current !== ticket) return;
        setPreview(data);
        setFromSamples(body.variables === undefined);
      } catch (err) {
        // Reported, never rendered as an empty preview — which would read as
        // "this action sends nothing", a claim about the reader's own
        // configuration that a failed request has no standing to make.
        if (issuedRef.current === ticket) setError(userMessage(err, 'Could not render this action.'));
      } finally {
        // Only the latest request clears it: an older one settling late
        // must not say the newer one is done.
        if (issuedRef.current === ticket) setRunning(false);
      }
    },
    [api, path],
  );

  useEffect(() => {
    void run({});
    return () => {
      // Anything still in flight belongs to a dialog that is gone.
      issuedRef.current += 1;
    };
  }, [run]);

  const entries = Object.entries(preview?.input ?? {});

  return (
    <FormModal title={`Preview ${name}`} onClose={onClose}>
      {paths.length > 0 ? (
        <form
          className="mb-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(values);
          }}
        >
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Test values. Leave them all empty to use the platform&rsquo;s sample values.
          </p>
          {paths.map((entry) => (
            <Field key={entry} label={entry} htmlFor={`preview-${entry}`}>
              <Input
                value={values[entry] ?? ''}
                onChange={(event) => {
                  const next = event.target.value;
                  setValues((prev) => ({ ...prev, [entry]: next }));
                }}
              />
            </Field>
          ))}
          <Button type="submit" variant="ghost">
            Preview with these values
          </Button>
        </form>
      ) : null}

      {error ? (
        <FormError>{error}</FormError>
      ) : preview === null ? (
        <p className="text-[13px] text-[var(--text-muted)]">Rendering…</p>
      ) : (
        <>
          {running ? (
            <PendingNotice className="mb-3">Rendering again with these values.</PendingNotice>
          ) : null}
          {preview.skipped ? (
            <p className="mb-3 rounded-[var(--radius)] border border-[var(--border-strong)] px-3 py-2 text-[12.5px] text-[var(--text-muted)]">
              {fromSamples ? 'With sample values this would' : 'Would'} be skipped
              {typeof preview.skipped_on === 'string' && preview.skipped_on !== '' ? (
                <>
                  {' '}
                  because <MonoChip>{preview.skipped_on}</MonoChip> is empty.
                  {fromSamples ? ' Fill it in above to preview a real call.' : ''}
                </>
              ) : (
                ' on a call like this one.'
              )}{' '}
              A skipped call is not a failed one.
            </p>
          ) : null}

          {entries.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              This action sends nothing of its own — the platform fills the whole payload in.
            </p>
          ) : (
            <dl className="flex flex-col divide-y divide-[var(--border)]">
              {entries.map(([key, value]) => (
                <div key={key} className="flex flex-wrap gap-x-4 gap-y-0.5 py-2">
                  <dt className="min-w-[14ch] font-mono text-[12.5px] text-[var(--text-muted)]">
                    {key}
                  </dt>
                  <dd className="min-w-0 flex-1 text-[13px] break-words whitespace-pre-wrap">
                    {/* Shown as JSON when it is not a single value: a row list
                        rendered as `[object Object]` is a preview that says
                        less than no preview. */}
                    {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </FormModal>
  );
}
