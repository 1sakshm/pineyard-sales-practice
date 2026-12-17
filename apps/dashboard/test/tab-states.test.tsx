import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '@/lib/api';

/**
 * The fail-closed rules, tested where they are cheapest to break.
 *
 * The one that matters most: **an unreachable platform is never rendered as an
 * empty list.** "This agent has no documents" is a statement about the
 * customer's agent that would be false, and they would act on it.
 */

const apiResponses: Array<unknown | Error> = [];

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...rest }: { children: React.ReactNode }) => <a {...rest}>{children}</a>,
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

const { KnowledgeTab } = await import('@/components/agents/tab-knowledge');
const { ToolsTab } = await import('@/components/agents/tab-tools');
const { SyncStatusPill } = await import('@/components/agents/sync-status-pill');

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  apiResponses.length = 0;
});

afterEach(() => cleanup());

describe('a tab whose data cannot be loaded', () => {
  it('says the platform is unavailable rather than showing an empty list', async () => {
    apiResponses.push(
      new ApiError('UPSTREAM_ERROR', 'internal detail', 502),
      new ApiError('UPSTREAM_ERROR', 'internal detail', 502),
    );

    render(<KnowledgeTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    expect(screen.getByRole('alert').textContent).toContain('temporarily unavailable');
    // The empty state's wording must not appear: it is a different claim.
    expect(screen.queryByText('No sources yet')).toBeNull();
    // And the backend's own wording never reaches the page.
    expect(document.body.textContent).not.toContain('internal detail');
  });

  it('offers a retry, because the failure is transient', async () => {
    apiResponses.push(new ApiError('UPSTREAM_ERROR', 'x', 502));

    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('a tab with genuinely nothing in it', () => {
  it('reads as empty, not as broken, and names what to do', async () => {
    apiResponses.push([], []);

    render(<KnowledgeTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    expect(screen.getByText('No sources yet')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends a workspace with no integrations to the page that connects one', async () => {
    apiResponses.push([], []);

    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // An empty list here is a normal state with a next step rather than a
    // fault — and the next step is now a page in this product, not a request
    // to somebody else, so the empty state links to it rather than describing
    // it. A reader who has to go and find Settings themselves usually does not.
    expect(screen.getByText('No integrations available yet')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Integrations/i }).getAttribute('href'),
    ).toBe('/settings/integrations');
  });
});

describe('knowledge source sync state', () => {
  it('reports a failed source as failed', async () => {
    apiResponses.push(
      [
        {
          id: 'doc-1',
          name: 'pricing.docx',
          type: 'docx',
          file_size: 100,
          linked_at: null,
          sync_status: 'failed',
          sync_error: 'unreadable',
          removable: true,
          description: null,
          status: null,
          mime_type: null,
          synced_at: null,
        },
      ],
      [],
    );

    render(<KnowledgeTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('reports an unknown state as unknown, never as ready', () => {
    render(<SyncStatusPill status={null} />);

    // Blank or optimistic here would tell the reader the agent can answer from
    // a source it may not be able to read at all.
    expect(screen.getByText('Unknown')).toBeTruthy();
    expect(screen.queryByText('Ready')).toBeNull();
  });

  it('marks a source this workspace did not add as managed rather than hiding it', async () => {
    apiResponses.push(
      [
        {
          id: 'doc-1',
          name: 'staff-handbook.pdf',
          type: 'pdf',
          file_size: 100,
          linked_at: null,
          sync_status: 'synced',
          sync_error: null,
          removable: false,
          description: null,
          status: null,
          mime_type: null,
          synced_at: null,
        },
      ],
      [],
    );

    render(<KnowledgeTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // Shown, because hiding it would make the knowledge base look smaller than
    // it is — but with no control that would fail.
    expect(screen.getByText('staff-handbook.pdf')).toBeTruthy();
    expect(screen.getByText('Managed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});

describe('a tool bound by the Pineyard team', () => {
  it('stays visible, read-only, and says who manages it', async () => {
    apiResponses.push(
      [
        {
          toolSlug: 'google_sheets',
          toolName: 'Google Sheets',
          enabled: true,
          connectionStatus: 'ACTIVE',
          providerEmail: null,
          owned: false,
        },
      ],
      [],
    );

    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // The agent really calls this tool; hiding the row misreports the agent.
    expect(screen.getByText('Google Sheets')).toBeTruthy();
    expect(screen.getByText('Managed by the Pineyard team')).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();
    // Read-only: the workspace does not own the connection, so there is no
    // switch to flip — a control that would only ever fail is worse than none.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('No integrations available yet')).toBeNull();
  });
});

describe('the connection picker failing behind an empty tools list', () => {
  it('is still reported rather than silently absent', async () => {
    apiResponses.push([], new ApiError('UPSTREAM_ERROR', 'x', 502));

    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    expect(screen.getByText('No integrations available yet')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Connections could not be loaded');
  });
});

describe('retrying the tools tab', () => {
  it('reloads the connection picker as well as the list', async () => {
    apiResponses.push(new ApiError('UPSTREAM_ERROR', 'x', 502), []);

    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    apiResponses.push(
      [
        {
          toolSlug: 'google_sheets',
          toolName: 'Google Sheets',
          enabled: true,
          connectionStatus: 'ACTIVE',
          providerEmail: 'a@ws.test',
          owned: true,
        },
      ],
      [
        { id: 'c-1', toolSlug: 'google_sheets', toolName: 'Google Sheets', status: 'ACTIVE', providerEmail: 'a@ws.test' },
        { id: 'c-2', toolSlug: 'google_sheets', toolName: 'Google Sheets', status: 'ACTIVE', providerEmail: 'b@ws.test' },
      ],
    );
    await act(async () => {
      screen.getByRole('button', { name: 'Try again' }).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Two eligible connections make a picker; it can only be here if the
    // retry refetched connections, not just the tools list.
    expect(screen.getByRole('combobox')).toBeTruthy();
  });
});

describe('deleting a knowledge source', () => {
  /** Detaching and deleting a source is two platform writes in a row; the
   *  dialog says what it is waiting on until they land. */
  it('says the delete is in flight inside its dialog', async () => {
    apiResponses.push(
      [
        {
          id: 'doc-1',
          name: 'pricing.docx',
          type: 'docx',
          file_size: 100,
          linked_at: null,
          sync_status: 'ready',
          sync_error: null,
          removable: true,
          description: null,
          status: null,
          mime_type: null,
          synced_at: null,
        },
      ],
      [],
    );
    render(<KnowledgeTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    apiResponses.push(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /delete source/i }));
    });

    expect(screen.getByRole('status').textContent).toMatch(/deleting/i);
  });
});
