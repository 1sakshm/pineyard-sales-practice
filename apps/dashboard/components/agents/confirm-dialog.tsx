'use client';

import { useState, type ReactNode } from 'react';
import { FormError, FormModal } from '@/components/agents/form-modal';
import { Button } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { userMessage } from '@/lib/errors';

/**
 * The confirmation every destructive or lossy action goes through.
 *
 * The one behaviour worth stating: **it stays open on failure.** A dialog that
 * closes when the action fails makes the reader repeat the whole thing to find
 * out why — and on this surface the reason is often the point, as when
 * removing an agent reports the campaigns still using it.
 */
export function ConfirmDialog({
  title,
  confirmLabel,
  tone = 'default',
  onConfirm,
  onClose,
  messageFor,
  confirmDisabled,
  pendingNotice,
  children,
}: {
  title: string;
  confirmLabel: string;
  tone?: 'default' | 'danger';
  /** Resolve to close the dialog; reject to keep it open and show why. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /**
   * How this surface words a failure, for the codes only it can curate.
   *
   * The default is the app-wide reading. A campaign's lifecycle refusals are
   * the case that needs the hook: each names the one thing to fix and several
   * carry a count only the backend has, so the sentence has to come from the
   * response rather than from a map — and `INSUFFICIENT_CREDITS` is curated
   * app-wide for renting a phone number, which is the wrong sentence here.
   */
  messageFor?: (err: unknown) => string;
  /** True while there is nothing yet to confirm — a choice not made, a
   *  preview still loading. Cancel stays live. */
  confirmDisabled?: boolean;
  /**
   * What is happening while the confirm is in flight, for an action slow
   * enough that a spinner alone reads as a frozen screen — a removal that
   * travels to the voice platform, a persona being rewritten. Omitted for a
   * quick write, where the button's spinner says enough.
   */
  pendingNotice?: string;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(
        messageFor ? messageFor(err) : userMessage(err, 'That did not work. Try again.'),
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <FormModal title={title} onClose={pending ? () => {} : onClose}>
      <div className="text-[13px] text-[var(--text-muted)]">{children}</div>

      <FormError>{error}</FormError>

      {pending && pendingNotice ? (
        <PendingNotice className="mt-3">{pendingNotice}</PendingNotice>
      ) : null}

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="button"
          variant={tone === 'danger' ? 'danger' : 'primary'}
          loading={pending}
          disabled={confirmDisabled}
          onClick={() => void confirm()}
        >
          {confirmLabel}
        </Button>
      </div>
    </FormModal>
  );
}
