import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { AgentDetail, DirectionPreview } from '@/lib/types';

/**
 * How the page saves an agent that has an inbound face.
 *
 * One Save in the header, armed by either configuration, writing each through
 * its own endpoint — and the face read only when its tab is opened.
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

/**
 * Every render of the Variables & actions tab, as its props. The real tab is
 * still rendered underneath so the tests that watch what it reads keep their
 * meaning; this only records which persona the page told it to scope to.
 */
const variablesTabRenders = vi.fn();
vi.mock('@/components/agents/tab-variables', async () => {
  const actual = await vi.importActual<typeof import('@/components/agents/tab-variables')>(
    '@/components/agents/tab-variables',
  );
  return {
    ...actual,
    VariablesTab: (props: Parameters<typeof actual.VariablesTab>[0]) => {
      variablesTabRenders(props);
      return <actual.VariablesTab {...props} />;
    },
  };
});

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
  config: { prompt: 'Say hello.', intro_message: 'Hello?' },
};

const FACE = { prompt: 'Answer warmly.', intro_message: 'Thanks for calling.', variables: [] };

const NO_ACTIONS = { removed: [], added: [], changed: [] };

/** The backend's answer to "what would going to one persona replace?". */
const PREVIEW: DirectionPreview = {
  identical: false,
  keep_outbound: {
    fingerprint: 'fp-out',
    replaced: 'inbound',
    fields: [{ field: 'prompt', label: 'System prompt', current: 'Answer warmly.', incoming: 'Say hello.' }],
    actions: NO_ACTIONS,
  },
  keep_inbound: {
    fingerprint: 'fp-in',
    replaced: 'outbound',
    fields: [{ field: 'prompt', label: 'System prompt', current: 'Say hello.', incoming: 'Answer warmly.' }],
    actions: NO_ACTIONS,
  },
};

/**
 * URL-aware, deliberately — a single `mockResolvedValue` answered the live
 * tabs' list endpoints with an agent object, which they cannot read.
 */
function respond(path: string) {
  if (path.endsWith('/direction/preview?to=UNI')) return PREVIEW;
  if (path.endsWith('/persona-snapshots')) return [];
  if (path.includes('include=inbound')) return { ...AGENT, inbound: FACE };
  if (/\/agents\/[^/]+$/.test(path)) return AGENT;
  if (path.includes('/voices')) return [];
  return [];
}

const BASE = '/api/workspaces/ws-1/agents/agent-1';

/** Every call this test's page made, as [path, init] pairs. */
const calls = () => apiMock.mock.calls as [string, { method?: string; body?: unknown }?][];
const writes = () => calls().filter(([, init]) => init?.method && init.method !== 'GET');

const AgentDetailPage = (await import('@/app/(dash)/agents/[agentId]/page')).default;

async function open() {
  const view = render(<AgentDetailPage />);
  await screen.findByRole('link', { name: 'Test' });
  return view;
}

/**
 * Tabs are links rather than state, so the page reads `?tab=` on every render.
 * Moving between them is therefore a rerender of the SAME tree — rendering a
 * second page would give the assertions two Save buttons to choose between.
 */
async function goTo(key: string, rerender: (ui: React.ReactElement) => void) {
  tab = key;
  await act(async () => {
    rerender(<AgentDetailPage />);
  });
}

/**
 * The face is reached by the direction switcher above the tabs, not by a tab
 * of its own — the Inbound tab is gone. Only a `BI` agent has one.
 */
async function switchTo(persona: 'outbound' | 'inbound') {
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: persona }));
  });
}

/** A promise the test settles by hand, so the page can be read mid-wait. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Whether the control sits in a region the page froze. */
const frozen = (element: HTMLElement) => element.closest('[inert]') !== null;

const saveButton = () => screen.getByRole('button', { name: /save changes|saved/i });

/** Types into the outbound greeting, on the Instructions tab. */
function editOutbound() {
  fireEvent.change(screen.getByLabelText(/^greeting$/i), {
    target: { value: 'Namaste.' },
  });
}

async function editInbound(value = 'Answer the support line.') {
  await waitFor(() => screen.getByLabelText(/system prompt/i));
  fireEvent.change(screen.getByLabelText(/system prompt/i), { target: { value } });
}

beforeEach(() => {
  tab = 'instructions';
  push.mockClear();
  variablesTabRenders.mockClear();
  apiMock.mockReset().mockImplementation(async (path: string) => respond(path));
});

afterEach(() => vi.restoreAllMocks());

describe('reading the face', () => {
  it('does not read it for a uni-directional agent', async () => {
    // One persona means one editor, and the backend writes it to both sides.
    // There is nothing a second read could show.
    apiMock.mockReset().mockImplementation(async (path: string) =>
      /\/agents\/[^/]+$/.test(path) ? { ...AGENT, direction: 'UNI' } : respond(path),
    );

    await open();

    expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(false);
    // And no switcher: there is nothing to switch between.
    expect(screen.queryByRole('tab', { name: 'inbound' })).toBeNull();
  });

  /**
   * The skew, at the one place it decides whether a round trip is spent. The
   * backend still answers `BOTH` for a release, and a page that read only the
   * new pair would fall back to `UNI` and never read the face of an agent that
   * genuinely has two personas — offering one editor over two configurations.
   */
  it('reads it for an agent an older backend still calls BOTH', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) =>
      /\/agents\/[^/]+$/.test(path) ? { ...AGENT, direction: 'BOTH' } : respond(path),
    );

    await open();

    await waitFor(() =>
      expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(true),
    );
    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();
  });

  it('reads it for a bi-directional agent', async () => {
    await open();

    await waitFor(() =>
      expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(true),
    );
    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();
  });

  it('offers the outbound editor when the response carries no inbound key at all', async () => {
    // A backend that does not serve `?include=inbound` says NOTHING about the
    // face. Read as "there is no face" that renders an empty editor over a
    // real configuration and the header's Save writes it — and this dashboard
    // deploys ahead of the backend, so it is a state of the ordinary deploy.
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) return AGENT; // no `inbound` key
      return respond(path);
    });

    await open();
    await switchTo('inbound');

    // Fail closed, and say so. Falling back to the outbound editor with the
    // switcher reading "inbound" would have the reader edit the agent's own
    // prompt believing it was the face — and Save would write it there.
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByLabelText(/system prompt/i)).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('offers no editor when the read returns no face for one the mirror says exists', async () => {
    // This read only happens for a `BI` agent, which already required
    // `inbound_enabled` — so `inbound: null` cannot mean "there is no face".
    // It means this read came back without one, and rendering it as an empty
    // face puts blank boxes over a real configuration: every switch reads "Not
    // set", and the first one the reader corrects is written from a false
    // picture of what the face holds.
    apiMock.mockReset().mockImplementation(async (path: string) =>
      path.includes('include=inbound') ? { ...AGENT, inbound: null } : respond(path),
    );

    await open();
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByLabelText(/system prompt/i)).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  /**
   * A face that reads as present but holds nothing.
   *
   * This is the shape that cost us a production incident: the backend read the
   * face from the wrong level of the payload and `visibleConfig` handed back a
   * well-formed object with every field absent. Not `null` — so the check
   * above passed it straight through, and the editor opened blank over a
   * 27,000-character live persona.
   *
   * The backend no longer reads it from the wrong place, but it still falls
   * back to the bare object when the platform sends no `config`, so this husk
   * remains reachable. An enabled face ALWAYS has a prompt — enabling
   * deep-copies the base, and the base cannot be saved without one — so a
   * prompt-less face is never a real configuration. It is this service failing
   * to read one, and the only safe rendering is to say so.
   */
  it('offers no editor for a face that reads as present but empty', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) =>
      path.includes('include=inbound')
        ? {
            ...AGENT,
            // Exactly what a flat read of `{ enabled, config }` serializes to.
            inbound: {
              transfer_destinations: null,
              extraction_config: null,
              voice_id: null,
              variables: [],
            },
          }
        : respond(path),
    );

    await open();
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByLabelText(/system prompt/i)).toBeNull();

    // And the reader is told which of the two it is, because the fix differs:
    // a read that failed is worth retrying, a face that came back empty is not.
    expect(screen.getByRole('alert').textContent).toMatch(/came back empty|no configuration/i);
    expect(writes()).toHaveLength(0);
  });

  /**
   * The counterpart, so the guard cannot be satisfied by refusing everything:
   * a face with real content still opens for editing.
   */
  it('still opens a face that has a prompt', async () => {
    await open();
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByLabelText(/system prompt/i)).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('writes nothing after a read that failed', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) throw new Error('upstream down');
      return respond(path);
    });

    await open();
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByLabelText(/system prompt/i)).toBeNull();
    expect(writes()).toHaveLength(0);
  });
});

describe('a bi-directional agent whose face was turned off upstream', () => {
  /**
   * `direction` is Pineyard's column and `inbound_enabled` is the platform's fact;
   * they legitimately disagree, because staff can disable a face upstream and
   * `PATCH .../inbound` moves one and not the other.
   *
   * The switcher is drawn from the mode, so it is on screen — and with no face
   * to scope to, the inbound persona must not quietly serve the outbound
   * configuration. That is the one frame in which a reader edits the agent's
   * own prompt believing it is the face, and the header's Save writes it there.
   */
  const noFace = async (path: string) =>
    /\/agents\/[^/]+$/.test(path) ? { ...AGENT, inbound_enabled: false } : respond(path);

  it('offers no inbound editor and says why', async () => {
    apiMock.mockReset().mockImplementation(noFace);

    await open();
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByLabelText(/system prompt/i)).toBeNull();
    // The reason is that the face is gone, not that a read of it failed —
    // the notice names the way back rather than a retry.
    expect(screen.getByText(/it was turned off there/i)).toBeTruthy();
  });

  /**
   * The read is gated on the platform's fact, not on Pineyard's column. A `BI` mode
   * over a face that is gone would otherwise spend the `include=inbound` round
   * trip on a configuration the platform cannot return.
   */
  it('does not read the face the platform no longer holds', async () => {
    apiMock.mockReset().mockImplementation(noFace);

    await open();
    await switchTo('inbound');
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(false);
  });

  /**
   * Variables & actions is scoped by persona, so it is a scoped tab with no
   * face to scope to: the same fail-closed notice, and no tab underneath it.
   * A tab that rendered anyway would show the agent's own variables and
   * actions under a switcher reading "inbound".
   */
  it('shows the notice, not the outbound variables, on the actions tab', async () => {
    apiMock.mockReset().mockImplementation(noFace);
    tab = 'variables';

    await open();
    // The outbound side legitimately reads its hooks before the switch; the
    // claim is about what the inbound side does after it.
    const before = calls().length;
    await switchTo('inbound');

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByText(/it was turned off there/i)).toBeTruthy();
    expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(false);
    // Nothing of the tab itself: neither its hooks read nor its panels.
    const after = calls().slice(before);
    expect(after.some(([path]) => path.includes('/lifecycle-hooks'))).toBe(false);
    expect(screen.queryAllByText(/pre-call actions/i)).toHaveLength(0);
    expect(screen.queryByText(/loading variables and actions/i)).toBeNull();
  });

  it('writes nothing to the outbound side from the inbound persona', async () => {
    apiMock.mockReset().mockImplementation(noFace);

    await open();
    await switchTo('inbound');

    // Type into whatever the inbound persona is offering, then Save. If the
    // page has fallen back to the outbound form, this is the reader writing
    // inbound prose into the agent's own prompt — so the assertion is that
    // there was nothing to type into and nothing was sent.
    const prompt = screen.queryByLabelText(/system prompt/i);
    if (prompt) {
      fireEvent.change(prompt, { target: { value: 'Answer the support line.' } });
      await act(async () => {
        fireEvent.click(saveButton());
      });
    }

    expect(prompt).toBeNull();
    expect(writes()).toHaveLength(0);
  });
});

describe('changing direction with unsaved work', () => {
  /**
   * A direction change re-reads the agent and re-baselines both forms, so a
   * half-written prompt would go with no dialog at all — `UNI → BI` is the
   * upgrade and carries no confirmation. This surface calls losing a
   * half-written prompt the worst thing it can do, so the change waits.
   */
  it('refuses the change while an edit is unsaved, and says so', async () => {
    await open();
    editOutbound();

    const select = screen.getByLabelText(/this agent is/i) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(true));
    expect(screen.getByText(/save.*before changing the direction/i)).toBeTruthy();

    // And the typed prose is still there, unsent.
    expect((screen.getByLabelText(/^greeting$/i) as HTMLInputElement).value).toBe('Namaste.');
    expect(writes()).toHaveLength(0);
  });
});

describe('changing the direction', () => {
  /**
   * The seam between this page and the route that exists to serve it.
   *
   * Nothing else pins it: the `DirectionBar` tests stop at the injected
   * `onChange`, so the endpoint, the method and the body were assertable
   * nowhere — this page could call a route that does not exist, with the
   * body of the one it replaced, and both suites would stay green.
   */
  it('PATCHes the direction route with the persona chosen and its fingerprint', async () => {
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    // BI -> UNI overwrites one persona, so the dialog reads what each choice
    // would replace, and nothing is chosen until the reader chooses.
    await act(async () => {
      fireEvent.click(await screen.findByRole('radio', { name: /keep the outbound persona/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    expect(calls().some(([p]) => p === `${BASE}/direction/preview?to=UNI`)).toBe(true);
    await waitFor(() => {
      const [path, init] = writes().find(([p]) => p.includes('/direction')) ?? [];
      expect(path).toBe(`${BASE}/direction`);
      expect(init?.method).toBe('PATCH');
      expect(init?.body).toEqual({
        direction: 'UNI',
        confirm: true,
        keep: 'outbound',
        fingerprint: 'fp-out',
      });
    });
  });

  /**
   * The dashboard deploys ahead of the backend. An old one answers the preview
   * route 404 — as JSON or as an HTML page, so the status is what is read —
   * and the dialog falls back to keeping the outbound persona, with no
   * fingerprint it was never issued.
   */
  it.each([
    ['a JSON 404', new ApiError('NOT_FOUND', 'Not found.', 404)],
    ['an HTML 404', new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404)],
  ])('falls back to the outbound persona when the preview route is %s', async (_, notFound) => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith('/direction/preview?to=UNI')) throw notFound;
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    expect(await screen.findByText(/cannot show exactly what will change/i)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /keep the inbound persona/i })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    await waitFor(() => {
      const [, init] = writes().find(([p]) => p.includes('/direction')) ?? [];
      expect(init?.body).toEqual({ direction: 'UNI', confirm: true, keep: 'outbound' });
    });
  });

  it('keeps the outbound persona when the preview finds no inbound setup to compare', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith('/direction/preview?to=UNI')) {
        throw new ApiError(
          'VALIDATION_ERROR',
          'Only a bi-directional agent with an inbound setup has two sides to compare.',
          409,
        );
      }
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    expect(await screen.findByText(/no inbound setup to replace/i)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    await waitFor(() => {
      const [, init] = writes().find(([p]) => p.includes('/direction')) ?? [];
      expect(init?.body).toEqual({ direction: 'UNI', confirm: true, keep: 'outbound' });
    });
  });

  it.each([
    ['an outage', new ApiError('UPSTREAM_ERROR', 'down', 502)],
    // Only the no-inbound 409 means nothing is replaced; any other conflict
    // is a preview that did not work.
    ['a 409 of another kind', new ApiError('DIRECTION_CHANGED', 'Somebody else changed it.', 409)],
  ])('will not confirm when the preview fails with %s', async (_, failure) => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith('/direction/preview?to=UNI')) {
        throw failure;
      }
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });

    expect(await screen.findByText(/could not check what will change/i)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /change direction/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('will not confirm on a preview it cannot read', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith('/direction/preview?to=UNI')) return { identical: 'maybe' };
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });

    expect(await screen.findByText(/could not check what will change/i)).toBeTruthy();
  });

  /**
   * The kept persona can be the face, so the agent is read again afterwards:
   * the single form must show whichever configuration survived, not the one
   * that was on screen before the move.
   */
  it('sends the persona chosen and reloads the agent to show it', async () => {
    const kept = { ...AGENT, direction: 'UNI', config: { prompt: 'Answer warmly.' } };
    let moved = false;
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') {
        moved = true;
        return { direction: 'UNI', kept: 'inbound', inboundActionsSynced: true };
      }
      if (/\/agents\/[^/]+$/.test(path) && moved) return kept;
      return respond(path);
    });

    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('radio', { name: /keep the inbound persona/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    await waitFor(() => {
      const [, init] = writes().find(([p]) => p.includes('/direction')) ?? [];
      expect(init?.body).toEqual({
        direction: 'UNI',
        confirm: true,
        keep: 'inbound',
        fingerprint: 'fp-in',
      });
    });
    await waitFor(() =>
      expect((screen.getByLabelText(/system prompt/i) as HTMLTextAreaElement).value).toBe(
        'Answer warmly.',
      ),
    );
  });
});

describe('while a direction move is in flight', () => {
  /**
   * The move ends by re-reading the agent and re-baselining both forms, and
   * going up has the platform build the whole inbound face first — long
   * enough that the reader, seeing nothing change, started typing. What they
   * typed was then wiped by the reload with nothing said. So the page is
   * frozen for the whole wait, the reload included, and every control that
   * would act on a form about to be replaced is held.
   */
  const UNI_AGENT: AgentDetail = { ...AGENT, direction: 'UNI', inbound_enabled: false };

  it('freezes the tab and holds Save and Test until the reload lands', async () => {
    const move = deferred<unknown>();
    const reload = deferred<AgentDetail>();
    let moved = false;
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') {
        moved = true;
        return move.promise;
      }
      if (/\/agents\/[^/]+$/.test(path)) return moved ? reload.promise : UNI_AGENT;
      return respond(path);
    });
    await open();
    const testButton = () => screen.getByRole('button', { name: /^test$|save & test/i });
    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(false);
    expect((testButton() as HTMLButtonElement).disabled).toBe(false);

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'BI' } });
    });

    expect(screen.getByRole('status').textContent).toMatch(/making this agent bi-directional/i);
    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(true);
    expect((testButton() as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /remove/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    // `inert` is what stops typing in a browser; jsdom does not honour it, so
    // the edit goes through here — and Save must still refuse to write it
    // over a baseline that is about to move.
    fireEvent.change(screen.getByLabelText(/^greeting$/i), { target: { value: 'Namaste.' } });
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);

    // The write has landed; the re-read has not. Still frozen.
    await act(async () => {
      move.resolve({ direction: 'BI' });
    });
    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(true);

    await act(async () => {
      reload.resolve({ ...AGENT });
    });
    await waitFor(() => expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(false));
    expect(screen.queryByText(/making this agent bi-directional/i)).toBeNull();
  });

  it('freezes the page through a confirmed move to one persona', async () => {
    const move = deferred<unknown>();
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') return move.promise;
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('radio', { name: /keep the outbound persona/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(true);
    expect(
      screen
        .getAllByRole('status')
        .some((status) => /making this agent uni-directional/i.test(status.textContent ?? '')),
    ).toBe(true);

    await act(async () => {
      move.resolve({ direction: 'UNI', kept: 'outbound' });
    });
    await waitFor(() => expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(false));
  });

  it('unfreezes after a move that was refused', async () => {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') {
        throw new ApiError('VALIDATION_ERROR', 'No.', 400);
      }
      if (/\/agents\/[^/]+$/.test(path)) return UNI_AGENT;
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'BI' } });
    });

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(false);
  });
});

describe('the header writes while they are in flight', () => {
  /**
   * Save writes to the voice platform, which takes seconds; the button spins
   * and a sentence says what it is waiting on. The form stays editable on
   * purpose: the save settles against the version it sent, so an edit typed
   * meanwhile survives it.
   */
  it('says the save is in flight until it answers', async () => {
    const write = deferred<unknown>();
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH' && path === BASE) return write.promise;
      return respond(path);
    });
    await open();
    editOutbound();

    await act(async () => {
      fireEvent.click(saveButton());
    });
    expect(screen.getByRole('status').textContent).toMatch(/saving.*voice platform/i);
    expect(frozen(screen.getByLabelText(/^greeting$/i))).toBe(false);

    await act(async () => {
      write.resolve({ ...AGENT, config: { ...AGENT.config, intro_message: 'Namaste.' } });
    });
    expect(screen.queryByText(/saving.*voice platform/i)).toBeNull();
  });

  it('says the removal is in flight inside its dialog', async () => {
    const removal = deferred<unknown>();
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE' && path === BASE) return removal.promise;
      return respond(path);
    });
    await open();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^remove$/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /remove from workspace/i }));
    });

    expect(screen.getByRole('status').textContent).toMatch(/removing/i);
  });
});

describe('what the move to one persona reports', () => {
  /**
   * The bar reads the route's answer, so the page must hand it over: an older
   * backend that ignored `keep` answers without `kept`, and one whose inbound
   * actions did not follow answers `inboundActionsSynced: false`.
   */
  it('passes the route answer on, so an ignored choice and a failed actions copy are said', async () => {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') {
        return { direction: 'UNI', inboundActionsSynced: false, inboundActionsError: 'Refused.' };
      }
      return respond(path);
    });

    await open();
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('radio', { name: /keep the inbound persona/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    expect(await screen.findByText('This backend kept the outbound persona.')).toBeTruthy();
    expect(screen.getByText(/inbound copy was not updated: Refused\./)).toBeTruthy();
  });
});

describe('the switcher and the tabs it does not scope', () => {
  /**
   * Tools, Knowledge base, Dictionary and Functions attach to the agent id
   * upstream, so they cannot differ by persona. Leaving the switcher on screen
   * above them says they can.
   */
  it('hides the persona switcher on a tab that applies to both', async () => {
    const { rerender } = await open();
    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();

    await goTo('tools', rerender);

    expect(screen.queryByRole('tab', { name: 'inbound' })).toBeNull();
  });

  /**
   * Variables & actions IS scoped now. The platform copies lifecycle hooks and
   * tool bindings into the face when it is created, so on a bi-directional
   * agent the two sides genuinely hold separate action lists — and a switcher
   * missing from the tab would say they hold one.
   */
  it('keeps the switcher on the actions tab', async () => {
    const { rerender } = await open();
    await goTo('variables', rerender);

    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();
  });

  /**
   * The tab is told which persona it is scoped to. It reads nothing from the
   * prop yet — the actions editor is the stream that will — but the page is
   * where the side is known, and a tab that had to infer it from the variable
   * list would guess wrong on a face whose variables match the base.
   */
  it('tells the actions tab which persona it is scoped to', async () => {
    tab = 'variables';
    await open();

    const lastSide = () => variablesTabRenders.mock.calls.at(-1)?.[0]?.side;
    await waitFor(() => expect(lastSide()).toBe('outbound'));

    await switchTo('inbound');

    await waitFor(() => expect(lastSide()).toBe('inbound'));
  });

  it('keeps it on the tabs it does scope', async () => {
    const { rerender } = await open();
    await goTo('extraction', rerender);

    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();
  });
});

describe('what one Save writes', () => {
  it('saves the face although the untouched agent would fail validation', async () => {
    // Save is armed by either form, so an outbound form nobody touched must
    // not gate it. An agent whose mirror snapshot carries no prompt fails
    // `missingRequired` on load — ungated, that disables Save for ever over a
    // field on a tab the reader is not on, and strands the Inbound tab too.
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) return { ...AGENT, inbound: FACE };
      if (/\/agents\/[^/]+$/.test(path)) return { ...AGENT, config: { prompt: '' } };
      return respond(path);
    });

    await open();
    await switchTo('inbound');
    await editInbound();

    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(writes()).toHaveLength(1);
    expect(writes()[0]![0]).toBe(`${BASE}/inbound/config`);
  });

  it('writes only the agent when the face was never touched', async () => {
    await open();
    editOutbound();

    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(writes()).toHaveLength(1);
    expect(writes()[0]![0]).toBe(BASE);
    expect(writes()[0]![1]!.method).toBe('PATCH');
    // `toEqual`, not `toMatchObject`: the claim is that a save sends the keys
    // that were EDITED and nothing else. A write carrying the whole form
    // satisfies a partial match while being the lost update `useDirtyForm`
    // exists to prevent — two people editing different fields, one silently
    // overwriting the other.
    expect(writes()[0]![1]!.body).toEqual({ intro_message: 'Namaste.' });
  });

  it('writes only the face when only the face was touched', async () => {
    await open();
    await switchTo('inbound');
    await editInbound();

    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(writes()).toHaveLength(1);
    expect(writes()[0]![0]).toBe(`${BASE}/inbound/config`);
    expect(writes()[0]![1]!.method).toBe('PUT');
    expect(writes()[0]![1]!.body).toEqual({ prompt: 'Answer the support line.' });
  });

  it('writes the agent first, then the face, when both were touched', async () => {
    await open();
    editOutbound();
    await switchTo('inbound');
    await editInbound();

    await act(async () => {
      fireEvent.click(saveButton());
    });

    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0]![0]).toBe(BASE);
    expect(writes()[1]![0]).toBe(`${BASE}/inbound/config`);
  });
});

describe('when one half fails', () => {
  it('does not write the face when the agent write failed', async () => {
    await open();
    editOutbound();
    await switchTo('inbound');
    await editInbound();

    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') throw new Error('nope');
      return respond(path);
    });

    await act(async () => {
      fireEvent.click(saveButton());
    });

    // The reader experienced one edit. Writing the face after the parent
    // refused the same change leaves the two directions disagreeing about
    // something that never landed.
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(writes().some(([path]) => path.includes('/inbound/config'))).toBe(false);
  });

  it('says which half landed when the face write fails', async () => {
    await open();
    editOutbound();
    await switchTo('inbound');
    await editInbound();

    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PUT') throw new Error('nope');
      return respond(path);
    });

    await act(async () => {
      fireEvent.click(saveButton());
    });

    // Nothing is rolled back and nothing claims a clean success.
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/inbound configuration was not/i);

    // And the face stays dirty, so the half that failed can be retried.
    expect(saveButton().textContent).toMatch(/save changes/i);
  });
});

describe('the extraction drift notice', () => {
  const withKeys = (config: Record<string, unknown>, names: string[]) => ({
    ...config,
    extraction_config: {
      prompt: 'Extract it.',
      keys: names.map((name) => ({ name, type: 'string' })),
    },
  });

  async function openExtraction(outbound: string[], inbound: string[]) {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) {
        return {
          ...AGENT,
          config: withKeys(AGENT.config ?? {}, outbound),
          inbound: withKeys(FACE, inbound),
        };
      }
      if (/\/agents\/[^/]+$/.test(path)) {
        return { ...AGENT, config: withKeys(AGENT.config ?? {}, outbound) };
      }
      return respond(path);
    });

    tab = 'extraction';
    await open();
  }

  it('names the keys the two directions disagree on', async () => {
    // Extraction is per-persona on a BI agent and the mirror is off, so
    // §11's drift is real again — and a goal matching on one side's keys stops
    // counting the other side's calls, silently.
    await openExtraction(['budget', 'timeline'], ['budget', 'owner']);

    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByText('timeline')).toBeTruthy();
    expect(screen.getByText('owner')).toBeTruthy();
  });

  it('says nothing when the two agree', async () => {
    await openExtraction(['budget'], ['budget']);

    await waitFor(() =>
      expect(calls().some(([path]) => path.includes('include=inbound'))).toBe(true),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });
});

/**
 * The action picker offers `{{extraction.<key>}}` out of the keys this page
 * hands the Variables tab. On the inbound side those must be the FACE's keys:
 * the outbound ones would offer a post-call action a value the inbound call
 * never extracts, which renders empty on every run.
 */
describe('the extraction keys the actions editor offers', () => {
  const withKeys = (config: Record<string, unknown>, names: string[]) => ({
    ...config,
    extraction_config: {
      prompt: 'Extract it.',
      keys: names.map((name) => ({ name, type: 'string' })),
    },
  });

  it('are the keys of the persona being edited', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.includes('include=inbound')) {
        return {
          ...AGENT,
          config: withKeys(AGENT.config ?? {}, ['budget', 'timeline']),
          inbound: withKeys(FACE, ['owner', 'ticket']),
        };
      }
      if (/\/agents\/[^/]+$/.test(path)) {
        return { ...AGENT, config: withKeys(AGENT.config ?? {}, ['budget', 'timeline']) };
      }
      return respond(path);
    });

    tab = 'variables';
    await open();

    const lastKeys = () => variablesTabRenders.mock.calls.at(-1)?.[0]?.extractionKeys;
    await waitFor(() => expect(lastKeys()).toEqual(['budget', 'timeline']));

    await switchTo('inbound');

    await waitFor(() => expect(variablesTabRenders.mock.calls.at(-1)?.[0]?.side).toBe('inbound'));
    expect(lastKeys()).toEqual(['owner', 'ticket']);
  });
});

/**
 * A face write whose response holds no configuration.
 *
 * The backend once answered the inbound `PUT` with an almost empty object, and
 * the page re-baselined the form to it: right after a save that LANDED, the
 * tab read extraction off, no fields and no prompt. The initial read already
 * refuses a prompt-less face; the save path is held to the same rule. The
 * write is treated as landed and the face is read again, rather than the
 * husk being believed.
 */
describe('a face save answered with no configuration', () => {
  const inboundReads = () => calls().filter(([path]) => path.includes('include=inbound'));

  /** The re-read, held open so the screen can be inspected BEFORE it lands —
   *  otherwise a re-read returning the stored values would hide a form that
   *  had been wiped in between. */
  let releaseReread: () => void = () => {};

  function answerPutWith(response: unknown) {
    let reads = 0;
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/inbound/config') && init?.method === 'PUT') return response;
      if (path.includes('include=inbound')) {
        reads += 1;
        if (reads === 1) return { ...AGENT, inbound: FACE };
        await new Promise<void>((resolve) => {
          releaseReread = resolve;
        });
        return {
          ...AGENT,
          inbound: {
            ...FACE,
            extraction_enabled: true,
            extraction_config: {
              prompt: '',
              inlineEnabled: true,
              keys: [{ name: 'budget', type: 'string' }],
            },
          },
        };
      }
      return respond(path);
    });
  }

  async function typeExtraction(rerender: (ui: React.ReactElement) => void) {
    await goTo('extraction', rerender);
    await switchTo('inbound');
    await waitFor(() => screen.getByLabelText(/extract details from calls/i));
    fireEvent.click(screen.getByLabelText(/extract details from calls/i));
    fireEvent.click(screen.getByRole('button', { name: /add field/i }));
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'budget' } });
    expect(saveButton().textContent).toMatch(/save changes/i);
  }

  it.each([
    ['an empty object', {}],
    ['an empty prompt', { prompt: '' }],
  ])('keeps the typed extraction fields when the response is %s', async (_, response) => {
    answerPutWith(response);
    const { rerender } = await open();
    await waitFor(() => expect(inboundReads()).toHaveLength(1));
    await typeExtraction(rerender);

    await act(async () => {
      fireEvent.click(saveButton());
    });

    // Landed: Save stands down, and nothing about the write is reported as
    // having failed.
    await waitFor(() => expect(saveButton().textContent).toMatch(/^saved$/i));
    expect(screen.queryByRole('alert')).toBeNull();

    // And the values the reader typed are still what the tab shows.
    expect((screen.getByLabelText(/extract details from calls/i) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByLabelText(/^name$/i) as HTMLInputElement).value).toBe('budget');

    // Exactly one fresh read of the face, through the ordinary load.
    await waitFor(() => expect(inboundReads()).toHaveLength(2));

    await act(async () => {
      releaseReread();
    });
    expect((screen.getByLabelText(/^name$/i) as HTMLInputElement).value).toBe('budget');
    expect(inboundReads()).toHaveLength(2);
  });

  it('settles to a response that carries a prompt, and reads nothing again', async () => {
    answerPutWith({ ...FACE, extraction_enabled: false, extraction_config: null });
    const { rerender } = await open();
    await waitFor(() => expect(inboundReads()).toHaveLength(1));
    await typeExtraction(rerender);

    await act(async () => {
      fireEvent.click(saveButton());
    });

    // Believed as before: the server said extraction is off, so it is.
    await waitFor(() =>
      expect(
        (screen.getByLabelText(/extract details from calls/i) as HTMLInputElement).checked,
      ).toBe(false),
    );
    expect(saveButton().textContent).toMatch(/^saved$/i);
    expect(inboundReads()).toHaveLength(1);
  });
});

describe('restoring a saved setup', () => {
  /**
   * A restore rewrites a persona on the server, so both forms are read again
   * afterwards — the same reload a direction change does — or the editor goes
   * on showing the configuration the restore just replaced.
   */
  const SNAPSHOT = {
    id: 'snap-1',
    side: 'INBOUND',
    reason: 'DIRECTION_UNI_KEEP_OUTBOUND',
    created_at: '2026-09-21T10:30:00.000Z',
    taken_by: 'priya@example.com',
    summary: {
      prompt_preview: 'Answer the support line.',
      intro_message: null,
      extraction_keys: [],
      transfer_enabled: null,
      actions: [],
    },
  };

  it('posts the restore and reads the agent and its inbound face again', async () => {
    let restored = false;
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/persona-snapshots')) return [SNAPSHOT];
      if (path.endsWith('/persona-snapshots/snap-1/restore') && init?.method === 'POST') {
        restored = true;
        return { ...AGENT, restored: { id: 'snap-1', side: 'INBOUND' } };
      }
      if (path.includes('include=inbound') && restored) {
        return { ...AGENT, inbound: { ...FACE, prompt: 'Answer the support line.' } };
      }
      return respond(path);
    });

    await open();
    await switchTo('inbound');
    await waitFor(() =>
      expect((screen.getByLabelText(/system prompt/i) as HTMLTextAreaElement).value).toBe(
        'Answer warmly.',
      ),
    );
    const agentReads = () => calls().filter(([p]) => p === BASE).length;
    const before = agentReads();

    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /restore a previous setup/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /restore this setup/i }));
    });

    await waitFor(() =>
      expect(writes().some(([p]) => p === `${BASE}/persona-snapshots/snap-1/restore`)).toBe(true),
    );
    await waitFor(() => expect(agentReads()).toBeGreaterThan(before));
    await waitFor(() =>
      expect((screen.getByLabelText(/system prompt/i) as HTMLTextAreaElement).value).toBe(
        'Answer the support line.',
      ),
    );
    expect(await screen.findByText(/restored the inbound setup saved/i)).toBeTruthy();
  });

  /**
   * A restore re-baselines both forms exactly as a direction move does, so the
   * page is frozen for the same span — the write and the re-read — and the
   * direction control is held: a move started mid-restore would rewrite the
   * persona being put back.
   */
  it('freezes the page and holds the direction until the restore has reloaded', async () => {
    const restore = deferred<unknown>();
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/persona-snapshots')) return [SNAPSHOT];
      if (path.endsWith('/persona-snapshots/snap-1/restore') && init?.method === 'POST') {
        return restore.promise;
      }
      return respond(path);
    });
    await open();
    await switchTo('inbound');
    await waitFor(() => screen.getByLabelText(/system prompt/i));

    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /restore a previous setup/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /restore this setup/i }));
    });

    expect(screen.getByRole('status').textContent).toMatch(/restoring/i);
    expect(frozen(screen.getByLabelText(/system prompt/i))).toBe(true);
    expect((screen.getByLabelText(/this agent is/i) as HTMLSelectElement).disabled).toBe(true);

    await act(async () => {
      restore.resolve({ ...AGENT, restored: { id: 'snap-1', side: 'INBOUND' } });
    });
    await waitFor(() => expect(frozen(screen.getByLabelText(/system prompt/i))).toBe(false));
    expect((screen.getByLabelText(/this agent is/i) as HTMLSelectElement).disabled).toBe(false);
  });

  /** Going to one persona saves the side it overwrites, so the list the
   *  restore button opens has to be read again after the move. */
  it('reads the saved setups again after a direction change', async () => {
    await open();
    const snapshotReads = () => calls().filter(([p]) => p.endsWith('/persona-snapshots')).length;
    await waitFor(() => expect(snapshotReads()).toBe(1));

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('radio', { name: /keep the outbound persona/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });

    await waitFor(() => expect(snapshotReads()).toBe(2));
  });

  /** Every read a persona write can make stale, counted. */
  const reads = () => ({
    agent: calls().filter(([p]) => p === BASE).length,
    face: calls().filter(([p]) => p.includes('include=inbound')).length,
    hooks: calls().filter(([p]) => p.endsWith('/lifecycle-hooks')).length,
    snapshots: calls().filter(([p]) => p.endsWith('/persona-snapshots')).length,
  });

  /** Waits until each read has happened again since `before`. */
  async function expectAllReadAgain(before: ReturnType<typeof reads>) {
    await waitFor(() => {
      const now = reads();
      expect(now.agent).toBeGreaterThan(before.agent);
      expect(now.hooks).toBeGreaterThan(before.hooks);
      expect(now.snapshots).toBeGreaterThan(before.snapshots);
    });
  }

  const OUTBOUND_SNAPSHOT = { ...SNAPSHOT, id: 'snap-2', side: 'OUTBOUND' };

  async function restoreOutbound() {
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /restore a previous setup/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /restore this setup/i }));
    });
  }

  /**
   * An OUTBOUND restore puts the base's actions back, and the page's actions
   * list feeds the variable registries a Save declares from — a stale one
   * declares against actions that are no longer there.
   */
  it('reads the actions again after a restore', async () => {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/persona-snapshots')) return [OUTBOUND_SNAPSHOT];
      if (path.endsWith('/persona-snapshots/snap-2/restore') && init?.method === 'POST') {
        return {
          ...AGENT,
          restored: { id: 'snap-2', side: 'OUTBOUND' },
          notRestored: [],
          actionsRestored: true,
        };
      }
      return respond(path);
    });
    await open();
    await waitFor(() => expect(reads().snapshots).toBe(1));
    const before = reads();

    await restoreOutbound();

    await expectAllReadAgain(before);
    expect(await screen.findByText(/restored the outbound setup saved/i)).toBeTruthy();
  });

  /** A partial restore changed the agent and a failed one saved a new setup,
   *  so what is on screen is re-read either way. */
  it.each([
    ['RESTORE_PARTIAL', 'The actions were restored, but the configuration was not.'],
    ['RESTORE_FAILED', 'Nothing was restored. The current setup was saved first.'],
  ])('reads everything again after a %s refusal', async (code, message) => {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/persona-snapshots')) return [OUTBOUND_SNAPSHOT];
      if (path.endsWith('/restore') && init?.method === 'POST') {
        throw new ApiError(code, message, 502);
      }
      return respond(path);
    });
    await open();
    await waitFor(() => expect(reads().snapshots).toBe(1));
    const before = reads();

    await restoreOutbound();

    expect(await screen.findByText(message)).toBeTruthy();
    await expectAllReadAgain(before);
  });

  /** A restore re-baselines both forms, so it waits for unsaved edits the
   *  way the direction control does. */
  it('holds Restore while the form has unsaved edits', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) =>
      path.endsWith('/persona-snapshots') ? [OUTBOUND_SNAPSHOT] : respond(path),
    );
    await open();
    editOutbound();

    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: /restore a previous setup/i }));
    });

    const button = screen.getByRole('button', { name: /^restore$/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByRole('dialog').textContent).toMatch(/save or discard your changes first/i);
  });

  it('offers no restore when the backend has no snapshots route', async () => {
    apiMock.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith('/persona-snapshots')) {
        throw new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404);
      }
      return respond(path);
    });
    await open();
    await act(async () => {});

    expect(screen.queryByRole('button', { name: /restore a previous setup/i })).toBeNull();
  });
});

describe('a direction move that did not simply land', () => {
  const reads = () => ({
    agent: calls().filter(([p]) => p === BASE).length,
    hooks: calls().filter(([p]) => p.endsWith('/lifecycle-hooks')).length,
    snapshots: calls().filter(([p]) => p.endsWith('/persona-snapshots')).length,
  });

  async function moveToOne(keep: 'outbound' | 'inbound') {
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/this agent is/i), { target: { value: 'UNI' } });
    });
    await act(async () => {
      fireEvent.click(
        await screen.findByRole('radio', { name: new RegExp(`keep the ${keep} persona`, 'i') }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /change direction/i }));
    });
  }

  function refuseMove(err: ApiError) {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') throw err;
      return respond(path);
    });
  }

  /**
   * Keeping the inbound persona copies the face's actions over the base's, so
   * the actions list the registries read is stale the moment it lands.
   */
  it('reads the actions again after keeping the inbound persona', async () => {
    apiMock.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/direction') && init?.method === 'PATCH') {
        return { direction: 'UNI', kept: 'inbound' };
      }
      return respond(path);
    });
    await open();
    await waitFor(() => expect(reads().hooks).toBe(1));

    await moveToOne('inbound');

    const patch = writes().find(([p]) => p === `${BASE}/direction`);
    expect(patch?.[1]).toEqual({
      method: 'PATCH',
      body: { direction: 'UNI', confirm: true, keep: 'inbound', fingerprint: 'fp-in' },
    });
    await waitFor(() => expect(reads().hooks).toBe(2));
  });

  /**
   * Each of these may have changed something — the outbound side of a
   * partial keep, the snapshot a failure saved first, another reader's move —
   * so the agent, its actions and its saved setups are all read again, while
   * the dialog stays open with the backend's sentence.
   */
  it.each([
    [
      'KEEP_INBOUND_PARTIAL',
      new ApiError(
        'KEEP_INBOUND_PARTIAL',
        'The outbound setup was changed but not completed. Restore the outbound setup saved just now.',
        502,
      ),
    ],
    [
      'KEEP_INBOUND_FAILED',
      new ApiError('KEEP_INBOUND_FAILED', 'Nothing was changed: the copy failed.', 502),
    ],
    [
      'KEEP_INBOUND_UNAVAILABLE',
      new ApiError('KEEP_INBOUND_UNAVAILABLE', 'Keeping the inbound persona is not available yet.', 501),
    ],
    ['DIRECTION_CHANGED', new ApiError('DIRECTION_CHANGED', 'Somebody else changed it.', 409)],
  ])('reads everything again after %s', async (_, err) => {
    refuseMove(err);
    await open();
    await waitFor(() => expect(reads().snapshots).toBe(1));
    const before = reads();

    await moveToOne('inbound');

    expect(await screen.findByText(err.message)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => {
      const now = reads();
      expect(now.agent).toBeGreaterThan(before.agent);
      expect(now.hooks).toBeGreaterThan(before.hooks);
      expect(now.snapshots).toBeGreaterThan(before.snapshots);
    });
  });

  /** A refusal that changed nothing and carries a fresh preview re-reads
   *  nothing: the dialog shows what would be replaced instead. */
  it('reads nothing again after a 422 that wrote nothing', async () => {
    refuseMove(
      new ApiError(
        'KEEP_INBOUND_FIELDS_REFUSED',
        'Nothing was changed: the voice platform refused Greeting.',
        422,
        { fields: ['Greeting'] },
      ),
    );
    await open();
    await waitFor(() => expect(reads().snapshots).toBe(1));
    const before = reads();

    await moveToOne('inbound');

    expect(await screen.findByText(/the voice platform refused greeting/i)).toBeTruthy();
    expect(reads()).toEqual(before);
  });
});
