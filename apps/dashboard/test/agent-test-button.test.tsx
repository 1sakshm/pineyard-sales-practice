import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentDetail } from '@/lib/types';

/**
 * The tab itself is covered by `agent-test-panel.test.tsx`. Here it is a
 * marker, so these tests are about the page: that Test is a tab, what the
 * header button says and does, and whether the tab is handed a save step
 * against a prompt the platform refused.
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

const tabProps = vi.fn();
vi.mock('@/components/agents/test-panel', () => ({
  TestTab: (props: { onBeforeTest?: () => Promise<void>; blocked?: string | null }) => {
    tabProps(props);
    return <div data-testid="test-tab" />;
  },
}));

const apiMock = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

let tab = 'instructions';
/** The router's push, which is how the header button reaches the tab. */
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
  voice: 'Apoorva',
  language: 'en',
  document_count: 0,
  last_synced_at: null,
  variables: [],
  config: { prompt: 'Say hello.', greeting: 'Hello?' },
};

const AgentDetailPage = (await import('@/app/(dash)/agents/[agentId]/page')).default;

async function open() {
  const view = render(<AgentDetailPage />);
  await screen.findByRole('link', { name: 'Test' });
  return view;
}

/** Types into the greeting, which every form tab shares through one dirty form. */
function makeDirty() {
  const box = screen.getAllByRole('textbox')[0]!;
  fireEvent.change(box, { target: { value: 'Namaste, kaise hain aap?' } });
}

/**
 * URL-aware, deliberately.
 *
 * A single `mockResolvedValue(AGENT)` answered every request with an agent
 * object — including the live tabs' list endpoints, which then threw on a shape
 * they cannot read, unmounted the page mid-assertion and made the tools-tab
 * test fail about one time in three. The mock has to answer each endpoint with
 * the shape that endpoint returns, or the test is measuring a crash.
 */
function respond(path: string) {
  if (/\/agents\/[^/]+$/.test(path)) return AGENT;
  if (path.includes('/voices')) return { voices: [] };
  return [];
}

beforeEach(() => {
  tab = 'instructions';
  tabProps.mockClear();
  push.mockClear();
  apiMock.mockReset().mockImplementation(async (path: string) => respond(path));
});

afterEach(() => vi.restoreAllMocks());

describe('the Test tab', () => {
  it('sits in the tab strip directly after Settings', async () => {
    await open();

    const tabs = screen
      .getAllByRole('link')
      .filter((link) => link.closest('nav[aria-label="Agent sections"]'))
      .map((link) => link.textContent);
    // Test follows the configuration tabs — you write an agent, then call it.
    // Stated as an exact adjacency rather than an ordering: `toBeGreaterThan`
    // would say the same thing about today's strip while letting a tab be
    // inserted between them with no assertion noticing, and this is the only
    // test in the suite that reads the tab strip at all.
    expect(tabs.indexOf('Test')).toBe(tabs.indexOf('Settings') + 1);
    // The Inbound tab is gone: a second persona is reached by the direction
    // switcher above the strip, not by a tab of its own.
    expect(tabs).not.toContain('Inbound');
    expect(screen.getByRole('link', { name: 'Test' }).getAttribute('href')).toBe(
      '/agents/agent-1?tab=test',
    );
  });

  it('renders the test experience inline, not in a sheet, with no save step when the form is clean', async () => {
    tab = 'test';
    await open();

    expect(await screen.findByTestId('test-tab')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tabProps.mock.calls.at(-1)![0].onBeforeTest).toBeUndefined();
    expect(tabProps.mock.calls.at(-1)![0].blocked).toBeNull();
  });

  /**
   * The header's Test button is disabled with a reason while a required field
   * is empty. The tab's call button is the same control and is handed the
   * same reason, so it refuses up front rather than failing the save after
   * the press.
   */
  it('is handed the reason a call cannot start', async () => {
    const view = await open();
    // The prompt is the field the platform refuses empty.
    const prompt = screen.getAllByRole('textbox')[1]!;
    fireEvent.change(prompt, { target: { value: '' } });
    const reason = screen.getByRole('button', { name: /test/i }).getAttribute('title');
    expect(reason).toBeTruthy();

    tab = 'test';
    view.rerender(<AgentDetailPage />);

    await screen.findByTestId('test-tab');
    expect(tabProps.mock.calls.at(-1)![0].blocked).toBe(reason);
    expect(tabProps.mock.calls.at(-1)![0].onBeforeTest).toBeTypeOf('function');
  });

  it('has no header Test button of its own: the call button is the control', async () => {
    tab = 'test';
    await open();

    expect(screen.queryByRole('button', { name: /^test$|save & test/i })).toBeNull();
    expect(screen.getByRole('button', { name: /remove/i })).toBeTruthy();
  });
});

describe('the Test button', () => {
  it('sits in the header beside Remove', async () => {
    await open();

    expect(screen.getByRole('button', { name: /^test$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /remove/i })).toBeTruthy();
  });

  /**
   * Save shows on the three form tabs only. Test shows on every other tab:
   * attaching a knowledge source changes how the agent behaves in a call, and
   * a button that vanished there would read as the feature being broken.
   */
  it('shows on a tab that has no Save', async () => {
    tab = 'tools';
    await open();

    expect(screen.getByRole('button', { name: /^test$/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /save|saved/i })).toBeNull();
  });

  it('says it will save first when there are unsaved edits', async () => {
    await open();

    expect(screen.getByRole('button', { name: /^test$/i })).toBeTruthy();

    makeDirty();

    expect(screen.getByRole('button', { name: /save & test/i })).toBeTruthy();
  });

  /**
   * The same rule Save holds, and from the same source: two controls
   * disagreeing about whether the form can be written is worse than either
   * being wrong.
   */
  it('is disabled, with a reason, when a required field is empty', async () => {
    await open();

    const greeting = screen.getAllByRole('textbox')[0]!;
    fireEvent.change(greeting, { target: { value: '' } });
    // The prompt is the field the platform refuses empty.
    const prompt = screen.getAllByRole('textbox')[1]!;
    fireEvent.change(prompt, { target: { value: '' } });

    // Dirty, so the label is "Save & test"; the rule is the same.
    const test = screen.getByRole('button', { name: /test/i }) as HTMLButtonElement;
    expect(test.disabled).toBe(true);
    expect(test.getAttribute('title')).toBeTruthy();
  });

  it('takes the reader to the Test tab', async () => {
    const view = await open();

    fireEvent.click(screen.getByRole('button', { name: /^test$/i }));

    expect(push).toHaveBeenCalledWith('/agents/agent-1?tab=test');
    view.rerender(<AgentDetailPage />);
    await screen.findByTestId('test-tab');
    expect(tabProps.mock.calls.at(-1)![0].onBeforeTest).toBeUndefined();
  });

  it('hands the tab a save step when the form is dirty', async () => {
    const view = await open();
    makeDirty();

    fireEvent.click(screen.getByRole('button', { name: /save & test/i }));
    view.rerender(<AgentDetailPage />);

    await screen.findByTestId('test-tab');
    expect(tabProps.mock.calls.at(-1)![0].onBeforeTest).toBeTypeOf('function');
  });

  /**
   * What the write carries in `variables`, which nothing pinned.
   *
   * `variables` replaces the array wholesale upstream, so the decision to
   * include it at all is the difference between registering a placeholder and
   * deleting somebody else's variable. The only assertion on this request was
   * `objectContaining({ method: 'PATCH' })`, which passes whether the key is
   * present, absent, or wrong — so the guard that omits it could be deleted
   * outright and the suite stayed green.
   */
  describe('what the write says about variables', () => {
    /** The body of the PATCH this page last issued. */
    const patchBody = () => {
      const call = apiMock.mock.calls.find(
        ([path, init]) => path === '/api/workspaces/ws-1/agents/agent-1' && init?.method === 'PATCH',
      );
      if (!call) throw new Error('no PATCH was issued');

      return call[1].body as Record<string, unknown>;
    };

    const saveWithPrompt = async (prompt: string) => {
      await open();
      const promptBox = screen.getByLabelText('System prompt');
      fireEvent.change(promptBox, { target: { value: prompt } });
      fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
      await waitFor(() => expect(patchBody()).toBeTruthy());
    };

    it('omits variables entirely when the prompt adds no new placeholder', async () => {
      // Nothing to register, so the key must not appear: sending it would
      // rewrite the agent's variables with a copy of themselves, and take
      // anything added elsewhere since load down with it.
      await saveWithPrompt('Say hello, warmly.');

      expect(patchBody()).not.toHaveProperty('variables');
    });

    it('registers a placeholder that resolves to nothing', async () => {
      await saveWithPrompt('Hi {{order_id}}, about your delivery.');

      expect(patchBody().variables).toEqual(['order_id']);
    });

    /**
     * The failure the whole feature exists to prevent, one layer up. A name a
     * pre-call action already supplies must NOT be registered as a per-call
     * variable: doing so trades a visible "renders empty" warning for a
     * confident claim that a value is coming, which nothing then fills.
     */
    it('does not register a name a pre-call action already supplies', async () => {
      apiMock.mockImplementation(async (path: string) => {
        if (path.includes('/lifecycle-hooks')) {
          return [
            {
              id: 'h1',
              stage: 'pre_call',
              position: 0,
              name: 'Leads sheet',
              source: 'google_sheets · lookup_row',
              expose_as: 'lead',
              supplies: ['lead', 'business_name'],
              declares_fields: true,
              required: false,
              timeout_ms: null,
              enabled: true,
            },
          ];
        }
        return respond(path);
      });

      await saveWithPrompt('Hi {{business_name}} about {{order_id}}.');

      expect(patchBody().variables).toEqual(['order_id']);
    });

    /**
     * A registry that is not known registers nothing rather than guessing —
     * the whole reason this decision lives in the browser. A failed
     * `/lifecycle-hooks` read cannot see which names an action supplies, so
     * declaring from it would be exactly the server's blind guess this feature
     * moved off the backend.
     */
    it('registers nothing when the actions could not be read', async () => {
      apiMock.mockImplementation(async (path: string) => {
        if (path.includes('/lifecycle-hooks')) throw new Error('upstream down');
        return respond(path);
      });

      await saveWithPrompt('Hi {{order_id}}, about your delivery.');

      expect(patchBody()).not.toHaveProperty('variables');
    });
  });

  it('writes the agent when that step runs', async () => {
    const view = await open();
    makeDirty();
    fireEvent.click(screen.getByRole('button', { name: /save & test/i }));
    view.rerender(<AgentDetailPage />);
    await screen.findByTestId('test-tab');

    apiMock.mockClear().mockResolvedValue(AGENT);
    await tabProps.mock.calls.at(-1)![0].onBeforeTest!();

    expect(apiMock).toHaveBeenCalledWith(
      '/api/workspaces/ws-1/agents/agent-1',
      expect.objectContaining({ method: 'PATCH' }),
    );
  });

  /**
   * The one outcome worse than not testing: a live call against the stored
   * prompt while the screen shows the new one. The step rejects, and the tab
   * treats a rejection as "do not open a session".
   */
  it('refuses to proceed when the save fails, and says why on the page', async () => {
    const view = await open();
    makeDirty();
    fireEvent.click(screen.getByRole('button', { name: /save & test/i }));
    view.rerender(<AgentDetailPage />);
    await screen.findByTestId('test-tab');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiMock.mockClear().mockRejectedValue(new Error('nope'));

    await expect(tabProps.mock.calls.at(-1)![0].onBeforeTest!()).rejects.toThrow();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });
});
