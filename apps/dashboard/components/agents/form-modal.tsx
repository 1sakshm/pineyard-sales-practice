'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { confirmDiscard } from '@/lib/unsaved';

/**
 * The dialog every add/edit form on this surface uses.
 *
 * Header and footer are fixed and only the fields between them scroll, so the
 * title and the confirming action stay reachable in a long form.
 *
 * The behaviours that are easy to omit and expensive to omit: focus moves into
 * the dialog on open and returns to whatever opened it on close, Tab cycles
 * *within* the dialog rather than walking out into the page behind it, the
 * page behind stops scrolling, and Escape closes.
 *
 * **Every exit is the same exit.** Escape, the ✕ and the backdrop all route
 * through one `requestClose`, so `dirty` guards all three or none. Guarding
 * only the backdrop — the one a reader hits by accident, and so the one they
 * are least likely to have meant — while Escape and the ✕ discard silently is
 * inverted coverage: it teaches the reader that this dialog asks before it
 * throws work away, and then throws it away without asking.
 */

/**
 * Explicitly excludes `tabindex="-1"`, so an element deliberately taken out of
 * the tab order — the dialog box itself, the hidden file input behind the
 * upload drop zone — is not cycled back into it by the trap.
 */
const FOCUSABLE = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function FormModal({
  title,
  onClose,
  dirty,
  size = 'default',
  children,
}: {
  title: string;
  onClose: () => void;
  dirty?: boolean;
  /** `wide` for content that is itself a page, such as an email preview. */
  size?: 'default' | 'wide';
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);

  // Read through a ref so the effect can run exactly once. Keyed on `onClose`
  // it re-ran whenever a caller passed a fresh arrow — which is every render
  // for most of them — and each re-run pulled focus back to the dialog box,
  // out of whatever field was being typed into.
  const latest = useRef({ onClose, dirty });
  latest.current = { onClose, dirty };

  const requestClose = useCallback(() => {
    if (confirmDiscard(!!latest.current.dirty)) latest.current.onClose();
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    const opener = document.activeElement as HTMLElement | null;

    // A field that asked for focus already has it: `autoFocus` is applied
    // during commit, before this effect runs. Otherwise focus lands on the
    // dialog itself — never on the confirming action, which on a destructive
    // dialog would arm Enter to do the very thing being confirmed.
    if (box && !box.contains(document.activeElement)) box.focus();

    const restoreOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        requestClose();
        return;
      }
      if (event.key !== 'Tab' || !box) return;

      const focusable = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        box.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!box.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || active === box)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = restoreOverflow;
      opener?.focus?.();
    };
  }, [requestClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(24_24_27/0.45)] p-3 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[calc(100vh-3rem)] w-full ${size === 'wide' ? 'max-w-[760px]' : 'max-w-[480px]'} flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-menu)] outline-none`}
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em]">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <X size={15} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">{children}</div>
      </div>
    </div>
  );
}

/**
 * The footer of a modal form.
 *
 * Cancel is a ghost, not a second bordered button: leaving without doing
 * anything should not read as an action of equal weight to the one that
 * commits.
 */
export function ModalFooter({
  onCancel,
  confirmLabel,
  pending,
  disabled,
  pendingNotice,
}: {
  onCancel: () => void;
  confirmLabel: string;
  pending?: boolean;
  disabled?: boolean;
  /** Said while `pending`, for a submit slow enough that the spinner alone
   *  reads as a frozen dialog. */
  pendingNotice?: string;
}) {
  return (
    <>
      {pending && pendingNotice ? (
        <PendingNotice className="mt-3">{pendingNotice}</PendingNotice>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={pending} disabled={disabled}>
          {confirmLabel}
        </Button>
      </div>
    </>
  );
}

/** A failure inside a form. Kept beside the action that failed, so the reader
 *  does not have to look elsewhere to find out what happened. */
export function FormError({ children }: { children?: string | null }) {
  if (!children) return null;

  return (
    <p
      role="alert"
      className="mt-3 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
    >
      {children}
    </p>
  );
}
