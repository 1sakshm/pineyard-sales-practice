import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GridCell, GridList, GridRow, RowLink } from '@/components/agents/grid-list';
import { AgentsList } from '@/components/agents/agents-list';
import { Switch } from '@/components/agents/switch';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { ApiError } from '@/lib/api';
import type { Agent } from '@/lib/types';

// The list now draws an Orb mark before each name; jsdom has no WebGL, so the
// Orb and drei's texture preload are stubbed here. The mark's own behaviour
// is covered in test/agent-mark.test.tsx.
vi.mock('@/components/ui/orb', () => ({ Orb: () => null }));
vi.mock('@react-three/drei', () => ({ useTexture: { preload: () => {} } }));

const TEMPLATE = '1fr 120px';

describe('GridList', () => {
  it('lays the header and its rows out on the same template', () => {
    render(
      <GridList
        label="Agents"
        template={TEMPLATE}
        columns={[{ key: 'name', label: 'Agent' }, { key: 'status', label: 'Status' }]}
      >
        <GridRow template={TEMPLATE}>
          <GridCell>Reception</GridCell>
          <GridCell>Active</GridCell>
        </GridRow>
      </GridList>,
    );

    const rows = screen.getAllByRole('row');
    // A column can never drift between the heading and the thing it names,
    // because there is only one template.
    for (const row of rows) {
      expect((row as HTMLElement).style.gridTemplateColumns).toBe(TEMPLATE);
    }
  });

  it('keeps table semantics without table elements', () => {
    render(
      <GridList label="Agents" template={TEMPLATE} columns={[{ key: 'name', label: 'Agent' }]}>
        <GridRow template={TEMPLATE}>
          <GridCell>Reception</GridCell>
        </GridRow>
      </GridList>,
    );

    // `grid` rather than `table`: these cells hold switches, selects and
    // buttons, and a static table is not the container for focusable content.
    expect(screen.getByRole('grid', { name: 'Agents' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Agent' })).toBeTruthy();
    expect(screen.getByRole('gridcell', { name: 'Reception' })).toBeTruthy();
  });

  // Rendered the way the agents list renders it — with a row link. The
  // version of this test without one passed while every row in the real list
  // reported itself as a row and not as a link.
  it('leaves a row link announced as a link', () => {
    render(
      <GridList label="Agents" template={TEMPLATE} columns={[{ key: 'name', label: 'Agent' }]}>
        <GridRow template={TEMPLATE} interactive>
          <GridCell>
            <RowLink href="/agents/a1">Reception</RowLink>
          </GridCell>
        </GridRow>
      </GridList>,
    );

    // The regression this guards: `role="row"` on the anchor replaced its link
    // role, so the only way into an agent vanished from the screen reader's
    // list of links — one of the primary ways people navigate a page.
    const link = screen.getByRole('link', { name: 'Reception' });
    expect(link.getAttribute('href')).toBe('/agents/a1');
    // Still one header row and one body row: the link did not become the row.
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('names a column whose header is deliberately blank', () => {
    render(
      <GridList
        label="Sources"
        template={TEMPLATE}
        columns={[
          { key: 'name', label: 'Source' },
          { key: 'actions', label: '', srLabel: 'Actions' },
        ]}
      >
        <GridRow template={TEMPLATE}>
          <GridCell>pricing.pdf</GridCell>
          <GridCell>x</GridCell>
        </GridRow>
      </GridList>,
    );

    // A blank header still has to announce as something, or the cells under it
    // are read as belonging to a column with no name.
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeTruthy();
  });
});

describe('a row that navigates', () => {
  const agents: Agent[] = [
    {
      id: 'a-1',
      name: 'Reception',
      agent_type: 'inbound',
      status: 'active',
      voice: 'Anisha',
      language: 'en',
      document_count: 2,
      last_synced_at: null,
    },
  ];

  it('exposes the agent as a real link, not as a row pretending to be one', () => {
    render(<AgentsList agents={agents} />);

    // `role="row"` on the anchor would replace its link role: the only way
    // into an agent would vanish from the screen reader's list of links, which
    // is one of the primary ways people move around a page.
    const link = screen.getByRole('link', { name: 'Reception' });
    expect(link.getAttribute('href')).toBe('/agents/a-1');
  });

  it('still reports one row per agent', () => {
    render(<AgentsList agents={agents} />);

    // Header row plus the agent's — the link inside a cell does not add or
    // remove rows.
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });
});

describe('Switch', () => {
  it('is a real checkbox, so the keyboard works without reimplementation', () => {
    const onChange = vi.fn();
    render(<Switch label="Google Sheets" checked={false} onChange={onChange} />);

    const control = screen.getByRole('switch', { name: 'Google Sheets' });
    fireEvent.click(control);

    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('cannot be changed while its own change is in flight', () => {
    render(<Switch label="Google Sheets" checked={false} onChange={vi.fn()} pending />);

    // Asserted on the control rather than by simulating a click:
    // `fireEvent.click` dispatches the event directly, which is something a
    // real user cannot do to a disabled input, so it would prove nothing.
    const control = screen.getByRole('switch', { name: 'Google Sheets' }) as HTMLInputElement;
    expect(control.disabled).toBe(true);
  });

  it('announces the pending state rather than only drawing it', () => {
    render(<Switch label="Google Sheets" checked onChange={vi.fn()} pending />);

    // The spinner is decorative, so `aria-busy` is the only thing carrying
    // "still working" to someone who cannot see it turn. Asserting on the
    // spinner's class instead would pass with nothing announced at all.
    const control = screen.getByRole('switch', { name: 'Google Sheets' });
    expect(control.getAttribute('aria-busy')).toBe('true');
  });

  it('lets an external label name it, without competing for the name', () => {
    render(
      <>
        <label htmlFor="s-1">Record calls</label>
        <Switch id="s-1" label="Record calls" checked={false} onChange={vi.fn()} />
      </>,
    );

    const control = screen.getByRole('switch', { name: 'Record calls' });
    // No `aria-label` when a real label element is doing the naming, so the
    // two can never drift into disagreeing.
    expect(control.hasAttribute('aria-label')).toBe(false);
  });
});

describe('ConfirmDialog', () => {
  it('closes when the action succeeds', async () => {
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        title="Remove from workspace"
        confirmLabel="Remove"
        onConfirm={() => Promise.resolve()}
        onClose={onClose}
      >
        This returns the agent to the pool.
      </ConfirmDialog>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('stays open and names the reason when the action fails', async () => {
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        title="Remove from workspace"
        confirmLabel="Remove"
        onConfirm={() =>
          Promise.reject(
            new ApiError('AGENT_IN_USE', 'This agent is used by Winter outreach.', 409),
          )
        }
        onClose={onClose}
      >
        This returns the agent to the pool.
      </ConfirmDialog>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    // Closing on failure would make the reader repeat the whole action just to
    // find out why it did not work.
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Winter outreach');
    expect(onClose).not.toHaveBeenCalled();
  });
});
