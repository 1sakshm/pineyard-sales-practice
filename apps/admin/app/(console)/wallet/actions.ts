'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { TopupQuote, TopupRow } from '@/lib/types';

/**
 * The three calls the wallet page's client components make.
 *
 * Server actions rather than route handlers so the staff token stays in the
 * cookie and on the server: the browser sees a quote, a link, and a status,
 * and never the credential that fetched them.
 */

export type Failure = { ok: false; code: string; message: string };

function failure(err: unknown, fallback: string): Failure {
  if (err instanceof UnauthorizedError) {
    return { ok: false, code: 'UNAUTHORIZED', message: 'Your session has expired. Sign in again.' };
  }
  if (err instanceof ApiError) {
    return { ok: false, code: err.code, message: userMessage(err, fallback) };
  }
  throw err;
}

export async function quoteTopup(
  amountRupees: number,
): Promise<{ ok: true; quote: TopupQuote } | Failure> {
  try {
    const quote = await apiFetch<TopupQuote>('/api/admin/wallet/topup-quote', {
      method: 'POST',
      body: { amount_rupees: amountRupees },
    });
    return { ok: true, quote };
  } catch (err) {
    return failure(err, 'The amount could not be quoted.');
  }
}

export async function createTopup(
  amountRupees: number,
): Promise<{ ok: true; topup: TopupRow } | Failure> {
  try {
    const topup = await apiFetch<TopupRow>('/api/admin/wallet/topups', {
      method: 'POST',
      body: { amount_rupees: amountRupees },
    });
    revalidatePath('/wallet');
    return { ok: true, topup };
  } catch (err) {
    return failure(err, 'The voice platform could not create the link. Try again in a moment.');
  }
}

export async function pollTopup(
  paymentOrderId: string,
): Promise<{ ok: true; topup: TopupRow } | Failure> {
  try {
    const topup = await apiFetch<TopupRow>(`/api/admin/wallet/topups/${segment(paymentOrderId)}`);
    if (topup.status === 'CREDITED') {
      // The balance tile and the banner read the wallet on render.
      revalidatePath('/wallet');
      revalidatePath('/', 'layout');
    }
    return { ok: true, topup };
  } catch (err) {
    return failure(err, 'The status check failed. The last known status is shown.');
  }
}

/**
 * Removes one link from the listing.
 *
 * Housekeeping, not cancellation — the supplier has no endpoint that voids a
 * link it has minted. The dialog says so; this only carries the request.
 *
 * A refusal is returned rather than thrown, so the row can render the server's
 * own sentence: the two that matter (`TOPUP_PAID`, and the state-changed race
 * behind it) both mean the listing on screen is out of date, and the operator
 * needs to be told which row moved rather than shown a generic failure.
 */
export async function deleteTopup(
  paymentOrderId: string,
): Promise<{ ok: true } | Failure> {
  try {
    await apiFetch<TopupRow>(`/api/admin/wallet/topups/${segment(paymentOrderId)}`, {
      method: 'DELETE',
    });
    revalidatePath('/wallet');
    return { ok: true };
  } catch (err) {
    // A refused removal still refreshes the page. `TOPUP_PAID` means this row
    // has moved on since it was rendered, and without the refetch the operator
    // is left looking at the stale status they just tried to act on, with the
    // same button under it.
    revalidatePath('/wallet');
    return failure(err, 'The link could not be removed.');
  }
}
