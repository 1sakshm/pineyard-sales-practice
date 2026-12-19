import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticeApp } from '@/components/practice-app';
import { ApiError } from '@/lib/api-error';
import {
  CONSENT,
  DROPPED,
  LAST_CALL_TODAY,
  NO_ACCESS,
  NOT_CONNECTED,
  ONE_MINUTE_LEFT,
  SAVED,
  TOO_SHORT,
  UNDER_MIN_NOTICE,
} from '@/lib/messages';
import type { Persona, PracticeHome, PracticeMe, PracticeSession, RepCallResult } from '@/lib/types';

type ConnectMode = 'answer' | 'hang' | 'connected-only';

const mocks = vi.hoisted(() => ({
  api: {
    getMe: vi.fn(),
    joinMembership: vi.fn(),
    declineMembership: vi.fn(),
    startSession: vi.fn(),
    endSession: vi.fn(),
    getSession: vi.fn(),
    mySessions: vi.fn(),
    flagSession: vi.fn(),
  },
  signOut: vi.fn(),
  connectMode: 'answer' as ConnectMode,
  clients: [] as Array<{ emit: (event: string) => void; enableMic: (on: boolean) => void }>,
  transportOptions: [] as unknown[],
}));

vi.mock('@/lib/practice-api', () => ({
  usePracticeApi: () => mocks.api,
  endBeaconUrl: (id: string, key: string) => `http://api.test/api/practice/sessions/${id}/end-beacon?key=${key}`,
}));

vi.mock('@clerk/nextjs', () => ({
  useClerk: () => ({ signOut: mocks.signOut, user: null }),
}));

vi.mock('@pipecat-ai/client-js', () => {
  class PipecatClient {
    handlers = new Map<string, (data?: unknown) => void>();
    enableMic = vi.fn();
    constructor() {
      mocks.clients.push(this);
    }
    on(event: string, handler: (data?: unknown) => void) {
      this.handlers.set(event, handler);
    }
    emit(event: string) {
      this.handlers.get(event)?.();
    }
    async connect() {
      if (mocks.connectMode === 'hang') return new Promise(() => undefined);
      this.emit('connected');
      if (mocks.connectMode === 'connected-only') return new Promise(() => undefined);
      this.emit('botReady');
      return {};
    }
    async disconnect() {
      this.emit('disconnected');
    }
  }
  return {
    PipecatClient,
    RTVIEvent: {
      Connected: 'connected',
      Disconnected: 'disconnected',
      BotReady: 'botReady',
      BotDisconnected: 'botDisconnected',
      Error: 'error',
      BotStartedSpeaking: 'botStartedSpeaking',
      BotStoppedSpeaking: 'botStoppedSpeaking',
      UserStartedSpeaking: 'userStartedSpeaking',
      UserStoppedSpeaking: 'userStoppedSpeaking',
    },
  };
});

vi.mock('@pipecat-ai/daily-transport', () => ({
  DailyTransport: class {
    constructor(options?: unknown) {
      mocks.transportOptions.push(options);
    }
  },
}));

function persona(id: string, name: string, difficulty: Persona['difficulty'], extra: Partial<Persona> = {}): Persona {
  const word = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' }[difficulty];
  return {
    id,
    name,
    difficulty,
    label: `${name} (${word})`,
    brief: {
      roleCompany: `${name}, owner of a small shop`,
      scenario: `${name} is unhappy with the current supplier.`,
      goal: 'Book a second meeting',
      opener: 'REP',
    },
    callCapSecs: 600,
    practisedCount: 0,
    lastPractisedAt: null,
    ...extra,
  };
}

const PERSONAS: Persona[] = [
  persona('persona_manoj_internal', 'Manoj', 'HARD', { practisedCount: 3 }),
  persona('persona_priya_internal', 'Priya', 'EASY'),
  persona('persona_ravi_internal', 'Ravi', 'MEDIUM'),
];

function makeHome(overrides: Partial<PracticeHome> = {}): PracticeHome {
  return {
    agent: { id: 'agent_1', email: 'rep@example.com', name: 'Asha Rao' },
    workspace: { id: 'ws_1', name: 'Acme Sales' },
    practiceStatus: 'LIVE',
    personas: PERSONAS,
    assignments: [],
    today: { count: 3, limit: 50, resetsAt: '2030-01-01T18:30:00.000Z' },
    callCapSecs: 600,
    practicePaused: false,
    pausedReason: null,
    openCall: null,
    stats: {
      streakDays: 2,
      callsThisWeek: 3,
      weeklyGoal: 5,
      totalCalls: 12,
      practisedPersonas: 2,
      suggestedPersonaId: null,
    },
    ...overrides,
  };
}

function makeMe(home: Partial<PracticeHome> | null = {}): PracticeMe {
  return {
    account: { email: 'rep@example.com', name: 'Asha Rao' },
    memberships: [
      {
        practiceAgentId: 'agent_1',
        workspaceId: 'ws_1',
        workspaceName: 'Acme Sales',
        invitedBy: 'lead@example.com',
        joined: true,
        practiceStatus: 'LIVE',
        addedAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    home: home === null ? null : makeHome(home),
  };
}

function makeSession(overrides: Partial<PracticeSession> = {}): PracticeSession {
  return {
    id: 'sess_1',
    room_url: 'https://rooms.example/abc',
    token: 'room-token',
    max_duration_secs: 600,
    end_key: 'one-time key',
    connect_timeout_secs: 20,
    min_scored_secs: 60,
    ...overrides,
  };
}

function callResult(overrides: Partial<RepCallResult> = {}): RepCallResult {
  return {
    id: 'sess_1',
    personaId: 'persona_manoj_internal',
    personaName: 'Manoj',
    difficulty: 'HARD',
    startedAt: '2026-11-24T10:00:00.000Z',
    durationSecs: 252,
    status: 'COMPLETED',
    countsTowardProgress: true,
    tooShortReason: null,
    minScoredSecs: 60,
    flagged: false,
    flagWindowOpen: true,
    ...overrides,
  };
}

/** Nothing an agent sees may say how a call went (CLAUDE.md rule 1), or name the supplier (rule 2). */
function expectScoreFree() {
  const text = document.body.textContent ?? '';
  expect(text).not.toMatch(/score|pass|fail|feedback|transcript|criteri|%/i);
  expect(text).not.toMatch(/vocobase/i);
}

const getUserMedia = vi.fn();
const sendBeacon = vi.fn();

beforeEach(() => {
  localStorage.clear();
  mocks.connectMode = 'answer';
  mocks.api.getMe.mockReset();
  mocks.api.startSession.mockReset();
  mocks.api.endSession.mockReset().mockResolvedValue(undefined);
  mocks.api.getSession.mockReset().mockResolvedValue(callResult());
  mocks.api.mySessions.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  mocks.api.flagSession.mockReset().mockResolvedValue(undefined);
  mocks.signOut.mockReset();
  mocks.clients.length = 0;
  mocks.transportOptions.length = 0;
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  sendBeacon.mockReset().mockReturnValue(true);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
});

async function startCallWith(personaLabel: string) {
  fireEvent.click(await screen.findByLabelText(personaLabel));
  fireEvent.click(screen.getByRole('button', { name: 'Start Conversation' }));
}

async function inLiveCall(session: Partial<PracticeSession> = {}) {
  mocks.api.getMe.mockResolvedValue(makeMe());
  mocks.api.startSession.mockResolvedValue(makeSession(session));
  render(<PracticeApp />);
  await startCallWith('Manoj (Hard)');
  return screen.findByRole('button', { name: /^End$/ });
}

describe('access', () => {
  it('shows the no-access page for an email nobody added', async () => {
    mocks.api.getMe.mockRejectedValue(new ApiError('PRACTICE_NO_ACCESS', 'no', 403));
    render(<PracticeApp />);
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(screen.queryByText('Choose a customer to practise with')).toBeNull();
  });

  it('shows "paused" when practice is paused for the team', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe({ practicePaused: true, pausedReason: 'WORKSPACE_OFF' }));
    render(<PracticeApp />);
    expect(await screen.findByText('Practice is paused right now.')).toBeTruthy();
  });

  it('shows "paused" when the server says practice is not enabled', async () => {
    mocks.api.getMe.mockRejectedValue(new ApiError('PRACTICE_NOT_ENABLED', 'off', 503));
    render(<PracticeApp />);
    expect(await screen.findByText('Practice is paused right now.')).toBeTruthy();
  });
});

describe('home', () => {
  it('greets the agent, shows a positive counter, the week and the streak, and the consent line', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    render(<PracticeApp />);
    expect(await screen.findByText(/Hi Asha/)).toBeTruthy();
    expect(screen.getByText(/Acme Sales/)).toBeTruthy();
    expect(screen.getByText('3 practice calls today · 47 left')).toBeTruthy();
    expect(screen.getByText('3 of 5 calls')).toBeTruthy();
    expect(screen.getByText('2 days in a row')).toBeTruthy();
    expect(screen.getByText(CONSENT)).toBeTruthy();
    expectScoreFree();
  });

  it('groups customers by difficulty, shows how often each was practised, and never an id', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    render(<PracticeApp />);
    await screen.findByLabelText('Manoj (Hard)');
    expect(screen.getByText('Choose a customer to practise with')).toBeTruthy();
    expect(screen.getByText('Practised 3×')).toBeTruthy();
    // Three customers: no search box.
    expect(screen.queryByLabelText('Search customers')).toBeNull();
    expect(document.body.textContent).not.toMatch(/persona_\w+_internal/);
  });

  it('offers search only for a long list, by label', async () => {
    const many = Array.from({ length: 9 }, (_, i) => persona(`p_${i}`, `Customer${i}`, 'MEDIUM'));
    mocks.api.getMe.mockResolvedValue(makeMe({ personas: [...many, PERSONAS[1]!] }));
    render(<PracticeApp />);
    const search = await screen.findByLabelText('Search customers');
    fireEvent.change(search, { target: { value: 'pri' } });
    expect(screen.getByLabelText('Priya (Easy)')).toBeTruthy();
    expect(screen.queryByLabelText('Customer1 (Medium)')).toBeNull();
  });

  it('says so when there are no customers', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe({ personas: [] }));
    render(<PracticeApp />);
    expect(await screen.findByText('No practice customers yet. Your manager is setting them up.')).toBeTruthy();
  });

  it('keeps Start disabled until a customer is picked, then shows the brief and what is selected', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    render(<PracticeApp />);
    const start = (await screen.findByRole('button', { name: 'Start Conversation' })) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Ravi (Medium)'));
    expect(start.disabled).toBe(false);
    expect(screen.getByText('Ravi (Medium)', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Book a second meeting')).toBeTruthy();
    expect(screen.getByText('You open the call.')).toBeTruthy();
    expect(screen.getByText('Up to 10 minutes')).toBeTruthy();
    expect(screen.getByText(CONSENT)).toBeTruthy();
  });

  it('remembers the last customer on this browser', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    const first = render(<PracticeApp />);
    fireEvent.click(await screen.findByLabelText('Priya (Easy)'));
    first.unmount();
    render(<PracticeApp />);
    expect(((await screen.findByLabelText('Priya (Easy)')) as HTMLInputElement).checked).toBe(true);
  });

  it('disables Start at the daily limit and says when it lifts, in local time', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe({ today: { count: 50, limit: 50, resetsAt: '2030-01-01T18:30:00.000Z' } }));
    render(<PracticeApp />);
    fireEvent.click(await screen.findByLabelText('Manoj (Hard)'));
    const start = screen.getByRole('button', { name: 'Start Conversation' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(screen.getByText(/You've reached today's limit\. You can practise again/)).toBeTruthy();
    fireEvent.click(start);
    expect(mocks.api.startSession).not.toHaveBeenCalled();
  });

  it('warns before the last call of the day', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe({ today: { count: 49, limit: 50, resetsAt: '2030-01-01T18:30:00.000Z' } }));
    render(<PracticeApp />);
    fireEvent.click(await screen.findByLabelText('Manoj (Hard)'));
    expect(screen.getByText(LAST_CALL_TODAY)).toBeTruthy();
  });

  it('lists assignments first, score-free, and picks the customer', async () => {
    mocks.api.getMe.mockResolvedValue(
      makeMe({
        assignments: [
          {
            id: 'as_1',
            personaId: 'persona_ravi_internal',
            personaName: 'Ravi',
            dueAt: null,
            note: 'Work on the opening',
            targetCalls: 3,
            callsDone: 1,
            overdue: true,
          },
        ],
      }),
    );
    render(<PracticeApp />);
    expect(await screen.findByText('Assigned to you')).toBeTruthy();
    expect(screen.getByText('1 of 3 calls done')).toBeTruthy();
    expect(screen.getByText('overdue')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
    expect((screen.getByLabelText('Ravi (Medium)') as HTMLInputElement).checked).toBe(true);
    expectScoreFree();
  });

  it('offers to end a call left open elsewhere', async () => {
    mocks.api.getMe.mockResolvedValue(
      makeMe({
        openCall: { id: 'sess_old', personaId: 'persona_priya_internal', personaName: 'Priya', startedAt: new Date().toISOString() },
      }),
    );
    render(<PracticeApp />);
    expect(await screen.findByText(/You have a call with Priya open/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End that call' }));
    await waitFor(() => expect(mocks.api.endSession).toHaveBeenCalledWith('sess_old', 'REP'));
    await waitFor(() => expect(mocks.api.getMe).toHaveBeenCalledTimes(2));
  });
});

describe('starting a call', () => {
  it('never opens a call when the microphone is blocked, and shows how to allow it', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    expect(await screen.findByText('Your microphone is blocked')).toBeTruthy();
    expect(screen.getByText(/Site settings/)).toBeTruthy();
    expect(mocks.api.startSession).not.toHaveBeenCalled();
  });

  it('retries a throttled start quietly with a clock, then connects naming the workspace', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession
      .mockRejectedValueOnce(new ApiError('PRACTICE_START_THROTTLED', 'slow down', 429, { retryAfterSecs: 1 }))
      .mockResolvedValueOnce(makeSession());
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');

    expect(await screen.findByText(/Connecting…/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(mocks.api.startSession).toHaveBeenCalledTimes(1);

    // retryAfterSecs is 1, but never sooner than 3 seconds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.api.startSession).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });

    expect(await screen.findByRole('button', { name: /^End$/ })).toBeTruthy();
    expect(mocks.api.startSession).toHaveBeenCalledTimes(2);
    expect(mocks.api.startSession).toHaveBeenCalledWith({ workspaceId: 'ws_1', personaId: 'persona_manoj_internal' });
    expect(screen.getByRole('heading', { name: 'Manoj (Hard)' })).toBeTruthy();
    expect(screen.getByText('Your turn')).toBeTruthy();
  });

  it('cancels a throttled start at once and opens nothing', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockRejectedValue(
      new ApiError('PRACTICE_START_THROTTLED', 'slow down', 429, { retryAfterSecs: 30 }),
    );
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start Conversation' })).toBeTruthy());
    expect(mocks.api.startSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Connecting…/)).toBeNull();
    expect(mocks.clients).toHaveLength(0);
  });

  it('words a busy-lines refusal and opens nothing', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockRejectedValue(new ApiError('PRACTICE_PLATFORM_BUSY', 'busy', 409));
    render(<PracticeApp />);
    await startCallWith('Priya (Easy)');
    expect(await screen.findByText('All practice lines are busy, try again in a minute.')).toBeTruthy();
    expect(mocks.clients).toHaveLength(0);
  });

  it('words a not-ready customer without the server text and re-reads the picker', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockRejectedValue(
      new ApiError('PRACTICE_PERSONA_NOT_READY', 'Add at least one scorecard point first.', 409),
    );
    render(<PracticeApp />);
    await startCallWith('Priya (Easy)');
    expect(await screen.findByText("This customer isn't ready yet. Pick another one.")).toBeTruthy();
    expect(screen.queryByText(/scorecard/i)).toBeNull();
    await waitFor(() => expect(mocks.api.getMe.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.clients).toHaveLength(0);
  });

  it('asks before replacing a call open in another tab', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession
      .mockRejectedValueOnce(
        new ApiError('PRACTICE_CALL_OPEN', 'open', 409, {
          openCallId: 'sess_old',
          personaName: 'Priya',
          startedAt: new Date().toISOString(),
        }),
      )
      .mockResolvedValueOnce(makeSession());
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    expect(await screen.findByText(/You already have a call with Priya open/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End it and start' }));
    await screen.findByRole('button', { name: /^End$/ });
    expect(mocks.api.startSession).toHaveBeenLastCalledWith({
      workspaceId: 'ws_1',
      personaId: 'persona_manoj_internal',
      replaceOpenCall: true,
    });
  });

  it('ignores a double click: one start, one call', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    render(<PracticeApp />);
    fireEvent.click(await screen.findByLabelText('Manoj (Hard)'));
    const start = screen.getByRole('button', { name: 'Start Conversation' });
    fireEvent.click(start);
    fireEvent.click(start);
    await screen.findByRole('button', { name: /^End$/ });
    expect(mocks.api.startSession).toHaveBeenCalledTimes(1);
    expect(mocks.clients).toHaveLength(1);
  });
});

describe('connecting', () => {
  it("loads Daily's call engine without eval, so the production CSP (no 'unsafe-eval') allows it", async () => {
    // daily-js evaluates its call-machine bundle as a string unless avoidEval
    // is set; under this app's CSP that is a fatal EvalError and no call ever
    // connects. avoidEval loads it with a <script> tag from c.daily.co instead.
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    render(<PracticeApp />);
    fireEvent.click(await screen.findByLabelText('Manoj (Hard)'));
    fireEvent.click(screen.getByRole('button', { name: 'Start Conversation' }));
    await screen.findByRole('button', { name: /^End$/ });
    expect(mocks.transportOptions).toHaveLength(1);
    expect(mocks.transportOptions[0]).toMatchObject({ dailyConfig: { avoidEval: true } });
  });

  it('gives up after the connect timeout with a network hint, as CONNECT_FAILED', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.connectMode = 'hang';
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_500);
    });

    expect(await screen.findByText("The call didn't connect")).toBeTruthy();
    expect(screen.getByText(NOT_CONNECTED)).toBeTruthy();
    expect(screen.getByText(/VPN/)).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'CONNECT_FAILED');
    expect(screen.getByRole('button', { name: 'Try Manoj again' })).toBeTruthy();
  });

  it('says the customer is picking up, and gives up after 15 s if they never do', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.connectMode = 'connected-only';
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    // The server is still finishing it at first, then agrees it never connected.
    mocks.api.getSession
      .mockResolvedValueOnce(callResult({ status: 'PROCESSING', durationSecs: null }))
      .mockResolvedValue(callResult({ status: 'NOT_CONNECTED', durationSecs: null, countsTowardProgress: false }));
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    expect(await screen.findAllByText('Customer is picking up…')).not.toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_500);
    });
    expect(await screen.findByText("The call didn't connect")).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'CONNECT_FAILED');
  });

  it('a Cancel before the customer picks up is CONNECT_FAILED, not a counted call', async () => {
    mocks.connectMode = 'connected-only';
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'CONNECT_FAILED'));
  });
});

describe('in the call', () => {
  it('shows both clocks, warns at one minute left, ends with TIME_CAP and says "Conversation saved"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await inLiveCall({ max_duration_secs: 90 });
    expect(await screen.findByText(/1:30 left/)).toBeTruthy();
    expect(screen.getByText('00:00')).toBeTruthy();

    expect(screen.queryByText(ONE_MINUTE_LEFT)).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.getByText(ONE_MINUTE_LEFT)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(screen.getByText('The call reached its time limit.')).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'TIME_CAP');
    expect(mocks.api.endSession).toHaveBeenCalledTimes(1);
    // Back to the list, with the count re-read.
    expect(screen.getByText('Choose a customer to practise with')).toBeTruthy();
    expect(mocks.api.getMe).toHaveBeenCalledTimes(2);
  });

  it('shows the brief, folded, during the call', async () => {
    await inLiveCall();
    expect(screen.getByText('Brief')).toBeTruthy();
  });

  it('mutes and unmutes the microphone', async () => {
    await inLiveCall();
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(mocks.clients[0]!.enableMic).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("You are muted. The customer can't hear you.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(mocks.clients[0]!.enableMic).toHaveBeenLastCalledWith(true);
  });

  it('shows who is speaking without announcing every turn', async () => {
    await inLiveCall();
    act(() => mocks.clients[0]!.emit('botStartedSpeaking'));
    expect(screen.getByText('Customer speaking')).toBeTruthy();
    act(() => mocks.clients[0]!.emit('botStoppedSpeaking'));
    expect(screen.getByText('Your turn')).toBeTruthy();
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Connected to Manoj.');
  });

  it('asks before ending a call under a minute, then saves it as too short', async () => {
    mocks.api.getSession.mockResolvedValue(
      callResult({ status: 'TOO_SHORT', countsTowardProgress: false, tooShortReason: 'UNDER_MIN_DURATION', durationSecs: 12 }),
    );
    const end = await inLiveCall();
    expect(screen.getByText(UNDER_MIN_NOTICE)).toBeTruthy();

    fireEvent.click(end);
    expect(screen.getByText(/End now\?/)).toBeTruthy();
    expect(mocks.api.endSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep talking' }));
    expect(screen.queryByText(/End now\?/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^End$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));

    expect(await screen.findByText('Saved, but too short to review')).toBeTruthy();
    expect(screen.getByText(TOO_SHORT)).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'REP');
    expectScoreFree();
  });

  it('a dropped call says so and offers a one-tap redial', async () => {
    await inLiveCall();
    await act(async () => {
      mocks.clients[0]!.emit('error');
    });
    expect(await screen.findByText(DROPPED)).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'ERROR');

    mocks.api.startSession.mockResolvedValue(makeSession({ id: 'sess_2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Call Manoj again' }));
    await screen.findByRole('button', { name: /^End$/ });
    expect(mocks.api.startSession).toHaveBeenCalledTimes(2);
  });

  it('says "Reconnecting…" on a network blip, recovers, and gives up after 10 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await inLiveCall();
    // Let React run the live-phase effects (the network listeners) first.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getAllByText('Reconnecting…').length).toBeGreaterThan(0);
    expect(screen.getByText('Your connection dropped. Trying to get it back…')).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText('Your connection dropped. Trying to get it back…')).toBeNull();
    expect(mocks.api.endSession).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(await screen.findByText(DROPPED)).toBeTruthy();
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'ERROR');
    expect(screen.getByRole('button', { name: 'Call Manoj again' })).toBeTruthy();
  });

  it('asks the browser to confirm leaving mid-call, and beacons only on pagehide', async () => {
    await inLiveCall();

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    expect(sendBeacon).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon).toHaveBeenCalledWith('http://api.test/api/practice/sessions/sess_1/end-beacon?key=one-time key');
  });

  it('does not hold the page when no call is up', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    render(<PracticeApp />);
    await screen.findByLabelText('Manoj (Hard)');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it('tears the call down on unmount and ends the session', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    const { unmount } = render(<PracticeApp />);
    await startCallWith('Manoj (Hard)');
    await screen.findByRole('button', { name: /^End$/ });
    unmount();
    await waitFor(() => expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'REP'));
  });
});

describe('after the call', () => {
  it('says "Conversation saved" with the length and next steps, and nothing about how it went', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const end = await inLiveCall();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    fireEvent.click(end);

    const heading = await screen.findByRole('heading', { name: SAVED });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(mocks.api.endSession).toHaveBeenCalledWith('sess_1', 'REP');
    await waitFor(() => expect(mocks.api.getSession).toHaveBeenCalledWith('sess_1'));
    expect(await screen.findByText(/4:12/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Practise Manoj again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose another customer' })).toBeTruthy();
    expectScoreFree();
  });

  it('polls while the call is still being saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.api.getSession
      .mockResolvedValueOnce(callResult({ status: 'PROCESSING', durationSecs: null }))
      .mockResolvedValueOnce(callResult());
    const end = await inLiveCall();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    fireEvent.click(end);
    await screen.findByRole('heading', { name: SAVED });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    await waitFor(() => expect(mocks.api.getSession).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/4:12/)).toBeTruthy();
  });

  it('lets the agent report that something went wrong', async () => {
    await inLiveCall();
    await act(async () => {
      mocks.clients[0]!.emit('botDisconnected');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Something went wrong?' }));
    const form = screen.getByRole('group', { name: 'What went wrong?' });
    fireEvent.click(within(form).getByLabelText('Audio problems'));
    fireEvent.change(within(form).getByLabelText('Anything to add? (optional)'), { target: { value: 'Echo' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to my manager' }));
    await waitFor(() =>
      expect(mocks.api.flagSession).toHaveBeenCalledWith('sess_1', { reasons: ['AUDIO'], note: 'Echo' }),
    );
    expect(await screen.findByText(/your manager will see that something went wrong/)).toBeTruthy();
    expectScoreFree();
  });
});

describe('my calls', () => {
  it('lists past calls with customer, length and status only', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.mySessions
      .mockResolvedValueOnce({
        items: [
          { ...callResult(), id: 'c1' },
          { ...callResult({ status: 'TOO_SHORT', durationSecs: 20, countsTowardProgress: false }), id: 'c2' },
          { ...callResult({ status: 'NOT_CONNECTED', durationSecs: null, countsTowardProgress: false }), id: 'c3' },
        ],
        nextCursor: 'cur_2',
      })
      .mockResolvedValueOnce({
        items: [{ ...callResult({ personaName: 'Priya', difficulty: 'EASY' }), id: 'c4' }],
        nextCursor: null,
      });
    render(<PracticeApp />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My calls' }));

    expect(await screen.findByText('Completed')).toBeTruthy();
    expect(screen.getByText('Too short to review')).toBeTruthy();
    expect(screen.getByText("Didn't connect")).toBeTruthy();
    expect(mocks.api.mySessions).toHaveBeenCalledWith('ws_1', null, 20);

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Priya')).toBeTruthy();
    expect(mocks.api.mySessions).toHaveBeenLastCalledWith('ws_1', 'cur_2', 20);
    expectScoreFree();
  });

  it('says so when it cannot load, and retries', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.mySessions.mockRejectedValueOnce(new ApiError('NETWORK_ERROR', 'down', 0));
    render(<PracticeApp />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My calls' }));
    expect(await screen.findByText("We couldn't load your calls.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No calls yet. Your practice calls will show here.')).toBeTruthy();
  });

  it('says so when there are no calls yet', async () => {
    mocks.api.getMe.mockResolvedValue(makeMe());
    render(<PracticeApp />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My calls' }));
    expect(await screen.findByText('No calls yet. Your practice calls will show here.')).toBeTruthy();
  });
});

describe('device check', () => {
  it('meters the microphone without opening a call, and the chosen mic is used at Start', async () => {
    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'default-mic', label: 'Default' },
      { kind: 'audioinput', deviceId: 'headset-mic', label: 'Headset' },
    ]);
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia, enumerateDevices }, configurable: true });
    mocks.api.getMe.mockResolvedValue(makeMe());
    mocks.api.startSession.mockResolvedValue(makeSession());
    render(<PracticeApp />);

    const open = await screen.findByRole('button', { name: 'Check microphone and speaker' });
    fireEvent.click(open);
    expect(await screen.findByRole('heading', { name: 'Check your microphone and speaker' })).toBeTruthy();
    expect(screen.getByText("This doesn't start a call.")).toBeTruthy();

    const mic = (await screen.findByLabelText('Microphone')) as HTMLSelectElement;
    await screen.findByRole('option', { name: 'Headset' });
    fireEvent.change(mic, { target: { value: 'headset-mic' } });
    await waitFor(() => expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'headset-mic' } } }));
    expect(mocks.api.startSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Check microphone and speaker' })),
    );

    getUserMedia.mockClear();
    await startCallWith('Manoj (Hard)');
    await screen.findByRole('button', { name: /^End$/ });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'headset-mic' } } });
  });

  it('moves focus to the picker from "Choose another customer"', async () => {
    await inLiveCall();
    await act(async () => {
      mocks.clients[0]!.emit('botDisconnected');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Choose another customer' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Manoj (Hard)')));
    expect(screen.queryByRole('heading', { name: SAVED })).toBeNull();
  });
});
