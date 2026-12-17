import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LeadReplayResult } from '@/lib/types';
import { ApiError } from '@/lib/api';

/**
 * Lead intake → Recent deliveries → Replay rejected leads.
 *
 * The claims: the dialog says how many it would replay before the click, per
 * window, and refuses to replay nothing; the click posts the window it shows;
 * what came of it is said in words — including the leads refused again — and
 * the delivery log is told to re-read.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const apiCalls: Array<{ path: string; method: string; body?: unknown }> = [];
let handler: (path: string, method: string, body?: unknown) => Promise<unknown>;

const stableApi = async (path: string, init?: { method?: string; body?: unknown }) => {
  const method = init?.method ?? 'GET';
  apiCalls.push({ path, method, body: init?.body });
  return handler(path, method, init?.body);
};

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { ReplayRejected, replayResultSentence } = await import('@/components/campaigns/lead-intake/replay-rejected');

const PATH = '/api/workspaces/ws-1/campaigns/c-1/lead-replay';

beforeEach(() => {
  apiCalls.length = 0;
});
afterEach(cleanup);

function mount(onReplayed = vi.fn()) {
  render(<ReplayRejected workspaceId="ws-1" campaignId="c-1" onReplayed={onReplayed} />);
  return onReplayed;
}

describe('the replay dialog', () => {
  it('counts per window before anything is replayed', async () => {
    handler = async (path) => ({
      days: 1,
      since: '',
      rejected: path.endsWith('days=7') ? 30 : 4,
    });
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();
    expect(screen.getByText('4 rejected requests to replay.')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Last 7 days'));
    await settle();
    expect(screen.getByText('30 rejected requests to replay.')).toBeTruthy();
    expect(apiCalls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${PATH}?days=1`, `GET ${PATH}?days=7`]);
  });

  it("says a large window goes a batch at a time, by the server's own batch", async () => {
    handler = async () => ({ days: 1, since: '', rejected: 450, batch: 200 });
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();

    expect(screen.getByText('450 rejected requests to replay, 200 at a time.')).toBeTruthy();
  });

  it('will not replay an empty window', async () => {
    handler = async () => ({ days: 1, since: '', rejected: 0 });
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();

    expect(screen.getByText('No rejected leads in this window.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Replay' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('posts the window on screen, says what happened, and re-reads the log', async () => {
    const result: LeadReplayResult = {
      replayed: 3,
      added: 2,
      duplicates: 0,
      stillRejected: 1,
      remaining: 0,
    };
    handler = async (_path, method) => (method === 'POST' ? result : { days: 7, since: '', rejected: 3 });
    const onReplayed = mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    fireEvent.click(screen.getByLabelText('Last 7 days'));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();

    expect(apiCalls.at(-1)).toEqual({
      path: PATH,
      method: 'POST',
      body: { days: 7 },
    });
    expect(screen.getByRole('status').textContent).toBe(replayResultSentence(result));
    expect(screen.getByRole('status').textContent).toContain('1 was refused again');
    expect(onReplayed).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open with the reason when the replay fails', async () => {
    handler = async (_path, method) => {
      if (method === 'POST') throw new Error('boom');
      return { days: 1, since: '', rejected: 2 };
    };
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replay' })).toBeTruthy();
    expect(screen.getByText('The replay did not finish.')).toBeTruthy();
  });

  it('re-reads the log and the count after a replay that did not answer', async () => {
    let gets = 0;
    handler = async (_path, method) => {
      if (method === 'POST') throw new ApiError('TIMEOUT', 'timed out', 0);
      gets += 1;
      return { days: 1, since: '', rejected: gets === 1 ? 5 : 2 };
    };
    const onReplayed = mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();
    expect(screen.getByText('5 rejected requests to replay.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();

    // The server may have run it: the numbers on screen are the fresh ones.
    expect(onReplayed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2 rejected requests to replay.')).toBeTruthy();
  });

  it.each([
    [
      'LEAD_REPLAY_IN_PROGRESS',
      'A replay of this campaign is already running. Wait for it to finish, then replay again.',
    ],
    ['CAMPAIGN_CONTACTS_LOCKED', 'This campaign was stopped, so it takes no more leads.'],
  ])('says %s in its own words', async (code, sentence) => {
    handler = async (_path, method) => {
      if (method === 'POST') throw new ApiError(code, 'server words', 409);
      return { days: 1, since: '', rejected: 2 };
    };
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it('says an older server cannot replay, and will not try', async () => {
    handler = async () => {
      throw new ApiError('INTERNAL_ERROR', 'Not Found', 404);
    };
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();

    expect(screen.getByText('Replaying leads needs a newer server.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Replay' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("paints only the newest window's count when answers arrive out of order", async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    handler = (path) =>
      path.endsWith('days=1')
        ? new Promise((r) => {
            releaseFirst = r;
          })
        : Promise.resolve({ days: 7, since: '', rejected: 30 });
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    fireEvent.click(screen.getByLabelText('Last 7 days'));
    await settle();
    releaseFirst({ days: 1, since: '', rejected: 4 });
    await settle();

    expect(screen.getByText('30 rejected requests to replay.')).toBeTruthy();
    expect(screen.queryByText('4 rejected requests to replay.')).toBeNull();
  });

  it('keeps the window across a close, so "replay again" takes the same requests', async () => {
    const result: LeadReplayResult = {
      replayed: 200,
      added: 200,
      duplicates: 0,
      stillRejected: 0,
      remaining: 50,
    };
    handler = async (path, method) =>
      method === 'POST' ? result : { days: 30, since: '', rejected: path.endsWith('days=30') ? 250 : 1 };
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    fireEvent.click(screen.getByLabelText('Last 30 days'));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();

    expect((screen.getByLabelText('Last 30 days') as HTMLInputElement).checked).toBe(true);
    expect(apiCalls.at(-1)).toEqual({
      path: `${PATH}?days=30`,
      method: 'GET',
      body: undefined,
    });
  });

  it("clears a failed replay's reason when the window changes", async () => {
    handler = async (_path, method) => {
      if (method === 'POST') throw new Error('boom');
      return { days: 1, since: '', rejected: 2 };
    };
    mount();

    fireEvent.click(screen.getByRole('button', { name: /replay rejected leads/i }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await settle();
    expect(screen.getByText('The replay did not finish.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Last 7 days'));

    expect(screen.queryByText('The replay did not finish.')).toBeNull();
  });
});

describe('replayResultSentence', () => {
  it('says nothing was replayed rather than zeroes', () => {
    expect(
      replayResultSentence({
        replayed: 0,
        added: 0,
        duplicates: 0,
        stillRejected: 0,
        remaining: 0,
      }),
    ).toBe('There was nothing to replay.');
  });

  it('says when nothing ran but some are still waiting', () => {
    expect(
      replayResultSentence({
        replayed: 0,
        added: 0,
        duplicates: 0,
        stillRejected: 0,
        remaining: 3,
      }),
    ).toBe('Nothing was replayed; 3 are still waiting.');
  });

  it('says when more are waiting', () => {
    expect(
      replayResultSentence({
        replayed: 200,
        added: 200,
        duplicates: 0,
        stillRejected: 0,
        remaining: 5,
      }),
    ).toBe('Replayed 200 requests, 200 leads added. 5 more are waiting: replay again to take them.');
  });
});
