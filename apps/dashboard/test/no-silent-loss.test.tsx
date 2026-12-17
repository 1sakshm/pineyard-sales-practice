import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';

/**
 * The rules whose failure is silent.
 *
 * Every case here was a real defect that shipped in the reviewed branch, and
 * every one of them looked correct on screen: a retry that answered "nothing
 * here", a save that ate the sentence typed while it was in flight, a link
 * that discarded a prompt without asking, a failed read that armed a
 * destructive write. None would have been caught by a test asserting the happy
 * path, so each is pinned to the moment it goes wrong rather than to the
 * component that happens to contain it.
 */

// `next/link` rather than a bare `<a>`: the guard has to work against what the
// app actually renders, and Link is what every navigation on this surface uses.
import Link from 'next/link';

const apiResponses: Array<unknown | Error> = [];
let apiCalls: Array<{ path: string; init?: { method?: string; body?: unknown } }> = [];

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

const stableApi = async (path: string, init?: { method?: string; body?: unknown }) => {
  apiCalls.push({ path, init });
  const next = apiResponses.shift();
  if (next instanceof Error) throw next;
  return next ?? [];
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi, useUpload: () => stableApi };
});

const { useLiveList } = await import('@/components/agents/use-live-list');
const { useDirtyForm } = await import('@/components/agents/use-dirty-form');
const { useUnsavedGuard } = await import('@/lib/unsaved');
const { missingRequired, toUpdate } = await import('@/components/agents/agent-form');
const { ToolsTab } = await import('@/components/agents/tab-tools');
const { DictionaryTab } = await import('@/components/agents/tab-dictionary');

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  apiResponses.length = 0;
  apiCalls = [];
  vi.restoreAllMocks();
});

afterEach(() => cleanup());

describe('retrying a failed list', () => {
  it('reads as loading, never as empty', async () => {
    apiResponses.push(new Error('network'));
    const { result } = renderHook(() => useLiveList<{ id: string }>('/p', 'Could not load.'));
    await settle();

    expect(result.current.error).toBeTruthy();
    expect(result.current.rows).toBeNull();

    // Held in flight. This is the whole bug: `rows` is still null from the
    // failure, and clearing `error` without raising `loading` left every
    // consumer falling through to its empty state — telling the reader their
    // agent has nothing at the exact moment the platform is known to be down.
    let release: (value: unknown) => void = () => {};
    apiResponses.push(new Promise((resolve) => { release = resolve; }) as unknown as never);

    act(() => { void result.current.reload(); });

    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();

    await act(async () => { release([]); await Promise.resolve(); });
  });

  it('lets the newest response win when two are in flight for the same path', async () => {
    apiResponses.push([{ id: 'initial' }]);
    const { result } = renderHook(() => useLiveList<{ id: string }>('/p', 'Could not load.'));
    await settle();

    // A slow first reload and a fast second — what toggling two switches in a
    // row produces. The path guard alone cannot order these, so the stale
    // answer used to overwrite the fresh one and the row the reader just
    // changed painted as unchanged.
    let releaseSlow: (value: unknown) => void = () => {};
    apiResponses.push(new Promise((resolve) => { releaseSlow = resolve; }) as unknown as never);
    apiResponses.push([{ id: 'fresh' }]);

    let slow: Promise<void>;
    act(() => { slow = result.current.reload(); });
    await act(async () => { await result.current.reload(); });

    expect(result.current.rows).toEqual([{ id: 'fresh' }]);

    await act(async () => { releaseSlow([{ id: 'stale' }]); await slow; });
    expect(result.current.rows).toEqual([{ id: 'fresh' }]);
  });
});

describe('a save that lands while the reader is still typing', () => {
  it('keeps what they typed and re-baselines the rest', () => {
    const { result } = renderHook(() => useDirtyForm({ prompt: 'old', name: 'old name' }));

    act(() => result.current.set('prompt', 'edited prompt'));
    const issuedAt = result.current.version();

    // Typed after the request went out.
    act(() => result.current.set('prompt', 'edited prompt, still going'));

    act(() => result.current.settle({ prompt: 'edited prompt', name: 'server name' }, issuedAt));

    // The sentence in flight survives...
    expect(result.current.values.prompt).toBe('edited prompt, still going');
    // ...the untouched field takes the server's value...
    expect(result.current.values.name).toBe('server name');
    // ...and the form correctly still has something to save.
    expect(result.current.dirty).toBe(true);
    expect(result.current.patch()).toEqual({ prompt: 'edited prompt, still going' });
  });

  it('settles clean when nothing was typed during the save', () => {
    const { result } = renderHook(() => useDirtyForm({ prompt: 'old' }));

    act(() => result.current.set('prompt', 'new'));
    const issuedAt = result.current.version();
    act(() => result.current.settle({ prompt: 'new' }, issuedAt));

    expect(result.current.dirty).toBe(false);
    expect(result.current.patch()).toEqual({});
  });
});

describe('leaving a page with unsaved work', () => {
  function Host({ dirty, discardsOnTabChange }: { dirty: boolean; discardsOnTabChange?: boolean }) {
    useUnsavedGuard(dirty, { discardsOnTabChange });
    return (
      <>
        <Link href="/agents">Agents</Link>
        <Link href="/agents/a1?tab=settings">Settings</Link>
      </>
    );
  }

  it('asks before following a link that would discard it', () => {
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Host dirty />);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByRole('link', { name: 'Agents' }).dispatchEvent(event);

    expect(confirmed).toHaveBeenCalled();
    // Refused, so the navigation does not happen — this is the "← Agents" link
    // sitting directly above the form, which used to discard silently.
    expect(event.defaultPrevented).toBe(true);
  });

  it('stays silent on a link that loses nothing', () => {
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);
    window.history.replaceState({}, '', '/agents/a1?tab=instructions');
    render(<Host dirty />);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByRole('link', { name: 'Settings' }).dispatchEvent(event);

    // Same path, different tab: the page stays mounted and the form survives.
    // Asking here is what teaches people to click through the prompt that
    // matters.
    expect(confirmed).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  /**
   * The exception, and it is a fact about the PAGE rather than about the link.
   *
   * The rule above holds while the tabs keep the form mounted, which is what
   * the agent page does. The campaign detail page renders its tabs as a
   * ternary, so switching tabs UNMOUNTS the settings form and everything typed
   * into it — the one case where staying silent is the silent loss. A page
   * that discards on a tab change says so, and then the same query-change link
   * is guarded like any other exit.
   */
  it('asks on a tab change when that page discards on one', () => {
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);
    window.history.replaceState({}, '', '/agents/a1?tab=instructions');
    render(<Host dirty discardsOnTabChange />);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByRole('link', { name: 'Settings' }).dispatchEvent(event);

    expect(confirmed).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  /** Declaring it changes nothing about a clean form. */
  it('asks nothing on a tab change when the form is clean, however the page renders its tabs', () => {
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);
    window.history.replaceState({}, '', '/agents/a1?tab=instructions');
    render(<Host dirty={false} discardsOnTabChange />);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByRole('link', { name: 'Settings' }).dispatchEvent(event);

    expect(confirmed).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('asks nothing at all once the form is clean', () => {
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);
    window.history.replaceState({}, '', '/agents/a1');
    render(<Host dirty={false} />);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByRole('link', { name: 'Agents' }).dispatchEvent(event);

    expect(confirmed).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('a value the platform never sent', () => {
  it('is not rendered as a switch that is off', async () => {
    apiResponses.push([
      { toolSlug: 'gmail', toolName: 'Gmail', providerEmail: null, connectionStatus: null, enabled: null },
    ]);
    apiResponses.push([]);

    render(<ToolsTab workspaceId="w1" agentId="a1" />);
    await settle();

    // An off switch is an assertion the platform did not make, and flipping it
    // to "correct" what they were shown is a real write.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getAllByText('Not set').length).toBeGreaterThan(0);
  });
});

describe('a failed read', () => {
  it('does not arm a control that would replace what it could not read', async () => {
    // The attached list fails; the library behind the picker is fine.
    apiResponses.push(new Error('network'));

    render(<DictionaryTab workspaceId="w1" agentId="a1" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /change attached/i })).toBeTruthy());

    // Seeding the picker from an unread attached set shows every box unticked,
    // and the upstream call is a set-replace — so saving from that screen
    // detaches every dictionary the agent had.
    expect(screen.getByRole('button', { name: /change attached/i })).toHaveProperty('disabled', true);
  });
});

describe('a field the platform will not accept empty', () => {
  it('is refused here rather than by upstream', () => {
    expect(missingRequired({ agent_name: '  ', prompt: 'x' } as never)).toBeTruthy();
    expect(missingRequired({ agent_name: 'x', prompt: '' } as never)).toBeTruthy();
    expect(missingRequired({ agent_name: 'x', prompt: 'y' } as never)).toBeNull();
  });

  it('never sends a null for a field that has no null form', () => {
    // `null` means "the platform never told us", not "clear it".
    expect(toUpdate({ agent_type: null, voice_id: null, enable_recording: null })).toEqual({});
    expect(toUpdate({ agent_type: 'inbound' })).toEqual({ agent_type: 'inbound' });
  });
});
