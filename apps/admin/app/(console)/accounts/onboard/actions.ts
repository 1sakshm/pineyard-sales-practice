'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { checkLeadEntries, type LeadEntry } from '@/lib/practice';
import type { OnboardResult } from '@/lib/types';

export type OnboardOutcome =
  | { ok: true; result: OnboardResult }
  | { ok: false; message: string };

export interface OnboardInput {
  email: string;
  workspaceName: string;
  agentIds: string[];
  phoneNumberIds: string[];
  credits: string;
  tierId: string | null;
  /** Optional: switch Sales Practice on for the new workspace in Setup or
   *  Live, with its first sales leads. Omitted when the fieldset is unticked. */
  practice?: { status: 'SETUP' | 'LIVE'; leads: LeadEntry[] };
}

/**
 * Creates a ready-to-dial customer in one request.
 *
 * A server action rather than a browser fetch, so the staff token stays in the
 * httpOnly cookie. The backend does the whole thing in one transaction — there
 * is deliberately no partial success to report here, because there is no
 * partial success to have.
 */
export async function onboardCustomer(input: OnboardInput): Promise<OnboardOutcome> {
  // The practice block is checked here as well as in the form: a server action
  // is a POST endpoint of its own, and this one is the widest write there is.
  const practice = (input as { practice?: unknown }).practice;
  if (practice !== undefined) {
    if (typeof practice !== 'object' || practice === null) {
      return { ok: false, message: 'The Sales Practice settings were not understood.' };
    }
    const { status, leads } = practice as { status?: unknown; leads?: unknown };
    if (status !== 'SETUP' && status !== 'LIVE') {
      return { ok: false, message: 'Sales Practice starts in Setup or Live.' };
    }
    if (Array.isArray(leads) && leads.length > 0) {
      const checked = checkLeadEntries(leads);
      if (!checked.ok) return checked;
    } else if (leads !== undefined && !Array.isArray(leads)) {
      return { ok: false, message: 'The sales leads were not understood.' };
    }
  }

  try {
    const result = await apiFetch<OnboardResult>('/api/admin/customers/onboard', {
      method: 'POST',
      body: input,
    });

    // Every listing this touched. The agent pool and the DID inventory both
    // lost rows, and the accounts list gained one.
    revalidatePath('/accounts');
    revalidatePath('/workspaces');
    revalidatePath('/agents');
    revalidatePath('/phone-numbers');
    revalidatePath('/billing');
    revalidatePath('/');

    return { ok: true, result };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The customer was not onboarded.') };
    }
    throw err;
  }
}
