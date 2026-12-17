'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { AgentSyncResult } from '@/lib/types';

export interface AssignResult {
  ok: boolean;
  message: string;
}

/**
 * Moves an agent between workspaces, or back to the pool.
 *
 * `workspaceId: null` is sent explicitly — the API refuses an omitted field
 * for exactly this reason, so a bug here cannot quietly un-share an agent a
 * workspace is using.
 */
export async function setAgentWorkspace(
  agentId: string,
  workspaceId: string | null,
): Promise<AssignResult> {
  try {
    await apiFetch(`/api/admin/agents/${segment(agentId)}/assignment`, {
      method: 'POST',
      body: { workspaceId },
    });

    revalidatePath('/agents');
    revalidatePath('/workspaces');

    return {
      ok: true,
      message: workspaceId ? 'Agent assigned.' : 'Agent returned to the pool.',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The assignment did not change.') };
    }
    throw err;
  }
}

/**
 * Pulls the agent pool from the provider.
 *
 * Sync owns configuration and staff own assignment: a refresh updates what
 * each agent *is* and never touches whose it is. New agents land in the pool
 * unassigned; agents the provider stops listing are marked removed, never
 * deleted. The result is reported in words — a sync that read nothing marks
 * nothing removed and says so, because reporting that as "Synced" is how a
 * provider outage passes for a pool that shrank.
 */
export async function syncAgents(): Promise<AssignResult> {
  try {
    const result = await apiFetch<AgentSyncResult>('/api/admin/agents/sync', { method: 'POST' });

    revalidatePath('/agents');
    revalidatePath('/');

    const parts = [`${result.synced} synced`];
    if (result.removed) parts.push(`${result.removed} marked removed`);
    if (result.failed) parts.push(`${result.failed} failed to refresh`);

    return {
      ok: true,
      message: result.truncated
        ? `${parts.join(', ')} — the provider returned nothing usable, so nothing was marked removed.`
        : `${parts.join(', ')}.`,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return { ok: false, message: 'Your session has expired. Sign in again.' };
    }
    if (err instanceof ApiError) {
      return { ok: false, message: userMessage(err, 'The pool was not refreshed.') };
    }
    throw err;
  }
}
