import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AgentDetail } from '@/lib/types';

/**
 * The Test tab: the hero before a call, the live view during one, and the
 * session underneath both.
 *
 * The orb opens a WebGL context, which jsdom does not have. Stubbed so the
 * tab's own behaviour is what these tests exercise; the stub reports the
 * agent state it was given, which is how "bot speaking flips the orb" is
 * observed.
 */
vi.mock('@/components/ui/orb', () => ({
  Orb: ({ agentState }: { agentState: string | null }) => (
    <div data-testid="orb-canvas" data-agent-state={agentState ?? 'none'} />
  ),
}));
// The live view preloads the orb's noise texture through drei before
// mounting it; stubbed so three is never imported in jsdom.
vi.mock('@react-three/drei', () => ({ useTexture: { preload: vi.fn() } }));
// next/dynamic wraps the import in React.lazy + Suspense.
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>>>) => {
      const Lazy = React.lazy(() => loader().then((C) => ({ default: C })));
      return (props: Record<string, unknown>) => (
        <React.Suspense fallback={null}>
          <Lazy {...props} />
        </React.Suspense>
      );
    },
  };
});

const apiMock = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

/**
 * The transport, replaced by something this test can drive.
 *
 * The tab imports both of these lazily inside `start()`, so an idle tab never
 * reaches them and the hero tests below need no transport at all.
 */
const connect = vi.fn().mockResolvedValue(undefined);
const disconnect = vi.fn().mockResolvedValue(undefined);
const enableMic = vi.fn();
const updateMic = vi.fn();
let handlers: Record<string, (payload?: unknown) => void> = {};
/** The transport's callbacks, so a test can start the local track itself. */
let callbacks: { onTrackStarted?: (track: MediaStreamTrack, participant?: { local?: boolean }) => void } = {};

vi.mock('@pipecat-ai/client-js', () => ({
  RTVIEvent: {
    Connected: 'connected',
    Disconnected: 'disconnected',
    Error: 'error',
    BotLlmStarted: 'botLlmStarted',
    BotStartedSpeaking: 'botStartedSpeaking',
    BotStoppedSpeaking: 'botStoppedSpeaking',
    UserTranscript: 'userTranscript',
    BotTranscript: 'botTranscript',
  },
  PipecatClient: class {
    constructor(options: { callbacks?: typeof callbacks }) {
      callbacks = options.callbacks ?? {};
    }
    connect = connect;
    disconnect = disconnect;
    enableMic = enableMic;
    updateMic = updateMic;
    selectedMic = { deviceId: 'mic-a' };
    on(event: string, handler: (payload?: unknown) => void) {
      handlers[event] = handler;
    }
  },
}));
vi.mock('@pipecat-ai/daily-transport', () => ({ DailyTransport: class {} }));

const { TestTab } = await import('@/components/agents/test-panel');
const { ApiError } = await import('@/lib/api');

const AGENT: AgentDetail = {
  id: 'agent-1',
  name: 'Pratibha',
  agent_type: 'outbound',
  status: 'active',
  voice: 'Apoorva',
  language: 'en',
  document_count: 0,
  last_synced_at: null,
  variables: [],
  config: null,
};

const started = {
  id: 'ts-1',
  room_url: 'https://daily.test/room-a',
  token: 'tok-a',
  max_duration_secs: 240,
};

function tab(overrides: Partial<Parameters<typeof TestTab>[0]> = {}) {
  return render(<TestTab agent={AGENT} workspaceId="ws-1" {...overrides} />);
}

const startButton = () => screen.getByRole('button', { name: 'Start call' });

/** Drives the tab to a live session. */
async function goLive(overrides: Partial<Parameters<typeof TestTab>[0]> = {}) {
  const rendered = tab(overrides);
  fireEvent.click(startButton());
  await waitFor(() => expect(handlers.connected).toBeTypeOf('function'));
  act(() => handlers.connected!());
  await screen.findByRole('button', { name: /end call/i });
  return rendered;
}

const getUserMedia = vi.fn();
const enumerateDevices = vi.fn();

/** A local audio track, as the transport would report it once the mic is open. */
const localTrack = { kind: 'audio', stop: () => {} } as unknown as MediaStreamTrack;

/** The transport reports its own microphone track: the waveform has a signal. */
function startLocalTrack() {
  act(() => callbacks.onTrackStarted?.(localTrack, { local: true }));
}

/** The reader's motion preference, as the tab reads it. */
function preferMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  }));
}

beforeEach(() => {
  handlers = {};
  callbacks = {};
  apiMock.mockReset().mockResolvedValue(started);
  connect.mockClear();
  disconnect.mockClear();
  enableMic.mockClear();
  updateMic.mockClear();
  preferMotion(false);
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      createAnalyser() {
        return { fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 32, getByteTimeDomainData: () => {} };
      }
      createMediaStreamSource() {
        return { connect: () => {} };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  // jsdom has no MediaStream; the tab wraps the transport's track in one.
  vi.stubGlobal(
    'MediaStream',
    class {
      tracks: unknown[];
      constructor(tracks: unknown[] = []) {
        this.tracks = tracks;
      }
      getTracks() {
        return this.tracks;
      }
      getAudioTracks() {
        return this.tracks;
      }
    },
  );
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // The waveform watches its container's size; jsdom has no observer.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // The mic selector lists devices on mount. Nothing here may open a
  // microphone of its own — the transport holds the only capture — and the
  // spy below is how that is checked.
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [] });
  enumerateDevices.mockReset().mockResolvedValue([
    { kind: 'audioinput', deviceId: 'mic-a', label: 'Built-in Microphone', groupId: 'g1' },
    { kind: 'audioinput', deviceId: 'mic-b', label: 'Headset', groupId: 'g2' },
  ]);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices, addEventListener: () => {}, removeEventListener: () => {} },
  });
  // The waveform draws on a canvas jsdom cannot paint.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the tab, before anything is running', () => {
  it('is the hero: the sphere, the call button, and what pressing it costs', () => {
    tab();

    expect(screen.getByTestId('test-hero')).toBeTruthy();
    expect(startButton()).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/press call to talk to pratibha/i);
    expect(screen.getByRole('status').textContent).toMatch(/billed at this agent’s per-minute rate/i);
  });

  /** There is no chat option: the user said so. */
  it('offers no Voice / Chat control', () => {
    tab();

    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText(/^chat$/i)).toBeNull();
  });

  it('mounts no live controls', () => {
    tab();

    expect(screen.queryByTestId('test-live')).toBeNull();
    expect(screen.queryByRole('button', { name: /end call/i })).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('the tab, while a session is live', () => {
  it('shows the sphere with the orb over it, the mic selector, the waveform, End call and the transcript', async () => {
    await goLive();

    const live = within(screen.getByTestId('test-live'));
    expect(await live.findByTestId('live-orb')).toBeTruthy();
    expect(await live.findByTestId('orb-canvas')).toBeTruthy();
    expect(await live.findByText('Built-in Microphone')).toBeTruthy();
    expect(live.getByTestId('live-waveform')).toBeTruthy();
    expect(live.getByRole('button', { name: /end call/i })).toBeTruthy();
    expect(live.getByTestId('transcript')).toBeTruthy();
    expect(screen.queryByTestId('test-hero')).toBeNull();
  });

  /**
   * The lab's row had a "Hold to talk · Space" button that did nothing: the
   * microphone is open for the whole call and nothing gates it on press. A
   * control that promises push-to-talk and does not do it does not ship.
   */
  it('offers no push-to-talk button', async () => {
    await goLive();

    const live = within(screen.getByTestId('test-live'));
    expect(live.queryByRole('button', { name: 'Voice Button' })).toBeNull();
    expect(live.queryByText(/hold to talk/i)).toBeNull();
    expect(live.queryByText(/^space$/i)).toBeNull();
  });

  /**
   * The transport owns the microphone. A second capture beside it — from the
   * waveform, or from the selector's preview when the menu opens — can mute
   * or fail the transport's track on Safari and on Windows exclusive-mode
   * audio, so nothing on the live view may call getUserMedia.
   */
  it('opens no microphone of its own once the transport has one', async () => {
    await goLive();
    startLocalTrack();

    // The waveform is live on the transport's stream...
    const live = within(screen.getByTestId('test-live'));
    expect(live.getByTestId('live-waveform').querySelector('canvas')).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled();

    // ...and expanding the selector, preview and all, still opens nothing.
    const trigger = (await screen.findByText('Built-in Microphone')).closest('button')!;
    fireEvent.keyDown(trigger, { key: 'Enter' });
    await screen.findByText('Headset');
    await screen.findByRole('button', { name: /^mute$/i });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(enumerateDevices).toHaveBeenCalled();
  });

  it('says it is live in words, not only in the orb', async () => {
    await goLive();

    expect(screen.getByRole('status').textContent).toMatch(/thinking|listening/i);
  });

  it('flips the orb between talking and listening as the bot speaks', async () => {
    await goLive();
    const orb = await screen.findByTestId('orb-canvas');

    // The first turn is the bot's, and it has not started it yet.
    expect(orb.getAttribute('data-agent-state')).toBe('thinking');

    act(() => handlers.botStartedSpeaking!());
    expect(screen.getByTestId('orb-canvas').getAttribute('data-agent-state')).toBe('talking');
    expect(screen.getByRole('status').textContent).toMatch(/speaking/i);

    act(() => handlers.botStoppedSpeaking!());
    expect(screen.getByTestId('orb-canvas').getAttribute('data-agent-state')).toBe('listening');
    expect(screen.getByRole('status').textContent).toMatch(/listening/i);

    act(() => handlers.botLlmStarted!());
    expect(screen.getByTestId('orb-canvas').getAttribute('data-agent-state')).toBe('thinking');
  });

  it('writes the transcript as turns, joining the bot’s pieces and settling the user’s interim words', async () => {
    await goLive();
    const transcript = within(screen.getByTestId('transcript'));
    expect(transcript.getByText(/nothing said yet/i)).toBeTruthy();

    act(() => {
      handlers.botTranscript!({ text: 'Hello, this is Pratibha.' });
      handlers.botTranscript!({ text: 'How can I help?' });
    });
    expect(transcript.getAllByRole('listitem')).toHaveLength(1);
    expect(transcript.getByText(/Hello, this is Pratibha\. How can I help\?/)).toBeTruthy();

    act(() => handlers.userTranscript!({ text: 'I want to', final: false, timestamp: '', user_id: 'u' }));
    act(() => handlers.userTranscript!({ text: 'I want to renew.', final: true, timestamp: '', user_id: 'u' }));
    const items = transcript.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[1]!.textContent).toMatch(/You\s*I want to renew\./);
    expect(transcript.queryByText(/I want to$/)).toBeNull();

    act(() => handlers.botTranscript!({ text: 'Of course.' }));
    expect(transcript.getAllByRole('listitem')).toHaveLength(3);
  });

  it('mutes through the mic selector by telling the client to stop sending', async () => {
    await goLive();

    const trigger = (await screen.findByText('Built-in Microphone')).closest('button')!;
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: /^mute$/i }));

    expect(enableMic).toHaveBeenCalledWith(false);
    await screen.findByRole('button', { name: /unmute/i });
  });

  it('switches microphones through the transport', async () => {
    await goLive();
    const trigger = (await screen.findByText('Built-in Microphone')).closest('button')!;

    // The client's own selection is the starting value, so the selector's
    // first report of it is not a switch.
    expect(updateMic).not.toHaveBeenCalled();

    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByText('Headset'));

    expect(updateMic).toHaveBeenCalledWith('mic-b');
    expect(updateMic).toHaveBeenCalledTimes(1);
  });

  /**
   * StrictMode runs state updaters twice. The switch used to live inside one,
   * so development builds told the transport twice per change.
   */
  it('tells the transport once per change, under StrictMode too', async () => {
    render(
      <StrictMode>
        <TestTab agent={AGENT} workspaceId="ws-1" />
      </StrictMode>,
    );
    fireEvent.click(startButton());
    await waitFor(() => expect(handlers.connected).toBeTypeOf('function'));
    act(() => handlers.connected!());
    await screen.findByRole('button', { name: /end call/i });
    const trigger = (await screen.findByText('Built-in Microphone')).closest('button')!;

    fireEvent.keyDown(trigger, { key: 'Enter' });
    // The menu stays open across picks, and the trigger echoes the pick, so
    // the items are read from the menu itself.
    const menu = within(await screen.findByRole('menu'));
    fireEvent.click(menu.getByRole('menuitem', { name: 'Headset' }));
    expect(updateMic).toHaveBeenCalledTimes(1);
    expect(updateMic).toHaveBeenLastCalledWith('mic-b');

    // Choosing the same device again is not a switch.
    fireEvent.click(menu.getByRole('menuitem', { name: 'Headset' }));
    expect(updateMic).toHaveBeenCalledTimes(1);

    fireEvent.click(menu.getByRole('menuitem', { name: 'Built-in Microphone' }));
    expect(updateMic).toHaveBeenCalledTimes(2);
    expect(updateMic).toHaveBeenLastCalledWith('mic-a');
  });

  it('ends by disconnecting and then releasing the session', async () => {
    await goLive();
    apiMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /end call/i }));

    await waitFor(() => expect(disconnect).toHaveBeenCalled());
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws-1/test-sessions/ts-1/end', {
        method: 'POST',
      }),
    );
    // Back to the hero, which says the call is over.
    expect(await screen.findByTestId('test-hero')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/the call has ended/i);
  });

  /**
   * Leaving the tab is how a call ends when the reader forgets to. The
   * microphone goes back and the session is released, so nothing keeps
   * billing out of sight.
   */
  it('stops the session and releases it when unmounted', async () => {
    const rendered = await goLive();
    apiMock.mockClear();

    rendered.unmount();

    await waitFor(() => expect(disconnect).toHaveBeenCalled());
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws-1/test-sessions/ts-1/end', {
        method: 'POST',
      }),
    );
  });

  /**
   * The session is over either way, and the reaper settles one whose end we
   * never reported. Showing the reader an error about it would be reporting a
   * problem that is not theirs and that they cannot act on.
   */
  it('does not report a failed release to the reader', async () => {
    await goLive();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiMock.mockRejectedValue(new Error('offline'));

    fireEvent.click(screen.getByRole('button', { name: /end call/i }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/the call has ended/i));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('reduced motion', () => {
  it('keeps the sphere, mounts no orb, and holds the waveform still', async () => {
    preferMotion(true);
    await goLive();

    expect(screen.getByTestId('test-live')).toBeTruthy();
    await screen.findByText('Built-in Microphone');
    expect(screen.queryByTestId('live-orb')).toBeNull();
    expect(screen.queryByTestId('orb-canvas')).toBeNull();
    expect(screen.getByTestId('live-waveform')).toBeTruthy();
    // Nothing opened a microphone.
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

/**
 * The page's own rule for whether the form can be written — a required field
 * the platform refuses empty. The header's Test button was disabled with the
 * reason; the call button is the same control now and holds the same rule.
 */
describe('a blocked agent', () => {
  it('disables the call button and says why', () => {
    tab({ blocked: 'The prompt cannot be empty.' });

    const button = startButton() as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe('The prompt cannot be empty.');
    expect(screen.getByRole('status').textContent).toBe('The prompt cannot be empty.');

    fireEvent.click(button);
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('is the ordinary hero when nothing blocks it', () => {
    tab({ blocked: null });

    expect((startButton() as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toMatch(/press call to talk to pratibha/i);
  });
});

describe('starting one', () => {
  it('asks the backend for a session and connects to what it returns', async () => {
    await goLive();

    expect(apiMock).toHaveBeenCalledWith(
      '/api/workspaces/ws-1/agents/agent-1/test-session',
      { method: 'POST', body: {} },
    );
    expect(connect).toHaveBeenCalledWith({
      url: 'https://daily.test/room-a',
      token: 'tok-a',
    });
  });

  it('saves first when the caller asked it to, and connects only after', async () => {
    const order: string[] = [];
    const onBeforeTest = vi.fn(async () => {
      order.push('save');
    });
    apiMock.mockImplementation(async () => {
      order.push('start');
      return started;
    });

    await goLive({ onBeforeTest });

    expect(order).toEqual(['save', 'start']);
  });

  /**
   * A call placed after a failed save would test the stored prompt while the
   * screen shows the new one — worse than not testing at all.
   */
  it('never opens a session when the save failed', async () => {
    const onBeforeTest = vi.fn().mockRejectedValue(new Error('Could not save your changes.'));
    tab({ onBeforeTest });

    fireEvent.click(startButton());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(apiMock).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('names the refusal rather than apologising generically', async () => {
    apiMock.mockRejectedValue(
      new ApiError('TEST_SESSION_IN_PROGRESS', 'raw upstream wording', 409),
    );
    tab();

    fireEvent.click(startButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/already running/i);
  });

  /**
   * The shared sentence for this code is about renting a phone number. Here it
   * has to be about a test, which is why the tab carries its own override.
   */
  it('talks about running a test, not about renting a number, when credits run out', async () => {
    apiMock.mockRejectedValue(new ApiError('INSUFFICIENT_CREDITS', 'raw', 402));
    tab();

    fireEvent.click(startButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/run a test/i);
    expect(alert.textContent).not.toMatch(/rent this number/i);
  });

  it('offers another go after a failure', async () => {
    apiMock.mockRejectedValue(new ApiError('UPSTREAM_ERROR', 'raw', 502));
    tab();

    fireEvent.click(startButton());

    await screen.findByRole('alert');
    expect((startButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the pre-call variables', () => {
  const withVariables: AgentDetail = {
    ...AGENT,
    variables: ['contact_name_hi', 'city'],
  };

  it('shows no form for an agent that declares none', () => {
    tab();

    expect(screen.queryByText(/pre-call variables/i)).toBeNull();
    expect(startButton()).toBeTruthy();
  });

  it('asks for one field per declared name, labelled verbatim, under the hero', () => {
    tab({ agent: withVariables });

    // The reader is matching these against `{{contact_name_hi}}` in their own
    // prompt; a prettified "Contact Name Hi" is one they have to translate back.
    const hero = within(screen.getByTestId('test-hero'));
    expect(hero.getByText('contact_name_hi')).toBeTruthy();
    expect(hero.getByText('city')).toBeTruthy();
    expect(hero.getByRole('button', { name: 'Start call' })).toBeTruthy();
  });

  it('sends what was filled in', async () => {
    tab({ agent: withVariables });

    const [first, second] = screen.getAllByRole('textbox');
    fireEvent.change(first!, { target: { value: 'आशा' } });
    fireEvent.change(second!, { target: { value: 'औरंगाबाद' } });
    fireEvent.click(startButton());

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws-1/agents/agent-1/test-session', {
        method: 'POST',
        body: { variables: { contact_name_hi: 'आशा', city: 'औरंगाबाद' } },
      }),
    );
  });

  /**
   * An absent variable and one explicitly set to nothing are different
   * requests, and only the first means "I did not fill this in".
   */
  it('omits a blank field rather than sending it empty', async () => {
    tab({ agent: withVariables });

    const [first] = screen.getAllByRole('textbox');
    fireEvent.change(first!, { target: { value: '  ' } });
    fireEvent.click(startButton());

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws-1/agents/agent-1/test-session', {
        method: 'POST',
        body: {},
      }),
    );
  });
});

describe('the cap', () => {
  it('counts down from the deadline the server set, and hangs up at zero', async () => {
    vi.useFakeTimers();
    try {
      const rendered = tab();
      fireEvent.click(startButton());
      await vi.waitFor(() => expect(handlers.connected).toBeTypeOf('function'));
      act(() => handlers.connected!());
      await vi.waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/4:00 left/));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(230_000);
      });
      expect(screen.getByRole('status').textContent).toMatch(/0:10 left/);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      await vi.waitFor(() => expect(disconnect).toHaveBeenCalled());

      rendered.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
