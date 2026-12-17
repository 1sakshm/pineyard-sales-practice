'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { TransferPlan } from '@/lib/types';

export type TransferOutcome =
  | { ok: true; plan: TransferPlan }
  | { ok: false; message: string };

/**
 * What a transfer would do.
 *
 * The backend derives this from the same function the commit writes from, so
 * the sentence the operator agrees to and the write that follows cannot
 * describe different things. This action exists so the page can ask for it
 * without the staff token leaving its cookie.
 */
export async function previewTransfer(
  sourceAccountId: string,
  destinationAccountId: string,
): Promise<TransferOutcome> {
  const query = new URLSearchParams({ sourceAccountId, destinationAccountId });

  try {
    const plan = await apiFetch<TransferPlan>(
      `/api/admin/account-transfers/preview?${query}`,
    );
    return { ok: true, plan };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'That transfer could not be described.') };
    }
    throw err;
  }
}

/** Performs it. One request, one transaction, and no undo. */
export async function commitTransfer(
  sourceAccountId: string,
  destinationAccountId: string,
): Promise<TransferOutcome> {
  try {
    const plan = await apiFetch<TransferPlan>('/api/admin/account-transfers', {
      method: 'POST',
      body: { sourceAccountId, destinationAccountId },
    });

    // Both account pages, every workspace listing, and the ledger.
    revalidatePath('/accounts');
    revalidatePath(`/accounts/${sourceAccountId}`);
    revalidatePath(`/accounts/${destinationAccountId}`);
    revalidatePath('/workspaces');
    revalidatePath('/billing');
    revalidatePath('/concurrency');
    revalidatePath('/');

    return { ok: true, plan };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'Nothing was transferred.') };
    }
    throw err;
  }
}
