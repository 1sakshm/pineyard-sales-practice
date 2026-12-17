'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';

export interface MapResult {
  ok: boolean;
  message: string;
}

export type ResourceKind = 'DOCUMENT' | 'DICTIONARY' | 'FUNCTION' | 'CONNECTION';

/**
 * Maps a pooled resource to a workspace, or returns it to the pool.
 *
 * `workspaceId: null` is sent explicitly — the API refuses an omitted field
 * for exactly this reason, so a bug here cannot quietly un-share a resource a
 * workspace is using.
 *
 * The endpoint upserts, which is what makes this the *only* way a tool
 * connection ever becomes visible: connecting an integration is an OAuth flow
 * outside this platform, so a connection has no mapping row until staff make
 * one, and an unmapped connection is invisible to every workspace.
 */
export async function setResourceWorkspace(
  kind: ResourceKind,
  externalId: string,
  workspaceId: string | null,
): Promise<MapResult> {
  try {
    await apiFetch(
      `/api/admin/resources/${segment(kind)}/${segment(externalId)}/assignment`,
      { method: 'POST', body: { workspaceId } },
    );

    revalidatePath('/resources');
    revalidatePath('/workspaces');

    return {
      ok: true,
      message: workspaceId ? 'Mapped to the workspace.' : 'Returned to the pool.',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The mapping did not change.') };
    }
    throw err;
  }
}
