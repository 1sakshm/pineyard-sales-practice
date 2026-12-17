import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The workspace page's Sales Practice controls: Off / Setup / Live with the
 * readiness checklist and a turn-off dialog that names who it reaches; every
 * staff limit in one form with one Save (minutes typed, seconds sent; fields
 * the operator did not touch follow a refresh, B18); and the sales-lead
 * lifecycle — active first, removed folded away, resend, remove with a move.
 */

const setPracticeStatus = vi.fn();
const savePracticeSettings = vi.fn();
const addPracticeLead = vi.fn();
const addPracticeLeadsBulk = vi.fn();
const removePracticeLead = vi.fn();
const resendPracticeLeadInvite = vi.fn();
const restorePracticeLead = vi.fn();
const purgePracticeLead = vi.fn();
const updatePracticeLead = vi.fn();
const readPracticeLiveCalls = vi.fn();
const addPracticeAgents = vi.fn();

vi.mock('@/app/(console)/workspaces/[id]/practice-actions', () => ({
  setPracticeStatus: (...args: unknown[]) => setPracticeStatus(...args),
  savePracticeSettings: (...args: unknown[]) => savePracticeSettings(...args),
  addPracticeLead: (...args: unknown[]) => addPracticeLead(...args),
  addPracticeLeadsBulk: (...args: unknown[]) => addPracticeLeadsBulk(...args),
  removePracticeLead: (...args: unknown[]) => removePracticeLead(...args),
  resendPracticeLeadInvite: (...args: unknown[]) => resendPracticeLeadInvite(...args),
  restorePracticeLead: (...args: unknown[]) => restorePracticeLead(...args),
  purgePracticeLead: (...args: unknown[]) => purgePracticeLead(...args),
  updatePracticeLead: (...args: unknown[]) => updatePracticeLead(...args),
  readPracticeLiveCalls: (...args: unknown[]) => readPracticeLiveCalls(...args),
  addPracticeAgents: (...args: unknown[]) => addPracticeAgents(...args),
  rescoreUnscoredPractice: vi.fn(),
  rescoreBackfillPractice: vi.fn(),
  erasePracticeAgent: vi.fn(),
  readPracticeAudit: vi.fn(),
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { SalesPracticeSection, SalesLeads } = await import(
  '@/app/(console)/workspaces/[id]/sales-practice-section'
);
const { PracticeLiveCalls, LIVE_POLL_MS } = await import(
  '@/app/(console)/workspaces/[id]/practice-ops'
);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const mock of [
    setPracticeStatus,
    savePracticeSettings,
    addPracticeLead,
    addPracticeLeadsBulk,
    removePracticeLead,
    resendPracticeLeadInvite,
    restorePracticeLead,
    purgePracticeLead,
    updatePracticeLead,
    readPracticeLiveCalls,
    addPracticeAgents,
    refresh,
  ]) {
    mock.mockReset();
  }
});

const PLATFORM = {
  kill_switch_on: false,
  starts_per_minute: 30,
  starts_last_minute: 2,
  max_concurrent: 5,
  live_total: 1,
  live_call_cap_total: 40,
  workspaces: { live: 2, setup: 1 },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const practice = (over: Record<string, unknown> = {}): any => ({
  status: 'LIVE',
  enabled: true,
  live_call_cap: 20,
  daily_limit: 50,
  call_cap_secs: 600,
  max_call_cap_secs: 1800,
  default_pass_score: 70,
  seat_limit: 50,
  weekly_goal_calls: null,
  retention_days: null,
  leads: 2,
  agents: 13,
  seats_used: 13,
  published_personas: 4,
  calls: 27,
  live_calls: 3,
  agents_at_limit_today: 1,
  readiness: {
    active_lead: true,
    lead_signed_in: false,
    published_personas: 0,
    credits: { balance: '1200.00', sufficient: true },
  },
  platform: PLATFORM,
  ...over,
});

const section = (over: Record<string, unknown> = {}) => (
  <SalesPracticeSection workspaceId="ws_1" practice={practice(over)} />
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lead = (over: Record<string, unknown> = {}): any => ({
  id: 'lead_1',
  email: 'priya@acme.test',
  name: null,
  signedIn: true,
  linkedAt: '2026-11-20T11:00:00.000Z',
  lastSeenAt: '2026-11-23T09:00:00.000Z',
  inviteStatus: 'SENT',
  invitedAt: '2026-11-20T10:00:00.000Z',
  createdBy: 'Pineyard staff console',
  createdAt: '2026-11-20T10:00:00.000Z',
  removedAt: null,
  agents: 5,
  calls30d: 12,
  activeAgents7d: 3,
  ...over,
});

describe('status', () => {
  it('names the status in words, with the platform state beside it', () => {
    render(section({ platform: { ...PLATFORM, kill_switch_on: true } }));
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText(/Kill switch on/)).toBeTruthy();
    expect(screen.getByText(/2 of 30 starts this minute/)).toBeTruthy();
  });

  it('asks before turning it off, naming the calls, agents and leads it reaches', async () => {
    setPracticeStatus.mockResolvedValue({
      ok: true,
      practice: practice({ status: 'OFF', enabled: false }),
      message: 'Sales Practice is off.',
      warnings: [],
    });
    render(section());

    fireEvent.click(screen.getByRole('button', { name: 'Turn off Sales Practice' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/Nothing is deleted\./);
    expect(dialog.textContent).toMatch(/3 calls are live now; they finish\./);
    expect(dialog.textContent).toMatch(/13 sales agents can't start new calls\./);
    expect(dialog.textContent).toMatch(/2 sales leads lose the Sales Practice pages\./);
    expect(setPracticeStatus).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(setPracticeStatus).toHaveBeenCalledWith('ws_1', 'OFF', { legacy: false }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByRole('status').textContent).toMatch(/Sales Practice is off\./);
  });

  it('starts setup from Off in one click, and shows the readiness checklist', async () => {
    setPracticeStatus.mockResolvedValue({
      ok: true,
      practice: practice({ status: 'SETUP' }),
      message: 'Sales Practice is in setup.',
      warnings: [],
    });
    render(section({ status: 'OFF', enabled: false }));

    const list = screen.getByRole('list', { name: 'Readiness' });
    expect(list.textContent).toMatch(/A lead who has signed in: missing\./);
    expect(list.textContent).toMatch(/Published personas: missing\./);
    expect(list.textContent).toMatch(/An active sales lead: done\./);

    fireEvent.click(screen.getByRole('button', { name: 'Start setup' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() =>
      expect(setPracticeStatus).toHaveBeenCalledWith('ws_1', 'SETUP', { legacy: false }),
    );
  });

  it('offers only on/off to an API that predates the status', () => {
    render(section({ status: undefined, enabled: false, readiness: undefined }));
    expect(screen.getByRole('button', { name: 'Turn on Sales Practice' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start setup' })).toBeNull();
    expect(screen.getByText(/on or off only/)).toBeTruthy();
  });
});

describe('figures', () => {
  it('shows seats used against the limit, and agents at the daily limit', () => {
    render(section({ seats_used: 50, seat_limit: 50, agents_at_limit_today: 2 }));
    expect(screen.getByText(/50 of 50 — full/)).toBeTruthy();
    expect(screen.getByText(/until 00:00 IST/)).toBeTruthy();
  });
});

describe('the limits form', () => {
  it('has one Save, sends only what changed, and sends the call cap in seconds', async () => {
    savePracticeSettings.mockResolvedValue({
      ok: true,
      practice: practice({ call_cap_secs: 900, daily_limit: 40 }),
      message: 'Saved 2 settings.',
      warnings: [],
    });
    render(section());

    expect(screen.getAllByRole('button', { name: /^save/i })).toHaveLength(1);
    const cap = screen.getByLabelText(/^Call cap/) as HTMLInputElement;
    expect(cap.value).toBe('10');

    fireEvent.change(cap, { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText(/^Daily limit per agent/), { target: { value: '40' } });
    expect(screen.getByText('2 unsaved changes.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save 2 changes' }));
    await waitFor(() =>
      expect(savePracticeSettings).toHaveBeenCalledWith('ws_1', { callCapSecs: 900, dailyLimit: 40 }),
    );
    expect(await screen.findByText('Saved 2 settings.')).toBeTruthy();
  });

  it('refuses a value out of range in the browser, marking the field invalid', async () => {
    render(section());
    const field = screen.getByLabelText(/^Live-call cap/);
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // The API reports no ceiling here, so the backend's default of 50 applies.
    expect((await screen.findByRole('alert')).textContent).toMatch(/from 1 to 50/);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toMatch(/error/);
    expect(savePracticeSettings).not.toHaveBeenCalled();
  });

  it('refuses a call cap above the ceiling', async () => {
    render(section({ max_call_cap_secs: 900 }));
    fireEvent.change(screen.getByLabelText(/^Call cap/), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at most 15 minutes/);
    expect(savePracticeSettings).not.toHaveBeenCalled();
  });

  it('confirms before lowering the live-call cap below calls live now', async () => {
    savePracticeSettings.mockResolvedValue({
      ok: true,
      practice: practice({ live_call_cap: 2 }),
      message: 'Saved 1 setting.',
      warnings: [],
    });
    render(section({ live_calls: 3 }));
    fireEvent.change(screen.getByLabelText(/^Live-call cap/), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/3 calls are live now and the new cap is 2/);
    expect(savePracticeSettings).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(savePracticeSettings).toHaveBeenCalledWith('ws_1', { liveCallCap: 2 }),
    );
  });

  it('checks the live-call cap against the platform ceiling the API reports, else 50', async () => {
    render(section());
    expect(screen.getByText(/The platform allows at most 50\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Live-call cap/), { target: { value: '51' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/from 1 to 50, the platform's ceiling/);
    expect(savePracticeSettings).not.toHaveBeenCalled();
    cleanup();

    savePracticeSettings.mockResolvedValue({
      ok: true,
      practice: practice({ live_call_cap: 80, max_live_call_cap: 100 }),
      message: 'Saved 1 setting.',
      warnings: [],
    });
    render(section({ max_live_call_cap: 100 }));
    fireEvent.change(screen.getByLabelText(/^Live-call cap/), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(savePracticeSettings).toHaveBeenCalledWith('ws_1', { liveCallCap: 80 }));
  });

  it('takes a blank seat limit as "no limit"', async () => {
    savePracticeSettings.mockResolvedValue({
      ok: true,
      practice: practice({ seat_limit: null }),
      message: 'Saved 1 setting.',
      warnings: [],
    });
    render(section());
    fireEvent.change(screen.getByLabelText(/^Seat limit/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(savePracticeSettings).toHaveBeenCalledWith('ws_1', { seatLimit: null }),
    );
  });

  it('follows a refresh in untouched fields and keeps what the operator is typing (B18)', () => {
    const { rerender } = render(section());
    fireEvent.change(screen.getByLabelText(/^Daily limit per agent/), { target: { value: '45' } });

    rerender(section({ live_call_cap: 33, daily_limit: 60 }));

    expect((screen.getByLabelText(/^Live-call cap/) as HTMLInputElement).value).toBe('33');
    expect((screen.getByLabelText(/^Daily limit per agent/) as HTMLInputElement).value).toBe('45');
  });

  it('warns about a default pass score below 40', () => {
    render(section());
    fireEvent.change(screen.getByLabelText(/^Default pass score/), { target: { value: '30' } });
    expect(screen.getByText(/Below 40 most calls pass/)).toBeTruthy();
  });
});

describe('sales leads', () => {
  it('puts active leads first and folds removed ones behind "Show N removed"', () => {
    render(
      <SalesLeads
        workspaceId="ws_1"
        leads={[
          lead({ id: 'lead_2', email: 'aaron@acme.test', removedAt: '2026-11-21T00:00:00.000Z' }),
          lead(),
        ]}
      />,
    );

    expect(screen.queryByText('aaron@acme.test')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 removed' }));
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0].textContent).toMatch(/priya@acme.test/);
    expect(rows[1].textContent).toMatch(/aaron@acme.test/);
    expect(screen.getByRole('button', { name: 'Restore aaron@acme.test' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^remove /i })).toHaveLength(1);
  });

  it('shows an unsigned lead as invited, with Resend', async () => {
    resendPracticeLeadInvite.mockResolvedValue({
      ok: true,
      inviteStatus: 'QUEUED',
      message: 'Invite queued again; it goes out within a minute.',
    });
    render(
      <SalesLeads
        workspaceId="ws_1"
        leads={[lead({ signedIn: false, inviteStatus: 'EXISTING_USER', lastSeenAt: null })]}
      />,
    );
    expect(screen.getByText('Invited')).toBeTruthy();
    expect(screen.getByText(/sent a sign-in link/)).toBeTruthy();
    expect(screen.getByText('Never')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Resend the invite to priya@acme.test' }));
    await waitFor(() => expect(resendPracticeLeadInvite).toHaveBeenCalledWith('ws_1', 'lead_1'));
    expect((await screen.findByRole('status')).textContent).toMatch(/Invite queued again/);
  });

  it('removes a lead and moves their agents to another lead', async () => {
    removePracticeLead.mockResolvedValue({
      ok: true,
      lead: lead({ removedAt: '2026-11-24T00:00:00.000Z' }),
      movedAgents: 5,
      message: 'priya@acme.test is no longer a sales lead. 5 agents moved.',
    });
    render(
      <SalesLeads
        workspaceId="ws_1"
        leads={[lead(), lead({ id: 'lead_2', email: 'raj@acme.test', name: 'Raj' })]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove priya@acme.test' }));
    const dialog = screen.getByRole('alertdialog');
    expect(removePracticeLead).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByLabelText(/Move them to Raj/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move agents and remove' }));

    await waitFor(() =>
      expect(removePracticeLead).toHaveBeenCalledWith('ws_1', 'lead_1', 'lead_2'),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('adds sales agents to a lead and lists what was refused', async () => {
    addPracticeAgents.mockResolvedValue({
      ok: true,
      result: {
        added: [{ id: 'ag_1', email: 'a@acme.test', name: null, inviteStatus: 'QUEUED' }],
        restored: [],
        rejected: [{ email: 'b@acme.test', reason: 'NOT_AVAILABLE' }],
      },
      message: '1 sales agent added, 1 not added.',
    });
    render(<SalesLeads workspaceId="ws_1" leads={[lead()]} />);

    fireEvent.click(screen.getByRole('button', { name: "Add sales agents to priya@acme.test's team" }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.change(within(dialog).getByLabelText(/Sales agents, one per line/), {
      target: { value: 'a@acme.test\nb@acme.test' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add agents' }));

    await waitFor(() =>
      expect(addPracticeAgents).toHaveBeenCalledWith('ws_1', 'lead_1', [
        { email: 'a@acme.test' },
        { email: 'b@acme.test' },
      ]),
    );
    expect(await screen.findByText('b@acme.test: not available to add')).toBeTruthy();
  });

  it('says invites are held while practice is off', () => {
    render(<SalesLeads workspaceId="ws_1" leads={[]} status="OFF" />);
    expect(screen.getByText(/Their invite is held/)).toBeTruthy();
  });

  it('adds one lead with a name and announces the result', async () => {
    addPracticeLead.mockResolvedValue({
      ok: true,
      lead: lead({ email: 'new@acme.test' }),
      message: 'new@acme.test is now a sales lead. Invite queued; it goes out within a minute.',
    });
    render(<SalesLeads workspaceId="ws_1" leads={[]} />);

    fireEvent.change(screen.getByLabelText('Sales lead email'), {
      target: { value: 'new@acme.test' },
    });
    fireEvent.change(screen.getByLabelText(/Sales lead name/), { target: { value: 'Nia' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add sales lead' }));

    await waitFor(() =>
      expect(addPracticeLead).toHaveBeenCalledWith('ws_1', 'new@acme.test', 'Nia'),
    );
    expect((await screen.findByRole('status')).textContent).toMatch(/Invite queued/);
  });

  it('adds a pasted list in one request and lists what was refused', async () => {
    addPracticeLeadsBulk.mockResolvedValue({
      ok: true,
      result: {
        created: [lead({ email: 'a@acme.test' })],
        restored: [],
        rejected: [{ email: 'priya@acme.test', reason: 'ALREADY_ADDED' }],
      },
    });
    render(<SalesLeads workspaceId="ws_1" leads={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add several' }));
    fireEvent.change(screen.getByLabelText(/one per line/), {
      target: { value: 'Ana, a@acme.test\npriya@acme.test\nnonsense' },
    });
    expect(screen.getByText(/1 line not understood/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 sales leads' }));
    await waitFor(() =>
      expect(addPracticeLeadsBulk).toHaveBeenCalledWith('ws_1', [
        { email: 'a@acme.test', name: 'Ana' },
        { email: 'priya@acme.test' },
      ]),
    );
    expect(await screen.findByText(/priya@acme.test: already a sales lead/)).toBeTruthy();
  });
});

describe('live calls', () => {
  it('re-reads every 15 seconds and keeps the last table when a read fails', async () => {
    vi.useFakeTimers();
    const call = {
      id: 's1',
      agent: { email: 'rep@acme.test', name: 'Rep One' },
      is_lead_test: false,
      persona_name: 'Busy CFO',
      started_at: '2026-11-24T10:00:00.000Z',
      elapsed_secs: 75,
      call_cap_secs: 600,
    };
    render(
      <PracticeLiveCalls workspaceId="ws_1" initial={[call]} readAt="2026-11-24T10:01:15.000Z" />,
    );
    expect(screen.getByText('Busy CFO')).toBeTruthy();
    expect(LIVE_POLL_MS).toBe(15_000);

    readPracticeLiveCalls.mockResolvedValueOnce({ ok: false, message: 'The API is down.' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_POLL_MS);
    });
    expect(readPracticeLiveCalls).toHaveBeenCalledWith('ws_1');
    expect(screen.getByText('Busy CFO')).toBeTruthy();
    expect(screen.getByText(/Last refresh failed/)).toBeTruthy();

    readPracticeLiveCalls.mockResolvedValueOnce({ ok: true, calls: [], at: '2026-11-24T10:01:30.000Z' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_POLL_MS);
    });
    expect(screen.getByText('No practice calls are live')).toBeTruthy();
  });
});
