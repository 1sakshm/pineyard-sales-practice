import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Sales Practice server actions (S29).
 *
 * A server action is a POST endpoint of its own: anybody holding the staff
 * cookie can call it with any arguments at all. Each one checks what it was
 * handed before a request leaves, so a malformed call is refused here, in
 * words, rather than relying on the backend's zod schema alone. The second
 * half pins the request each valid call makes, and that refusals carry the
 * API's own sentence.
 */

const apiFetch = vi.fn();
const revalidatePath = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { ApiError, UnauthorizedError } = await import('@/lib/api');
const actions = await import('@/app/(console)/workspaces/[id]/practice-actions');

beforeEach(() => {
  apiFetch.mockReset();
  revalidatePath.mockReset();
});

const VIEW = {
  status: 'LIVE',
  enabled: true,
  live_call_cap: 20,
  daily_limit: 50,
  call_cap_secs: 600,
  max_call_cap_secs: 1800,
  default_pass_score: 70,
};

const LEAD = {
  id: 'lead_1',
  email: 'priya@acme.test',
  name: null,
  signedIn: false,
  linkedAt: null,
  lastSeenAt: null,
  inviteStatus: 'QUEUED',
  invitedAt: null,
  createdBy: 'Pineyard staff console',
  createdAt: '2026-11-20T10:00:00.000Z',
  removedAt: null,
  agents: 3,
  calls30d: 0,
  activeAgents7d: 0,
};

describe('runtime checks (S29)', () => {
  it('refuses a settings key inherited from Object, without a request', async () => {
    for (const key of ['constructor', 'toString', 'hasOwnProperty']) {
      const result = await actions.savePracticeSettings('ws_1', { [key]: 5 });
      expect(result).toEqual({ ok: false, message: 'That is not a Sales Practice setting.' });
    }
    const proto = await actions.savePracticeSettings('ws_1', JSON.parse('{"__proto__": 5}'));
    expect(proto.ok).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a value that is not a number, or a call cap that is not whole minutes', async () => {
    for (const patch of [
      { liveCallCap: '5' },
      { dailyLimit: 2.5 },
      { callCapSecs: 630 },
      { maxCallCapSecs: 90 },
      { defaultPassScore: 101 },
      { liveCallCap: null },
      'liveCallCap',
      null,
      [],
      {},
    ]) {
      const result = await actions.savePracticeSettings('ws_1', patch);
      expect(result.ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a status outside Off, Setup and Live, and a non-string workspace id', async () => {
    for (const status of ['ON', true, 1, null, undefined]) {
      expect((await actions.setPracticeStatus('ws_1', status)).ok).toBe(false);
    }
    for (const id of [undefined, null, 5, '', { id: 'ws_1' }]) {
      expect((await actions.setPracticeStatus(id, 'LIVE')).ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a non-string email instead of throwing', async () => {
    for (const email of [undefined, null, 42, { email: 'a@b.co' }, ['a@b.co'], '', 'not-an-email']) {
      const result = await actions.addPracticeLead('ws_1', email);
      expect(result.ok).toBe(false);
    }
    expect((await actions.addPracticeLead('ws_1', 'a@b.co', 7)).ok).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a bulk list that is not a list of entries, or is over 100', async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ email: `l${i}@acme.test` }));
    for (const entries of [undefined, 'a@b.co', [], [{ email: 5 }], [null], many]) {
      expect((await actions.addPracticeLeadsBulk('ws_1', entries)).ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses lead ids that are not strings, and moving agents to the lead being removed', async () => {
    expect((await actions.removePracticeLead('ws_1', 7)).ok).toBe(false);
    expect((await actions.removePracticeLead('ws_1', 'lead_1', 9)).ok).toBe(false);
    expect((await actions.removePracticeLead('ws_1', 'lead_1', 'lead_1')).ok).toBe(false);
    expect((await actions.resendPracticeLeadInvite('ws_1', null)).ok).toBe(false);
    expect((await actions.restorePracticeLead('ws_1', {})).ok).toBe(false);
    expect((await actions.purgePracticeLead('ws_1', [])).ok).toBe(false);
    expect((await actions.updatePracticeLead('ws_1', 'lead_1', { email: 5 })).ok).toBe(false);
    expect((await actions.updatePracticeLead('ws_1', 'lead_1', {})).ok).toBe(false);
    expect((await actions.readPracticeAudit('ws_1', 3)).ok).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('status and settings', () => {
  it('PATCHes the status and describes what the API answered', async () => {
    apiFetch.mockResolvedValue({ ...VIEW, status: 'SETUP', enabled: true, warnings: ['x', 3] });
    const result = await actions.setPracticeStatus('ws_1', 'SETUP');

    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice', {
      method: 'PATCH',
      body: { status: 'SETUP' },
    });
    expect(result).toMatchObject({ ok: true, warnings: ['x'] });
    expect(result.ok && result.message).toMatch(/in setup/);
    expect(revalidatePath).toHaveBeenCalledWith('/workspaces/ws_1');
    expect(revalidatePath).toHaveBeenCalledWith('/workspaces');
  });

  it('speaks `enabled` to an API that predates the status, and never offers it Setup', async () => {
    apiFetch.mockResolvedValue({ ...VIEW, status: undefined, enabled: false });
    await actions.setPracticeStatus('ws_1', 'OFF', { legacy: true });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice', {
      method: 'PATCH',
      body: { enabled: false },
    });

    apiFetch.mockReset();
    expect((await actions.setPracticeStatus('ws_1', 'SETUP', { legacy: true })).ok).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('saves the whole form in one PATCH, in seconds', async () => {
    apiFetch.mockResolvedValue({ ...VIEW, call_cap_secs: 900, seat_limit: null });
    const result = await actions.savePracticeSettings('ws_1', {
      callCapSecs: 900,
      seatLimit: null,
    });

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice', {
      method: 'PATCH',
      body: { callCapSecs: 900, seatLimit: null },
    });
    expect(result.ok && result.message).toBe('Saved 2 settings. Calls now run up to 15 minutes.');
  });

  it('passes the API sentence through on a refusal', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('VALIDATION_ERROR', 'The live-call cap can be at most 50 on this platform.', 400),
    );
    const result = await actions.savePracticeSettings('ws_1', { liveCallCap: 120 });
    expect(result).toEqual({
      ok: false,
      message: 'The live-call cap can be at most 50 on this platform.',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('says the session expired rather than throwing', async () => {
    apiFetch.mockRejectedValue(new UnauthorizedError());
    const result = await actions.setPracticeStatus('ws_1', 'LIVE');
    expect(result).toEqual({ ok: false, message: 'Your session has expired. Sign in again.' });
  });
});

describe('leads', () => {
  it('adds a lead with a trimmed email and name, and reports EXISTING_USER as a sign-in link', async () => {
    apiFetch.mockResolvedValue({ ...LEAD, inviteStatus: 'EXISTING_USER' });
    const result = await actions.addPracticeLead('ws_1', '  priya@acme.test ', ' Priya ');

    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/leads', {
      method: 'POST',
      body: { email: 'priya@acme.test', name: 'Priya' },
    });
    expect(result.ok && result.message).toMatch(/already have an Pineyard sign-in/);
    expect(result.ok && result.message).not.toMatch(/not sent/i);
  });

  it('bulk-adds in one request', async () => {
    apiFetch.mockResolvedValue({ created: [LEAD], restored: [], rejected: [] });
    const result = await actions.addPracticeLeadsBulk('ws_1', [
      { email: 'priya@acme.test', name: 'Priya' },
      { email: 'raj@acme.test' },
    ]);
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/leads/bulk', {
      method: 'POST',
      body: { entries: [{ email: 'priya@acme.test', name: 'Priya' }, { email: 'raj@acme.test' }] },
    });
    expect(result.ok).toBe(true);
  });

  it('removes a lead and moves their agents', async () => {
    apiFetch.mockResolvedValue({ lead: { ...LEAD, removedAt: '2026-11-24T00:00:00.000Z' }, movedAgents: 3 });
    const result = await actions.removePracticeLead('ws_1', 'lead_1', 'lead_2');

    expect(apiFetch).toHaveBeenCalledWith(
      '/api/admin/workspaces/ws_1/practice/leads/lead_1?moveAgentsTo=lead_2',
      { method: 'DELETE' },
    );
    expect(result.ok && result.message).toBe('priya@acme.test is no longer a sales lead. 3 agents moved.');
  });

  it('still reads the v1 delete answer, the bare lead', async () => {
    apiFetch.mockResolvedValue({ ...LEAD, removedAt: '2026-11-24T00:00:00.000Z' });
    const result = await actions.removePracticeLead('ws_1', 'lead_1');
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/leads/lead_1', {
      method: 'DELETE',
    });
    expect(result).toMatchObject({ ok: true, movedAgents: 0 });
  });

  it('encodes ids into the path', async () => {
    apiFetch.mockResolvedValue({ inviteStatus: 'QUEUED' });
    await actions.resendPracticeLeadInvite('ws/1', 'lead?x');
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/admin/workspaces/ws%2F1/practice/leads/lead%3Fx/resend',
      { method: 'POST' },
    );
  });

  it('shows the cooldown sentence when a resend comes too soon', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('PRACTICE_INVITE_COOLDOWN', 'An invite went to this lead under an hour ago.', 429),
    );
    const result = await actions.resendPracticeLeadInvite('ws_1', 'lead_1');
    expect(result).toEqual({ ok: false, message: 'An invite went to this lead under an hour ago.' });
  });

  it('changes the email of a lead who has not signed in', async () => {
    apiFetch.mockResolvedValue({ ...LEAD, email: 'p.shah@acme.test' });
    const result = await actions.updatePracticeLead('ws_1', 'lead_1', {
      email: ' p.shah@acme.test ',
      name: '',
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/leads/lead_1', {
      method: 'PATCH',
      body: { email: 'p.shah@acme.test', name: null },
    });
    expect(result.ok && result.message).toBe('Saved. The invite goes to p.shah@acme.test now.');
  });
});

describe('operations', () => {
  it('reads the live calls without revalidating anything', async () => {
    apiFetch.mockResolvedValue([]);
    const result = await actions.readPracticeLiveCalls('ws_1');
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/live-calls');
    expect(result.ok).toBe(true);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('queues unscored calls and counts them', async () => {
    apiFetch.mockResolvedValue({ queued: 4 });
    const result = await actions.rescoreUnscoredPractice('ws_1');
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/rescore-unscored', {
      method: 'POST',
    });
    expect(result.ok && result.message).toBe('4 calls queued for scoring again.');
  });

  it('reads older audit rows after the cursor', async () => {
    apiFetch.mockResolvedValue({ items: [], next_cursor: null });
    await actions.readPracticeAudit('ws_1', 'cur_9');
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/admin/workspaces/ws_1/practice/audit?cursor=cur_9&limit=50',
    );
  });
});

describe('scoring-rules backfill', () => {
  it('posts one workspace with the persona option, and says what is left', async () => {
    apiFetch.mockResolvedValue({ rescored: 2000, skipped: 3, remaining: 450 });
    const result = await actions.rescoreBackfillPractice('ws_1', { upgradePersonas: true });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/practice/rescore-backfill', {
      method: 'POST',
      body: { workspaceId: 'ws_1', upgradePersonas: true },
    });
    expect(result).toMatchObject({ ok: true, result: { remaining: 450 } });
    expect(result.ok && result.message).toBe(
      '2000 calls re-scored, 3 skipped (nothing left to score them from). 450 calls still on the old rules. Run it again to continue.',
    );
    expect(revalidatePath).toHaveBeenCalledWith('/workspaces/ws_1');
  });

  it('runs platform-wide with no workspace id in the body', async () => {
    apiFetch.mockResolvedValue({ rescored: 0, skipped: 0, remaining: 0 });
    const result = await actions.rescoreBackfillPractice(null);
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/practice/rescore-backfill', {
      method: 'POST',
      body: {},
    });
    expect(result.ok && result.message).toBe(
      'Every call across the platform is already scored under the current rules.',
    );
  });

  it('reads 409 PRACTICE_BACKFILL_IN_PROGRESS as already running', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('PRACTICE_BACKFILL_IN_PROGRESS', 'A re-score is already running for this workspace.', 409),
    );
    const result = await actions.rescoreBackfillPractice('ws_1');
    expect(result).toMatchObject({ ok: false, running: true });
    expect(result.message).toMatch(/already running/);
  });

  it('refuses a bad workspace id or option without a request', async () => {
    for (const id of [undefined, 5, '', { id: 'ws_1' }]) {
      expect((await actions.rescoreBackfillPractice(id)).ok).toBe(false);
    }
    for (const options of ['yes', [], { upgradePersonas: 'true' }]) {
      expect((await actions.rescoreBackfillPractice('ws_1', options)).ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('erasing a removed agent (S21)', () => {
  it('posts the erase with both ids encoded and counts the calls', async () => {
    apiFetch.mockResolvedValue({ erased: true, sessions: 4 });
    const result = await actions.erasePracticeAgent('ws/1', ' ag?1 ');
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws%2F1/practice/agents/ag%3F1/erase', {
      method: 'POST',
    });
    expect(result.ok && result.message).toBe(
      'The agent’s data was erased. Transcripts were deleted from 4 calls; the scores stay.',
    );
    expect(revalidatePath).toHaveBeenCalledWith('/workspaces/ws/1');
  });

  it('shows the 409 sentence for an agent still on a team, verbatim', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('PRACTICE_AGENT_NOT_REMOVED', 'Remove this agent before erasing their data.', 409),
    );
    const result = await actions.erasePracticeAgent('ws_1', 'ag_1');
    expect(result).toEqual({ ok: false, message: 'Remove this agent before erasing their data.' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refuses ids that are not strings, or blank, without a request', async () => {
    expect((await actions.erasePracticeAgent(5, 'ag_1')).ok).toBe(false);
    for (const agentId of [undefined, null, 7, '', '   ', 'x'.repeat(201)]) {
      expect((await actions.erasePracticeAgent('ws_1', agentId)).ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('staff add agents', () => {
  it('refuses a list that is not entries, or over 500, and a missing lead', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ email: `a${i}@acme.test` }));
    for (const entries of [undefined, [], [{ email: 'nope' }], many]) {
      expect((await actions.addPracticeAgents('ws_1', 'lead_1', entries)).ok).toBe(false);
    }
    expect((await actions.addPracticeAgents('ws_1', undefined, [{ email: 'a@acme.test' }])).ok).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('posts the entries with the lead and says when invites are held', async () => {
    apiFetch.mockResolvedValue({
      added: [{ id: 'ag_1', email: 'a@acme.test', name: 'Ana', inviteStatus: 'HELD' }],
      restored: [],
      rejected: [{ email: 'b@acme.test', reason: 'NOT_AVAILABLE' }],
      seats: { used: 4, limit: 10 },
    });
    const result = await actions.addPracticeAgents('ws_1', 'lead_1', [
      { email: 'a@acme.test', name: 'Ana' },
      { email: 'b@acme.test' },
    ]);
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces/ws_1/practice/agents', {
      method: 'POST',
      body: {
        entries: [{ email: 'a@acme.test', name: 'Ana' }, { email: 'b@acme.test' }],
        leadId: 'lead_1',
      },
    });
    expect(result.ok && result.message).toBe(
      '1 sales agent added, 1 not added. Their invites are held until Sales Practice goes live.',
    );
  });

  it('shows the seat-limit sentence', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('PRACTICE_SEAT_LIMIT', 'Only 2 seats are left on this workspace.', 409),
    );
    const result = await actions.addPracticeAgents('ws_1', 'lead_1', [{ email: 'a@acme.test' }]);
    expect(result).toEqual({ ok: false, message: 'Only 2 seats are left on this workspace.' });
  });
});

describe('onboarding with Sales Practice', () => {
  const base = {
    email: 'owner@acme.test',
    workspaceName: 'Acme',
    agentIds: [],
    phoneNumberIds: [],
    credits: '100',
    tierId: null,
  };

  it('refuses a practice block it cannot read, before any request', async () => {
    const { onboardCustomer } = await import('@/app/(console)/accounts/onboard/actions');
    for (const practice of ['LIVE', { status: 'OFF' }, { status: 'LIVE', leads: 'a@b.co' }, {
      status: 'SETUP',
      leads: [{ email: 'nope' }],
    }]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await onboardCustomer({ ...base, practice } as any);
      expect(result.ok).toBe(false);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('forwards a valid practice block', async () => {
    const { onboardCustomer } = await import('@/app/(console)/accounts/onboard/actions');
    apiFetch.mockResolvedValue({});
    const practice = { status: 'SETUP' as const, leads: [{ email: 'lead@acme.test', name: 'Lee' }] };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await onboardCustomer({ ...base, practice } as any);
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/customers/onboard', {
      method: 'POST',
      body: { ...base, practice },
    });
  });
});
