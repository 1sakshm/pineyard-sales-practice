import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import { absoluteTime } from '@/lib/format';
import type { AgentDirection, PersonaSnapshot } from '@/lib/types';

/**
 * Putting back a persona the backend saved before something overwrote it.
 *
 * Every move that overwrites a persona now saves it first; this is where the
 * saved copies are read and restored. The page it sits on bans native
 * dialogs — one freezes the browser tooling — so the list and the confirm are
 * both in-app.
 */

const apiMock = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

const { RestoreSetup, snapshotReason } = await import('@/components/agents/restore-setup');

const BASE = '/api/workspaces/ws-1/agents/agent-1';

const OLDER: PersonaSnapshot = {
  id: 'snap-old',
  side: 'OUTBOUND',
  reason: 'RESTORE',
  created_at: '2026-09-20T08:00:00.000Z',
  taken_by: 'ops@example.com',
  summary: {
    prompt_preview: 'Sell the upgrade.',
    intro_message: 'Hi there.',
    extraction_keys: ['interest'],
    transfer_enabled: false,
    actions: [],
  },
};

const NEWER: PersonaSnapshot = {
  id: 'snap-new',
  side: 'INBOUND',
  reason: 'DIRECTION_UNI_KEEP_OUTBOUND',
  created_at: '2026-09-21T10:30:00.000Z',
  taken_by: 'priya@example.com',
  summary: {
    prompt_preview: 'Answer the support line.',
    intro_message: 'Thanks for calling.',
    extraction_keys: ['ticket_id', 'issue_type'],
    transfer_enabled: true,
    actions: [
      { stage: 'pre_call', name: 'Look up ticket' },
      { stage: 'post_call', name: 'Log ticket' },
    ],
  },
};

/** Out of order on purpose: the list must read newest first either way. */
let snapshots: unknown = [OLDER, NEWER];

function respond(path: string, init?: { method?: string }) {
  if (path.endsWith('/persona-snapshots') && (!init?.method || init.method === 'GET')) {
    if (snapshots instanceof Error) throw snapshots;
    return snapshots;
  }
  if (path.endsWith('/restore') && init?.method === 'POST') {
    return {
      id: 'agent-1',
      restored: { id: 'snap-new', side: 'INBOUND' },
      notRestored: [],
      inboundActionsSynced: true,
    };
  }
  throw new Error(`unexpected ${init?.method ?? 'GET'} ${path}`);
}

const posts = () =>
  (apiMock.mock.calls as [string, { method?: string }?][]).filter(
    ([, init]) => init?.method === 'POST',
  );

function renderRestore({
  direction = 'BI' as AgentDirection,
  inboundEnabled = true,
  dirty = false,
  saving = false,
  onRestored = vi.fn().mockResolvedValue(undefined),
  epoch = 0,
} = {}) {
  const view = render(
    <RestoreSetup
      base={BASE}
      direction={direction}
      inboundEnabled={inboundEnabled}
      dirty={dirty}
      saving={saving}
      epoch={epoch}
      onRestored={onRestored}
    />,
  );
  return { ...view, onRestored };
}

/** The same props again at a new epoch, for the tests that re-render. */
const rerenderAt = (epoch: number, onRestored: () => Promise<void>) => (
  <RestoreSetup
    base={BASE}
    direction="BI"
    inboundEnabled
    dirty={false}
    saving={false}
    epoch={epoch}
    onRestored={onRestored}
  />
);

const openButton = () => screen.findByRole('button', { name: /restore a previous setup/i });

/** Opens the list, rendering the default first unless told it is rendered. */
async function openList({ rendered = false } = {}) {
  if (!rendered) renderRestore();
  const button = await openButton();
  await act(async () => {
    fireEvent.click(button);
  });
  return screen.getByRole('dialog');
}

const rows = () => screen.getAllByRole('listitem').filter((li) => li.hasAttribute('data-snapshot'));

beforeEach(() => {
  snapshots = [OLDER, NEWER];
  apiMock
    .mockReset()
    .mockImplementation(async (path: string, init?: { method?: string }) => respond(path, init));
});

afterEach(() => vi.restoreAllMocks());

describe('the entry point', () => {
  it('reads the saved setups from the snapshots route', async () => {
    renderRestore();

    await openButton();
    expect(apiMock).toHaveBeenCalledWith(`${BASE}/persona-snapshots`);
  });

  it.each([
    ['a JSON 404', new ApiError('NOT_FOUND', 'Not found.', 404)],
    ['an HTML 404', new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404)],
  ])('is hidden when the route is %s: that backend saves nothing', async (_, notFound) => {
    snapshots = notFound;
    renderRestore();

    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /restore a previous setup/i })).toBeNull();
  });

  it('is hidden when nothing has been saved', async () => {
    snapshots = [];
    renderRestore();

    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /restore a previous setup/i })).toBeNull();
  });

  /** A read overtaken by a newer one must not land: the newer one is what the
   *  agent holds now. */
  it('ignores a list that answers after a newer read began', async () => {
    let answerLate: (rows: unknown) => void = () => {};
    apiMock
      .mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)))
      .mockImplementationOnce(async () => []);
    const { rerender, onRestored } = renderRestore();
    rerender(rerenderAt(1, onRestored));
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));

    await act(async () => {
      answerLate([NEWER]);
    });

    expect(screen.queryByRole('button', { name: /restore a previous setup/i })).toBeNull();
  });

  it('says so in the dialog when the list exists and could not be read', async () => {
    snapshots = new ApiError('INTERNAL_ERROR', 'boom', 500);
    const dialog = await openList();

    expect(dialog.textContent).toMatch(/could not read the saved setups/i);
  });

  it('reads the list again when the page says the agent moved', async () => {
    snapshots = [];
    const { rerender, onRestored } = renderRestore();
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));

    snapshots = [NEWER];
    rerender(rerenderAt(1, onRestored));

    expect(await openButton()).toBeTruthy();
    expect(apiMock).toHaveBeenCalledTimes(2);
  });
});

describe('the list', () => {
  it('shows the saved setups newest first, each with why it was saved', async () => {
    await openList();

    const [first, second] = rows();
    expect(first.textContent).toMatch(/inbound/i);
    expect(first.textContent).toContain('Before switching to one direction');
    expect(second.textContent).toMatch(/outbound/i);
    expect(second.textContent).toContain('Before a restore');
  });

  it('says when, who, and what each one held', async () => {
    await openList();

    const row = rows()[0];
    expect(row.textContent).toContain(absoluteTime(NEWER.created_at));
    expect(row.textContent).toContain('priya@example.com');
    expect(row.textContent).toContain('Answer the support line.');
    expect(row.textContent).toContain('ticket_id');
    expect(row.textContent).toContain('issue_type');
    expect(row.textContent).toContain('Look up ticket');
    expect(row.textContent).toContain('Log ticket');
  });

  it('never opens a native dialog', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const alertSpy = vi.spyOn(window, 'alert');
    await openList();
    await act(async () => {
      fireEvent.click(within(rows()[0]).getByRole('button', { name: /^restore$/i }));
    });

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe('snapshotReason', () => {
  it.each([
    ['DIRECTION_UNI_KEEP_OUTBOUND', 'Before switching to one direction'],
    ['DIRECTION_UNI_KEEP_INBOUND', 'Before switching to one direction'],
    ['DIRECTION_BI_REVIVE', 'Before switching to both directions'],
    ['INBOUND_START_REVIVE', 'Before an inbound campaign start'],
    ['RESTORE', 'Before a restore'],
  ])('reads %s as "%s"', (reason, sentence) => {
    expect(snapshotReason(reason)).toBe(sentence);
  });

  it('shows a reason it does not know in words rather than as a code', () => {
    expect(snapshotReason('MANUAL_SAVE')).toBe('Manual save');
  });
});

describe('restoring one', () => {
  async function restoreRow(index: number) {
    await openList();
    await act(async () => {
      fireEvent.click(within(rows()[index]).getByRole('button', { name: /^restore$/i }));
    });
  }

  const confirmRestore = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /restore this setup/i }));
    });

  it('asks first, saying what it replaces and that the current one is saved', async () => {
    await restoreRow(0);

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toMatch(/replace the current inbound setup/i);
    expect(dialog.textContent).toMatch(/current one is saved first/i);
    expect(posts()).toHaveLength(0);
  });

  it('goes back to the list without restoring', async () => {
    await restoreRow(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /back/i }));
    });

    expect(rows()).toHaveLength(2);
    expect(posts()).toHaveLength(0);
  });

  it('posts the restore once confirmed, reloads the agent and says it worked', async () => {
    const { onRestored } = renderRestore();
    const button = await openButton();
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      fireEvent.click(within(rows()[0]).getByRole('button', { name: /^restore$/i }));
    });
    await confirmRestore();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual([`${BASE}/persona-snapshots/snap-new/restore`, { method: 'POST' }]);
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(onRestored.mock.calls[0][0]).toMatchObject({
      restored: { id: 'snap-new', side: 'INBOUND' },
    });
    expect(await screen.findByText(/restored the inbound setup saved/i)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** The line a restore that fully came back ends on — and the one a partial
   *  restore must never show. */
  const plainLine = (side: string, at: string) =>
    `Restored the ${side} setup saved ${absoluteTime(at)}.`;

  function answerRestore(body: unknown) {
    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/restore')) return body;
      return respond(path, init);
    });
  }

  it('says so when the inbound actions did not follow the restore', async () => {
    answerRestore({
      id: 'agent-1',
      restored: { id: 'snap-new', side: 'INBOUND' },
      notRestored: [],
      inboundActionsSynced: false,
      inboundActionsError: 'Refused.',
    });
    await restoreRow(0);
    await confirmRestore();

    const notice = await screen.findByText(/inbound copy of its actions was not updated: Refused\./);
    expect(notice.textContent).not.toMatch(/next successful change tries again/i);
    expect(screen.queryByText(plainLine('inbound', NEWER.created_at))).toBeNull();
  });

  /**
   * A restore that did not fully come back is not "Restored". The plain line
   * would send the reader off believing the saved setup is live, which is the
   * belief the whole restore list exists to make true.
   */
  it('does not say restored when the actions did not come back', async () => {
    answerRestore({
      id: 'agent-1',
      restored: { id: 'snap-old', side: 'OUTBOUND' },
      notRestored: [],
      actionsRestored: false,
    });
    await restoreRow(1);
    await confirmRestore();

    const notice = await screen.findByText(/only partly restored/i);
    expect(notice.textContent).toMatch(/its actions were not restored/i);
    expect(screen.queryByText(plainLine('outbound', OLDER.created_at))).toBeNull();
  });

  it('names the fields the platform refused instead of saying restored', async () => {
    answerRestore({
      id: 'agent-1',
      restored: { id: 'snap-old', side: 'OUTBOUND' },
      notRestored: ['System prompt', 'Greeting'],
      actionsRestored: true,
    });
    await restoreRow(1);
    await confirmRestore();

    const notice = await screen.findByText(/only partly restored/i);
    expect(notice.textContent).toMatch(/Not restored: System prompt, Greeting/);
    expect(screen.queryByText(plainLine('outbound', OLDER.created_at))).toBeNull();
  });

  it('says so when the inbound copy of the configuration did not follow', async () => {
    answerRestore({
      id: 'agent-1',
      restored: { id: 'snap-old', side: 'OUTBOUND' },
      notRestored: [],
      actionsRestored: true,
      inboundConfigSynced: false,
      inboundConfigError: 'The voice platform timed out',
      inboundActionsSynced: true,
    });
    await restoreRow(1);
    await confirmRestore();

    const notice = await screen.findByText(/only partly restored/i);
    expect(notice.textContent).toMatch(
      /inbound copy of its configuration was not updated: The voice platform timed out\./,
    );
    expect(notice.textContent).not.toMatch(/actions/i);
    expect(screen.queryByText(plainLine('outbound', OLDER.created_at))).toBeNull();
  });

  it('says restored when every flag says it all came back', async () => {
    answerRestore({
      id: 'agent-1',
      restored: { id: 'snap-old', side: 'OUTBOUND' },
      notRestored: [],
      actionsRestored: true,
      inboundConfigSynced: true,
      inboundActionsSynced: true,
    });
    await restoreRow(1);
    await confirmRestore();

    expect(await screen.findByText(plainLine('outbound', OLDER.created_at))).toBeTruthy();
    expect(screen.queryByText(/only partly restored/i)).toBeNull();
  });

  /**
   * Each of these is the backend's own sentence, and the reader needs it:
   * whether anything changed, and which setup to restore if it did. So each
   * is shown as sent, and every one of them re-reads the page — a failed
   * restore still wrote a snapshot, a partial one changed the agent.
   */
  it.each([
    ['RESTORE_UNAVAILABLE', 501, 'Restoring an inbound setup is not available yet.'],
    ['RESTORE_FAILED', 502, 'Nothing was restored. The current setup was saved first.'],
    ['RESTORE_PARTIAL', 502, 'The actions were restored, but the configuration was not.'],
    ['SNAPSHOT_FAILED', 502, 'Nothing was changed: the current setup could not be saved first.'],
  ])('shows %s as sent and re-reads the agent', async (code, status, message) => {
    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/restore')) throw new ApiError(code, message, status);
      return respond(path, init);
    });
    const { onRestored } = renderRestore();
    await openList({ rendered: true });
    await act(async () => {
      fireEvent.click(within(rows()[0]).getByRole('button', { name: /^restore$/i }));
    });
    await confirmRestore();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(onRestored).toHaveBeenCalledWith(null);
  });

  it('shows RESTORE_NEEDS_BI in the dialog and restores nothing', async () => {
    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/restore')) {
        throw new ApiError(
          'RESTORE_NEEDS_BI',
          'Make this agent bi-directional first, then restore its inbound setup.',
          409,
        );
      }
      return respond(path, init);
    });
    const { onRestored } = renderRestore();
    const button = await openButton();
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      fireEvent.click(within(rows()[0]).getByRole('button', { name: /^restore$/i }));
    });
    await confirmRestore();

    expect(
      await screen.findByText(
        'Make this agent bi-directional first, then restore its inbound setup.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with a sentence of its own on any other failure', async () => {
    apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.endsWith('/restore')) throw new ApiError('INTERNAL_ERROR', 'stack trace', 500);
      return respond(path, init);
    });
    await restoreRow(0);
    await confirmRestore();

    expect(await screen.findByText(/could not restore this setup/i)).toBeTruthy();
    expect(screen.queryByText(/stack trace/)).toBeNull();
  });
});

describe('an inbound setup on an agent with one persona', () => {
  /** There is no inbound face to put it on until the agent is bi-directional
   *  again, so the button says so instead of posting a refusal. */
  it('cannot be restored, and says why', async () => {
    renderRestore({ direction: 'UNI' });
    await openList({ rendered: true });

    const inbound = rows()[0];
    const button = within(inbound).getByRole('button', {
      name: /^restore$/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(inbound.textContent).toMatch(
      /make this agent bi-directional to restore an inbound setup/i,
    );

    const outbound = within(rows()[1]).getByRole('button', {
      name: /^restore$/i,
    }) as HTMLButtonElement;
    expect(outbound.disabled).toBe(false);
  });

  it('can be restored once the agent is bi-directional', async () => {
    renderRestore({ direction: 'BI' });
    await openList({ rendered: true });

    const button = within(rows()[0]).getByRole('button', {
      name: /^restore$/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });
});

describe('while the page has unsaved work', () => {
  /**
   * A restore re-reads and re-baselines both forms, so an unsaved edit would
   * be dropped with nothing said — the reason the direction control waits too.
   */
  it('cannot be restored while there are unsaved edits, and says why', async () => {
    renderRestore({ dirty: true });
    const dialog = await openList({ rendered: true });

    for (const row of rows()) {
      const button = within(row).getByRole('button', { name: /^restore$/i }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    }
    expect(dialog.textContent).toMatch(/save or discard your changes first/i);
  });

  it('cannot be restored while a save is in flight', async () => {
    renderRestore({ saving: true });
    const dialog = await openList({ rendered: true });

    for (const row of rows()) {
      const button = within(row).getByRole('button', { name: /^restore$/i }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    }
    expect(dialog.textContent).toMatch(/wait for the save to finish/i);
  });
});

describe('an inbound setup on an agent whose inbound setup is off', () => {
  /** Staff can turn the face off upstream while the column still says BI. The
   *  backend refuses to restore onto a face that is not there. */
  it('cannot be restored, and says why, while the outbound one still can', async () => {
    renderRestore({ direction: 'BI', inboundEnabled: false });
    await openList({ rendered: true });

    const inbound = rows()[0];
    const button = within(inbound).getByRole('button', {
      name: /^restore$/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(inbound.textContent).toMatch(/no inbound configuration to restore onto/i);

    const outbound = within(rows()[1]).getByRole('button', {
      name: /^restore$/i,
    }) as HTMLButtonElement;
    expect(outbound.disabled).toBe(false);
  });
});
