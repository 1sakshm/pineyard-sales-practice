'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { LedgerRow } from '@/lib/types';

export interface AdjustResult {
  ok: boolean;
  message: string;
}

/**
 * Applies a credit correction.
 *
 * A server action rather than a browser fetch, so the staff token stays in the
 * httpOnly cookie and never reaches the page. The backend does the arithmetic
 * and the ledger write in one transaction; this only reports what it said.
 */
export async function adjustCredits(
  accountId: string,
  input: { amount: string; note: string; reference?: string },
): Promise<AdjustResult> {
  try {
    const data = await apiFetch<{ account: { credits: string }; transaction: LedgerRow }>(
      `/api/admin/accounts/${segment(accountId)}/credits`,
      { method: 'POST', body: input },
    );

    revalidatePath(`/accounts/${accountId}`);
    revalidatePath('/billing');

    return { ok: true, message: `Balance is now ${data.account.credits} credits.` };
  } catch (err) {
    // Including an expired session: the form says so rather than appearing to
    // have worked, and the next navigation lands on the login screen.
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The adjustment was not applied.') };
    }
    throw err;
  }
}

/**
 * Replaces an account's whole set of tier assignments.
 *
 * One request for one intention, matching the API's `PUT`. Add/remove
 * endpoints would turn a form with one Save button into three requests that
 * can half-land, and leave the operator unable to tell which half did.
 *
 * The API validates every tier before writing any, so a body naming one
 * unknown tier leaves the account exactly as it was — this reports the refusal
 * rather than re-deriving it.
 */
export async function setAccountTiers(
  accountId: string,
  tiers: Array<{
    tierId: string;
    priceCreditsPerMin?: string | null;
    billingIncrementSecs?: number | null;
  }>,
): Promise<AdjustResult> {
  try {
    await apiFetch(`/api/admin/accounts/${segment(accountId)}/tiers`, {
      method: 'PUT',
      body: { tiers },
    });

    revalidatePath(`/accounts/${accountId}`);
    revalidatePath('/tiers');

    return {
      ok: true,
      message: tiers.length
        ? `Saved. This account is on ${tiers.length} tier${tiers.length === 1 ? '' : 's'}.`
        : 'Saved. This account now falls back to the default tier.',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The tiers were not saved.') };
    }
    throw err;
  }
}

/**
 * Grants or revokes the platform-wide flag.
 *
 * Same shape as the credit correction: a server action, so the cookie stays
 * server-side, and the backend is the truth — it writes the column and the
 * audit row in one transaction, and this only reports what it said.
 *
 * A grant also checks the typed email here, not only in the dialog that
 * collected it. The staff cookie is the real access control and this is not a
 * second one — anyone holding the cookie can click through the dialog — but a
 * server action is a POST endpoint of its own, and the typed email is the
 * stated safety mechanism of the widest permission the console hands out. A
 * mechanism that lives entirely outside the mutation it protects is a comment,
 * not a check. The account is re-read rather than compared against anything the
 * request supplied, because a request checked against itself checks nothing.
 *
 * Revoking is the safe direction, takes no typed word, and reads nothing first.
 */
export async function setSuperAdmin(
  accountId: string,
  enabled: boolean,
  /** What was typed into the confirm dialog. Ignored on a revoke. */
  typedEmail: string,
): Promise<AdjustResult> {
  try {
    if (enabled) {
      const account = await apiFetch<{ email: string }>(
        `/api/admin/accounts/${segment(accountId)}`,
      );
      // Case-folded, like the dialog: an email is the same mailbox either way,
      // and the surrounding space is a paste artefact rather than an answer.
      const typed = typedEmail.trim().toLowerCase();
      if (!typed || typed !== account.email.trim().toLowerCase()) {
        return {
          ok: false,
          message:
            'The typed email does not match this account. Nothing was granted — type the address shown on the account to confirm.',
        };
      }
    }

    await apiFetch(`/api/admin/accounts/${segment(accountId)}/super-admin`, {
      method: 'PATCH',
      body: { enabled },
    });

    revalidatePath(`/accounts/${accountId}`);
    revalidatePath('/accounts');
    revalidatePath('/super-admin-activity');

    return { ok: true, message: enabled ? 'Super admin granted.' : 'Super admin revoked.' };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The change was not applied.') };
    }
    throw err;
  }
}
