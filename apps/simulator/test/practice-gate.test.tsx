import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePracticeGate } from '@/components/practice-gate';
import { ApiError } from '@/lib/api-error';
import { NO_ACCESS } from '@/lib/messages';
import type { Membership, PracticeHome, PracticeMe } from '@/lib/types';

const mocks = vi.hoisted(() => ({
  api: {
    getMe: vi.fn(),
    joinMembership: vi.fn(),
    declineMembership: vi.fn(),
  },
  signOut: vi.fn(),
}));

vi.mock('@/lib/practice-api', () => ({ usePracticeApi: () => mocks.api }));
vi.mock('@clerk/nextjs', () => ({
  useClerk: () => ({
    signOut: mocks.signOut,
    user: { primaryEmailAddress: { emailAddress: 'clerk@example.com' } },
  }),
}));

function membership(over: Partial<Membership> = {}): Membership {
  return {
    practiceAgentId: 'pa_acme',
    workspaceId: 'ws_acme',
    workspaceName: 'Acme',
    invitedBy: 'Lead Lee',
    joined: false,
    practiceStatus: 'LIVE',
    addedAt: '2026-11-20T00:00:00Z',
    ...over,
  };
}

function home(over: Partial<PracticeHome> = {}): PracticeHome {
  return {
    agent: { id: 'pa_acme', email: 'rep@example.com', name: null },
    workspace: { id: 'ws_acme', name: 'Acme' },
    practiceStatus: 'LIVE',
    personas: [],
    assignments: [],
    today: { count: 0, limit: 50, resetsAt: '2026-11-24T18:30:00Z' },
    callCapSecs: 600,
    practicePaused: false,
    pausedReason: null,
    openCall: null,
    stats: { streakDays: 0, callsThisWeek: 0, weeklyGoal: null, totalCalls: 0, practisedPersonas: 0, suggestedPersonaId: null },
    ...over,
  };
}

function me(over: Partial<PracticeMe> = {}): PracticeMe {
  return { account: { email: 'rep@example.com', name: null }, memberships: [], home: null, ...over };
}

/** Renders the gate's screen, or a marker once a home is ready. */
function Harness() {
  const gate = usePracticeGate();
  if (gate.home) {
    return (
      <div>
        <p>HOME {gate.home.workspace.name}</p>
        {gate.canSwitch ? <button onClick={gate.switchWorkspace}>Switch team</button> : null}
      </div>
    );
  }
  return <>{gate.screen}</>;
}

beforeEach(() => {
  mocks.api.getMe.mockReset();
  mocks.api.joinMembership.mockReset();
  mocks.api.declineMembership.mockReset();
  mocks.signOut.mockReset();
  window.localStorage.clear();
});

describe('no access (Top#5)', () => {
  it('shows NO_ACCESS with "Signed in as" and "Use a different email"', async () => {
    mocks.api.getMe.mockRejectedValue(new ApiError('PRACTICE_NO_ACCESS', 'no', 403));
    render(<Harness />);
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(screen.getByText('clerk@example.com')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: '/sign-in' });
  });
});

describe('paused is never "no access" (S34/B13)', () => {
  it('a workspace staff turned off is paused, naming the team', async () => {
    mocks.api.getMe.mockResolvedValue(
      me({
        memberships: [membership({ joined: true, practiceStatus: 'OFF' })],
        home: home({ practicePaused: true, pausedReason: 'WORKSPACE_OFF', practiceStatus: 'OFF' }),
      }),
    );
    render(<Harness />);
    expect(await screen.findByText('Practice is paused right now.')).toBeTruthy();
    expect(screen.getByText(/Acme has paused practice/)).toBeTruthy();
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
  });

  it('a workspace still in setup says it has not started yet', async () => {
    mocks.api.getMe.mockResolvedValue(
      me({
        memberships: [membership({ joined: true, practiceStatus: 'SETUP' })],
        home: home({ practicePaused: true, pausedReason: 'WORKSPACE_SETUP' }),
      }),
    );
    render(<Harness />);
    expect(await screen.findByText("Practice hasn't started yet.")).toBeTruthy();
  });

  it('the platform switch (PRACTICE_NOT_ENABLED) is paused too', async () => {
    mocks.api.getMe.mockRejectedValue(
      new ApiError('PRACTICE_NOT_ENABLED', 'off', 503, { reason: 'PLATFORM_PAUSED' }),
    );
    render(<Harness />);
    expect(await screen.findByText('Practice is paused right now.')).toBeTruthy();
    expect(screen.getByText(/paused for everyone/)).toBeTruthy();
  });
});

describe('choosing a workspace (S2)', () => {
  it('never opens a home without an explicit join, and joins on click', async () => {
    mocks.api.getMe
      .mockResolvedValueOnce(me({ memberships: [membership()] }))
      .mockResolvedValueOnce(me({ memberships: [membership({ joined: true })], home: home() }));
    mocks.api.joinMembership.mockResolvedValue(membership({ joined: true }));

    render(<Harness />);
    expect(await screen.findByText('Join your team on Pineyard Sales Practice')).toBeTruthy();
    expect(screen.getByText('Lead Lee added you to practise with Acme.')).toBeTruthy();
    expect(screen.queryByText(/HOME/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('HOME Acme')).toBeTruthy();
    expect(mocks.api.joinMembership).toHaveBeenCalledWith('pa_acme');
    // The home is asked for BY workspace, and remembered for next time.
    expect(mocks.api.getMe).toHaveBeenLastCalledWith('ws_acme');
    expect(window.localStorage.getItem('pineyard-practice:workspace')).toBe('ws_acme');
  });

  it('lists several teams and opens the one picked, by id', async () => {
    const both = [
      membership({ joined: true }),
      membership({ practiceAgentId: 'pa_globex', workspaceId: 'ws_globex', workspaceName: 'Globex', joined: true, practiceStatus: 'SETUP' }),
    ];
    mocks.api.getMe
      .mockResolvedValueOnce(me({ memberships: both }))
      .mockResolvedValueOnce(me({ memberships: both, home: home({ workspace: { id: 'ws_globex', name: 'Globex' } }) }));

    render(<Harness />);
    expect(await screen.findByText('Choose where to practise')).toBeTruthy();
    expect(screen.getByText('Starting soon')).toBeTruthy();
    const globex = screen.getByRole('listitem', { name: /Globex/ });
    fireEvent.click(globex.querySelector('button')!);
    expect(await screen.findByText('HOME Globex')).toBeTruthy();
    expect(mocks.api.getMe).toHaveBeenLastCalledWith('ws_globex');

    // Switching goes back to the picker without another request.
    fireEvent.click(screen.getByRole('button', { name: 'Switch team' }));
    expect(screen.getByText('Choose where to practise')).toBeTruthy();
    expect(window.localStorage.getItem('pineyard-practice:workspace')).toBeNull();
  });

  it('asks for the remembered workspace, and forgets it when it is no longer joined', async () => {
    window.localStorage.setItem('pineyard-practice:workspace', 'ws_old');
    mocks.api.getMe
      .mockRejectedValueOnce(new ApiError('PRACTICE_MEMBERSHIP_REQUIRED', 'join first', 409, { practiceAgentId: 'pa_old' }))
      .mockResolvedValueOnce(me({ memberships: [membership({ joined: true })], home: home() }));

    render(<Harness />);
    expect(await screen.findByText('HOME Acme')).toBeTruthy();
    expect(mocks.api.getMe.mock.calls).toEqual([['ws_old'], [undefined]]);
    expect(window.localStorage.getItem('pineyard-practice:workspace')).toBe('ws_acme');
  });

  it('declines only after confirming, then re-reads', async () => {
    mocks.api.getMe
      .mockResolvedValueOnce(me({ memberships: [membership()] }))
      .mockRejectedValueOnce(new ApiError('PRACTICE_NO_ACCESS', 'no', 403));
    mocks.api.declineMembership.mockResolvedValue(undefined);

    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(mocks.api.declineMembership).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Decline Acme' }));
    await waitFor(() => expect(mocks.api.declineMembership).toHaveBeenCalledWith('pa_acme'));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it('says so when a join fails, and stays on the picker', async () => {
    mocks.api.getMe.mockResolvedValue(me({ memberships: [membership()] }));
    mocks.api.joinMembership.mockRejectedValue(new ApiError('NOT_FOUND', 'gone', 404));
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    expect(await screen.findByText("We couldn't join that team. Try again.")).toBeTruthy();
  });
});

describe('load failures', () => {
  it('shows a retry page with its own wording, never the server message', async () => {
    mocks.api.getMe
      .mockRejectedValueOnce(new ApiError('RATE_LIMITED', 'Vocobase upstream said no', 429))
      .mockResolvedValueOnce(me({ memberships: [membership({ joined: true })], home: home() }));
    render(<Harness />);
    expect(await screen.findByText("We couldn't load your practice page.")).toBeTruthy();
    expect(screen.getByText(/Too many requests just now/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/vocobase/i);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('HOME Acme')).toBeTruthy();
  });
});
