import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsTab } from '@/components/agents/tab-settings';
import { toFormValues } from '@/components/agents/agent-form';
import type { AgentDetail, Voice } from '@/lib/types';

/**
 * What Settings offers, and — more of the point of this file — what it no
 * longer does.
 *
 * The rows removed here were removed because they stated facts the page states
 * elsewhere, or tuned things the backend no longer forwards. A control for a
 * field the platform ignores reports success and changes nothing, which is
 * worse than no control at all, so their absence is asserted rather than left
 * to be noticed.
 */

const VOICES: Voice[] = [
  { id: 'v-1', name: 'Anisha', description: null, language: 'en', gender: 'female', tier: 'va-1-pro' },
  { id: 'v-2', name: 'Meera', description: null, language: 'hi', gender: 'female', tier: 'va-1' },
];

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => vi.fn().mockResolvedValue(VOICES) };
});

function agent(config: Record<string, unknown> | null = {}): AgentDetail {
  return {
    id: 'a-1',
    name: 'Reception',
    agent_type: 'inbound',
    status: 'active',
    voice: 'Anisha',
    language: 'en',
    document_count: 3,
    last_synced_at: null,
    variables: [],
    config,
  };
}

/** A stand-in for the page's shared dirty form, recording what was set. */
function formFor(detail: AgentDetail) {
  const values = toFormValues(detail);
  const set = vi.fn();

  return {
    form: {
      values,
      set,
      dirty: false,
      patch: () => ({}),
      reset: vi.fn(),
      version: () => 0,
      settle: vi.fn(),
    },
    set,
  };
}

async function renderSettings(detail: AgentDetail = agent()) {
  const { form, set } = formFor(detail);
  await act(async () => {
    render(
      <SettingsTab
        form={form}
        workspaceId="ws-1"
        // The Name row is a prop now: the inbound face has no name of its
        // own, so the agent supplies one and the face does not.
        name={{ value: form.values.agent_name, onChange: (next) => set('agent_name', next) }}
      />,
    );
  });
  return { set };
}

beforeEach(() => {
  // The voice tiles draw on canvas; jsdom has none. A null context makes the
  // field skip drawing, which is all these tests need of it.
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

afterEach(cleanup);

/**
 * Status is the pill beside the agent's name, two inches above this tab. The
 * source count is what the Knowledge base tab lists. A fact stated twice will
 * eventually be stated two different ways.
 */
describe('the rows that were removed', () => {
  it('does not restate the agent status', async () => {
    await renderSettings();

    expect(screen.queryByText('Status')).toBeNull();
  });

  it('does not restate the knowledge source count', async () => {
    await renderSettings();

    expect(screen.queryByText(/Knowledge sources/i)).toBeNull();
  });

  /**
   * There is no language row because there is no language *field*: it follows
   * the voice upstream, and the picker is where that relationship is now
   * shown rather than described.
   */
  it('does not offer a language row', async () => {
    await renderSettings();

    expect(screen.queryByText(/^Language$/)).toBeNull();
  });

  it.each([/Match strictness/i, /Include source summaries/i, /Result format/i])(
    'does not offer the knowledge-base control %s',
    async (label) => {
      await renderSettings();

      expect(screen.queryByText(label)).toBeNull();
    },
  );

  it('does not offer a Knowledge base section at all', async () => {
    await renderSettings();

    expect(screen.queryByRole('heading', { name: /Knowledge base/i })).toBeNull();
  });

  /** It moved to its own tab, where it has something to configure. */
  it('does not offer the post-call extraction switch', async () => {
    await renderSettings();

    expect(screen.queryByText(/Post-call extraction/i)).toBeNull();
  });
});

describe('what it still offers', () => {
  it('keeps respond-to-silence, which maps to a field the platform accepts', async () => {
    await renderSettings();

    expect(screen.getByText(/Respond to silence/i)).toBeTruthy();
  });

  /**
   * The Voice Picker: a combobox whose trigger carries the chosen voice and
   * whose list carries the catalogue. Language is searchable in it, not a
   * row of its own, because it follows the voice upstream.
   */
  it('picks the voice from a combobox that shows the current one', async () => {
    await renderSettings(agent({ voice_id: 'v-1' }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Voice' }).getAttribute('data-voice-name')).toBe('Anisha');
    });
    expect(screen.getByText(/The language the agent speaks follows the voice you pick/)).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Voice' })).toBeNull();
  });

  /** Choosing a voice is a change like any other: the form must go dirty. */
  it('marks the form dirty when a different voice is chosen', async () => {
    const { set } = await renderSettings();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Voice' })).toBeTruthy());

    fireEvent.click(screen.getByRole('combobox', { name: 'Voice' }));
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Meera/ }));

    expect(set).toHaveBeenCalledWith('voice_id', 'v-2');
  });

  it('renders the four remaining sections', async () => {
    await renderSettings();

    for (const name of [/Identity/i, /Call behaviour/i, /Ending a call/i, /Transfer/i, /Voicemail/i]) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
  });

  it('carries the transfer destinations editor', async () => {
    await renderSettings();

    expect(screen.getByRole('button', { name: /add destination/i })).toBeTruthy();
  });

  /** One destination is the simple case: a workspace with a single number
   *  meets one field, not an array. */
  it('offers a single transfer number while no destination is named', async () => {
    await renderSettings();

    expect(document.querySelector('#settings-transfer-number')).toBeTruthy();
  });
});
