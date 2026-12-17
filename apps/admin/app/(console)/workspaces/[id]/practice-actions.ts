'use server';

import { revalidatePath } from 'next/cache';
import { apiFetch, ApiError, segment, UnauthorizedError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import {
  addedLeadMessage,
  backfillMessage,
  checkAgentEntries,
  checkLeadEntries,
  checkSettingsPatch,
  isEmail,
  isPracticeStatus,
  LEAD_NAME_MAX,
  minutes,
  plural,
} from '@/lib/practice';
import type {
  PracticeAgentErased,
  PracticeAgentsAdded,
  PracticeAuditPage,
  PracticeBackfillResult,
  PracticeInviteStatus,
  PracticeLead,
  PracticeLeadBulkResult,
  PracticeLeadCreated,
  PracticeLiveCall,
  PracticeStatus,
  WorkspacePractice,
} from '@/lib/types';

/**
 * Every Sales Practice write on the workspace page, and the two reads a client
 * component makes after the page has rendered (the live-call poll and the
 * older audit rows).
 *
 * Server actions are POST endpoints of their own, reachable by anyone holding
 * the staff cookie with any arguments they like, so each one checks its
 * arguments at runtime before the request leaves (S29): ids are non-empty
 * strings, settings go through `checkSettingsPatch` (own keys only, typed,
 * bounded, caps in whole minutes), statuses and emails are checked against
 * their sets. The backend validates all of it again; this is so a malformed
 * call is refused here, in words, rather than relying on that.
 *
 * Every refusal comes back as `{ ok: false, message }` carrying the API's own
 * sentence, which on this console is the actionable part.
 */

type Refusal = { ok: false; message: string };

function refusal(err: unknown, fallback: string): Refusal {
  if (err instanceof UnauthorizedError) {
    return { ok: false, message: 'Your session has expired. Sign in again.' };
  }
  if (err instanceof ApiError) {
    return { ok: false, message: userMessage(err, fallback) };
  }
  throw err;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

const NOT_A_WORKSPACE: Refusal = { ok: false, message: 'That is not a workspace.' };
const NOT_A_LEAD: Refusal = { ok: false, message: 'That is not a sales lead.' };

function practicePath(workspaceId: string, rest = ''): string {
  return `/api/admin/workspaces/${segment(workspaceId)}/practice${rest}`;
}

function refresh(workspaceId: string) {
  revalidatePath(`/workspaces/${workspaceId}`);
  // The listing carries a Practice column.
  revalidatePath('/workspaces');
}

/* ------------------------------------------------------------------------ */
/* Status and settings                                                       */
/* ------------------------------------------------------------------------ */

export type PracticeResult =
  | { ok: true; practice: WorkspacePractice; message: string; warnings: string[] }
  | Refusal;

async function patchPractice(
  workspaceId: string,
  body: Record<string, unknown>,
  describe: (practice: WorkspacePractice) => string,
  fallback: string,
): Promise<PracticeResult> {
  try {
    const practice = await apiFetch<WorkspacePractice>(practicePath(workspaceId), {
      method: 'PATCH',
      body,
    });
    refresh(workspaceId);
    return {
      ok: true,
      practice,
      message: describe(practice),
      warnings: Array.isArray(practice.warnings)
        ? practice.warnings.filter((w): w is string => typeof w === 'string')
        : [],
    };
  } catch (err) {
    return refusal(err, fallback);
  }
}

const STATUS_DONE: Record<PracticeStatus, string> = {
  OFF: 'Sales Practice is off. Nothing was deleted; turning it back on restores access.',
  SETUP:
    'Sales Practice is in setup. Sales leads can build and test personas; sales agents cannot start calls yet, and their invites wait.',
  LIVE: 'Sales Practice is live. Sales agents can start calls, and any held invites are being sent.',
};

/**
 * Moves the workspace between Off, Setup and Live. The sentence repeats what
 * the API answered rather than what was asked for.
 */
export async function setPracticeStatus(
  workspaceId: unknown,
  status: unknown,
  options?: unknown,
): Promise<PracticeResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isPracticeStatus(status)) {
    return { ok: false, message: 'Sales Practice can be Off, Setup or Live.' };
  }

  // An API older than the status field only knows on/off (`enabled`). The
  // section asks for `legacy` when the read had no `status`, and Setup is not
  // offered there, since that API has no way to express it.
  const legacy =
    typeof options === 'object' &&
    options !== null &&
    Object.hasOwn(options, 'legacy') &&
    (options as { legacy: unknown }).legacy === true;
  if (legacy && status === 'SETUP') {
    return { ok: false, message: 'This API cannot put Sales Practice in setup yet.' };
  }

  return patchPractice(
    workspaceId,
    legacy ? { enabled: status === 'LIVE' } : { status },
    (practice) => {
      const answered = isPracticeStatus(practice.status)
        ? practice.status
        : practice.enabled
          ? 'LIVE'
          : 'OFF';
      return STATUS_DONE[answered];
    },
    'Sales Practice was not changed.',
  );
}

/**
 * Saves the limits form: only the fields that changed, in the API's units
 * (seconds for the two call caps). One request, so the form never half-saves.
 */
export async function savePracticeSettings(
  workspaceId: unknown,
  patch: unknown,
): Promise<PracticeResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;

  const checked = checkSettingsPatch(patch);
  if (!checked.ok) return checked;

  const changed = Object.keys(checked.patch).length;
  return patchPractice(
    workspaceId,
    checked.patch,
    (practice) => {
      const cap = typeof practice.call_cap_secs === 'number' ? minutes(practice.call_cap_secs) : null;
      return `Saved ${plural(changed, 'setting')}.${cap !== null && 'callCapSecs' in checked.patch ? ` Calls now run up to ${cap} minutes.` : ''}`;
    },
    'The settings did not change.',
  );
}

/* ------------------------------------------------------------------------ */
/* Leads                                                                     */
/* ------------------------------------------------------------------------ */

export type AddLeadResult = { ok: true; lead: PracticeLeadCreated; message: string } | Refusal;

/** Adds one sales lead. The invite is queued by the API (or held while Off). */
export async function addPracticeLead(
  workspaceId: unknown,
  email: unknown,
  name?: unknown,
): Promise<AddLeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (typeof email !== 'string' || email.trim() === '') {
    return { ok: false, message: 'Enter an email address.' };
  }
  if (!isEmail(email)) return { ok: false, message: 'That is not an email address.' };
  if (name !== undefined && name !== null && typeof name !== 'string') {
    return { ok: false, message: 'That is not a name.' };
  }
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (trimmedName.length > LEAD_NAME_MAX) {
    return { ok: false, message: `A name can be at most ${LEAD_NAME_MAX} characters.` };
  }

  try {
    const lead = await apiFetch<PracticeLeadCreated>(practicePath(workspaceId, '/leads'), {
      method: 'POST',
      body: trimmedName ? { email: email.trim(), name: trimmedName } : { email: email.trim() },
    });
    refresh(workspaceId);
    return { ok: true, lead, message: addedLeadMessage(lead) };
  } catch (err) {
    return refusal(err, 'The sales lead was not added.');
  }
}

export type BulkLeadResult = { ok: true; result: PracticeLeadBulkResult } | Refusal;

/** Adds up to 100 sales leads in one request; each address is judged alone. */
export async function addPracticeLeadsBulk(
  workspaceId: unknown,
  entries: unknown,
): Promise<BulkLeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  const checked = checkLeadEntries(entries);
  if (!checked.ok) return checked;

  try {
    const result = await apiFetch<PracticeLeadBulkResult>(
      practicePath(workspaceId, '/leads/bulk'),
      { method: 'POST', body: { entries: checked.entries } },
    );
    refresh(workspaceId);
    return { ok: true, result };
  } catch (err) {
    return refusal(err, 'No sales leads were added.');
  }
}

export type LeadResult = { ok: true; lead: PracticeLead; message: string } | Refusal;

/**
 * Renames a lead, or changes the email of one who has not signed in yet (the
 * API refuses the email of a signed-in lead with `PRACTICE_LEAD_SIGNED_IN`).
 * A changed email re-queues the invite to the new address.
 */
export async function updatePracticeLead(
  workspaceId: unknown,
  leadId: unknown,
  changes: unknown,
): Promise<LeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) {
    return { ok: false, message: 'Nothing was changed.' };
  }

  const { email, name } = changes as Record<string, unknown>;
  const body: { email?: string; name?: string | null } = {};

  if (email !== undefined) {
    if (!isEmail(email)) return { ok: false, message: 'That is not an email address.' };
    body.email = email.trim();
  }
  if (name !== undefined) {
    if (name !== null && typeof name !== 'string') {
      return { ok: false, message: 'That is not a name.' };
    }
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length > LEAD_NAME_MAX) {
      return { ok: false, message: `A name can be at most ${LEAD_NAME_MAX} characters.` };
    }
    body.name = trimmed === '' ? null : trimmed;
  }
  if (Object.keys(body).length === 0) return { ok: false, message: 'Nothing was changed.' };

  try {
    const lead = await apiFetch<PracticeLead>(
      practicePath(workspaceId, `/leads/${segment(leadId)}`),
      { method: 'PATCH', body },
    );
    refresh(workspaceId);
    return {
      ok: true,
      lead,
      message:
        body.email !== undefined
          ? `Saved. The invite goes to ${lead.email} now.`
          : `Saved ${lead.email}.`,
    };
  } catch (err) {
    return refusal(err, 'The sales lead was not changed.');
  }
}

export type ResendResult =
  | { ok: true; inviteStatus: PracticeInviteStatus; message: string }
  | Refusal;

/** Sends the invitation again. The API allows one resend an hour per lead. */
export async function resendPracticeLeadInvite(
  workspaceId: unknown,
  leadId: unknown,
): Promise<ResendResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;

  try {
    const { inviteStatus } = await apiFetch<{ inviteStatus: PracticeInviteStatus }>(
      practicePath(workspaceId, `/leads/${segment(leadId)}/resend`),
      { method: 'POST' },
    );
    refresh(workspaceId);
    return {
      ok: true,
      inviteStatus,
      message:
        inviteStatus === 'HELD'
          ? 'Invite held: it is sent when Sales Practice leaves Off.'
          : 'Invite queued again; it goes out within a minute.',
    };
  } catch (err) {
    return refusal(err, 'The invite was not resent.');
  }
}

export type RemoveLeadResult =
  | { ok: true; lead: PracticeLead; movedAgents: number; message: string }
  | Refusal;

/**
 * Removes a sales lead, optionally moving their agents to another active lead
 * first. Without a target the agents stay, keep practising, and keep the
 * removed lead's name on them until somebody moves them.
 */
export async function removePracticeLead(
  workspaceId: unknown,
  leadId: unknown,
  moveAgentsTo?: unknown,
): Promise<RemoveLeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;
  if (moveAgentsTo !== undefined && moveAgentsTo !== null && !isId(moveAgentsTo)) {
    return { ok: false, message: 'That is not a sales lead to move the agents to.' };
  }
  if (moveAgentsTo === leadId) {
    return { ok: false, message: 'Their agents cannot be moved to the lead being removed.' };
  }

  const query = isId(moveAgentsTo) ? `?${new URLSearchParams({ moveAgentsTo })}` : '';

  try {
    const answer = await apiFetch<{ lead: PracticeLead; movedAgents: number } | PracticeLead>(
      practicePath(workspaceId, `/leads/${segment(leadId)}${query}`),
      { method: 'DELETE' },
    );
    // v1 answered the bare lead; v2 wraps it with the count it moved.
    const lead = 'lead' in answer ? answer.lead : answer;
    const movedAgents = 'lead' in answer ? answer.movedAgents : 0;
    refresh(workspaceId);
    return {
      ok: true,
      lead,
      movedAgents,
      message:
        movedAgents > 0
          ? `${lead.email} is no longer a sales lead. ${plural(movedAgents, 'agent')} moved.`
          : `${lead.email} is no longer a sales lead.`,
    };
  } catch (err) {
    return refusal(err, 'The sales lead was not removed.');
  }
}

/** Restores a removed lead with their remaining agents. Their next sign-in links them again. */
export async function restorePracticeLead(
  workspaceId: unknown,
  leadId: unknown,
): Promise<LeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;

  try {
    const { lead, agents } = await apiFetch<{ lead: PracticeLead; agents: number }>(
      practicePath(workspaceId, `/leads/${segment(leadId)}/restore`),
      { method: 'POST' },
    );
    refresh(workspaceId);
    return {
      ok: true,
      lead,
      message: `${lead.email} is a sales lead again, with ${plural(agents, 'agent')}.`,
    };
  } catch (err) {
    return refusal(err, 'The sales lead was not restored.');
  }
}

export type PurgeLeadResult = { ok: true; message: string } | Refusal;

/**
 * Deletes a removed lead for good. The API refuses one with any agents or
 * calls (`PRACTICE_LEAD_HAS_HISTORY`), whose sentence is shown as it is.
 */
export async function purgePracticeLead(
  workspaceId: unknown,
  leadId: unknown,
): Promise<PurgeLeadResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;

  try {
    await apiFetch<unknown>(practicePath(workspaceId, `/leads/${segment(leadId)}/purge`), {
      method: 'DELETE',
    });
    refresh(workspaceId);
    return { ok: true, message: 'The removed lead was deleted.' };
  } catch (err) {
    return refusal(err, 'The removed lead was not deleted.');
  }
}

export type AddAgentsResult =
  | { ok: true; result: PracticeAgentsAdded; message: string }
  | Refusal;

/**
 * Adds sales agents to one active lead's team, up to 500 at a time. The API
 * judges each address alone, refuses the whole request past the seat limit
 * (`PRACTICE_SEAT_LIMIT`, whose sentence names the seats left), and queues the
 * invites — held while the workspace is in Setup.
 */
export async function addPracticeAgents(
  workspaceId: unknown,
  leadId: unknown,
  entries: unknown,
): Promise<AddAgentsResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(leadId)) return NOT_A_LEAD;
  const checked = checkAgentEntries(entries);
  if (!checked.ok) return checked;

  try {
    const result = await apiFetch<PracticeAgentsAdded>(practicePath(workspaceId, '/agents'), {
      method: 'POST',
      body: { entries: checked.entries, leadId },
    });
    refresh(workspaceId);
    const added = result.added.length;
    const restored = result.restored.length;
    const held = [...result.added, ...result.restored].some((a) => a.inviteStatus === 'HELD');
    const parts = [`${plural(added, 'sales agent')} added`];
    if (restored) parts.push(`${plural(restored, 'removed agent')} restored`);
    if (result.rejected.length) parts.push(`${result.rejected.length} not added`);
    return {
      ok: true,
      result,
      message: `${parts.join(', ')}.${
        added + restored === 0
          ? ''
          : held
            ? ' Their invites are held until Sales Practice goes live.'
            : ' Their invites are queued and go out within a minute.'
      }`,
    };
  } catch (err) {
    return refusal(err, 'No sales agents were added.');
  }
}

/* ------------------------------------------------------------------------ */
/* Operations                                                                */
/* ------------------------------------------------------------------------ */

export type LiveCallsResult = { ok: true; calls: PracticeLiveCall[]; at: string } | Refusal;

/** The live-call table's poll. A read, but a client component holds no token. */
export async function readPracticeLiveCalls(workspaceId: unknown): Promise<LiveCallsResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;

  try {
    const calls = await apiFetch<PracticeLiveCall[]>(practicePath(workspaceId, '/live-calls'));
    return { ok: true, calls, at: new Date().toISOString() };
  } catch (err) {
    return refusal(err, 'The live calls could not be read.');
  }
}

export type RescoreResult = { ok: true; queued: number; message: string } | Refusal;

/** Queues every unscored call in the workspace for another scoring attempt. */
export async function rescoreUnscoredPractice(workspaceId: unknown): Promise<RescoreResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;

  try {
    const { queued } = await apiFetch<{ queued: number }>(
      practicePath(workspaceId, '/rescore-unscored'),
      { method: 'POST' },
    );
    refresh(workspaceId);
    return {
      ok: true,
      queued,
      message:
        queued === 0
          ? 'Nothing was waiting to be scored.'
          : `${plural(queued, 'call')} queued for scoring again.`,
    };
  } catch (err) {
    return refusal(err, 'Nothing was queued.');
  }
}

export type BackfillResult =
  | { ok: true; result: PracticeBackfillResult; message: string }
  | { ok: false; message: string; running?: boolean };

/**
 * Re-scores calls scored under older scoring rules (v2 spec §6,
 * `POST /api/admin/practice/rescore-backfill`). With a workspace id it runs
 * for that workspace; with `null` it runs across every workspace with calls
 * left on old rules. Each request is budgeted, so `remaining` > 0 means press
 * again. `upgradePersonas` also moves the personas onto the current rules.
 * A 409 `PRACTICE_BACKFILL_IN_PROGRESS` comes back as `running: true`.
 */
export async function rescoreBackfillPractice(
  workspaceId: unknown,
  options?: unknown,
): Promise<BackfillResult> {
  if (workspaceId !== null && !isId(workspaceId)) return NOT_A_WORKSPACE;
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
    return { ok: false, message: 'Those are not re-score options.' };
  }
  const raw =
    options && Object.hasOwn(options, 'upgradePersonas')
      ? (options as { upgradePersonas: unknown }).upgradePersonas
      : undefined;
  if (raw !== undefined && typeof raw !== 'boolean') {
    return { ok: false, message: 'Those are not re-score options.' };
  }

  const body: { workspaceId?: string; upgradePersonas?: boolean } = {};
  if (workspaceId !== null) body.workspaceId = workspaceId;
  if (raw !== undefined) body.upgradePersonas = raw;

  try {
    const result = await apiFetch<PracticeBackfillResult>('/api/admin/practice/rescore-backfill', {
      method: 'POST',
      body,
    });
    if (workspaceId !== null) refresh(workspaceId);
    return {
      ok: true,
      result,
      message: backfillMessage(result, workspaceId === null ? 'platform' : 'workspace'),
    };
  } catch (err) {
    if (err instanceof ApiError && err.code === 'PRACTICE_BACKFILL_IN_PROGRESS') {
      return {
        ok: false,
        running: true,
        message: `A re-score is already running${workspaceId === null ? '' : ' for this workspace'}. Try again in a minute.`,
      };
    }
    return refusal(err, 'Nothing was re-scored.');
  }
}

export type EraseAgentResult = { ok: true; sessions: number; message: string } | Refusal;

/**
 * Erases a removed sales agent's personal data (S21): their email and name go,
 * and every call's transcript and quotes are deleted; the scores stay. The API
 * refuses an agent who is still on a team with 409
 * `PRACTICE_AGENT_NOT_REMOVED`, whose sentence is shown as it is.
 */
export async function erasePracticeAgent(
  workspaceId: unknown,
  agentId: unknown,
): Promise<EraseAgentResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (typeof agentId === 'string') agentId = agentId.trim();
  if (!isId(agentId)) return { ok: false, message: 'Enter the sales agent’s id.' };

  try {
    const { sessions } = await apiFetch<PracticeAgentErased>(
      practicePath(workspaceId, `/agents/${segment(agentId)}/erase`),
      { method: 'POST' },
    );
    refresh(workspaceId);
    return {
      ok: true,
      sessions,
      message: `The agent’s data was erased. ${
        sessions === 0
          ? 'They had no calls.'
          : `Transcripts were deleted from ${plural(sessions, 'call')}; the scores stay.`
      }`,
    };
  } catch (err) {
    return refusal(err, 'Nothing was erased.');
  }
}

export type AuditResult = { ok: true; page: PracticeAuditPage } | Refusal;

/** Older rows of the practice audit log, after the cursor the last page gave. */
export async function readPracticeAudit(
  workspaceId: unknown,
  cursor: unknown,
): Promise<AuditResult> {
  if (!isId(workspaceId)) return NOT_A_WORKSPACE;
  if (!isId(cursor)) return { ok: false, message: 'There are no older entries to load.' };

  try {
    const page = await apiFetch<PracticeAuditPage>(
      practicePath(workspaceId, `/audit?${new URLSearchParams({ cursor, limit: '50' })}`),
    );
    return { ok: true, page };
  } catch (err) {
    return refusal(err, 'The older entries could not be read.');
  }
}
