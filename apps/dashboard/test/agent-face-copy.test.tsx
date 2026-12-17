import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentDetail } from '@/lib/types';

/**
 * The Copy button on a bi-directional agent.
 *
 * Two personas, two forms, one button that fills the tab on screen from the
 * persona NOT on screen. It writes into the form and never to the API: the tab
 * turns dirty and the header's Save — the one control that writes — carries
 * the copied values in its own body.
 */

vi.mock('@/components/agents/variable-mention-editor', () => ({
  VariableMentionEditor: ({
    id,
    label,
    value,
    onChange,
  }: {
    id: string;
    label: string;
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      id={id}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const apiMock = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

let tab = 'instructions';
const push = vi.fn((href: string) => {
  tab = new URL(href, 'http://localhost').searchParams.get('tab') ?? 'instructions';
});
vi.mock('next/navigation', () => ({
  useParams: () => ({ agentId: 'agent-1' }),
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(tab === 'instructions' ? '' : `tab=${tab}`),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', name: 'Pineyard', isOwner: true } }),
}));

const AGENT: AgentDetail = {
  id: 'agent-1',
  name: 'Pratibha',
  agent_type: 'outbound',
  status: 'active',
  inbound_enabled: true,
  direction: 'BI',
  voice: 'Apoorva',
  language: 'en',
  document_count: 0,
  last_synced_at: null,
  variables: [],
  config: {
    prompt: 'Sell the thing.',
    intro_message: 'Hi there.',
    enable_recording: true,
    max_call_duration_secs: 600,
  },
};

const FACE = {
  prompt: 'Answer warmly.',
  intro_message: 'Thanks for calling.',
  enable_recording: false,
  max_call_duration_secs: 120,
  variables: [],
};

/** URL-aware, so the live tabs' list endpoints get lists and not an agent. */
function respond(path: string) {
  if (path.includes('include=inbound')) return { ...AGENT, inbound: FACE };
  if (/\/agents\/[^/]+$/.test(path)) return AGENT;
  return [];
}

const BASE = '/api/workspaces/ws-1/agents/agent-1';

const calls = () => apiMock.mock.calls as [string, { method?: string; body?: unknown }?][];
const writes = () => calls().filter(([, init]) => init?.method && init.method !== 'GET');

const AgentDetailPage = (await import('@/app/(dash)/agents/[agentId]/page')).default;

async function open() {
  const view = render(<AgentDetailPage />);
  await screen.findByRole('link', { name: 'Test' });
  return view;
}

/** Tabs are links, so a tab change is a rerender of the SAME tree. */
async function goTo(key: string, rerender: (ui: React.ReactElement) => void) {
  tab = key;
  await act(async () => {
    rerender(<AgentDetailPage />);
  });
}

async function switchTo(persona: 'outbound' | 'inbound') {
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: persona }));
  });
}

const copyButton = () => screen.queryByRole('button', { name: /^copy (outbound|inbound) /i });
const saveButton = () => screen.getByRole('button', { name: /save changes|saved/i });
const prompt = () => screen.getByLabelText(/system prompt/i) as HTMLTextAreaElement;
const greeting = () => screen.getByLabelText(/^greeting$/i) as HTMLTextAreaElement;
const maxLength = () => screen.getByLabelText(/maximum call length/i) as HTMLInputElement;
const recording = () => screen.getByLabelText(/^record calls$/i) as HTMLInputElement;

/** Waits until the face has been read, which is what makes the button appear. */
async function faceLoaded() {
  await waitFor(() =>
    expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(true),
  );
}

beforeEach(() => {
  tab = 'instructions';
  push.mockClear();
  apiMock.mockReset().mockImplementation(async (path: string) => respond(path));
});

afterEach(() => vi.restoreAllMocks());

describe('where the button is not', () => {
  it('is absent on a uni-directional agent, on every form tab', async () => {
    // One persona: there is nothing to copy from.
    apiMock.mockReset().mockImplementation(async (path: string) =>
      /\/agents\/[^/]+$/.test(path) ? { ...AGENT, direction: 'UNI' } : respond(path),
    );

    const { rerender } = await open();
    expect(copyButton()).toBeNull();

    await goTo('settings', rerender);
    expect(copyButton()).toBeNull();

    await goTo('extraction', rerender);
    expect(copyButton()).toBeNull();
  });

  it('is absent on the tabs that do not edit a persona', async () => {
    const { rerender } = await open();
    await faceLoaded();

    await goTo('variables', rerender);
    expect(copyButton()).toBeNull();

    await goTo('tools', rerender);
    expect(copyButton()).toBeNull();
  });

  it('is absent while the face could not be read', async () => {
    // The button fills the inbound form from the outbound one, or the
    // reverse. With the face unread there is either nothing to copy INTO
    // that is real, or nothing to copy FROM — both sides hide it.
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) throw new Error('upstream down');
      return respond(path);
    });

    await open();
    await faceLoaded();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Test' })).toBeTruthy());
    expect(copyButton()).toBeNull();

    await switchTo('inbound');
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(copyButton()).toBeNull();
  });
});

describe('editing the inbound face', () => {
  it('copies the outbound instructions into the face and sends nothing', async () => {
    await open();
    await switchTo('inbound');
    await waitFor(() => expect(prompt().value).toBe('Answer warmly.'));

    const button = await screen.findByRole('button', { name: 'Copy outbound instructions' });
    // Save is clean before the copy: the claim below is that the COPY dirtied it.
    expect(saveButton().textContent).toMatch(/^saved$/i);

    await act(async () => {
      fireEvent.click(button);
    });

    expect(prompt().value).toBe('Sell the thing.');
    expect(greeting().value).toBe('Hi there.');
    expect(saveButton().textContent).toMatch(/save changes/i);
    expect(writes()).toHaveLength(0);
  });

  it('copies unsaved outbound edits, not the stored outbound values', async () => {
    // "The other persona's current form values" — what the reader can see on
    // the other side, edits included. Copying the stored value would hand
    // them a prompt that differs from the one they just left.
    await open();
    fireEvent.change(greeting(), { target: { value: 'Namaste.' } });

    await switchTo('inbound');
    await waitFor(() => expect(prompt().value).toBe('Answer warmly.'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy outbound instructions' }));
    });

    expect(greeting().value).toBe('Namaste.');
  });

  it('sends the copied values in the face write when Save is pressed', async () => {
    await open();
    await switchTo('inbound');
    await waitFor(() => expect(prompt().value).toBe('Answer warmly.'));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy outbound instructions' }));
    });
    await act(async () => {
      fireEvent.click(saveButton());
    });

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [path, init] = writes()[0]!;
    expect(path).toBe(`${BASE}/inbound/config`);
    expect(init?.method).toBe('PUT');
    // `toEqual`: the write carries the copied keys and nothing else. The
    // outbound side was never touched, so no PATCH goes to the agent itself.
    expect(init?.body).toEqual({ prompt: 'Sell the thing.', intro_message: 'Hi there.' });
  });

  it('labels the settings and extraction copies by their tab', async () => {
    const { rerender } = await open();
    await switchTo('inbound');
    await faceLoaded();

    await goTo('settings', rerender);
    expect(await screen.findByRole('button', { name: 'Copy outbound settings' })).toBeTruthy();

    await goTo('extraction', rerender);
    expect(await screen.findByRole('button', { name: 'Copy outbound extraction' })).toBeTruthy();
  });
});

describe('editing the outbound base', () => {
  it('copies only the settings fields from the face, leaving the prompt alone', async () => {
    const { rerender } = await open();
    await faceLoaded();
    await goTo('settings', rerender);

    const button = await screen.findByRole('button', { name: 'Copy inbound settings' });
    expect(maxLength().value).toBe('600');
    expect(recording().checked).toBe(true);

    await act(async () => {
      fireEvent.click(button);
    });

    expect(maxLength().value).toBe('120');
    expect(recording().checked).toBe(false);
    expect(saveButton().textContent).toMatch(/save changes/i);
    expect(writes()).toHaveLength(0);

    // The prompt belongs to the Instructions tab and was not copied.
    await goTo('instructions', rerender);
    expect(prompt().value).toBe('Sell the thing.');
  });

  it('is absent before the face has been read', async () => {
    // On the outbound side the face is the SOURCE. Until it has been read
    // there is nothing to copy from, and a button that copied an unread face
    // would fill the base with empty boxes.
    let releaseFace: (() => void) | null = null;
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) {
        await new Promise<void>((resolve) => {
          releaseFace = resolve;
        });
      }
      return respond(path);
    });

    await open();
    await faceLoaded();
    expect(copyButton()).toBeNull();

    await act(async () => {
      releaseFace?.();
    });
    expect(await screen.findByRole('button', { name: 'Copy inbound instructions' })).toBeTruthy();
  });
});
