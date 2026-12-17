import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { LifecycleHook } from '@/lib/types';

/**
 * The Variables & actions tab: the read-only mirror of what the platform
 * runs around this agent's calls, and where each pre-call variable comes
 * from. The same fail-closed rules as every live tab — a failure is never an
 * empty list, and empty is a normal state with an explanation.
 */

const apiResponses: Array<unknown | Error> = [];

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

const stableApi = async () => {
  const next = apiResponses.shift();
  if (next instanceof Error) throw next;
  return next ?? [];
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi, useUpload: () => stableApi };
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
    name: 'Pre-call sheet lookup',
    source: 'google_sheets · lookup_row',
    expose_as: 'lead',
    supplies: ['contact_name', 'customer_city', 'lead'],
    required: false,
    timeout_ms: 3000,
    enabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  apiResponses.length = 0;
});

afterEach(() => cleanup());

describe('the variables list', () => {
  it('names every declared variable and where its value comes from', async () => {
    apiResponses.push([hook()]);

    render(
      <VariablesTab
        workspaceId="ws-1"
        agentId="a-1"
        variables={['contact_name', 'business_name']}
      />,
    );
    await settle();

    expect(screen.getAllByText('contact_name').length).toBeGreaterThan(0);
    expect(screen.getByText('business_name')).toBeTruthy();
    // contact_name is supplied by the pre-call action; business_name is not,
    // so its value arrives with the call itself.
    const list = screen.getByRole('list', { name: 'Variables' });
    expect(within(list).getByText('Pre-call sheet lookup')).toBeTruthy();
    expect(screen.getByText('Supplied at call start')).toBeTruthy();
  });

  it('says so when the agent declares no variables', async () => {
    apiResponses.push([]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText(/No variables declared/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the pre-call and post-call action lists', () => {
  it('shows each action with its stage, source and run facts', async () => {
    apiResponses.push([
      hook(),
      hook({
        id: 'hook-2',
        stage: 'post_call',
        name: 'Log to sheet',
        source: 'google_sheets · append_row',
        expose_as: null,
        supplies: [],
        enabled: false,
      }),
    ]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('Pre-call sheet lookup')).toBeTruthy();
    expect(screen.getByText('google_sheets · lookup_row')).toBeTruthy();
    expect(screen.getByText('Log to sheet')).toBeTruthy();
    // A disabled action is shown as off, never hidden: it is still configured
    // on the platform and one click away from running.
    expect(screen.getByText('Off')).toBeTruthy();
  });

  it('marks an action whose failure blocks the call', async () => {
    apiResponses.push([hook({ required: true })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('Required')).toBeTruthy();
  });

  it('says so when the platform runs nothing around the calls', async () => {
    apiResponses.push([]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText(/No pre-call actions/)).toBeTruthy();
    expect(screen.getByText(/No post-call actions/)).toBeTruthy();
  });
});

describe('a tab whose data cannot be loaded', () => {
  it('reports the failure with a retry rather than claiming nothing is configured', async () => {
    apiResponses.push(new ApiError('UPSTREAM_ERROR', 'internal detail', 502));

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={['contact_name']} />);
    await settle();

    expect(screen.getByRole('alert').textContent).toContain('temporarily unavailable');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText(/No pre-call actions/)).toBeNull();
    expect(document.body.textContent).not.toContain('internal detail');
  });
});

describe('the order actions actually run in', () => {
  it('attributes a variable to the earliest action that supplies it, not the first listed', async () => {
    // Two enabled pre-call actions both supply `contact_name`. The payload
    // lists them in the opposite order to the one they run in, and the run
    // order is the only one that answers "where does this value come from".
    apiResponses.push([
      hook({ id: 'h-late', position: 2, name: 'CRM lookup', supplies: ['contact_name'] }),
      hook({ id: 'h-early', position: 1, name: 'Sheet lookup', supplies: ['contact_name'] }),
    ]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={['contact_name']} />);
    await settle();

    const list = screen.getByRole('list', { name: 'Variables' });
    expect(within(list).getByText('Sheet lookup')).toBeTruthy();
    expect(within(list).queryByText('CRM lookup')).toBeNull();
  });

  it('lists the actions in the order they run', async () => {
    apiResponses.push([
      hook({ id: 'h-late', position: 2, name: 'CRM lookup', supplies: [] }),
      hook({ id: 'h-early', position: 1, name: 'Sheet lookup', supplies: [] }),
    ]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    const names = screen.getAllByText(/lookup$/).map((node) => node.textContent);
    expect(names).toEqual(['Sheet lookup', 'CRM lookup']);
  });
});

describe('an action the platform describes incompletely', () => {
  it('says a nameless action is unnamed rather than rendering a blank', async () => {
    apiResponses.push([hook({ name: null, supplies: [] })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('still shows an action whose stage it does not recognise', async () => {
    // Silently dropping it is the exact failure this tab exists to fix.
    apiResponses.push([hook({ stage: 'mid_call', name: 'Something new', supplies: [] })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('Something new')).toBeTruthy();
  });
});

describe('when the actions cannot be read but the variables are already known', () => {
  it('still lists the variables, and says only the provenance is missing', async () => {
    // `variables` rides on the detail payload this page already holds. A
    // failed hooks read costs the provenance labels, not the list — blanking
    // information we have in hand because a *different* request failed is the
    // same fault as rendering a failure as an empty list.
    apiResponses.push(new ApiError('UPSTREAM_ERROR', 'internal detail', 502));

    render(
      <VariablesTab workspaceId="ws-1" agentId="a-1" variables={['contact_name', 'offer_code']} />,
    );
    await settle();

    expect(screen.getByText('contact_name')).toBeTruthy();
    expect(screen.getByText('offer_code')).toBeTruthy();
    // The failure is still reported, with a retry — just not as the whole tab.
    expect(screen.getByRole('alert').textContent).toContain('temporarily unavailable');
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    expect(document.body.textContent).not.toContain('internal detail');
  });
});

describe('a disabled pre-call action', () => {
  it('is not credited with supplying a variable, because it does not run', async () => {
    apiResponses.push([
      hook({ id: 'h-off', enabled: false, name: 'Turned off', supplies: ['contact_name'] }),
    ]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={['contact_name']} />);
    await settle();

    const variables = screen.getByRole('list', { name: 'Variables' });
    expect(within(variables).getByText('Supplied at call start')).toBeTruthy();
    expect(within(variables).queryByText(/Turned off/)).toBeNull();
  });
});

describe('a placeholder the prompt uses twice', () => {
  it('lists it once, rather than once per occurrence', async () => {
    // `agent.variables` is passed through from the platform verbatim — the
    // backend filters the column to strings and does not dedupe it. A name
    // arriving twice is two identical rows under one React key.
    const keyWarnings: string[] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => {
      keyWarnings.push(String(args[0] ?? ''));
      consoleError(...args);
    };

    try {
      apiResponses.push([]);

      render(
        <VariablesTab
          workspaceId="ws-1"
          agentId="a-1"
          variables={['contact_name', 'offer_code', 'contact_name']}
        />,
      );
      await settle();

      const list = screen.getByRole('list', { name: 'Variables' });
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
      expect(keyWarnings.filter((line) => line.includes('same key'))).toEqual([]);
    } finally {
      console.error = consoleError;
    }
  });
});

describe('an action’s timeout', () => {
  it('reads as a legible number of seconds, not a raw division', async () => {
    apiResponses.push([hook({ timeout_ms: 1234, supplies: [] })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('1.2s timeout')).toBeTruthy();
    expect(screen.queryByText('1.234s timeout')).toBeNull();
  });

  it('says under a second rather than printing a fraction of one', async () => {
    apiResponses.push([hook({ timeout_ms: 250, supplies: [] })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('<1s timeout')).toBeTruthy();
  });

  it('leaves a whole number whole', async () => {
    apiResponses.push([hook({ timeout_ms: 3000, supplies: [] })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} />);
    await settle();

    expect(screen.getByText('3s timeout')).toBeTruthy();
  });
});
