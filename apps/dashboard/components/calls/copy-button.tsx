'use client';

import { forwardRef, useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

/**
 * One copy affordance, shared by the session id and the transcript.
 *
 * The failure is **reported**. `navigator.clipboard` is unavailable on an
 * insecure origin and can be refused by permission, and a button that says
 * "Copied" when nothing was copied leaves the reader pasting whatever was in
 * the clipboard before — which they discover in whatever they pasted it into.
 */
type State = 'idle' | 'copied' | 'failed';

const LABELS: Record<State, (label: string) => string> = {
  idle: (label) => label,
  copied: () => 'Copied',
  failed: () => 'Could not copy',
};

export const CopyButton = forwardRef<
  HTMLButtonElement,
  {
    value: string;
    label: string;
    className?: string;
  }
>(function CopyButton({ value, label, className }, ref) {
  const [state, setState] = useState<State>('idle');

  // Back to idle so the button is usable again, and so a stale "Copied" does
  // not describe a click the reader has forgotten making.
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const Icon = state === 'copied' ? Check : state === 'failed' ? X : Copy;

  return (
    <button
      ref={ref}
      type="button"
      aria-label={LABELS[state](label)}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(value)
          .then(() => setState('copied'))
          .catch(() => setState('failed'));
      }}
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
        state === 'failed' ? 'text-[var(--danger)]' : ''
      } ${className ?? ''}`}
    >
      <Icon size={13} />
      <span>{LABELS[state](label)}</span>
    </button>
  );
});
