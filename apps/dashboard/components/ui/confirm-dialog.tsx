'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { PendingNotice } from '@/components/agents/tab-state';

/**
 * The confirmation in front of an action the reader cannot take back.
 *
 * Money is one such action — renting spends the owner's credits, releasing
 * forfeits the rest of a paid month — but deleting a workspace is another,
 * and the shape is the same in each case: the action is consequential and the
 * person taking it cannot undo it. So the dialog's job is to put the facts the
 * decision needs — the price against the balance, the no-refund rule, what
 * stops being reachable — in front of the reader *before* the click, rather
 * than leaving them to be discovered afterwards in the ledger or in a support
 * ticket.
 */
export function ConfirmDialog({
  title,
  confirmLabel,
  tone = 'primary',
  busy,
  error,
  disabled,
  busyNotice,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  busy: boolean;
  error: string | null;
  disabled?: boolean;
  /**
   * What is happening while `busy`, for a request slow enough that the
   * spinner alone reads as a frozen dialog — every one of these goes to a
   * supplier or deletes a workspace. The dialog cannot be left mid-request,
   * so it says why.
   */
  busyNotice?: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  // Not while the request is in flight: Escape, the backdrop and Cancel are
  // all blocked mid-request, so a stray key must not leave the reader unsure
  // whether it went through.
  useModalFocus(panel, busy ? null : onCancel);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4"
      // Clicking the backdrop cancels, but not while the request is in flight:
      // a stray click must not leave the reader unsure whether it went through.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        tabIndex={-1}
        className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)] outline-none"
      >
        <h2 id="confirm-title" className="text-[15px] font-semibold tracking-[-0.01em]">
          {title}
        </h2>

        <div className="mt-3 space-y-3 text-[13px] text-[var(--text-muted)]">{children}</div>

        {/* Rendered where the action is, not as a toast that can be missed.
            A failure the reader never sees is indistinguishable from one that
            silently succeeded. */}
        {error ? (
          <p role="alert" className="mt-3.5 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}

        {busy && busyNotice ? (
          <PendingNotice className="mt-3.5">{busyNotice}</PendingNotice>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={busy}
            disabled={disabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A labelled figure inside the dialog — price against balance, side by side. */
export function Figure({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-[12.5px] text-[var(--text-faint)]">{label}</span>
      <span
        className={`text-[13.5px] font-medium tabular-nums ${
          tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--text)]'
        }`}
      >
        {value}
      </span>
    </div>
  );
}
