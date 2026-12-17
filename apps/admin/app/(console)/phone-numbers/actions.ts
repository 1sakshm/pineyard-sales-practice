'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { DidSyncResult, PhoneNumberRow } from '@/lib/types';

export interface SyncOutcome {
  ok: boolean;
  message: string;
}

/**
 * Pulls the DIDs the telephony connection has purchased into the inventory.
 *
 * Sync owns provider facts; renting and staff own tenancy and billing. A
 * refresh imports new numbers into the pool and updates provider facts on the
 * ones already here, and never touches a price a renter agreed to. The one
 * tenancy change it makes: a number the carrier reports released is released
 * here too (`releasedUpstream`), so nobody is billed for a line that is gone.
 * The backend caps those per sync, and `haltedOnUpstreamReleaseCap` says the
 * cap was hit — a renamed status label must not empty the estate quietly.
 *
 * `unseenAssigned` is the one part of the result that is a warning rather
 * than a count: a rented number the provider no longer lists is being billed
 * here for something that is gone there, and nothing but this sentence says
 * so.
 */
export async function syncPhoneNumbers(): Promise<SyncOutcome> {
  try {
    const result = await apiFetch<DidSyncResult>('/api/admin/phone-numbers/sync', {
      method: 'POST',
    });

    revalidatePath('/phone-numbers');
    revalidatePath('/');

    const parts = [`${result.imported} imported`, `${result.updated} refreshed`];
    if (result.skipped) parts.push(`${result.skipped} skipped`);
    if (result.conflicts) parts.push(`${result.conflicts} conflicting`);
    if (result.failed) parts.push(`${result.failed} failed`);
    if (result.releasedUpstream) {
      parts.push(`${result.releasedUpstream} released by the carrier and taken off their workspace`);
    }
    if (result.restoredUpstream) parts.push(`${result.restoredUpstream} back in service`);

    let message = `${parts.join(', ')}.`;
    if (result.truncated) {
      message += ' The listing was cut short, so the inventory is knowingly partial.';
    }
    if (result.haltedOnUpstreamReleaseCap) {
      message +=
        ' Releasing stopped at the per-sync limit — the carrier reports more numbers released than expected; check before the next sync.';
    }
    if (result.unseenAssigned.length > 0) {
      message += ` Rented but no longer listed by the provider: ${result.unseenAssigned.join(', ')}.`;
    }

    return { ok: true, message };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The inventory was not refreshed.') };
    }
    throw err;
  }
}

/**
 * Reserves a number for internal use, or returns it to the public pool.
 *
 * A reserved number cannot be rented by any workspace; staff can still assign
 * it. Reserving a rented number leaves it with its workspace — on release it
 * comes back to the reserved set rather than to the pool.
 *
 * The API returns the updated row, and the message is read off that rather
 * than off what was asked: a sentence saying "reserved" over a row the API
 * left public would be the one claim on the page nobody checked.
 */
export async function setPhoneNumberReserved(
  didId: string,
  reserved: boolean,
): Promise<SyncOutcome> {
  try {
    const row = await apiFetch<PhoneNumberRow>(`/api/admin/phone-numbers/${segment(didId)}`, {
      method: 'PATCH',
      body: { reserved },
    });

    revalidatePath('/phone-numbers');

    if (row.reserved === undefined) {
      return {
        ok: false,
        message: 'This API does not report reservations, so the change could not be confirmed.',
      };
    }
    return {
      ok: true,
      message: row.reserved
        ? `${row.did} is reserved for internal use.`
        : `${row.did} is back in the public pool.`,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The reservation did not change.') };
    }
    throw err;
  }
}

/**
 * Puts a number in a workspace, or takes it out with `workspaceId: null`.
 *
 * Nothing is charged now: the workspace's owner is billed from the next
 * renewal, a month out, at the catalog price. Taking a number from a workspace
 * that holds it needs `force` — without it the API answers 409
 * `PHONE_NUMBER_IN_USE`, which is also what a number that changed hands since
 * the page was read comes back as. The assign cell sends `force` whenever the
 * page showed a holder, so that code only ever means a stale page here, and
 * its sentence ("re-send with force: true") is addressed to an integrator —
 * staff have no such control, so they are told to refresh instead. Every
 * other refusal (a number the carrier has released, a deleted workspace)
 * carries the backend's own sentence, because each names a different thing
 * to go and check.
 *
 * Not revalidated here: the assign dialog shows a receipt, and refreshing while
 * it is on screen can unmount the row it lives in (a filtered view the number
 * just left). The caller refreshes once the receipt is dismissed.
 */
export async function assignPhoneNumber(
  didId: string,
  workspaceId: string | null,
  force: boolean,
): Promise<SyncOutcome> {
  try {
    await apiFetch(`/api/admin/phone-numbers/${segment(didId)}/assign`, {
      method: 'POST',
      body: force ? { workspaceId, force: true } : { workspaceId },
    });

    return {
      ok: true,
      message: workspaceId ? 'Number assigned.' : 'Number taken back from its workspace.',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      if (err.code === 'PHONE_NUMBER_IN_USE') {
        return {
          ok: false,
          message: 'The number changed since this page was read. Refresh and try again.',
        };
      }
      return { ok: false, message: userMessage(err, 'The number was not reassigned.') };
    }
    throw err;
  }
}
