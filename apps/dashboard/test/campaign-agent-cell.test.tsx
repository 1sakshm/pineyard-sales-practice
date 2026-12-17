import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AgentCell, agentState } from '@/components/campaigns/agent-cell';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/**
 * The states are the point of this component. "Assigned but gone", "never
 * assigned" and "the API did not say" have different causes and different
 * explanations, and the cell is the only place a reader learns which one they
 * are looking at.
 */
describe('AgentCell', () => {
  it('links an assigned agent to its detail page', () => {
    render(
      <AgentCell campaign={{ agentId: 'a1', agent: { id: 'a1', name: 'Sales', status: 'active' } }} />,
    );

    const link = screen.getByRole('link', { name: 'Sales' });
    expect(link.getAttribute('href')).toBe('/agents/a1');
  });

  it('reads "Not set" when no agent was ever chosen', () => {
    render(<AgentCell campaign={{ agentId: null, agent: null }} />);

    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('reads "Unavailable" — not "Not set" — when the agent left the workspace', () => {
    render(<AgentCell campaign={{ agentId: 'a1', agent: null }} />);

    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.queryByText('Not set')).toBeNull();
  });

  it('never renders an empty cell', () => {
    for (const campaign of [
      { agentId: null, agent: null },
      { agentId: 'a1', agent: null },
      { agentId: 'a1', agent: { id: 'a1', name: 'Sales', status: null } },
    ]) {
      const { container, unmount } = render(<AgentCell campaign={campaign} />);
      expect(container.textContent?.trim()).not.toBe('');
      unmount();
    }
  });
});

/**
 * The deploy-ordering case. An API that predates the `agent` field omits it, so
 * `agent` is `undefined` rather than `null` — and both are falsy. Read by
 * truthiness, every campaign in the product reads "Unavailable" in red and has
 * Start disabled until the backend catches up, with no type error to warn of it.
 */
describe('AgentCell against an API that does not send `agent`', () => {
  const legacy = { agentId: 'a1' } as { agentId: string | null; agent?: null };

  it('is "unknown", not "unavailable"', () => {
    expect(agentState(legacy)).toBe('unknown');
  });

  it('shows the raw id rather than claiming the agent is gone', () => {
    render(<AgentCell campaign={legacy} />);

    expect(screen.getByText('a1')).toBeTruthy();
    expect(screen.queryByText('Unavailable')).toBeNull();
  });

  it('still reads "Not set" when there is no agent id either', () => {
    expect(agentState({ agentId: null })).toBe('unset');
  });

  it('distinguishes all four states', () => {
    expect(agentState({ agentId: 'a1', agent: { id: 'a1', name: 'S', status: null } })).toBe(
      'assigned',
    );
    expect(agentState({ agentId: 'a1', agent: null })).toBe('unavailable');
    expect(agentState({ agentId: null, agent: null })).toBe('unset');
    expect(agentState({ agentId: 'a1' })).toBe('unknown');
  });
});

describe('AgentCell surfaces a status worth seeing', () => {
  it('shows a pill for a non-active status', () => {
    render(
      <AgentCell campaign={{ agentId: 'a1', agent: { id: 'a1', name: 'Sales', status: 'inactive' } }} />,
    );

    expect(screen.getByText('Inactive')).toBeTruthy();
  });

  it('does not clutter the common case', () => {
    render(
      <AgentCell campaign={{ agentId: 'a1', agent: { id: 'a1', name: 'Sales', status: 'active' } }} />,
    );

    expect(screen.queryByText('Active')).toBeNull();
  });
});
