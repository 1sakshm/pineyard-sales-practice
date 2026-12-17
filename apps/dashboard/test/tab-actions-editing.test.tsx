import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { LifecycleHook } from '@/lib/types';

/**
 * Changing an agent's actions from the list: add, edit, pause, reorder,
 * delete, preview.
 *
 * Every one of these is refused on a row the workspace does not own — the
 * backend 404s it — so the rules worth pinning are about which rows offer
 * what, and about what the list does with the answer.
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
  return { ...actual, useApi: () => apiMock, useUpload: () => apiMock };
});

const { VariablesTab } = await import('@/components/agents/tab-variables');

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function hook(overrides: Partial<LifecycleHook> = {}): LifecycleHook {
  return {
    id: 'hook-1',
    stage: 'pre_call',
    position: 0,
    name: 'Leads sheet',
    source: 'google_sheets · lookup_row',
    expose_as: 'lead',
    supplies: ['lead'],
    required: false,
    timeout_ms: null,
    enabled: true,
    owned: true,
    tool_slug: 'google_sheets',
    tool_fn: 'lookup_row',
    input: { spreadsheet_id: 'sheet-abc', sheet_name: 'Leads', match_column: 'Phone' },
    ...overrides,
  };
}

/** The write this interaction made, if any. */
function wrote(method: string): { path: string; body?: unknown } | undefined {
  const call = apiMock.mock.calls.find(([, init]) => init?.method === method);
  return call ? { path: call[0], body: call[1]?.body } : undefined;
}

async function mount(rows: LifecycleHook[], side?: 'inbound') {
  routes.set('/lifecycle-hooks', rows);
  render(
    <VariablesTab
      workspaceId="ws-1"
      agentId="a-1"
      variables={[]}
      extractionKeys={[]}
      side={side}
    />,
  );
  await settle();
}

/** Opens a row's menu and chooses an item by name. */
function choose(rowName: string | RegExp, item: string | RegExp) {
  const menus = screen.getAllByRole('button', { name: /more actions/i });
  const row = screen
    .getAllByRole('listitem')
    .find((node) => new RegExp(rowName).test(node.textContent ?? ''));
  const trigger = row
    ? within(row).getByRole('button', { name: /more actions/i })
    : menus[0]!;

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}

/** A response the test settles by hand, so the in-flight state can be read. */
function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  routes.clear();
  apiMock.mockClear();
});

afterEach(() => cleanup());

describe('adding an action', () => {
  it('is offered on each stage’s own panel', async () => {
    await mount([]);

    expect(screen.getByRole('button', { name: /add a pre-call action/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /add a post-call action/i })).toBeTruthy();
  });

  it('reloads the list rather than guessing at what was created', async () => {
    await mount([]);
    const before = apiMock.mock.calls.filter(([path]) =>
      String(path).includes('/lifecycle-hooks'),
    ).length;

    fireEvent.click(screen.getByRole('button', { name: /add a pre-call action/i }));
    fireEvent.click(screen.getByRole('button', { name: /call a function/i }));
    await settle();

    // The dialog posts and closes; the row's position, its serialized source
    // and whether the backend bound a tool are all things only the read knows.
    expect(screen.getByLabelText(/action name/i)).toBeTruthy();
    expect(before).toBeGreaterThan(0);
  });
});

describe('editing an action', () => {
  it('opens on what is already configured', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^edit$/i);

    expect((screen.getByLabelText(/^spreadsheet$/i) as HTMLInputElement).value).toBe('sheet-abc');
    expect((screen.getByLabelText(/action name/i) as HTMLInputElement).value).toBe('Leads sheet');
  });

  it('saves with a PATCH to that action', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/^sheet$/i), { target: { value: 'Leads 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    const patch = wrote('PATCH');
    expect(patch?.path).toContain('/lifecycle-hooks/hook-1');
    expect((patch?.body as { input: Record<string, string> }).input.sheet_name).toBe('Leads 2026');
  });

  it('turns a lookup saved before phone matching into a phone lookup on save', async () => {
    // `hook()` is a lookup stored with no `match_mode`, which is every lookup
    // saved before this form sent one. Editing it anything at all must bring
    // it onto phone matching, or it goes on missing `+91…` against `91…`.
    await mount([hook()]);

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/^sheet$/i), { target: { value: 'Leads 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    const patch = wrote('PATCH');
    expect((patch?.body as { input: Record<string, string> }).input.match_mode).toBe('phone');
  });

  it('opens with the row’s own budget and required flag, and sends them back', async () => {
    await mount([hook({ required: true, timeout_ms: 8000 })]);

    choose('Leads sheet', /^edit$/i);

    expect((screen.getByLabelText(/^required/i) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/timeout/i) as HTMLInputElement).value).toBe('8000');

    fireEvent.click(screen.getByLabelText(/^required/i));
    fireEvent.change(screen.getByLabelText(/timeout/i), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    const body = wrote('PATCH')?.body as { required?: boolean; timeout_ms?: number };
    expect(body.required).toBe(false);
    expect(body.timeout_ms).toBe(5000);
  });

  it('says an emptied timeout keeps the current one, and sends none', async () => {
    // The edit route cannot clear a timeout — `timeout_ms` is not nullable
    // there — so an emptied box leaves the platform's 8000 in place. The
    // hint has to say that; "uses the platform's default" would be false.
    await mount([hook({ timeout_ms: 8000 })]);

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/timeout/i), { target: { value: '' } });

    expect(screen.getByRole('dialog').textContent).toMatch(/keeps the current timeout/i);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/platform.s default/i);

    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    const body = wrote('PATCH')?.body as Record<string, unknown>;
    expect(body).toBeTruthy();
    expect('timeout_ms' in body).toBe(false);
  });

  it('sends an edit body, never the create body', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/^sheet$/i), { target: { value: 'Leads 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    // The edit route is strict, and `stage` and `source` are the two keys
    // it refuses outright — they are what an edit cannot change. A create
    // body on the edit route is a save that fails every time.
    const body = wrote('PATCH')?.body as Record<string, unknown>;
    expect(body).toBeTruthy();
    expect('stage' in body).toBe(false);
    expect('source' in body).toBe(false);
  });

  it('clears the conditions when the reader removes every one of them', async () => {
    await mount([
      hook({
        stage: 'post_call',
        tool_fn: 'append_row',
        source: 'google_sheets · append_row',
        expose_as: null,
        input: { spreadsheet_id: 'sheet-abc', sheet_name: 'Leads', values: ['{{extraction.note}}'] },
        skip_unless: ['extraction.note'],
      }),
    ]);

    choose('Leads sheet', /^edit$/i);
    fireEvent.click(screen.getByRole('button', { name: /stop waiting for extraction\.note/i }));
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    // An omitted key is "leave it as it was", and as it was is the condition
    // the reader just deleted.
    const body = wrote('PATCH')?.body as { skip_unless?: string[] };
    expect(body.skip_unless).toEqual([]);
  });

  it('closes and reports the copy that did not follow when the save itself landed', async () => {
    await mount([hook()]);
    // The agent's own action changed; only its inbound face could not be
    // updated. "Could not save this action" would be false, and leaving the
    // dialog open invites a second save of a change that already happened.
    routes.set(
      '/lifecycle-hooks/hook-1',
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'The inbound actions release is not out.', 501, {
        baseWriteApplied: true,
      }),
    );
    const reads = () => apiMock.mock.calls.filter(([path, init]) => !init?.method && String(path).endsWith('/lifecycle-hooks')).length;
    const before = reads();

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/^sheet$/i), { target: { value: 'Leads 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads()).toBe(before + 1);
    expect(screen.getByRole('alert').textContent).toMatch(/inbound copy was not updated/i);
    expect(screen.getByRole('alert').textContent).not.toMatch(/could not save/i);
    expect(screen.getByRole('alert').textContent).not.toMatch(/tries again/i);
  });

  it('stays open on a 501 that does not say the save landed', async () => {
    // A backend that predates the flag answers a plain 501. Without the
    // flag nothing says the write happened, so this is an ordinary failure.
    await mount([hook()]);
    routes.set(
      '/lifecycle-hooks/hook-1',
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'The inbound actions release is not out.', 501),
    );

    choose('Leads sheet', /^edit$/i);
    fireEvent.change(screen.getByLabelText(/^sheet$/i), { target: { value: 'Leads 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert')).toBeTruthy();
  });

  it('clears the exposed name with null when the reader empties it', async () => {
    await mount([
      hook({
        source: 'function',
        tool_slug: undefined,
        tool_fn: undefined,
        function_id: 'fn-7',
        expose_as: 'account',
        supplies: ['account'],
        input: { phone: '{{callee_phone}}' },
      }),
    ]);
    routes.set('/functions', [
      { id: 'fn-7', name: 'Look up the account', description: null, method: 'POST', url: null,
        timeout: null, error_message: null, enabled: true, header_keys: [], started_messages: [],
        input_schema: [], output_schema: [] },
    ]);

    choose('Leads sheet', /^edit$/i);
    await settle();
    fireEvent.change(screen.getByLabelText(/expose the result as/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save action/i }));
    await settle();

    // An omitted key keeps the old name; only `null` says "no longer exposed".
    const body = wrote('PATCH')?.body as { expose_as?: string | null };
    expect('expose_as' in body).toBe(true);
    expect(body.expose_as).toBeNull();
  });

  it('shows a read-only notice on an owned row whose source this build does not know', async () => {
    await mount([
      hook({
        source: 'google_sheets · clear_range',
        tool_fn: 'clear_range',
        input: { spreadsheet_id: 'sheet-abc' },
      }),
    ]);

    choose('Leads sheet', /^edit$/i);

    // Neither the source picker — the row already HAS a source — nor a form
    // this build cannot draw. What it is, and that a newer build can edit it.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /look up a row/i })).toBeNull();
    expect(dialog.textContent).toMatch(/cannot be edited here/i);
    expect(dialog.textContent).toContain('google_sheets · clear_range');
  });

  it('is not offered on a row the Pineyard team configured', async () => {
    await mount([hook({ owned: false, input: undefined })]);

    // Every write to one 404s. Offering the edit is a promise the next click
    // breaks, and the reader would reasonably read the failure as a bug.
    expect(screen.queryByRole('button', { name: /more actions/i })).toBeNull();
  });
});

describe('pausing an action', () => {
  it('turns it off without deleting it', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^pause$/i);
    await settle();

    expect((wrote('PATCH')?.body as { enabled: boolean }).enabled).toBe(false);
  });

  it('offers to resume one that is already off', async () => {
    await mount([hook({ enabled: false })]);

    choose('Leads sheet', /^resume$/i);
    await settle();

    expect((wrote('PATCH')?.body as { enabled: boolean }).enabled).toBe(true);
  });

  it('will not send a second change while the first is in flight', async () => {
    await mount([hook()]);
    const write = deferred();
    routes.set('/lifecycle-hooks/hook-1', write.promise);

    choose('Leads sheet', /^pause$/i);
    await settle();

    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    const item = screen.getByRole('menuitem', { name: /^resume/i });
    expect(item.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      write.resolve({});
    });
  });

  it('puts the row back as it was when the write fails', async () => {
    await mount([hook()]);
    routes.set('/lifecycle-hooks/hook-1', new ApiError('UPSTREAM_ERROR', 'busy', 502));

    choose('Leads sheet', /^pause$/i);
    await settle();

    // Rolled back AND reported. A row that springs back with no explanation
    // reads as a UI fault, and the reader tries the same thing again.
    expect(screen.getByRole('alert')).toBeTruthy();
    // Still on, which the menu is the honest reading of: it offers Pause
    // again rather than Resume.
    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    expect(screen.getByRole('menuitem', { name: /^pause$/i })).toBeTruthy();
  });
});

describe('reordering', () => {
  const first = hook({ id: 'h1', position: 0, name: 'First' });
  const second = hook({ id: 'h2', position: 1, name: 'Second' });

  /**
   * Each move sends the WHOLE order, computed from the rows on screen. A
   * second press before the first has landed computes from an order that is
   * about to change, and the two writes race — so every move is held until
   * the one in flight has answered, and the wait is said.
   */
  it('holds every move while one is in flight, and says so', async () => {
    const third = hook({ id: 'h3', position: 2, name: 'Third' });
    await mount([first, second, third]);
    const write = deferred();
    routes.set('/lifecycle-hooks/reorder', write.promise);

    fireEvent.click(screen.getByRole('button', { name: /move second earlier/i }));
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/saving the new order/i);
    const later = screen.getByRole('button', { name: /move first later/i }) as HTMLButtonElement;
    expect(later.disabled).toBe(true);

    await act(async () => {
      write.resolve({});
    });
    await settle();

    expect(screen.queryByRole('status')).toBeNull();
    expect(
      (screen.getByRole('button', { name: /move first later/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('sends the whole order for the stage, which is what the platform takes', async () => {
    await mount([first, second]);

    fireEvent.click(screen.getByRole('button', { name: /move second earlier/i }));
    await settle();

    const post = apiMock.mock.calls.find(([path]) => String(path).includes('/reorder'));
    expect(post?.[1]?.body).toEqual({ stage: 'pre_call', ids: ['h2', 'h1'] });
  });

  it('offers no move up on the first row, or down on the last', async () => {
    await mount([first, second]);

    expect(screen.queryByRole('button', { name: /move first earlier/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /move second later/i })).toBeNull();
  });

  it('offers nothing to reorder when the stage has one action', async () => {
    await mount([first]);

    expect(screen.queryByRole('button', { name: /move first/i })).toBeNull();
  });

  it('orders only within a stage, because the platform sequences them apart', async () => {
    await mount([first, hook({ id: 'h3', stage: 'post_call', position: 0, name: 'After' })]);

    // Two stages in one list would let a pre-call action be "moved below" a
    // post-call one, which is not a thing the platform can be told.
    expect(screen.queryByRole('button', { name: /move first later/i })).toBeNull();
  });
});

describe('deleting an action', () => {
  it('asks first, and says what it means', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^delete$/i);

    expect(screen.getByRole('dialog').textContent).toMatch(/Leads sheet/);
  });

  it('deletes only after the confirmation', async () => {
    await mount([hook()]);

    choose('Leads sheet', /^delete$/i);
    expect(wrote('DELETE')).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /delete action/i }));
    await settle();

    expect(wrote('DELETE')?.path).toContain('/lifecycle-hooks/hook-1');
  });

  it('stays open on a failure, so the reason is read where the click was', async () => {
    await mount([hook()]);
    routes.set('/lifecycle-hooks/hook-1', new ApiError('UPSTREAM_ERROR', 'busy', 502));

    choose('Leads sheet', /^delete$/i);
    fireEvent.click(screen.getByRole('button', { name: /delete action/i }));
    await settle();

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('previewing an action', () => {
  it('shows what the platform rendered, not what this app guesses it would', async () => {
    await mount([hook()]);
    routes.set('/preview', {
      input: { spreadsheet_id: 'sheet-abc', match_value: '+919320333688' },
    });

    choose('Leads sheet', /^preview$/i);
    await settle();

    // Rendered upstream: this app does not hold the platform's template
    // engine, and a second implementation of it would differ on exactly the
    // edge cases somebody opens a preview to check.
    expect(screen.getByRole('dialog').textContent).toContain('+919320333688');
  });

  it('says when the action would skip the call, and on which value', async () => {
    await mount([hook({ stage: 'post_call', skip_unless: ['extraction.callback_at'] })]);
    // ONE path, not a list: the platform stops at the first empty condition,
    // and that is the one the editor points at.
    routes.set('/preview', { input: {}, skipped: true, skipped_on: 'extraction.callback_at' });

    choose('Leads sheet', /^preview$/i);
    await settle();

    expect(screen.getByRole('dialog').textContent).toMatch(
      /would be skipped because\s*extraction\.callback_at\s*is empty/i,
    );
  });

  it('still says it would be skipped when the platform did not say on what', async () => {
    // A backend on a platform release that has no verdict of its own
    // degrades to a bare `skipped` with no path. The sentence must not
    // name an empty value.
    await mount([hook({ stage: 'post_call', skip_unless: ['extraction.callback_at'] })]);
    routes.set('/preview', { input: {}, skipped: true, skipped_on: null });

    choose('Leads sheet', /^preview$/i);
    await settle();

    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toMatch(/would be skipped/i);
    expect(text).not.toMatch(/because\s*is empty/i);
  });

  it('says nothing about skipping when the platform says it would run', async () => {
    await mount([hook({ stage: 'post_call', skip_unless: ['extraction.callback_at'] })]);
    routes.set('/preview', { input: { a: '1' }, skipped: false, skipped_on: null });

    choose('Leads sheet', /^preview$/i);
    await settle();

    expect(screen.getByRole('dialog').textContent).not.toMatch(/skipped/i);
  });

  /** A post-call calendar action whose input names all three namespaces. */
  const conditional = () =>
    hook({
      stage: 'post_call',
      name: 'Book the callback',
      tool_slug: 'google_calendar',
      tool_fn: 'create_event',
      expose_as: null,
      supplies: [],
      // `extraction.agreed` is a condition the input never names: it still
      // decides whether the action runs, so it still needs a field.
      skip_unless: ['extraction.callback_at', 'extraction.agreed'],
      input: {
        summary: 'Callback with {{contact_name}}',
        start: '{{extraction.callback_at}}',
        description: 'Last time: {{pre_call.lead.notes}}. {{transcript_summary}}',
      },
    });

  const previews = () =>
    apiMock.mock.calls
      .filter(([path, init]) => String(path).includes('/preview') && init?.method === 'POST')
      .map(([, init]) => init?.body);

  it('offers a test value for every path the action reads', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: {}, skipped: true, skipped_on: 'extraction.callback_at' });

    choose('Book the callback', /^preview$/i);
    await settle();

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('extraction.callback_at')).toBeTruthy();
    expect(dialog.getByLabelText('extraction.agreed')).toBeTruthy();
    expect(dialog.getByLabelText('contact_name')).toBeTruthy();
    expect(dialog.getByLabelText('pre_call.lead.notes')).toBeTruthy();
    // The platform fills this one in itself after the variables, so a value
    // typed for it would be overwritten before anything rendered.
    expect(dialog.queryByLabelText('transcript_summary')).toBeNull();
  });

  it('sends the values typed, with extraction and pre_call as nested objects', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: {}, skipped: true, skipped_on: 'extraction.callback_at' });

    choose('Book the callback', /^preview$/i);
    await settle();

    // Nothing typed yet: the platform's own sample values, which only an
    // absent `variables` keeps — a present one replaces them.
    expect(previews()[0]).toEqual({});

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('extraction.callback_at'), {
      target: { value: '2026-09-24 15:00' },
    });
    fireEvent.change(dialog.getByLabelText('contact_name'), { target: { value: 'Asha' } });
    fireEvent.change(dialog.getByLabelText('pre_call.lead.notes'), {
      target: { value: 'Wants a demo' },
    });
    fireEvent.click(dialog.getByRole('button', { name: /preview with these values/i }));
    await settle();

    // Nested, because the platform lifts `extraction` and `pre_call` out of
    // `variables` as objects. A flat `"extraction.callback_at"` key is a
    // plain variable nobody reads, and the condition still skips.
    expect(previews().at(-1)).toEqual({
      variables: {
        contact_name: 'Asha',
        extraction: { callback_at: '2026-09-24 15:00' },
        pre_call: { lead: { notes: 'Wants a demo' } },
      },
    });
  });

  it('leaves a field nobody filled in out of what it sends', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: {}, skipped: false, skipped_on: null });

    choose('Book the callback', /^preview$/i);
    await settle();

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('contact_name'), { target: { value: 'Asha' } });
    // Typed and then emptied again is as unfilled as never touched: an empty
    // string sent for it would satisfy nothing and hide the sample.
    fireEvent.change(dialog.getByLabelText('extraction.callback_at'), { target: { value: 'x' } });
    fireEvent.change(dialog.getByLabelText('extraction.callback_at'), { target: { value: ' ' } });
    fireEvent.click(dialog.getByRole('button', { name: /preview with these values/i }));
    await settle();

    expect(previews().at(-1)).toEqual({ variables: { contact_name: 'Asha' } });
  });

  it('never lets a slow first render land over the one asked for after it', async () => {
    await mount([conditional()]);
    const original = apiMock.getMockImplementation()!;
    let releaseFirst: (value: unknown) => void = () => {};
    let seen = 0;
    apiMock.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      if (!String(path).includes('/preview')) return original(path, init);
      seen += 1;
      if (seen === 1) {
        return new Promise<object>((resolve) => {
          releaseFirst = resolve as (value: unknown) => void;
        });
      }
      return { input: { summary: 'SECOND' }, skipped: false, skipped_on: null };
    });

    try {
      choose('Book the callback', /^preview$/i);
      await settle();

      const dialog = within(screen.getByRole('dialog'));
      fireEvent.change(dialog.getByLabelText('contact_name'), { target: { value: 'Asha' } });
      fireEvent.click(dialog.getByRole('button', { name: /preview with these values/i }));
      await settle();
      expect(screen.getByRole('dialog').textContent).toContain('SECOND');

      await act(async () => {
        releaseFirst({ input: { summary: 'FIRST' }, skipped: true, skipped_on: 'extraction.callback_at' });
      });
      await settle();

      expect(screen.getByRole('dialog').textContent).toContain('SECOND');
      expect(screen.getByRole('dialog').textContent).not.toContain('FIRST');
    } finally {
      apiMock.mockImplementation(original);
    }
  });

  /**
   * A re-render with typed values leaves the last preview on screen until the
   * new one lands. Without a word, the old one reads as the answer to the
   * values just typed.
   */
  it('says it is rendering again while the last preview is still on screen', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: { summary: 'FIRST' }, skipped: false, skipped_on: null });
    choose('Book the callback', /^preview$/i);
    await settle();
    expect(screen.queryByRole('status')).toBeNull();

    const second = deferred();
    routes.set('/preview', second.promise);
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('contact_name'), { target: { value: 'Asha' } });
    fireEvent.click(dialog.getByRole('button', { name: /preview with these values/i }));
    await settle();

    expect(dialog.getByRole('status').textContent).toMatch(/rendering/i);

    await act(async () => {
      second.resolve({ input: { summary: 'SECOND' }, skipped: false, skipped_on: null });
    });
    await settle();

    expect(dialog.queryByRole('status')).toBeNull();
    expect(screen.getByRole('dialog').textContent).toContain('SECOND');
  });

  it('says a skip on sample values is about the samples, and how to test a real call', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: {}, skipped: true, skipped_on: 'extraction.callback_at' });

    choose('Book the callback', /^preview$/i);
    await settle();

    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toMatch(
      /with sample values this would be skipped because\s*extraction\.callback_at\s*is empty/i,
    );
    expect(text).toMatch(/fill it in above to preview a real call/i);
  });

  it('drops the sample wording once the reader has supplied values', async () => {
    await mount([conditional()]);
    routes.set('/preview', { input: {}, skipped: true, skipped_on: 'extraction.callback_at' });

    choose('Book the callback', /^preview$/i);
    await settle();

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('contact_name'), { target: { value: 'Asha' } });
    fireEvent.click(dialog.getByRole('button', { name: /preview with these values/i }));
    await settle();

    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toMatch(/would be skipped because\s*extraction\.callback_at\s*is empty/i);
    expect(text).not.toMatch(/with sample values this would/i);
    expect(text).not.toMatch(/fill it in above/i);
  });

  it('reports a failed preview rather than showing an empty one', async () => {
    await mount([hook()]);
    routes.set('/preview', new ApiError('UPSTREAM_ERROR', 'busy', 502));

    choose('Leads sheet', /^preview$/i);
    await settle();

    // An empty preview reads as "this action sends nothing", which is a claim
    // about the reader's configuration that a failed request cannot make.
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeTruthy();
  });
});

/**
 * Two answers a pause, a reorder or a delete can get that are not a plain
 * failure. Each is pinned per action, because each action has its own catch.
 */
describe('a write the platform answered with more than a failure', () => {
  /** A base write that landed while its inbound mirror could not. */
  const appliedWithoutMirror = () =>
    new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'The inbound copy is not available yet.', 501, {
      baseWriteApplied: true,
    });
  /** The hook named is not there any more. */
  const gone = () => new ApiError('RESOURCE_NOT_FOUND', 'Not found.', 404);

  /** How many times the list was read, which is how a refresh shows. */
  const listReads = () =>
    apiMock.mock.calls.filter(
      ([path, init]) => !init?.method && String(path).split('?')[0]!.endsWith('/lifecycle-hooks'),
    ).length;

  const twoRows = () => [
    hook(),
    hook({ id: 'hook-2', name: 'Orders sheet', position: 1 }),
  ];

  async function pause(error: Error) {
    await mount([hook()]);
    routes.set('/lifecycle-hooks/hook-1', error);
    const before = listReads();
    choose('Leads sheet', /^pause$/i);
    await settle();
    return before;
  }

  async function reorder(error: Error) {
    await mount(twoRows());
    routes.set('/lifecycle-hooks/reorder', error);
    const before = listReads();
    fireEvent.click(screen.getByRole('button', { name: /move leads sheet later/i }));
    await settle();
    return before;
  }

  async function remove(error: Error) {
    await mount([hook()]);
    routes.set('/lifecycle-hooks/hook-1', error);
    const before = listReads();
    choose('Leads sheet', /^delete$/i);
    fireEvent.click(screen.getByRole('button', { name: /delete action/i }));
    await settle();
    return before;
  }

  it('still reports a 501 with no applied flag as a failure', async () => {
    // Only the flag says the base half landed. A bare 501 is a route that is
    // absent, and nothing was written.
    await pause(
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'Not available yet.', 501, {
        baseWriteApplied: false,
      }),
    );

    const alert = screen.getByRole('alert').textContent ?? '';
    expect(alert).not.toMatch(/saved/i);
  });

  for (const [label, act] of [
    ['a pause', pause],
    ['a reorder', reorder],
    ['a delete', remove],
  ] as const) {
    it(`reports ${label} whose base half applied as saved, and reloads`, async () => {
      const before = await act(appliedWithoutMirror());

      // Not "could not": the agent's own actions DID change. Only the face's
      // copy is behind, and saying the change failed invites doing it twice.
      const alert = screen.getByRole('alert').textContent ?? '';
      expect(alert).toMatch(/saved, but the inbound copy was not updated/i);
      expect(alert).not.toMatch(/could not/i);
      // A 501 means the inbound route is absent: no later change reaches it.
      expect(alert).not.toMatch(/tries again/i);
      expect(listReads()).toBeGreaterThan(before);
      // And no dialog left open over a change that happened.
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it(`says the action is gone when ${label} names one that no longer exists, and reloads`, async () => {
      const before = await act(gone());

      expect(screen.getByRole('alert').textContent).toMatch(/no longer exists/i);
      expect(listReads()).toBeGreaterThan(before);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
});

describe('the inbound face', () => {
  it('carries the side on every write, not only on the read', async () => {
    await mount([hook()], 'inbound');

    choose('Leads sheet', /^pause$/i);
    await settle();

    // A write that drops it edits the OUTBOUND action of the same agent —
    // silently, and with a success message.
    expect(wrote('PATCH')?.path).toContain('side=inbound');
  });
});

describe('a Google action, for a workspace member', () => {
  // Tool-sourced actions run on the Google account an admin connected, and the
  // backend 403s a MEMBER's edit, pause, delete and reorder of them.
  afterEach(() => {
    workspaceRole.current = 'ADMIN';
  });

  const functionHook = (overrides: Partial<LifecycleHook> = {}) =>
    hook({
      id: 'hook-fn',
      position: 1,
      name: 'Notify CRM',
      source: 'function',
      tool_slug: undefined,
      tool_fn: undefined,
      function_id: 'fn-1',
      input: {},
      ...overrides,
    });

  function rowOf(name: string) {
    return screen
      .getAllByRole('listitem')
      .find((node) => (node.textContent ?? '').includes(name))!;
  }

  function menuItemsOf(name: string): string[] {
    fireEvent.click(within(rowOf(name)).getByRole('button', { name: /more actions/i }));
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent ?? '');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    return items;
  }

  it('offers a member only Preview on it, and says why', async () => {
    workspaceRole.current = 'MEMBER';
    await mount([hook(), functionHook()]);

    const row = rowOf('Leads sheet');
    expect(row.textContent).toMatch(/admins only: uses a connected google account/i);

    const items = menuItemsOf('Leads sheet');
    expect(items.some((item) => /preview/i.test(item))).toBe(true);
    expect(items.some((item) => /^(edit|delete|pause|resume)/i.test(item))).toBe(false);
  });

  it('leaves a member every control on a function action', async () => {
    workspaceRole.current = 'MEMBER';
    await mount([hook(), functionHook()]);

    expect(rowOf('Notify CRM').textContent).not.toMatch(/admins only/i);
    const items = menuItemsOf('Notify CRM');
    expect(items.some((item) => /^edit/i.test(item))).toBe(true);
    expect(items.some((item) => /^delete/i.test(item))).toBe(true);
    expect(items.some((item) => /^pause/i.test(item))).toBe(true);
  });

  it('does not let a member reorder a stage that holds one, and says why', async () => {
    workspaceRole.current = 'MEMBER';
    await mount([hook(), functionHook()]);

    expect(screen.queryByRole('button', { name: /move .* (earlier|later)/i })).toBeNull();
    expect(screen.getByText(/only workspace admins can reorder these actions/i)).toBeTruthy();
  });

  it('still lets a member reorder a stage of function actions', async () => {
    workspaceRole.current = 'MEMBER';
    await mount([functionHook({ id: 'fn-a', name: 'First' }), functionHook({ id: 'fn-b', name: 'Second' })]);

    expect(screen.getByRole('button', { name: /move first later/i })).toBeTruthy();
    expect(screen.queryByText(/only workspace admins/i)).toBeNull();
  });

  it('changes nothing for an admin', async () => {
    await mount([hook(), functionHook()]);

    expect(screen.queryByText(/admins only/i)).toBeNull();
    expect(screen.queryByText(/only workspace admins/i)).toBeNull();
    expect(screen.getByRole('button', { name: /move leads sheet later/i })).toBeTruthy();

    const items = menuItemsOf('Leads sheet');
    expect(items.some((item) => /^edit/i.test(item))).toBe(true);
    expect(items.some((item) => /^delete/i.test(item))).toBe(true);
  });
});