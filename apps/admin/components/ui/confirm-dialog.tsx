'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button, FieldError, Input } from '@/components/ui/primitives';

/**
 * The step between deciding and doing.
 *
 * Every dialog here states the consequence in a sentence naming the thing it
 * will happen to. A button label has room for a verb; it does not have room for
 * "and the documents attached to this agent are detached", which is the part
 * the reader needs and the part they will otherwise discover afterwards.
 *
 * `confirmWord` adds a typed confirmation for the actions that cannot be undone
 * by clicking the same control again. Typing a name is not friction for its own
 * sake: it is the one check that a misaimed click cannot pass — in this
 * component. What was typed is handed to `onConfirm`, so a caller whose
 * mutation can check it again on the server does, rather than leaving the
 * claim resting on a dialog the request never has to go through.
 *
 * Focus is trapped, Esc cancels, and focus returns to whatever opened the
 * dialog. The consequence carries `role="alertdialog"` so a screen reader
 * announces it rather than waiting to be asked.
 */
export function ConfirmDialog({
  open,
  title,
  consequence,
  detail,
  confirmLabel,
  confirmWord,
  caseSensitive = true,
  destructive = false,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** One sentence, naming the object and what will happen to it. */
  consequence: React.ReactNode;
  /** Anything the reader should check before agreeing — a before/after, a
   *  count of who else is affected. */
  detail?: React.ReactNode;
  confirmLabel: string;
  /** When set, the confirm button stays inert until this exact text is typed. */
  confirmWord?: string;
  /** Whether that text has to match in case. True by default, and deliberately
   *  so for a name the reader is meant to read off the screen: half-remembering
   *  a workspace name is not the same as reading it. An email is the exception
   *  — the same mailbox is reachable either way, so insisting on the case turns
   *  a correct answer into a button that does nothing and says nothing. */
  caseSensitive?: boolean;
  destructive?: boolean;
  busy?: boolean;
  error?: string | null;
  /** Given the text that was typed into `confirmWord`'s field, or `''` when the
   *  dialog asked for none. A caller whose mutation checks the word again on
   *  the server needs the word, not only the fact that the button armed. */
  onConfirm: (typed: string) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const [typed, setTyped] = useState('');

  // Read through refs inside the effect so it can depend on `open` alone. If it
  // re-ran on every parent re-render — and callers pass inline arrows for
  // `onCancel` — a failed confirm would overwrite the remembered opener with an
  // element inside the dialog, wipe the typed word, and re-steal focus, exactly
  // on the retry path.
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;

    opener.current = document.activeElement;
    setTyped('');

    // Focus the first thing the reader has to act on: the input when there is
    // one to type into, otherwise Cancel — never the destructive button, which
    // a stray Enter would then fire.
    const focusFirst = () => {
      const target = panel.current?.querySelector<HTMLElement>(
        'input, [data-autofocus="true"]',
      );
      target?.focus();
    };
    const raf = requestAnimationFrame(focusFirst);

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        // The same guard the Cancel button and the backdrop apply, so no
        // dismissal route can abandon a request that is already in flight.
        if (!busyRef.current) cancelRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel.current) return;

      const focusable = panel.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    // The page behind must not scroll under the dialog: a reader who scrolls
    // the list away loses the row the sentence is about.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const fold = (value: string) => (caseSensitive ? value : value.toLowerCase());
  const armed = !confirmWord || fold(typed.trim()) === fold(confirmWord);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-5"
      onMouseDown={(event) => {
        // Only a click that both starts and ends on the backdrop dismisses, so
        // a drag that overshoots the panel does not cancel the decision.
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="w-full max-w-[440px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-dialog)]"
      >
        <h2 id={titleId} className="text-[14px] font-semibold">
          {title}
        </h2>

        <div id={bodyId} className="mt-2 text-[13px] text-[var(--text-muted)]">
          {consequence}
        </div>

        {detail ? <div className="mt-3">{detail}</div> : null}

        {confirmWord ? (
          <label className="mt-4 block">
            <span className="mb-1.5 block text-[12.5px] text-[var(--text-muted)]">
              Type <code className="text-[var(--text)]">{confirmWord}</code> to confirm.
            </span>
            <Input
              value={typed}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              onChange={(event) => setTyped(event.target.value)}
              // Enter here must mean "confirm this dialog" and nothing else.
              // Some callers render the dialog inside their own <form>, where an
              // unhandled Enter in a text input is an implicit submission of
              // that form — a different mutation than the one on screen.
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                if (armed && !busy) onConfirm(typed);
              }}
            />
          </label>
        ) : null}

        <FieldError>{error}</FieldError>

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" onClick={onCancel} disabled={busy} data-autofocus="true">
            Cancel
          </Button>
          <Button
            type="button"
            variant={destructive ? 'danger-solid' : 'primary'}
            loading={busy}
            // `aria-disabled` rather than `disabled`: the button keeps its place
            // in the tab order, so a screen-reader user reaches it and hears why
            // it will not fire instead of finding nothing there.
            aria-disabled={!armed || busy}
            onClick={() => {
              if (!armed || busy) return;
              onConfirm(typed);
            }}
            className={armed ? '' : 'opacity-55'}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
