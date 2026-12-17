'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/**
 * Sets how many simultaneous calls one account may place.
 *
 * `null` restores the platform default; **0 is a real value** and stops the
 * account dialing entirely. The two are different acts with different
 * consequences, so the confirmation says which one happened rather than
 * reporting "Saved" for both.
 *
 * The API does not refuse an allotment larger than the platform's pool, and
 * neither does this: not every account dials at once, so overcommitting is how
 * a shared resource is normally sold. The page states the overcommit instead.
 */
export async function setAccountConcurrency(
  accountId: string,
  concurrencyLimit: number | null,
): Promise<ActionResult> {
  try {
    await apiFetch(`/api/admin/accounts/${segment(accountId)}/concurrency`, {
      method: 'PATCH',
      body: { concurrencyLimit },
    });

    revalidatePath('/concurrency');
    revalidatePath('/accounts');

    if (concurrencyLimit === null) {
      return { ok: true, message: 'Cleared — this account now falls back to the platform default.' };
    }

    if (concurrencyLimit === 0) {
      // Said in full. "Set to 0" reads as a number changing; this reads as the
      // thing that actually happened.
      return { ok: true, message: 'Set to 0 — this account can no longer place any calls.' };
    }

    return {
      ok: true,
      message: `Set to ${concurrencyLimit} simultaneous call${concurrencyLimit === 1 ? '' : 's'}.`,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The allotment did not change.') };
    }
    throw err;
  }
}
