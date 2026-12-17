'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { CampaignTransferPlan, Page, WorkspaceRow } from '@/lib/types';

/**
 * The three reads and one write behind moving a campaign between workspaces.
 *
 * Server actions rather than browser fetches, including the two reads: the
 * staff token lives in an httpOnly cookie and a client component has nothing
 * to read the API with. Every refusal comes back as `{ ok: false, message }`
 * carrying the backend's own sentence — "stop it before moving it", "the
 * target has been deleted", "it had 400 contacts and has 402 now" each name a
 * different thing to go and do, and a console that collapsed them into "the
 * move failed" would throw away the only actionable part.
 */

/** What the target picker needs, and nothing else. `deleted_at` is carried
 *  because a deleted workspace is shown rather than filtered out — see the
 *  picker in `move-campaign.tsx`. */
export interface PickableWorkspace {
  id: string;
  name: string;
  slug: string;
  deleted_at: string | null;
}

export type WorkspaceSearchResult =
  | { ok: true; workspaces: PickableWorkspace[]; total: number }
  | { ok: false; message: string };

export type PreviewResult =
  | { ok: true; plan: CampaignTransferPlan }
  | { ok: false; message: string };

export interface MoveResult {
  ok: boolean;
  message: string;
}

/** How many workspaces the picker shows at once. The caller is told the true
 *  total beside them, so a workspace missing from the list reads as "narrow the
 *  search", never as "no such workspace". */
const PICKER_LIMIT = 20;

/**
 * Workspaces matching what the operator typed.
 *
 * An empty `q` is deliberate and is what the picker mounts with: the listing
 * answers the newest workspaces rather than a 400, so the dialog opens with
 * something to choose from instead of an empty box.
 */
export async function searchWorkspaces(q: string): Promise<WorkspaceSearchResult> {
  const query = new URLSearchParams({ q: q.trim(), limit: String(PICKER_LIMIT) });

  try {
    const page = await apiFetch<Page<WorkspaceRow>>(`/api/admin/workspaces?${query}`);

    return {
      ok: true,
      workspaces: page.items.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        deleted_at: workspace.deleted_at,
      })),
      total: page.total,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The workspace list could not be read.') };
    }
    throw err;
  }
}

/**
 * What the move would do.
 *
 * The backend derives this from the same function the commit re-runs inside its
 * own transaction, so the sentences the operator agrees to and the write that
 * follows cannot describe different things. Nothing is written here.
 */
export async function previewCampaignTransfer(
  campaignId: string,
  targetWorkspaceId: string,
): Promise<PreviewResult> {
  const query = new URLSearchParams({ target: targetWorkspaceId });

  try {
    const plan = await apiFetch<CampaignTransferPlan>(
      `/api/admin/campaigns/${segment(campaignId)}/transfer-preview?${query}`,
    );
    return { ok: true, plan };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'That move could not be described.') };
    }
    throw err;
  }
}

/**
 * Performs it. One request, one transaction, and no undo.
 *
 * `expectedContactCount` is the count from the preview the operator read, not a
 * number derived here: the backend re-counts inside the transaction and refuses
 * with `CONCURRENT_MODIFICATION` when the two disagree. A count recomputed at
 * the moment of the click would always agree with itself, which would leave the
 * safeguard looking exactly as it does now while moving whatever the campaign
 * happens to hold.
 */
export async function moveCampaign(
  campaignId: string,
  targetWorkspaceId: string,
  expectedContactCount: number,
  sourceWorkspaceId: string,
): Promise<MoveResult> {
  try {
    const plan = await apiFetch<CampaignTransferPlan>(
      `/api/admin/campaigns/${segment(campaignId)}/transfer`,
      { method: 'POST', body: { targetWorkspaceId, expectedContactCount } },
    );

    // Both workspace pages, because the campaign left one and arrived at the
    // other. A stale source page still listing it is how the same campaign gets
    // moved twice — the second time from a workspace that no longer holds it.
    revalidatePath(`/workspaces/${sourceWorkspaceId}`);
    revalidatePath(`/workspaces/${targetWorkspaceId}`);
    // The listing counts campaigns per workspace, so two of its rows are wrong.
    revalidatePath('/workspaces');

    return {
      ok: true,
      message: `“${plan.campaign.name}” is now in ${plan.target.name}, paused. Someone there has to set an agent and a phone number before it can run.`,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'Nothing was moved.') };
    }
    throw err;
  }
}

// Sales Practice actions live in `practice-actions.ts` beside this file.
