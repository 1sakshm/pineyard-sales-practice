import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { Connection } from '@/lib/types';
import type { ScopeGroup } from '@/lib/actions/scope';

/**
 * Adding an action: pick a source, then fill in its form.
 *
 * Two steps rather than one long form, because the fields are entirely
 * different per source and a single form showing all of them is a form where
 * most of what is on screen does not apply.
 *
 * The template field is replaced with a plain input here. It is the prompt
 * editor underneath, tested on its own; mounting a rich-text editor per field
 * makes these tests slow and tests nothing this file is about.
 */

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

vi.mock('@/components/agents/actions/template-field', () => ({
  TemplateField: ({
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
    <input
      id={id}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const routes = new Map<string, unknown | Error>();
const apiMock = vi.fn(async (path: string, init?: { method?: string; body?: unknown }) => {
  void init;

  // **Matched as a SUFFIX of the path, with the query stripped.**
  // `/lifecycle-hooks` is a prefix of both `/lifecycle-hooks/hook-1` and
  // `/lifecycle-hooks/hook-1/preview`, so any "contains" rule answers every
  // write and every preview with the LIST — and a test asserting a failure
  // then passes against a success, which is the worst shape a harness can
  // have. Neither does "longest wins" help: `/lifecycle-hooks` is longer than
  // `/preview`.
  const route = path.split('?')[0]!;
  const match = [...routes.entries()].find(([fragment]) => route.endsWith(fragment));

  const response = match?.[1];
  if (response instanceof Error) throw response;
  return response ?? [];
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

const { AddActionModal } = await import('@/components/agents/actions/add-action-modal');
const { useSheetColumns } = await import('@/components/agents/actions/use-sheet-columns');

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const sheetsConnection: Connection = {
  id: 'conn-sheets',
  toolSlug: 'google_sheets',
  toolName: 'Google Sheets',
  status: 'ACTIVE',
  providerEmail: 'ops@pineyard.example',
};

function open(
  over: {
    stage?: 'pre_call' | 'post_call';
    onSaved?: () => void;
    /** Tools already bound on the agent; unbound ones make the form ask for a
     *  connection first, which is its own describe block below. */
    boundSlugs?: string[];
    extractionKeys?: string[];
    scope?: ScopeGroup[] | null;
  } = {},
) {
  const onSaved = over.onSaved ?? vi.fn();
  render(
    <AddActionModal
      base="/api/workspaces/ws-1/agents/a-1"
      query=""
      stage={over.stage ?? 'pre_call'}
      scope={over.scope ?? null}
      boundSlugs={over.boundSlugs ?? []}
      extractionKeys={over.extractionKeys}
      onClose={vi.fn()}
      onSaved={onSaved}
    />,
  );
  return { onSaved };
}

/** The body of the one write this form makes, or `undefined` if it made none.
 *  A helper rather than the same tuple dance in six tests. */
function posted(): Record<string, unknown> | undefined {
  const call = apiMock.mock.calls.find(([, init]) => init?.method === 'POST' || init?.method === 'PATCH');
  return call?.[1]?.body as Record<string, unknown> | undefined;
}

/** Writes into a labelled control, whatever kind it is. */
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  routes.clear();
  apiMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('picking a source', () => {
  it('offers what this stage can actually run', async () => {
    open({ stage: 'pre_call' });
    await settle();

    expect(screen.getByRole('button', { name: /look up a row in google sheets/i })).toBeTruthy();
    // A post-call source offered here would be a form whose every submit is
    // refused, with nothing on screen saying why.
    expect(screen.queryByRole('button', { name: /append a custom row/i })).toBeNull();
  });

  it('says where to connect a Google account the workspace does not have', async () => {
    routes.set('/available-connections', []);
    open({ stage: 'pre_call' });
    await settle();

    const card = screen.getByRole('button', { name: /look up a row in google sheets/i });
    expect(card.textContent).toMatch(/settings.*integrations/i);
    // Choosable would mean a form that cannot save, and a refusal arriving
    // after the whole thing has been filled in.
    expect(card.getAttribute('aria-disabled')).toBe('true');
  });

  it('opens the form when the connection is there', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    expect(screen.getByLabelText(/^spreadsheet$/i)).toBeTruthy();
  });

  it('offers a function whether or not any Google account is connected', async () => {
    routes.set('/available-connections', []);
    open({ stage: 'pre_call' });
    await settle();

    const card = screen.getByRole('button', { name: /call a function/i });
    expect(card.getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe('the sheet lookup form', () => {
  async function openForm() {
    routes.set('/available-connections', [sheetsConnection]);
    // Already bound, so this block is about the body the form posts rather
    // than about choosing an account — which has its own block below.
    const handles = open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
    return handles;
  }

  it('posts the platform’s own shape', async () => {
    const { onSaved } = await openForm();

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const body = posted();
    expect(body).toBeTruthy();

    expect(body).toMatchObject({
      stage: 'pre_call',
      name: 'Leads sheet',
      source: { kind: 'tool', tool_slug: 'google_sheets', tool_fn: 'lookup_row' },
      expose_as: 'lead',
    });
    expect(body?.input).toMatchObject({
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Leads',
      match_column: 'Phone',
      match_value: '{{callee_phone}}',
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('matches on the phone number without asking how', async () => {
    await openForm();

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    // Not a setting: every lookup this form saves is a phone lookup, so there
    // is no control for it — only the key on the way out.
    expect(screen.queryByLabelText(/match mode|match by|match as/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.input).toMatchObject({ match_mode: 'phone' });
  });

  it('takes the id out of a pasted spreadsheet link', async () => {
    await openForm();

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'https://docs.google.com/spreadsheets/d/1AbC-dEf_123/edit#gid=0');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as Record<string, unknown>;

    expect(input.spreadsheet_id).toBe('1AbC-dEf_123');
  });

  it('will not submit without the name the row is exposed as', async () => {
    await openForm();

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    // The platform refuses a lookup with no expose-as. Said here, beside the
    // field, rather than discovered as a 422 after the round trip.
    expect(screen.getByRole('alert').textContent).toMatch(/expose/i);
    expect(posted()).toBeUndefined();
  });

  it('puts a refusal on the field it names', async () => {
    await openForm();
    routes.set('/lifecycle-hooks', new ApiError('VALIDATION_FAILED', 'Invalid', 422, {
      issues: [{ field: 'input.sheet_name', message: 'That sheet does not exist' }],
    }));

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leeds');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    // Attached to the control, not left in a banner: the platform names the
    // field, and throwing that away is what makes the reader hunt for it.
    const field = screen.getByLabelText(/^sheet$/i);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.body.textContent).toContain('That sheet does not exist');
  });

  it('stays open on a refusal, with what was typed still there', async () => {
    await openForm();
    routes.set('/lifecycle-hooks', new ApiError('UPSTREAM_ERROR', 'The platform is busy', 502));

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect((screen.getByLabelText(/^spreadsheet$/i) as HTMLInputElement).value).toBe('sheet-abc');
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('while the action saves', () => {
  /** The save writes to the voice platform and mirrors onto the inbound face
   *  when there is one — seconds, not a blink — so the wait is said. */
  it('says so beside the spinning button until the platform answers', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
    let answer!: (value: unknown) => void;
    routes.set(
      '/lifecycle-hooks',
      new Promise((resolve) => {
        answer = resolve;
      }),
    );

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/saving the action/i);
    expect(
      (screen.getByRole('button', { name: /add action/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    await act(async () => {
      answer({});
    });
    expect(screen.queryByText(/saving the action/i)).toBeNull();
  });
});

describe('leaving with unsaved work', () => {
  it('asks before discarding an edit made only in a source field', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);

    // Only the spreadsheet — not the name, not the exposed name. A guard
    // that watches two fields and discards edits to the other five silently
    // teaches the reader it asks, and then does not.
    type(/^spreadsheet$/i, 'sheet-abc');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(confirmed).toHaveBeenCalled();
    confirmed.mockRestore();
  });
});

describe('picking a tab and its columns from the spreadsheet', () => {
  /** The picker waits for the paste to finish before it reads the sheet. */
  async function debounce() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
  }

  async function openLookup() {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
  }

  const sheetRead = () =>
    apiMock.mock.calls.find(([path, init]) => !init?.method && String(path).includes('/tools/google_sheets/sheet-columns'));

  it('offers the tabs and the columns the platform read, and posts what was picked', async () => {
    routes.set('/sheet-columns', {
      columns: ['Phone', 'Name'],
      sheet_name: 'Leads',
      tabs: ['Leads', 'Archive'],
      truncated: false,
    });
    await openLookup();

    type(/^spreadsheet$/i, 'https://docs.google.com/spreadsheets/d/sheet-abc/edit#gid=0');
    await debounce();

    // Read through the backend, with the id out of the pasted link — never
    // the link itself, which the platform would refuse.
    expect(String(sheetRead()?.[0])).toContain('spreadsheet_id=sheet-abc');

    const tab = screen.getByLabelText(/^sheet$/i) as HTMLSelectElement;
    expect(tab.tagName).toBe('SELECT');
    expect([...tab.options].map((option) => option.value)).toContain('Archive');
    fireEvent.change(tab, { target: { value: 'Archive' } });

    const column = screen.getByLabelText(/match column/i) as HTMLSelectElement;
    expect([...column.options].map((option) => option.value)).toContain('Name');
    fireEvent.change(column, { target: { value: 'Name' } });

    type(/action name/i, 'Leads sheet');
    type(/expose the row as/i, 'lead');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.input).toMatchObject({
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Archive',
      match_column: 'Name',
    });
  });

  it('falls back to typing when Google Sheets is not connected, and says so', async () => {
    routes.set(
      '/sheet-columns',
      new ApiError('INTEGRATION_NOT_CONNECTED', 'Google Sheets is not connected.', 409),
    );
    await openLookup();

    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    // The text inputs, exactly as before the picker existed — a refused
    // read must not take the form down with it — and one line saying why
    // there is nothing to pick from.
    const tab = screen.getByLabelText(/^sheet$/i) as HTMLInputElement;
    expect(tab.tagName).toBe('INPUT');
    type(/^sheet$/i, 'Leads');
    expect(tab.value).toBe('Leads');
    expect(document.body.textContent).toMatch(/connect google sheets first/i);
  });

  it('lists the tabs that do exist when the one named is not there', async () => {
    routes.set(
      '/sheet-columns',
      new ApiError('TAB_NOT_FOUND', 'That tab does not exist in the spreadsheet.', 404, {
        tabs: ['Leads', 'Archive'],
      }),
    );
    await openLookup();

    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leeds');
    await debounce();

    expect(document.body.textContent).toMatch(/Leads, Archive/);
  });

  it('reads nothing until there is a spreadsheet to read', async () => {
    await openLookup();
    await debounce();

    expect(sheetRead()).toBeUndefined();
  });

  it('sends the reader to reconnect when the Google token was revoked', async () => {
    routes.set(
      '/sheet-columns',
      new ApiError('INTEGRATION_REAUTH_REQUIRED', 'Reconnect the integration.', 409),
    );
    await openLookup();

    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    expect(document.body.textContent).toMatch(
      /reconnect google sheets in settings → integrations/i,
    );
  });

  it('says a spreadsheet it cannot see is missing or not shared', async () => {
    routes.set('/sheet-columns', new ApiError('SHEET_NOT_FOUND', 'Not found.', 404));
    await openLookup();

    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    expect(document.body.textContent).toMatch(
      /that spreadsheet was not found or is not shared with the connected account/i,
    );
  });

  it('says the sheet can be picked after saving when the tool is not bound yet', async () => {
    // Before the first save there is no bound tool for the backend to read
    // through, and it answers 404. "No longer available" would be false: it
    // never was, and it will be once this action exists.
    routes.set('/available-connections', [sheetsConnection]);
    routes.set('/sheet-columns', new ApiError('RESOURCE_NOT_FOUND', 'Not found.', 404));
    open({ stage: 'pre_call', boundSlugs: [] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    expect(document.body.textContent).toMatch(/pick from the sheet after this action is saved/i);
    expect(document.body.textContent).not.toMatch(/no longer available/i);
  });

  it('does not use the before-saving line once the tool is bound', async () => {
    routes.set('/sheet-columns', new ApiError('RESOURCE_NOT_FOUND', 'Not found.', 404));
    await openLookup();

    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    expect(document.body.textContent).not.toMatch(/after this action is saved/i);
  });

  it('makes one read for a burst of keystrokes, with the last value', async () => {
    routes.set('/sheet-columns', { columns: [], tabs: ['Leads'], truncated: false });
    await openLookup();

    // Inside the settle window: a paste arriving in pieces, or fast typing.
    type(/^spreadsheet$/i, 's');
    type(/^spreadsheet$/i, 'sh');
    type(/^spreadsheet$/i, 'sheet-abc');
    await debounce();

    const reads = apiMock.mock.calls.filter(([path, init]) =>
      !init?.method && String(path).includes('/tools/google_sheets/sheet-columns'),
    );
    expect(reads).toHaveLength(1);
    expect(String(reads[0]![0])).toContain('spreadsheet_id=sheet-abc');
  });

  /**
   * An answer that comes back after the reader has moved on must not paint:
   * the choices would belong to a spreadsheet no longer named in the field,
   * and a column picked from them would be saved against the wrong sheet.
   */
  describe('an answer for a spreadsheet the reader has moved on from', () => {
    async function race(late: { resolve?: unknown; reject?: Error }) {
      const original = apiMock.getMockImplementation()!;
      let releaseOld: () => void = () => {};
      apiMock.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
        const route = String(path);
        if (!route.includes('/sheet-columns')) return original(path, init);
        if (route.includes('spreadsheet_id=sheet-old')) {
          return new Promise<object>((resolve, reject) => {
            releaseOld = () =>
              late.reject ? reject(late.reject) : resolve(late.resolve as object);
          });
        }
        return { columns: ['Phone'], tabs: ['Current'], truncated: false };
      });

      try {
        await openLookup();
        type(/^spreadsheet$/i, 'sheet-old');
        await debounce();
        type(/^spreadsheet$/i, 'sheet-new');
        await debounce();

        const tabs = () =>
          [...(screen.getByLabelText(/^sheet$/i) as HTMLSelectElement).options].map((o) => o.value);
        expect(tabs()).toContain('Current');

        await act(async () => {
          releaseOld();
        });
        await settle();

        return tabs();
      } finally {
        apiMock.mockImplementation(original);
      }
    }

    it('ignores a late success', async () => {
      const tabs = await race({ resolve: { columns: [], tabs: ['Stale'], truncated: false } });

      expect(tabs).toContain('Current');
      expect(tabs).not.toContain('Stale');
    });

    it('ignores a late failure', async () => {
      const tabs = await race({
        reject: new ApiError('NOT_CONNECTED', 'Google Sheets is not connected.', 409),
      });

      expect(tabs).toContain('Current');
      expect(document.body.textContent).not.toMatch(/connect google sheets first/i);
    });
  });
});

describe('leaving with a choice made in a select', () => {
  const fns = [
    { id: 'fn-7', name: 'Look up the account', description: null, method: 'POST', url: null,
      timeout: null, error_message: null, enabled: true, header_keys: [], started_messages: [],
      input_schema: [], output_schema: [] },
  ];

  it('asks before discarding a function picked and nothing else', async () => {
    routes.set('/functions', fns);
    routes.set('/available-connections', []);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /call a function/i }));
    await settle();
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);

    fireEvent.change(screen.getByLabelText(/^function$/i), { target: { value: 'fn-7' } });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(confirmed).toHaveBeenCalled();
    confirmed.mockRestore();
  });

  it('asks before discarding a Google account picked and nothing else', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
    const confirmed = vi.spyOn(window, 'confirm').mockReturnValue(false);

    fireEvent.change(screen.getByLabelText(/google account/i), { target: { value: 'conn-sheets' } });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(confirmed).toHaveBeenCalled();
    confirmed.mockRestore();
  });
});

describe('a tool the agent has not bound yet', () => {
  it('asks which account it should use', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    // Unbound, the platform's own default would pick from the partner-wide
    // pool — somebody else's Google account. The same rule the tools tab
    // already holds: enabling without naming a connection is refused.
    expect(screen.getByLabelText(/google account/i)).toBeTruthy();
  });

  it('sends the chosen connection with the create', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');
    fireEvent.change(screen.getByLabelText(/google account/i), {
      target: { value: 'conn-sheets' },
    });

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const source = posted()?.source as Record<string, unknown>;

    expect(source.connection_id).toBe('conn-sheets');
  });

  it('will not submit while the account is still "Choose an account"', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');
    // The select is left on its placeholder.

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    // Unbound and unnamed, the platform would bind the tool to a pool
    // connection — somebody else's Google account. Refused here, on the
    // control, before a round trip.
    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/choose the google account/i);
  });

  it('does not ask again once the agent has the tool bound', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    render(
      <AddActionModal
        base="/api/workspaces/ws-1/agents/a-1"
        query=""
        stage="pre_call"
        scope={null}
        boundSlugs={['google_sheets']}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    expect(screen.queryByLabelText(/google account/i)).toBeNull();
  });
});

describe('whether the call waits on the action, and for how long', () => {
  async function openLookup() {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));
    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');
  }

  it('posts required when the box is ticked', async () => {
    await openLookup();

    fireEvent.click(screen.getByLabelText(/^required/i));
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.required).toBe(true);
  });

  it('leaves required out when the box is not ticked, which is the platform default', async () => {
    await openLookup();

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect('required' in (posted() ?? {})).toBe(false);
  });

  it('offers no required box after the call, where there is no call left to block', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'post_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));

    expect(screen.queryByLabelText(/^required/i)).toBeNull();
    // The budget still applies: a post-call action can hang too.
    expect(screen.getByLabelText(/timeout/i)).toBeTruthy();
  });

  it('posts the timeout typed, in milliseconds', async () => {
    await openLookup();

    type(/timeout/i, '8000');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.timeout_ms).toBe(8000);
  });

  it('leaves the timeout out when the box is empty, so the platform default applies', async () => {
    await openLookup();

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect('timeout_ms' in (posted() ?? {})).toBe(false);
  });

  it('refuses a timeout outside what the platform accepts, on the field', async () => {
    await openLookup();

    // One over the platform's 30 s cap: the smallest value it would refuse.
    type(/timeout/i, '30001');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/between 100 and 30,000/i);
  });

  it('accepts the platform cap itself', async () => {
    await openLookup();

    type(/timeout/i, '30000');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.timeout_ms).toBe(30000);
  });

  it('names the 3 s default a lookup falls back to', async () => {
    await openLookup();

    expect(document.body.textContent).toMatch(/empty uses 3 s/i);
    expect(document.body.textContent).not.toMatch(/empty uses 15 s/i);
  });

  it('names the longer 15 s default a calendar event falls back to', async () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-cal', toolSlug: 'google_calendar' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['google_calendar'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /create a calendar event/i }));

    expect(document.body.textContent).toMatch(/empty uses 15 s/i);
  });

  it('names the longer 15 s default an email falls back to', async () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-gmail', toolSlug: 'gmail' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['gmail'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /send an email/i }));

    expect(document.body.textContent).toMatch(/empty uses 15 s/i);
  });
});

describe('the columns a lookup maps', () => {
  it('sends each header under the variable it becomes', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /look up a row in google sheets/i }));

    type(/action name/i, 'Leads sheet');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Leads');
    type(/match column/i, 'Phone');
    type(/expose the row as/i, 'lead');

    fireEvent.click(screen.getByRole('button', { name: /add a column/i }));
    const rows = screen.getByRole('list', { name: /columns to use/i });
    fireEvent.change(within(rows).getByLabelText(/column header/i), {
      target: { value: 'Business' },
    });
    fireEvent.change(within(rows).getByLabelText(/variable name/i), {
      target: { value: 'business_name' },
    });

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as { columns?: unknown };

    expect(input.columns).toEqual([{ header: 'Business', variable: 'business_name' }]);
  });
});

describe('appending the extraction to a sheet', () => {
  async function openForm(extractionKeys: string[]) {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'post_call', boundSlugs: ['google_sheets'], extractionKeys });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append the extraction to a sheet/i }));
  }

  it('opens with a column per extracted value, already mapped', async () => {
    await openForm(['callback_at', 'email']);

    const rows = screen.getByRole('list', { name: /^columns$/i });
    expect((within(rows).getByLabelText(/what to write 1/i) as HTMLInputElement).value).toBe(
      '{{extraction.callback_at}}',
    );
    expect((within(rows).getByLabelText(/column header 2/i) as HTMLInputElement).value).toBe(
      'email',
    );
  });

  it('posts the columns under the key the platform reads them from', async () => {
    await openForm(['callback_at']);

    type(/action name/i, 'Log the callback');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Results');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as { columns?: unknown };
    // `value`, not `variable`. The platform takes an object with an unknown
    // key and writes nothing, so the whole action fails silently.
    expect(input.columns).toEqual([
      { header: 'callback_at', value: '{{extraction.callback_at}}' },
    ]);
  });

  it('leaves the columns out when the agent extracts nothing', async () => {
    await openForm([]);

    type(/action name/i, 'Log the call');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Results');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as Record<string, unknown>;
    // Absent is the platform's own default — timestamp, session id and every
    // extracted value. An empty list would turn that default off.
    expect('columns' in input).toBe(false);
  });
});

describe('appending a custom row', () => {
  it('sends each cell as a template, in the order they are on screen', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'post_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));

    type(/action name/i, 'Write a row');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Calls');

    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    fireEvent.change(screen.getByLabelText(/cell 1/i), { target: { value: '{{callee_phone}}' } });
    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    fireEvent.change(screen.getByLabelText(/cell 2/i), {
      target: { value: '{{transcript_summary}}' },
    });

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as { values?: unknown };
    expect(input.values).toEqual(['{{callee_phone}}', '{{transcript_summary}}']);
  });

  it('will not post a row with no cells in it', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'post_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));

    type(/action name/i, 'Write a row');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Calls');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/cells/i);
  });
});

describe('conditions on a post-call action', () => {
  it('are offered on every post-call source, not only the ones with a key field', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    const scope: ScopeGroup[] = [
      { label: 'Extraction', items: [{ path: 'extraction.note' }] },
    ];
    open({ stage: 'post_call', boundSlugs: ['google_sheets'], scope });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));

    // An append that should only write when the call produced something is
    // as ordinary as a callback that should only book when a time was
    // agreed. Without the editor here, the only way to a conditional append
    // was to save it and edit it back.
    fireEvent.change(screen.getByLabelText(/wait for another value/i), {
      target: { value: 'extraction.note' },
    });

    type(/action name/i, 'Notes');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Notes');
    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    type(/cell 1/i, '{{extraction.note}}');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.skip_unless).toEqual(['extraction.note']);
  });
});

describe('how many conditions an action may wait for', () => {
  /** An append waiting on `count` extracted values, ready to save. */
  async function withConditions(count: number) {
    routes.set('/available-connections', [sheetsConnection]);
    const paths = Array.from({ length: count }, (_, at) => `extraction.k${at + 1}`);
    const scope: ScopeGroup[] = [{ label: 'Extraction', items: paths.map((path) => ({ path })) }];
    open({ stage: 'post_call', boundSlugs: ['google_sheets'], scope });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));

    for (const path of paths) {
      fireEvent.change(screen.getByLabelText(/wait for another value/i), {
        target: { value: path },
      });
    }
    type(/action name/i, 'Notes');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Notes');
    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    type(/cell 1/i, 'x');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();
  }

  it('refuses an eleventh, beside the conditions, without a request', async () => {
    // The platform's SKIP_UNLESS_MAX is 10.
    await withConditions(11);

    expect(posted()).toBeUndefined();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/at most 10/i);
    expect(alert.closest('[data-conditions]')).not.toBeNull();
  });

  it('saves ten', async () => {
    await withConditions(10);

    expect(posted()?.skip_unless).toHaveLength(10);
  });
});

describe('a refusal naming a control this form did not draw', () => {
  it('reaches the banner rather than a field that is not on screen', async () => {
    // A post-call form draws no Required box. A refusal attached to one would
    // be attached to nothing, and the reader would see no reason at all.
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'post_call', boundSlugs: ['google_sheets'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));
    routes.set('/lifecycle-hooks', new ApiError('VALIDATION_FAILED', 'Invalid', 422, {
      issues: [{ field: 'required', message: 'Only a pre-call action can be required.' }],
    }));

    type(/action name/i, 'Notes');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Notes');
    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    type(/cell 1/i, 'x');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(screen.getByRole('alert').textContent).toContain('Only a pre-call action can be required.');
  });

  it('lands on the expose field a pre-call function does draw', async () => {
    routes.set('/functions', [{ id: 'fn-1', name: 'CRM lookup' }]);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /call a function/i }));
    await settle();
    routes.set('/lifecycle-hooks', new ApiError('VALIDATION_FAILED', 'Invalid', 422, {
      issues: [{ field: 'exposeAs', message: 'Use lowercase letters and underscores.' }],
    }));

    type(/action name/i, 'CRM');
    fireEvent.change(screen.getByLabelText(/^function$/i), { target: { value: 'fn-1' } });
    type(/expose the result as/i, 'Bad Name');
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const expose = screen.getByLabelText(/expose the result as/i);
    expect(expose.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});

describe('a refusal that names a condition', () => {
  it('lands under the conditions editor, not only in the banner', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    const scope: ScopeGroup[] = [
      { label: 'Extraction', items: [{ path: 'extraction.note' }, { path: 'extraction.gone' }] },
    ];
    open({ stage: 'post_call', boundSlugs: ['google_sheets'], scope });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /append a custom row/i }));
    routes.set('/lifecycle-hooks', new ApiError('VALIDATION_FAILED', 'Invalid', 422, {
      issues: [{ field: 'skipUnless[1]', message: 'extraction.gone is not in scope' }],
    }));

    fireEvent.change(screen.getByLabelText(/wait for another value/i), {
      target: { value: 'extraction.note' },
    });
    fireEvent.change(screen.getByLabelText(/wait for another value/i), {
      target: { value: 'extraction.gone' },
    });
    type(/action name/i, 'Notes');
    type(/^spreadsheet$/i, 'sheet-abc');
    type(/^sheet$/i, 'Notes');
    fireEvent.click(screen.getByRole('button', { name: /add a cell/i }));
    type(/cell 1/i, '{{extraction.note}}');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    // Stated once, beside the chips it is about. The banner would put it
    // beside nothing, and the alert would be read twice.
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain('extraction.gone is not in scope');
    expect(alerts[0]!.closest('[data-conditions]')).not.toBeNull();
  });
});

describe('booking a calendar event', () => {
  async function openForm() {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-cal', toolSlug: 'google_calendar' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['google_calendar'], extractionKeys: ['callback_at'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /create a calendar event/i }));
  }

  it('posts the event the platform’s way', async () => {
    await openForm();

    type(/action name/i, 'Book the callback');
    type(/^title$/i, 'Callback with {{contact_name}}');
    type(/^starts$/i, '{{extraction.callback_at}}');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const body = posted();
    expect(body).toMatchObject({
      stage: 'post_call',
      source: { kind: 'tool', tool_slug: 'google_calendar', tool_fn: 'create_event' },
    });
    expect(body?.input).toMatchObject({
      summary: 'Callback with {{contact_name}}',
      start: '{{extraction.callback_at}}',
      duration_minutes: 30,
    });
  });

  it('waits for the time it is booked at, without being asked to', async () => {
    await openForm();

    type(/action name/i, 'Book the callback');
    type(/^title$/i, 'Callback');
    type(/^starts$/i, '{{extraction.callback_at}}');

    // On screen before the save, not a hidden default: the reader has to be
    // able to see that this action will skip most calls, and to change it.
    expect(screen.getByText('extraction.callback_at')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()?.skip_unless).toEqual(['extraction.callback_at']);
  });

  it('follows the field until the reader changes the condition themselves', async () => {
    await openForm();

    type(/action name/i, 'Book');
    type(/^title$/i, 'Callback');
    type(/^starts$/i, '{{extraction.callback_at}}');
    fireEvent.click(screen.getByRole('button', { name: /stop waiting for extraction.callback_at/i }));

    // Removed by hand, so retyping the start must not put it back — that
    // would be the form overruling a decision somebody just made.
    type(/^starts$/i, '{{extraction.callback_at}} sharp');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect('skip_unless' in (posted() ?? {})).toBe(false);
  });
});

describe('what the platform will refuse to book', () => {
  async function openCalendar() {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-cal', toolSlug: 'google_calendar' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['google_calendar'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /create a calendar event/i }));
    type(/action name/i, 'Book the callback');
    type(/^title$/i, 'Callback');
    type(/^starts$/i, '{{extraction.callback_at}}');
  }

  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();
  };

  const addAttendees = (count: number) => {
    for (let at = 0; at < count; at += 1) {
      fireEvent.click(screen.getByRole('button', { name: /add an attendee/i }));
      type(new RegExp(`^attendee ${at + 1}$`, 'i'), `guest${at + 1}@pineyard.example`);
    }
  };

  it('refuses a duration under five minutes, on the field', async () => {
    await openCalendar();
    type(/^minutes/i, '4');
    await save();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/between 5 and 1440/i);
  });

  it('refuses a duration over a day, on the field', async () => {
    await openCalendar();
    type(/^minutes/i, '1441');
    await save();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/between 5 and 1440/i);
  });

  it('books a whole day, which is the platform’s ceiling', async () => {
    await openCalendar();
    type(/^minutes/i, '1440');
    await save();

    expect((posted()?.input as Record<string, unknown>).duration_minutes).toBe(1440);
  });

  it('refuses an eleventh attendee, on the list', async () => {
    await openCalendar();
    addAttendees(11);
    await save();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/at most 10 attendees/i);
  });

  it('books ten attendees', async () => {
    await openCalendar();
    addAttendees(10);
    await save();

    expect((posted()?.input as Record<string, unknown>).attendees).toHaveLength(10);
  });

  it('posts an end time when one is given', async () => {
    await openCalendar();
    type(/^ends/i, '{{extraction.callback_end}}');
    await save();

    expect((posted()?.input as Record<string, unknown>).end).toBe('{{extraction.callback_end}}');
  });

  it('leaves the end out when nobody filled it in, so the minutes decide', async () => {
    await openCalendar();
    await save();

    expect('end' in (posted()?.input as Record<string, unknown>)).toBe(false);
  });
});

describe('what the platform will refuse to send', () => {
  async function openEmail() {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-gmail', toolSlug: 'gmail' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['gmail'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /send an email/i }));
    type(/action name/i, 'Thank you note');
    type(/^subject$/i, 'Thanks');
    type(/^body$/i, 'Hello');
  }

  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();
  };

  const addresses = (from: number, count: number) =>
    Array.from({ length: count }, (_, at) => `p${from + at}@pineyard.example`).join(', ');

  it('refuses eleven recipients counted across to, cc, bcc and reply-to', async () => {
    await openEmail();
    type(/^to$/i, addresses(1, 4));
    type(/^cc/i, addresses(5, 3));
    type(/^bcc/i, addresses(8, 3));
    type(/^reply to/i, 'p11@pineyard.example');
    await save();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/at most 10 recipients/i);
  });

  it('sends to ten recipients across the four fields', async () => {
    await openEmail();
    type(/^to$/i, addresses(1, 4));
    type(/^cc/i, addresses(5, 3));
    type(/^bcc/i, addresses(8, 2));
    type(/^reply to/i, 'p10@pineyard.example');
    await save();

    expect(posted()?.input).toMatchObject({ bcc: addresses(8, 2) });
  });

  it('counts a bcc recipient, which the other three do not show', async () => {
    await openEmail();
    type(/^to$/i, addresses(1, 10));
    type(/^bcc/i, 'p11@pineyard.example');
    await save();

    expect(posted()).toBeUndefined();
  });

  it('leaves bcc out when nobody filled it in', async () => {
    await openEmail();
    type(/^to$/i, 'ops@pineyard.example');
    await save();

    expect('bcc' in (posted()?.input as Record<string, unknown>)).toBe(false);
  });
});

describe('sending an email', () => {
  it('waits for the address it is sent to', async () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-gmail', toolSlug: 'gmail' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['gmail'], extractionKeys: ['email'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /send an email/i }));

    type(/action name/i, 'Thank you note');
    type(/^to$/i, '{{extraction.email}}');
    type(/^subject$/i, 'Thanks for your time');
    type(/^body$/i, 'It was good to speak.');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const body = posted();
    expect(body?.input).toMatchObject({
      to: '{{extraction.email}}',
      subject: 'Thanks for your time',
      body: 'It was good to speak.',
    });
    // Nobody gave us an address on the calls where nothing was extracted, and
    // an email to an empty string is an error on every one of them.
    expect(body?.skip_unless).toEqual(['extraction.email']);
  });

  it('drops the optional headers nobody filled in', async () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');
    routes.set('/available-connections', [
      { ...sheetsConnection, id: 'conn-gmail', toolSlug: 'gmail' },
    ]);
    open({ stage: 'post_call', boundSlugs: ['gmail'] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /send an email/i }));

    type(/action name/i, 'Thank you note');
    type(/^to$/i, 'ops@pineyard.example');
    type(/^subject$/i, 'Thanks');
    type(/^body$/i, 'Hello');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const input = posted()?.input as Record<string, unknown>;
    expect('cc' in input).toBe(false);
    expect('reply_to' in input).toBe(false);
  });
});

describe('calling a function', () => {
  const fns = [
    { id: 'fn-7', name: 'Look up the account', description: null, method: 'POST', url: null,
      timeout: null, error_message: null, enabled: true, header_keys: [], started_messages: [],
      input_schema: [], output_schema: [] },
  ];

  async function openForm(stage: 'pre_call' | 'post_call' = 'pre_call') {
    routes.set('/functions', fns);
    routes.set('/available-connections', []);
    open({ stage });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /call a function/i }));
    await settle();
  }

  it('offers the functions this agent has attached', async () => {
    await openForm();

    expect(screen.getByRole('option', { name: 'Look up the account' })).toBeTruthy();
  });

  it('posts the function and the input composed for it', async () => {
    await openForm();

    type(/action name/i, 'Fetch the account');
    fireEvent.change(screen.getByLabelText(/^function$/i), { target: { value: 'fn-7' } });
    type(/expose the result as/i, 'account');

    fireEvent.click(screen.getByRole('button', { name: /add a field/i }));
    fireEvent.change(screen.getByLabelText(/field name 1/i), { target: { value: 'phone' } });
    fireEvent.change(screen.getByLabelText(/value 1/i), { target: { value: '{{callee_phone}}' } });

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    const body = posted();
    expect(body?.source).toEqual({ kind: 'function', function_id: 'fn-7' });
    expect(body?.input).toEqual({ phone: '{{callee_phone}}' });
    expect(body?.expose_as).toBe('account');
  });

  it('will not submit without a function chosen', async () => {
    await openForm();

    type(/action name/i, 'Fetch the account');

    fireEvent.click(screen.getByRole('button', { name: /add action/i }));
    await settle();

    expect(posted()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/function/i);
  });

  it('says where to attach one when the agent has none', async () => {
    routes.set('/functions', []);
    routes.set('/available-connections', []);
    open({ stage: 'pre_call' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /call a function/i }));
    await settle();

    // An empty select is a dead end. The Functions tab is where one is
    // attached, and saying so is the difference between "not supported" and
    // "not set up yet".
    expect(document.body.textContent).toMatch(/functions tab/i);
  });

  /**
   * The value of each "What to send" row must get the room, not the key.
   *
   * The key was a bare `Input`, which is `w-full`, beside a `min-w-0 flex-1`
   * value. In a flex row that gives the key the whole width and shrinks the
   * value to nothing: on 2026-09-24 the value editor measured 0 px and typed
   * text stacked one character per line. jsdom has no layout, so what is
   * pinned is the arrangement that prevents it — the key in a box of fixed
   * width that does not shrink, the value in the one that grows.
   */
  it('gives each value the row, with the key at a fixed width', async () => {
    await openForm();

    fireEvent.click(screen.getByRole('button', { name: /add a field/i }));

    const key = screen.getByLabelText('Field name 1');
    const value = screen.getByLabelText('Value 1');
    const row = key.closest('li')!;

    const keyBox = [...row.children].find((child) => child.contains(key))!;
    const valueBox = [...row.children].find((child) => child.contains(value))!;

    expect(keyBox).not.toBe(key);
    expect(keyBox.className).toMatch(/\bshrink-0\b/);
    expect(keyBox.className).toMatch(/\bw-(\d+|\[[^\]]+\])/);
    expect(valueBox.className).toMatch(/\bflex-1\b/);
  });

  it('does not ask what to expose a post-call result as', async () => {
    await openForm('post_call');

    // `expose_as` names something the prompt can use, and after the call there
    // is no prompt left to use it. The platform ignores it; a field for it
    // would be a control that does nothing.
    expect(screen.queryByLabelText(/expose the result as/i)).toBeNull();
  });
});

describe('who may add a Google action', () => {
  // The backend answers a MEMBER's tool-sourced create, and the sheet read,
  // with 403. A function source is any member's.
  afterEach(() => {
    workspaceRole.current = 'ADMIN';
  });

  const sheetsCard = () => screen.getByRole('button', { name: /look up a row in google sheets/i });

  it('shows a member the Google sources locked, with the reason beside them', async () => {
    workspaceRole.current = 'MEMBER';
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();

    const card = sheetsCard();
    expect(card.getAttribute('aria-disabled')).toBe('true');
    expect(card.textContent).toContain(
      'Only workspace admins can add actions that use a connected Google account.',
    );
    // Not the connect-one advice: it is advice a member cannot act on.
    expect(card.textContent).not.toMatch(/settings.*integrations/i);

    fireEvent.click(card);
    expect(screen.queryByLabelText(/^spreadsheet$/i)).toBeNull();
  });

  it('locks the post-call Google sources for a member too', async () => {
    workspaceRole.current = 'MEMBER';
    open({ stage: 'post_call' });
    await settle();

    for (const name of [/append the extraction to a sheet/i, /append a custom row/i]) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('still lets a member add a function, and reads no connections for them', async () => {
    workspaceRole.current = 'MEMBER';
    open({ stage: 'pre_call' });
    await settle();

    const card = screen.getByRole('button', { name: /call a function/i });
    expect(card.getAttribute('aria-disabled')).not.toBe('true');
    expect(
      apiMock.mock.calls.some(([path]) => String(path).includes('/available-connections')),
    ).toBe(false);

    fireEvent.click(card);
    expect(screen.getByLabelText(/action name/i)).toBeTruthy();
  });

  it('shows an admin the Google sources as before', async () => {
    routes.set('/available-connections', [sheetsConnection]);
    open({ stage: 'pre_call' });
    await settle();

    const card = sheetsCard();
    expect(card.getAttribute('aria-disabled')).not.toBe('true');
    expect(card.textContent).not.toMatch(/only workspace admins/i);

    fireEvent.click(card);
    expect(screen.getByLabelText(/^spreadsheet$/i)).toBeTruthy();
  });

  it('offers a member no form for a Google action that reaches the edit dialog', async () => {
    workspaceRole.current = 'MEMBER';
    const { sourceFor } = await import('@/lib/actions/catalog');
    render(
      <AddActionModal
        base="/api/workspaces/ws-1/agents/a-1"
        query=""
        stage="pre_call"
        scope={null}
        boundSlugs={['google_sheets']}
        editing={{
          id: 'hook-1',
          stage: 'pre_call',
          position: 0,
          name: 'Leads sheet',
          source: 'google_sheets · lookup_row',
          expose_as: 'lead',
          supplies: [],
          required: false,
          timeout_ms: null,
          enabled: true,
          owned: true,
          tool_slug: 'google_sheets',
          tool_fn: 'lookup_row',
        }}
        editingSource={sourceFor('google_sheets', 'lookup_row')}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await settle();

    expect(screen.getByText(/only workspace admins can change actions/i)).toBeTruthy();
    expect(screen.queryByLabelText(/^spreadsheet$/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /save action/i })).toBeNull();
  });

  describe('the spreadsheet read', () => {
    function Harness() {
      useSheetColumns({
        api: apiMock as never,
        base: '/api/workspaces/ws-1/agents/a-1',
        enabled: true,
        bound: true,
        spreadsheetId: 'sheet-abc',
        sheetName: '',
      });
      return null;
    }

    const sheetReads = () =>
      apiMock.mock.calls.filter(([path]) => String(path).includes('/sheet-columns'));

    async function debounce() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450));
      });
    }

    it('is never sent for a member', async () => {
      workspaceRole.current = 'MEMBER';
      render(<Harness />);
      await debounce();

      expect(sheetReads()).toHaveLength(0);
    });

    it('is sent for an admin', async () => {
      routes.set('/sheet-columns', { columns: [], tabs: [] });
      render(<Harness />);
      await debounce();

      expect(sheetReads()).toHaveLength(1);
    });
  });
});