'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { TierSyncResult } from '@/lib/types';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Every write here funnels through one reporter, so no caller invents its own
 *  wording for an expired session or a refusal the API already explained. */
async function report(
  run: () => Promise<string>,
  fallback: string,
): Promise<ActionResult> {
  try {
    const message = await run();

    revalidatePath('/tiers');
    revalidatePath('/accounts');

    return { ok: true, message };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, fallback) };
    }
    throw err;
  }
}

/**
 * Sets a tier's list price.
 *
 * Unlike the DID catalog price, this **does** reach accounts already on the
 * tier — every one that has no price of its own. That is deliberate: a rental
 * captured a price agreed at a moment in time, while a tier rate is a standing
 * rate on a running service. The confirmation says so rather than leaving the
 * operator to discover it.
 */
export async function setTierPrice(
  tierId: string,
  defaultPriceCreditsPerMin: string | null,
): Promise<ActionResult> {
  return report(async () => {
    await apiFetch(`/api/admin/tiers/${segment(tierId)}`, {
      method: 'PATCH',
      body: { defaultPriceCreditsPerMin },
    });

    return defaultPriceCreditsPerMin === null
      ? 'Price cleared. This tier cannot be used until it has one.'
      : `List price set to ${defaultPriceCreditsPerMin} credits per minute.`;
  }, 'The price did not change.');
}

/**
 * Sets a tier's billing increment, in seconds — or clears it back to
 * per-second billing with `null`.
 *
 * Its own action rather than a field on the price write, because the two are
 * separate one-field editors on the same row: a price edit that resubmitted
 * the increment would overwrite whatever another operator set between the two
 * page loads. The API reads an omitted key as "leave that column alone", which
 * is what makes that safe.
 *
 * Like the price, this **does** reach accounts already on the tier — every one
 * with no increment of its own. A tier's increment is a standing setting on a
 * running service, and the cell says how many accounts move before the click.
 */
export async function setTierIncrement(
  tierId: string,
  billingIncrementSecs: number | null,
): Promise<ActionResult> {
  return report(async () => {
    await apiFetch(`/api/admin/tiers/${segment(tierId)}`, {
      method: 'PATCH',
      body: { billingIncrementSecs },
    });

    return billingIncrementSecs === null
      ? 'Now billed per second, with no rounding.'
      : `Calls now billed in ${billingIncrementSecs}-second steps.`;
  }, 'The billing increment did not change.');
}

/** Moves the platform default. The API refuses an unpriced or retired tier. */
export async function setDefaultTier(tierId: string): Promise<ActionResult> {
  return report(async () => {
    await apiFetch('/api/admin/tiers/default', { method: 'PATCH', body: { tierId } });
    return 'Default tier moved.';
  }, 'The default did not change.');
}

/**
 * Refreshes the catalogue from the platform.
 *
 * Reports what it did rather than "Synced". A run that read nothing marks
 * nothing removed and says so — a truncated sync that looked like a clean one
 * is how an outage passes for a catalogue that shrank.
 */
export async function syncTiers(): Promise<ActionResult> {
  return report(async () => {
    const result = await apiFetch<TierSyncResult>('/api/admin/tiers/sync', { method: 'POST' });

    const parts = [`${result.synced} synced`];
    if (result.removed) parts.push(`${result.removed} retired`);
    if (result.skipped) parts.push(`${result.skipped} skipped`);

    return result.truncated
      ? `${parts.join(', ')} — the platform returned nothing usable, so nothing was retired.`
      : parts.join(', ') + '.';
  }, 'The catalogue was not refreshed.');
}
