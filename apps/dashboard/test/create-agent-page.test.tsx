import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { Voice } from '@/lib/types';

/**
 * Creating an agent, on a page.
 *
 * The modal this replaces was the wrong container for the job: creating an
 * agent is the start of writing its prompt, and a dialog gives a prompt a
 * five-row box and a Cancel button next to it.
 */

/**
 * The prompt and greeting fields are a rich editor now, so `fireEvent.change`
 * has nothing to set. Mocked back to a textarea here on purpose: these cases
 * are about what this PAGE does — what it posts, where it routes, when Save
 * is gated — and not about rich-text editing, which has its own file. The
 * contract mocked is exactly the one the page depends on: an id, a label, a
 * value and an onChange carrying the serialized text.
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

const VOICES: Voice[] = [
  { id: 'v-1', name: 'Anisha', description: null, language: 'en', gender: 'female', tier: 'va-1-pro' },
  { id: 'v-2', name: 'Meera', description: null, language: 'hi', gender: 'female', tier: 'va-1' },
];

const push = vi.fn();
const api = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, back: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', name: 'Alice Co' } }),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => api };
});

const { default: NewAgentPage } = await import('@/app/(dash)/agents/new/page');

beforeEach(() => {
  push.mockReset();
  api.mockReset();
  // The voice catalogue is the only GET this page makes.
  api.mockImplementation((path: string) =>
    path.endsWith('/voices') ? Promise.resolve(VOICES) : Promise.resolve({ id: 'a-new' }),
  );
});

afterEach(cleanup);

async function renderPage() {
  await act(async () => {
    render(<NewAgentPage />);
  });
}

/** Fills every field the platform requires, and the greeting. */
async function fillIn({ greeting = '' }: { greeting?: string } = {}) {
  fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Reception' } });
  fireEvent.change(screen.getByLabelText(/instructions/i), {
    target: { value: 'Answer politely.' },
  });
  if (greeting) {
    fireEvent.change(screen.getByLabelText(/greeting/i), { target: { value: greeting } });
  }
  await waitFor(() => screen.getByRole('radio', { name: /Anisha/ }));
  fireEvent.click(screen.getByRole('radio', { name: /Anisha/ }));
}

const createButton = () => screen.getByRole('button', { name: /create agent/i });

/** The body of the one POST this page makes. */
function postedBody(): Record<string, unknown> {
  const call = api.mock.calls.find(([, init]) => init?.method === 'POST');
  return (call?.[1] as { body: Record<string, unknown> }).body;
}

describe('what it sends', () => {
  it('posts exactly the fields the platform accepts on create', async () => {
    await renderPage();
    await fillIn({ greeting: 'Hello there.' });

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(postedBody()).toEqual({
      agent_name: 'Reception',
      prompt: 'Answer politely.',
      voice_id: 'v-1',
      // The platform requires the field on create and the form no longer asks
      // for it: a new agent can be dialled and cannot yet answer, so outbound
      // is the only value that is true of it. Answering is the inbound face,
      // turned on from the agent's own Inbound tab once it exists.
      agent_type: 'outbound',
      intro_message: 'Hello there.',
    });
  });

  /** An empty greeting is "not set", not an empty line the agent speaks. */
  it('sends a missing greeting as null, never as an empty string', async () => {
    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(postedBody().intro_message).toBeNull();
  });

  /**
   * The platform's create route does not read `extraction_config`, so a page
   * that offered one would report success and store nothing. Extraction is an
   * edit-only surface, and this is what keeps it that way.
   */
  it('sends nothing about extraction', async () => {
    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(postedBody()).not.toHaveProperty('extraction_config');
    expect(postedBody()).not.toHaveProperty('extraction_enabled');
  });

  it('posts to the active workspace', async () => {
    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    const call = api.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(call?.[0]).toBe('/api/workspaces/ws-1/agents');
  });
});

describe('what it will not send', () => {
  it.each([
    ['a name', /^name$/i],
    ['instructions', /instructions/i],
  ])('stays disabled without %s', async (_what, label) => {
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });

    expect(createButton().hasAttribute('disabled')).toBe(true);
  });

  it('stays disabled until a voice is chosen', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Reception' } });
    fireEvent.change(screen.getByLabelText(/instructions/i), { target: { value: 'Hi.' } });

    expect(createButton().hasAttribute('disabled')).toBe(true);
  });
});

describe('afterwards', () => {
  /** Creating an agent is the start of writing its prompt, not the end of a
   *  task, so the reader lands in Instructions. */
  it('routes into the new agent’s instructions', async () => {
    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(push).toHaveBeenCalledWith('/agents/a-new?tab=instructions');
  });

  /**
   * The partner namespace is shared, so what is in the way may be another
   * customer's agent this reader is not entitled to know about — the message
   * says the name is taken and nothing more.
   */
  it('reports a taken name on the name field, not as a whole-form failure', async () => {
    api.mockImplementation((path: string) =>
      path.endsWith('/voices')
        ? Promise.resolve(VOICES)
        : Promise.reject(new ApiError('NAME_TAKEN', 'nope', 409)),
    );

    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(screen.getByRole('alert').textContent).toMatch(/already in use/i);
    expect(push).not.toHaveBeenCalled();
  });

  it('reports any other failure without losing what was typed', async () => {
    api.mockImplementation((path: string) =>
      path.endsWith('/voices')
        ? Promise.resolve(VOICES)
        : Promise.reject(new ApiError('UPSTREAM_ERROR', 'down', 502)),
    );

    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(screen.getByRole('alert')).toBeTruthy();
    expect((screen.getByLabelText(/instructions/i) as HTMLTextAreaElement).value).toBe(
      'Answer politely.',
    );
  });
});

describe('while it creates', () => {
  /**
   * Creating an agent builds it on the voice platform, which takes seconds. The
   * draft is frozen for the wait — what is typed after the press is not in
   * the agent being created, and would be lost on the way into it — and a
   * sentence says what is happening.
   */
  it('says so and freezes the draft until the answer, then thaws it on a failure', async () => {
    let fail!: (err: unknown) => void;
    api.mockImplementation((path: string) =>
      path.endsWith('/voices')
        ? Promise.resolve(VOICES)
        : new Promise((_, reject) => {
            fail = reject;
          }),
    );
    await renderPage();
    await fillIn();

    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(screen.getByRole('status').textContent).toMatch(/creating the agent/i);
    expect(screen.getByLabelText(/instructions/i).closest('[inert]')).not.toBeNull();
    expect(
      (screen.getByRole('button', { name: /creating/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    await act(async () => {
      fail(new ApiError('UPSTREAM_ERROR', 'down', 502));
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByLabelText(/instructions/i).closest('[inert]')).toBeNull();
  });
});

describe('the voice control', () => {
  it('is the shared card picker, not a dropdown', async () => {
    await renderPage();

    await waitFor(() => {
      expect(screen.getByRole('radiogroup', { name: 'Voice' })).toBeTruthy();
    });
  });

  it('reports an unreachable catalogue rather than showing no options', async () => {
    api.mockImplementation((path: string) =>
      path.endsWith('/voices')
        ? Promise.reject(new ApiError('UPSTREAM_ERROR', 'down', 502))
        : Promise.resolve({ id: 'a-new' }),
    );

    await renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
  });
});
