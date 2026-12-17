import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';

/**
 * Settings → Integrations, the page that reads what this workspace has
 * connected.
 *
 * The claims worth pinning here are the ones that only appear in the wild.
 * The backend serving this page ships on its own branch, so this dashboard
 * *will* be deployed in front of a backend that does not answer the route —
 * and the difference between "nothing is connected" and "the route is not
 * there yet" is the difference between a reader clicking Connect and a reader
 * asking why Connect did nothing. Both render, and they never render the same.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const activeWorkspace = {
  current: { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' as 'ADMIN' | 'MEMBER' },
};

const apiCalls: Array<{ path: string; method: string }> = [];
/** Consulted per path, so one test can fail the read while another answers it. */
let handler: (path: string, method: string) => Promise<unknown> = async () => ({ tools: [] });

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

const searchParams = { current: '' };
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(searchParams.current),
  useRouter: () => ({ replace }),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...rest }: { children: React.ReactNode }) => <a {...rest}>{children}</a>,
}));

const stableApi = async (path: string, init?: { method?: string }) => {
  const method = init?.method ?? 'GET';
  apiCalls.push({ path, method });
  return handler(path, method);
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { default: IntegrationsPage } = await import('@/app/(dash)/settings/integrations/page');
const { ApiError } = await import('@/lib/api');

function tool(slug: string, name: string, connections: unknown[] = []) {
  return { slug, name, connections };
}

/** The three the workspace can connect, none of them connected. */
const THREE = {
  tools: [
    tool('google_sheets', 'Google Sheets'),
    tool('google_calendar', 'Google Calendar'),
    tool('gmail', 'Gmail'),
  ],
};

beforeEach(() => {
  apiCalls.length = 0;
  replace.mockClear();
  searchParams.current = '';
  activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' };
  handler = async () => THREE;
});

afterEach(cleanup);

describe('reading what is connected', () => {
  it('asks the workspace’s own integrations route', async () => {
    render(<IntegrationsPage />);
    await settle();

    expect(apiCalls).toEqual([{ path: '/api/workspaces/ws-1/integrations', method: 'GET' }]);
  });

  it('says it is loading before the answer lands, rather than showing an empty page', async () => {
    const held = deferred<unknown>();
    handler = () => held.promise;

    render(<IntegrationsPage />);

    expect(screen.getByText(/Loading integrations/i)).toBeTruthy();
    // Nothing is claimed about the workspace while the read is in flight.
    expect(screen.queryByText('Google Sheets')).toBeNull();

    await act(async () => {
      held.resolve(THREE);
      await held.promise;
    });
  });

  it('lists the three tools the workspace can connect', async () => {
    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText('Google Sheets')).toBeTruthy();
    expect(screen.getByText('Google Calendar')).toBeTruthy();
    expect(screen.getByText('Gmail')).toBeTruthy();
  });

  it('says what each one is for, so the reader can tell which they need', async () => {
    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/look up and record leads/i)).toBeTruthy();
    expect(screen.getByText(/book follow-ups/i)).toBeTruthy();
    expect(screen.getByText(/send summaries/i)).toBeTruthy();
  });
});

describe('when the read fails', () => {
  it('says so and offers a retry, never an empty list', async () => {
    handler = async () => {
      throw new ApiError('INTERNAL_ERROR', 'boom', 500);
    };

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/Could not load integrations/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    // The claim "nothing is connected" is never made over a failed read.
    expect(screen.queryByText(/Not connected/i)).toBeNull();
  });

  it('reads again when the retry is pressed', async () => {
    handler = async () => {
      throw new ApiError('INTERNAL_ERROR', 'boom', 500);
    };

    render(<IntegrationsPage />);
    await settle();

    handler = async () => THREE;
    await act(async () => {
      screen.getByRole('button', { name: 'Try again' }).click();
    });
    await settle();

    await waitFor(() => expect(screen.getByText('Google Sheets')).toBeTruthy());
    expect(apiCalls).toHaveLength(2);
  });
});

/**
 * The deploy-skew case, and the reason this page is safe to ship first.
 *
 * A 404 here does not mean "this workspace has no integrations" — it means the
 * backend in front of this dashboard does not serve the route yet. Rendering
 * the connect buttons over that would offer an action that cannot work; an
 * error with a Try again button would invite the reader to press it forever.
 * So it gets its own, third, rendering: a statement of fact with no control.
 */
describe('when the backend does not serve the route yet', () => {
  it('says integrations are not set up, with nothing to press', async () => {
    handler = async () => {
      // An unmounted route reaches Express's own handler, which answers HTML;
      // `useApi` cannot parse it and reports the status it saw.
      throw new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404);
    };

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/not set up/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Connect/i })).toBeNull();
  });

  /**
   * Not every 404 is the missing route. The backend relays the platform's own
   * 404s as RESOURCE_NOT_FOUND — the platform customer deleted upstream, or
   * an endpoint the platform does not serve — and that is a live problem
   * worth a retry, not a fact about the deployment. Saying "not set up" over
   * it, with nothing to press, would send the reader away from a cause that
   * is real.
   */
  it('treats the platform’s own 404 as a failed read, not as not set up', async () => {
    handler = async () => {
      throw new ApiError('RESOURCE_NOT_FOUND', 'Not found.', 404);
    };

    render(<IntegrationsPage />);
    await settle();

    expect(screen.queryByText(/not set up/i)).toBeNull();
    expect(screen.getByText(/Could not load integrations/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  /**
   * Only a 404 means "not set up". The read never answers
   * INTEGRATIONS_NOT_CONFIGURED — that code is minted by the connect POST —
   * and a backend that cannot reach the platform answers the read with a
   * 502, which is a failure worth retrying, not a fact about the deployment.
   */
  it('treats a 502 on the read as a failed read, not as not set up', async () => {
    handler = async () => {
      throw new ApiError('UPSTREAM_ERROR', 'upstream', 502);
    };

    render(<IntegrationsPage />);
    await settle();

    expect(screen.queryByText(/not set up/i)).toBeNull();
    expect(screen.getByText(/Could not load integrations/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  /** The read cannot produce this pair; the page must not key on the code
   *  anyway, so that the connect POST's meaning never leaks into the read. */
  it('does not read even the POST-only code as not set up', async () => {
    handler = async () => {
      throw new ApiError('INTEGRATIONS_NOT_CONFIGURED', 'not configured', 503);
    };

    render(<IntegrationsPage />);
    await settle();

    expect(screen.queryByText(/not set up/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('when the backend serves an empty list', () => {
  it('says there is nothing to connect rather than rendering a bare page', async () => {
    handler = async () => ({ tools: [] });

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/nothing to connect/i)).toBeTruthy();
    // Distinct from the not-set-up wording, which means something else.
    expect(screen.queryByText(/not set up/i)).toBeNull();
  });

  it('survives a payload with no tools key at all', async () => {
    handler = async () => ({});

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/nothing to connect/i)).toBeTruthy();
  });
});

function connection(extra: Record<string, unknown> = {}) {
  return {
    id: 'conn-1',
    providerEmail: 'ops@acme.com',
    status: 'ACTIVE',
    createdAt: '2026-09-01T00:00:00.000Z',
    ...extra,
  };
}

/** One tool, in whatever state the test needs, so the assertions stay short. */
function oneTool(connections: unknown[] = [], slug = 'google_sheets', name = 'Google Sheets') {
  return { tools: [tool(slug, name, connections)] };
}

const click = async (name: RegExp | string) => {
  await act(async () => {
    screen.getByRole('button', { name }).click();
  });
  await settle();
};

describe('a tool with nothing connected', () => {
  it('offers an admin a Connect button', async () => {
    handler = async () => oneTool();

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('button', { name: /^Connect$/ })).toBeTruthy();
  });

  /**
   * A MEMBER is told who can do it rather than shown a disabled button. A
   * greyed-out control promises a capability that is coming; this one is not
   * coming for them, and the sentence names the person who can.
   */
  it('tells a member who can connect it, with no control at all', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    handler = async () => oneTool();

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/Ask an admin to connect/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Connect$/ })).toBeNull();
  });
});

describe('connecting', () => {
  it('asks the backend for a link and sends the browser to it', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') return { url: 'https://connect.example/start?t=1' };
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(apiCalls).toContainEqual({
      path: '/api/workspaces/ws-1/integrations/google_sheets/connect',
      method: 'POST',
    });
    expect(assign).toHaveBeenCalledWith('https://connect.example/start?t=1');
    vi.unstubAllGlobals();
  });

  /**
   * The refusal that will actually happen first. Until the partner user's
   * allowed redirect hosts include this backend, every connect attempt is
   * refused with this code — and "that did not work" would send the reader
   * looking at their own Google account for a cause that is not there.
   */
  it('says when the environment has no Google set-up, and goes nowhere', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') throw new ApiError('INTEGRATIONS_NOT_CONFIGURED', 'nope', 503);
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(screen.getByText(/Pineyard team/i)).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  /**
   * The platform can withdraw a tool between the list and the click — the
   * backend answers 503 INTEGRATION_UNAVAILABLE when the tool it is asked to
   * connect is not found or is inactive upstream. Naming the platform tells
   * the reader the cause is not their Google account.
   */
  it('says the tool is not available on the platform when the backend reports it unavailable', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') throw new ApiError('INTEGRATION_UNAVAILABLE', 'gone', 503);
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(screen.getByRole('alert').textContent).toMatch(
      /not available on the voice platform right now/i,
    );
    expect(assign).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  /** The page was opened as an admin and the reader has since been demoted:
   *  the backend's role gate answers FORBIDDEN. They still belong to the
   *  workspace, so "you do not have access to this workspace" is false. */
  it('says only admins can connect when the backend refuses the role', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') throw new ApiError('FORBIDDEN', 'no', 403);
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(screen.getByRole('alert').textContent).toBe(
      'Only workspace admins can connect or disconnect integrations.',
    );
    expect(assign).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  /** The connect route sits behind the write limiter. The shared sentence for
   *  RATE_LIMITED talks about a refresh, which is not what was pressed. */
  it('asks the reader to wait when connecting is rate limited', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') throw new ApiError('RATE_LIMITED', 'slow down', 429);
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(screen.getByRole('alert').textContent).toBe(
      'Too many attempts — wait a moment and try again.',
    );
    expect(assign).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  /** The link is minted server-side from a platform response, and `assign`
   *  runs whatever scheme it is handed. Only http(s) is a consent screen;
   *  anything else is refused with the same sentence as an empty answer. */
  it('refuses to navigate to a link that is not http(s)', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') return { url: 'javascript:alert(1)' };
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/came back empty/i);
    vi.unstubAllGlobals();
  });

  /**
   * The scheme must be the START of the link. The last case carries
   * `https://` later in the string, so it is what goes through if the
   * guard's `^` anchor is dropped; the others cover a data URL, a
   * scheme-relative link and an upper-cased `javascript:`.
   */
  it.each([
    'data:text/html,<script>alert(1)</script>',
    '//evil.example',
    'JAVASCRIPT:alert(1)',
    'javascript:alert(1)//https://x',
  ])('refuses %s and does not navigate', async (url) => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') return { url };
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/came back empty/i);
    vi.unstubAllGlobals();
  });

  /** A response with no url is not a redirect. Calling `assign(undefined)`
   *  would navigate to the string "undefined" and lose the page. */
  it('does not navigate when the backend answers without a url', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    handler = async (path, method) => {
      if (method === 'POST') return {};
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('a connected tool', () => {
  it('names the Google account it is connected as', async () => {
    handler = async () => oneTool([connection()]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/ops@acme\.com/)).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    // Nothing left to connect, so nothing offers to.
    expect(screen.queryByRole('button', { name: /^Connect$/ })).toBeNull();
  });

  it('says it is connected without inventing an address the platform withheld', async () => {
    handler = async () => oneTool([connection({ providerEmail: null })]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/Connected/)).toBeTruthy();
    expect(screen.queryByText(/null|undefined/)).toBeNull();
  });

  it('offers Reconnect when the connection has expired', async () => {
    handler = async () => oneTool([connection({ status: 'EXPIRED' })]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Reconnect$/ })).toBeTruthy();
  });

  it('offers Reconnect when the platform reports an error on it', async () => {
    handler = async () => oneTool([connection({ status: 'ERROR' })]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('button', { name: /^Reconnect$/ })).toBeTruthy();
  });

  it('offers a member neither Reconnect nor Disconnect', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    handler = async () => oneTool([connection({ status: 'EXPIRED' })]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/ops@acme\.com/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reconnect$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Disconnect$/ })).toBeNull();
  });

  /** More than one account against one tool is a state the platform allows,
   *  and a single-connection assumption here would hide the second. */
  it('lists every account connected to the tool', async () => {
    handler = async () =>
      oneTool([connection(), connection({ id: 'conn-2', providerEmail: 'sales@acme.com' })]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByText(/ops@acme\.com/)).toBeTruthy();
    expect(screen.getByText(/sales@acme\.com/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Disconnect$/ })).toHaveLength(2);
  });
});

describe('while a connection is being made or ended', () => {
  /** Minting the link is a round trip to the platform, then the browser
   *  leaves for Google; the button stays spinning on purpose, and the
   *  sentence says where the reader is about to be taken. */
  it('says it is opening Google while the link is minted', async () => {
    handler = async (path, method) => {
      if (method === 'POST') return new Promise(() => {});
      return oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Connect$/);

    const saying = screen.getByText(/opening google/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
  });

  it('says the disconnect is in flight inside its dialog', async () => {
    handler = async (path, method) => {
      if (method === 'DELETE') return new Promise(() => {});
      return oneTool([connection()]);
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);
    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });

    expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toMatch(
      /disconnecting/i,
    );
  });
});

describe('disconnecting', () => {
  it('asks first, naming what stops working', async () => {
    handler = async () => oneTool([connection()]);

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toMatch(/stop being able to/i);
    expect(dialog.textContent).toMatch(/ops@acme\.com/);
    // Nothing has been sent on the strength of the first click alone.
    expect(apiCalls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
  });

  it('deletes the connection and reads the list again once confirmed', async () => {
    let connected = true;
    handler = async (path, method) => {
      if (method === 'DELETE') {
        connected = false;
        return undefined;
      }
      return connected ? oneTool([connection()]) : oneTool();
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });
    await settle();

    expect(apiCalls).toContainEqual({
      path: '/api/workspaces/ws-1/integrations/connections/conn-1',
      method: 'DELETE',
    });
    // The row is gone because the list was re-read, not because the card
    // hid it optimistically.
    await waitFor(() => expect(screen.queryByText(/ops@acme\.com/)).toBeNull());
    expect(screen.getByRole('button', { name: /^Connect$/ })).toBeTruthy();
  });

  it('sends nothing when the reader backs out', async () => {
    handler = async () => oneTool([connection()]);

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);
    await click(/^Cancel$/);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiCalls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
    expect(screen.getByText(/ops@acme\.com/)).toBeTruthy();
  });

  /**
   * The backend answers a connection this workspace does not hold with
   * RESOURCE_NOT_FOUND. The shared sentence for that code speaks of "that",
   * which in a dialog about one named account says less than it could; the
   * page names the connection instead.
   */
  it('says the connection is no longer held here when the backend cannot find it', async () => {
    handler = async (path, method) => {
      if (method === 'DELETE') throw new ApiError('RESOURCE_NOT_FOUND', 'gone', 404);
      return oneTool([connection()]);
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });
    await settle();

    const alert = screen.getByRole('dialog').querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(/connection is no longer held by this workspace/i);
  });

  it('says only admins can disconnect when the backend refuses the role', async () => {
    handler = async (path, method) => {
      if (method === 'DELETE') throw new ApiError('FORBIDDEN', 'no', 403);
      return oneTool([connection()]);
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });
    await settle();

    const alert = screen.getByRole('dialog').querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      'Only workspace admins can connect or disconnect integrations.',
    );
  });

  it('asks the reader to wait when disconnecting is rate limited', async () => {
    handler = async (path, method) => {
      if (method === 'DELETE') throw new ApiError('RATE_LIMITED', 'slow down', 429);
      return oneTool([connection()]);
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });
    await settle();

    const alert = screen.getByRole('dialog').querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('Too many attempts — wait a moment and try again.');
  });

  /** A failure shown only as a toast can be missed, and a disconnect the
   *  reader believes went through is the worst outcome here: they would go on
   *  thinking the agent can no longer reach the account. */
  it('shows a refused disconnect where the click happened, and keeps the row', async () => {
    handler = async (path, method) => {
      if (method === 'DELETE') throw new ApiError('INTERNAL_ERROR', 'boom', 500);
      return oneTool([connection()]);
    };

    render(<IntegrationsPage />);
    await settle();
    await click(/^Disconnect$/);

    await act(async () => {
      within(screen.getByRole('dialog'))
        .getByRole('button', { name: /^Disconnect$/ })
        .click();
    });
    await settle();

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[role="alert"]')).toBeTruthy();
    // The row behind the dialog is untouched — the account is still connected,
    // which is the fact the reader must be left with.
    expect(screen.getByText(/Connected as ops@acme\.com/)).toBeTruthy();
  });
});

/**
 * How the round trip ends.
 *
 * The reader left this page, consented somewhere else, and came back. The
 * backend puts the outcome in the URL because it is the only channel that
 * survives a 302 — and if the page said nothing, a denied consent and a
 * successful one would look identical: the same list, with the reader left to
 * work out whether the thing they just did worked.
 *
 * The parameters are then stripped, so that reloading the page — or coming
 * back to it from the sidebar hours later — does not re-announce an event
 * that is long over.
 */
describe('coming back from Google', () => {
  it('says which tool was connected', async () => {
    searchParams.current = 'connected=google_sheets';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/Google Sheets connected/i);
  });

  it('names a tool it does not recognise without printing its slug', async () => {
    searchParams.current = 'connected=some_new_tool';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/connected/i);
    expect(screen.getByRole('status').textContent).not.toMatch(/some_new_tool/);
  });

  it('says so when Google refused', async () => {
    searchParams.current = 'error=denied';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/did not grant access/i);
  });

  it('says so when the link had gone stale', async () => {
    searchParams.current = 'error=expired';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/expired/i);
  });

  /** The one that is not the reader's fault and not retryable by clicking
   *  again: they consented with an account another workspace already holds. */
  it('says so when the account belongs elsewhere', async () => {
    searchParams.current = 'error=not_ours';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/different workspace/i);
  });

  /** The backend's code for a tool the platform will not connect for this
   *  workspace. Retrying cannot help, so the sentence points at support. */
  it('says the integration is not available here when the backend reports it unavailable', async () => {
    searchParams.current = 'error=unavailable';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toBe(
      "That integration isn't available for this workspace right now. Contact support.",
    );
  });

  it('falls back to one honest sentence for a code it does not know', async () => {
    searchParams.current = 'error=something_new';

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/Could not finish connecting/i);
  });

  /**
   * The URL is anybody's to write, and both lookups used to be plain-object
   * reads: `?error=constructor` found `Object`, a function, which `setFlash`
   * ran as an updater and React then refused to render — unmounting the whole
   * page. Only a key the map itself carries may speak.
   */
  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'reads ?error=%s as a code it does not know, and stays mounted',
    async (code) => {
      searchParams.current = `error=${code}`;

      render(<IntegrationsPage />);
      await settle();

      expect(screen.getByRole('status').textContent).toBe(
        'Could not finish connecting that account.',
      );
      expect(screen.getByRole('heading', { name: 'Integrations' })).toBeTruthy();
      expect(screen.getByText('Google Sheets')).toBeTruthy();
    },
  );

  it.each(['constructor', '__proto__', 'toString'])(
    'reads ?connected=%s as a tool it does not recognise',
    async (slug) => {
      searchParams.current = `connected=${slug}`;

      render(<IntegrationsPage />);
      await settle();

      expect(screen.getByRole('status').textContent).toBe('That account is connected.');
      expect(screen.getByRole('heading', { name: 'Integrations' })).toBeTruthy();
    },
  );

  it('strips the parameters so a reload does not re-announce it', async () => {
    searchParams.current = 'connected=gmail';

    render(<IntegrationsPage />);
    await settle();

    expect(replace).toHaveBeenCalledWith('/settings/integrations');
    // Stripping the URL must not take the sentence with it: the reader has
    // had no time to read it, and this all happens in the same tick.
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('says nothing at all when the reader simply opened the page', async () => {
    render(<IntegrationsPage />);
    await settle();

    expect(screen.queryByRole('status')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  /** The outcome is reported over the fresh read, not instead of it: the
   *  connection that was just made has to appear. */
  it('still reads the list, so the new connection is on screen', async () => {
    searchParams.current = 'connected=google_sheets';
    handler = async () => oneTool([connection()]);

    render(<IntegrationsPage />);
    await settle();

    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByText(/Connected as ops@acme\.com/)).toBeTruthy();
  });
});
