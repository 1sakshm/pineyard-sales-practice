import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ApiKeySummary } from '@/lib/types';

/**
 * Settings → API keys.
 *
 * The claim that matters most is about the secret itself: the full key is on
 * screen exactly once, in the dialog that created it, and gone from the page
 * the moment that dialog closes. Everything else — the list, revoking, the
 * help panel — is the page around that one moment.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const activeWorkspace = {
  current: { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' as 'ADMIN' | 'MEMBER' },
};

const apiCalls: Array<{ path: string; method: string; body?: unknown }> = [];
let handler: (path: string, method: string, body?: unknown) => Promise<unknown>;

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

const stableApi = async (path: string, init?: { method?: string; body?: unknown }) => {
  const method = init?.method ?? 'GET';
  apiCalls.push({ path, method, body: init?.body });
  return handler(path, method, init?.body);
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { default: ApiKeysPage } = await import('@/app/(dash)/settings/api-keys/page');
const { ApiError, API_BASE } = await import('@/lib/api');

const BASE = '/api/workspaces/ws-1/api-keys';
const SECRET = 'pineyard_live_s3cr3tvalue0000000000000000wxyz';

function summary(over: Partial<ApiKeySummary> = {}): ApiKeySummary {
  return {
    id: 'key-1',
    name: 'CRM sync',
    lastFour: 'ab12',
    createdBy: 'priya@acme.test',
    createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(),
    lastUsedAt: null,
    revokedAt: null,
    ...over,
  };
}

/** A stateful backend: create prepends, revoke stamps `revokedAt`. */
let keys: ApiKeySummary[];
/** What the list answers as the address an integration calls. */
let publicApiUrl: string | null;

function backend() {
  return async (path: string, method: string, body?: unknown) => {
    if (path === BASE && method === 'GET') return { keys, publicApiUrl };
    if (path === BASE && method === 'POST') {
      const created = summary({
        id: 'key-new',
        name: (body as { name: string }).name,
        lastFour: 'wxyz',
        createdBy: 'me@acme.test',
        createdAt: new Date().toISOString(),
      });
      keys = [created, ...keys];
      return { ...created, key: SECRET };
    }
    if (method === 'DELETE') {
      const id = path.split('/').pop();
      keys = keys.map((k) => (k.id === id ? { ...k, revokedAt: new Date().toISOString() } : k));
      return { revoked: true };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
}

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  apiCalls.length = 0;
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
  activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' };
  keys = [
    summary(),
    summary({
      id: 'key-2',
      name: 'Zapier',
      lastFour: 'cd34',
      lastUsedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    }),
    summary({
      id: 'key-3',
      name: 'Old import',
      lastFour: 'ef56',
      revokedAt: new Date(Date.now() - 86400_000).toISOString(),
    }),
  ];
  publicApiUrl = 'https://api.pineyard.test';
  handler = backend();
});

afterEach(cleanup);

const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

async function openCreate() {
  fireEvent.click(screen.getByRole('button', { name: 'Create key' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Website form' } });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
  });
  await settle();
}

describe('the key list', () => {
  it('reads the workspace’s own route', async () => {
    render(<ApiKeysPage />);
    await settle();

    expect(apiCalls).toEqual([{ path: BASE, method: 'GET', body: undefined }]);
  });

  it('shows each key by name, last four, creator and last use', async () => {
    render(<ApiKeysPage />);
    await settle();

    // The column leads with who made the key; the date sits under it.
    expect(screen.getByRole('columnheader', { name: 'Created by' })).toBeTruthy();

    const first = row('CRM sync');
    expect(within(first).getByText(/…ab12/)).toBeTruthy();
    expect(within(first).getByText(/priya@acme\.test/)).toBeTruthy();
    expect(within(first).getByText('Never used')).toBeTruthy();

    const used = row('Zapier');
    expect(within(used).getByText(/2 hours ago/)).toBeTruthy();
    expect(within(used).queryByText('Never used')).toBeNull();
  });

  it('marks a revoked key and offers no Revoke on it', async () => {
    render(<ApiKeysPage />);
    await settle();

    const revoked = row('Old import');
    expect(within(revoked).getByText('Revoked')).toBeTruthy();
    expect(within(revoked).queryByRole('button', { name: /Revoke/ })).toBeNull();
    expect(within(row('CRM sync')).getByRole('button', { name: /Revoke/ })).toBeTruthy();
  });

  it('says there are none rather than drawing an empty table', async () => {
    keys = [];
    render(<ApiKeysPage />);
    await settle();

    expect(screen.getByText(/No API keys yet/i)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says a failed read failed, never that there are no keys, and reads again on Try again', async () => {
    let down = true;
    const one = backend();
    handler = async (path, method, body) => {
      if (method === 'GET' && down) throw new ApiError('INTERNAL_ERROR', 'boom', 500);
      return one(path, method, body);
    };
    render(<ApiKeysPage />);
    await settle();

    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Could not load API keys')).toBeTruthy();
    // The page's own sentence, not the backend's.
    expect(alert.textContent).toContain('The request did not come back with an answer.');
    expect(alert.textContent).not.toContain('boom');
    expect(screen.queryByText(/No API keys yet/i)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();

    down = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await settle();

    expect(apiCalls.filter((c) => c.method === 'GET')).toEqual([
      { path: BASE, method: 'GET', body: undefined },
      { path: BASE, method: 'GET', body: undefined },
    ]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(row('CRM sync')).toBeTruthy();
  });
});

// An admin demoted while the page was open is still a member of the
// workspace, so the shared FORBIDDEN sentence would be false here.
it('tells a demoted admin who manages keys when the read is refused', async () => {
  handler = async (path, method) => {
    if (method === 'GET') throw new ApiError('FORBIDDEN', 'Forbidden', 403);
    return backend()(path, method);
  };
  render(<ApiKeysPage />);
  await settle();

  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain('Only workspace admins can manage API keys.');
  expect(alert.textContent).not.toContain('You do not have access to this workspace.');
});

describe('creating a key', () => {
  it('posts the name and shows the full key once, with a copy button', async () => {
    render(<ApiKeysPage />);
    await settle();
    await openCreate();

    expect(apiCalls.at(-1)).toEqual({ path: BASE, method: 'POST', body: { name: 'Website form' } });

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(SECRET)).toBeTruthy();
    expect(within(dialog).getByText(/won’t be shown again/i)).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
    });
    expect(writeText).toHaveBeenCalledWith(SECRET);
  });

  // The form unmounts under the focused Create button, so without this focus
  // falls to the body and a screen reader hears nothing about the key.
  it('moves focus to Copy and announces the one-time warning once the key is shown', async () => {
    render(<ApiKeysPage />);
    await settle();
    await openCreate();

    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(within(dialog).getByRole('status').textContent).toMatch(/Copy it now/);
  });

  it('drops the key from the page on close and lists the new row without it', async () => {
    render(<ApiKeysPage />);
    await settle();
    await openCreate();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(SECRET);
    const added = row('Website form');
    expect(within(added).getByText(/…wxyz/)).toBeTruthy();
  });

  it('keeps the dialog open and says why when the create fails', async () => {
    handler = async (path, method) => {
      if (method === 'POST') {
        throw new ApiError('VALIDATION_ERROR', 'Name must be 100 characters or fewer.', 400);
      }
      return backend()(path, method);
    };
    render(<ApiKeysPage />);
    await settle();
    await openCreate();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Name must be 100 characters or fewer.',
    );
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('Website form');
  });
});

describe('revoking a key', () => {
  it('asks first, then deletes and shows the row as revoked', async () => {
    render(<ApiKeysPage />);
    await settle();

    fireEvent.click(within(row('CRM sync')).getByRole('button', { name: /Revoke/ }));
    // Nothing is sent until the reader confirms.
    expect(apiCalls.some((c) => c.method === 'DELETE')).toBe(false);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/CRM sync/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke key' }));
    });
    await settle();

    expect(apiCalls).toContainEqual({ path: `${BASE}/key-1`, method: 'DELETE', body: undefined });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(row('CRM sync')).getByText('Revoked')).toBeTruthy();
  });

  // The re-read after a revoke has the whole table on screen already; a
  // spinner for the length of a round trip reads as the page resetting.
  it('keeps the table on screen while the list is re-read after a revoke', async () => {
    let finishRead!: (v: unknown) => void;
    let reads = 0;
    const one = backend();
    handler = async (path, method, body) => {
      if (path === BASE && method === 'GET') {
        reads += 1;
        if (reads > 1) return new Promise((r) => (finishRead = r));
      }
      return one(path, method, body);
    };
    render(<ApiKeysPage />);
    await settle();
    fireEvent.click(within(row('CRM sync')).getByRole('button', { name: /Revoke/ }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke key' }));
    });
    await settle();

    expect(reads).toBe(2);
    expect(screen.queryByText(/Loading API keys/)).toBeNull();
    expect(row('Zapier')).toBeTruthy();

    await act(async () => {
      finishRead({ keys });
    });
    await settle();
    expect(within(row('CRM sync')).getByText('Revoked')).toBeTruthy();
  });

  it('keeps the confirmation open and says why when the delete fails, removing nothing', async () => {
    const one = backend();
    handler = async (path, method, body) => {
      if (method === 'DELETE') throw new ApiError('INTERNAL_ERROR', 'boom', 500);
      return one(path, method, body);
    };
    render(<ApiKeysPage />);
    await settle();
    fireEvent.click(within(row('CRM sync')).getByRole('button', { name: /Revoke/ }));

    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke key' }));
    });
    await settle();

    expect(apiCalls).toContainEqual({ path: `${BASE}/key-1`, method: 'DELETE', body: undefined });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Could not revoke that key.')).toBeTruthy();
    expect(within(dialog).queryByText(/boom/)).toBeNull();
    // Still revocable: the key was not taken off the list on a failure.
    const kept = row('CRM sync');
    expect(within(kept).getByRole('button', { name: /Revoke/ })).toBeTruthy();
    expect(within(kept).queryByText('Revoked')).toBeNull();
  });
});

describe('switching workspace with a dialog open', () => {
  const OTHER = '/api/workspaces/ws-2/api-keys';

  /** ws-1 behaves as usual; ws-2 has no keys and accepts nothing else. */
  function twoWorkspaces(post?: () => Promise<unknown>) {
    const one = backend();
    handler = async (path, method, body) => {
      if (path === OTHER && method === 'GET') return { keys: [] };
      if (path.startsWith(OTHER)) throw new Error(`unexpected ${method} ${path}`);
      if (post && method === 'POST') return post();
      return one(path, method, body);
    };
  }

  function switchTo(rerender: (ui: React.ReactElement) => void) {
    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two', role: 'ADMIN' };
    rerender(<ApiKeysPage />);
  }

  it('closes an unsubmitted create dialog and sends nothing to the new workspace', async () => {
    twoWorkspaces();
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Name'), {
      target: { value: 'Website form' },
    });

    switchTo(rerender);
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiCalls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('keeps a freshly created key on screen so it can still be copied', async () => {
    twoWorkspaces();
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    await openCreate();

    switchTo(rerender);
    await settle();

    expect(within(screen.getByRole('dialog')).getByText(SECRET)).toBeTruthy();
    // Minted in the workspace the dialog was opened in, so not listed under this one.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    await settle();
    expect(screen.queryByText('Website form')).toBeNull();
  });

  it('lands a create already in flight in the workspace it was started in', async () => {
    let finish!: (v: unknown) => void;
    twoWorkspaces(() => new Promise((r) => (finish = r)));
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    await openCreate();

    switchTo(rerender);
    await act(async () => {
      finish({ ...summary({ id: 'key-new', name: 'Website form', lastFour: 'wxyz' }), key: SECRET });
    });
    await settle();

    expect(apiCalls.filter((c) => c.method === 'POST')).toEqual([
      { path: BASE, method: 'POST', body: { name: 'Website form' } },
    ]);
    expect(within(screen.getByRole('dialog')).getByText(SECRET)).toBeTruthy();
  });

  it('closes the revoke confirmation without revoking anything', async () => {
    twoWorkspaces();
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    fireEvent.click(within(row('CRM sync')).getByRole('button', { name: /Revoke/ }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    switchTo(rerender);
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiCalls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('discards a slow read for the workspace the reader has left', async () => {
    let finish!: (v: unknown) => void;
    handler = async (path, method) => {
      if (path === BASE && method === 'GET') return new Promise((r) => (finish = r));
      if (path === OTHER && method === 'GET') {
        return { keys: [summary({ id: 'key-9', name: 'Other CRM', lastFour: 'zz99' })] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    expect(screen.getByText(/Loading API keys/)).toBeTruthy();

    switchTo(rerender);
    await settle();
    expect(row('Other CRM')).toBeTruthy();

    // ws-1 answers late, with ws-1's keys.
    await act(async () => {
      finish({ keys });
    });
    await settle();

    expect(screen.queryByText('CRM sync')).toBeNull();
    expect(screen.queryByText('Zapier')).toBeNull();
    expect(row('Other CRM')).toBeTruthy();
  });

  // Try again is not the mount effect, so nothing but `shownRef` stands
  // between a late retry and the list on screen.
  it('discards a slow Try again for the workspace the reader has left', async () => {
    let finish!: (v: unknown) => void;
    let reads = 0;
    handler = async (path, method) => {
      if (path === BASE && method === 'GET') {
        reads += 1;
        if (reads === 1) throw new ApiError('INTERNAL_ERROR', 'boom', 500);
        return new Promise((r) => (finish = r));
      }
      if (path === OTHER && method === 'GET') {
        return { keys: [summary({ id: 'key-9', name: 'Other CRM', lastFour: 'zz99' })] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    switchTo(rerender);
    await settle();
    expect(row('Other CRM')).toBeTruthy();

    await act(async () => {
      finish({ keys });
    });
    await settle();

    expect(screen.queryByText('CRM sync')).toBeNull();
    expect(row('Other CRM')).toBeTruthy();
  });

  // The revoke's re-read is guarded on the workspace the revoke was started
  // in. Landing after a switch it must touch nothing: a loading flag set
  // before the guard is consulted would never be cleared, and the new
  // workspace's list would sit behind "Loading" for good.
  it('leaves the new workspace’s list alone when a revoke lands after a switch', async () => {
    let finishDelete!: (v: unknown) => void;
    handler = async (path, method) => {
      if (path === BASE && method === 'GET') return { keys };
      if (path.startsWith(BASE) && method === 'DELETE') {
        return new Promise((r) => (finishDelete = r));
      }
      if (path === OTHER && method === 'GET') {
        return { keys: [summary({ id: 'key-9', name: 'Other CRM', lastFour: 'zz99' })] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    fireEvent.click(within(row('CRM sync')).getByRole('button', { name: /Revoke/ }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke key' }));
    });

    switchTo(rerender);
    await settle();
    expect(row('Other CRM')).toBeTruthy();

    // ws-1 confirms the revoke late.
    await act(async () => {
      finishDelete({ revoked: true });
    });
    await settle();

    expect(screen.queryByText(/Loading API keys/)).toBeNull();
    expect(row('Other CRM')).toBeTruthy();
    expect(screen.queryByText('CRM sync')).toBeNull();
    // Nothing more was read for the workspace the reader has left.
    expect(apiCalls.filter((c) => c.method === 'GET' && c.path === BASE)).toHaveLength(1);
  });
});

describe('a MEMBER', () => {
  it('is told who can manage keys and nothing is read', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    render(<ApiKeysPage />);
    await settle();

    expect(screen.getByText('Only workspace admins can manage API keys.')).toBeTruthy();
    expect(apiCalls).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Create key' })).toBeNull();
  });
});

describe('the push leads help', () => {
  it('shows a curl call against the public leads route', async () => {
    render(<ApiKeysPage />);
    await settle();

    const help = screen.getByRole('region', { name: 'Push leads' });
    const text = help.textContent ?? '';
    expect(text).toContain('curl');
    // The backend's public address, never the dashboard's own API base: in
    // production that is a proxy path, and the pasted command went nowhere.
    expect(text).toContain('https://api.pineyard.test/api/v1/campaigns/<CAMPAIGN_ID>/leads');
    expect(text).not.toContain(`${API_BASE}/api/v1`);
    expect(text).toContain('Authorization: Bearer');
    expect(text).toContain('"leads"');
    expect(text).toContain('GET /api/v1/campaigns');
    expect(text).toMatch(/added/);
    expect(text).toMatch(/duplicates/);
    expect(text).toMatch(/invalid/);
    expect(text).toMatch(/dialing again/i);
    // Only a finished campaign re-opens; a stopped or inbound one is a 409.
    expect(text).toMatch(/stopped/i);
    expect(text).toMatch(/only answers calls/i);
    expect(text).toContain('409');
    // The optional per-lead fields, so a sender does not learn them from a refusal.
    expect(text).toMatch(/email/);
    expect(text).toMatch(/tags/);
  });

  it('copies the command as shown', async () => {
    render(<ApiKeysPage />);
    await settle();

    const help = screen.getByRole('region', { name: 'Push leads' });
    await act(async () => {
      fireEvent.click(within(help).getByRole('button', { name: 'Copy command' }));
    });
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('curl -X POST https://api.pineyard.test/api/v1/campaigns/<CAMPAIGN_ID>/leads'),
    );
  });

  // A switch does not navigate, so until the new workspace's list is back the
  // address on screen would be the old deployment's — the same window the
  // keys are guarded against.
  it('forgets the address with the keys when the workspace changes', async () => {
    handler = async (path, method) => {
      if (path === BASE && method === 'GET') return { keys, publicApiUrl: 'https://api.pineyard.test' };
      if (path === '/api/workspaces/ws-2/api-keys' && method === 'GET') return new Promise(() => {});
      throw new Error(`unexpected ${method} ${path}`);
    };
    const { rerender } = render(<ApiKeysPage />);
    await settle();
    expect(screen.getByRole('region', { name: 'Push leads' }).textContent).toContain('https://api.pineyard.test');

    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two', role: 'ADMIN' };
    rerender(<ApiKeysPage />);
    await settle();

    const text = screen.getByRole('region', { name: 'Push leads' }).textContent ?? '';
    expect(text).not.toContain('https://api.pineyard.test');
    expect(text).toContain('<API_URL>/api/v1/campaigns/<CAMPAIGN_ID>/leads');
  });

  it('leaves the address as a placeholder, and says so, when none is configured', async () => {
    publicApiUrl = null;
    render(<ApiKeysPage />);
    await settle();

    const text = screen.getByRole('region', { name: 'Push leads' }).textContent ?? '';
    expect(text).toContain('<API_URL>/api/v1/campaigns/<CAMPAIGN_ID>/leads');
    expect(text).not.toContain(`${API_BASE}/api/v1`);
    expect(text).toMatch(/address is not configured/i);
  });
});

describe('the other door', () => {
  // A CRM's webhook can rarely set a header, so a key is the wrong tool for
  // it. The page says where the right one is.
  it('points a CRM webhook to a campaign’s secret URL', async () => {
    render(<ApiKeysPage />);
    await settle();

    const card = screen.getByRole('region', { name: 'Sending from a CRM’s webhook?' });
    expect(card.textContent).toMatch(/secret URL/);
    expect(card.textContent).toMatch(/no key or header/i);
    expect(within(card).getByRole('link', { name: 'Open campaigns' }).getAttribute('href')).toBe(
      '/campaigns',
    );
  });
});

describe('where a key may be used', () => {
  it('says a key acts for the whole workspace and belongs on a server only', async () => {
    render(<ApiKeysPage />);
    await settle();

    const text = document.body.textContent ?? '';
    expect(text).toMatch(/acts for the whole workspace/i);
    expect(text).toMatch(/only from a server/i);
    expect(text).toMatch(/never in a browser, a web page’s code, or a mobile app/i);
    expect(text).not.toMatch(/website form/i);
  });
});
