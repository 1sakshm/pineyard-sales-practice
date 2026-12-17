import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ScorecardBuilder, type BuilderInitial } from '@/components/evals/scorecard-builder';
import type { Agent } from '@/lib/types';

const initial: BuilderInitial = {
  name: 'Audit',
  description: null,
  pass_score: 70,
  sections: [{ name: 'Opening', criteria: [{ key: 'greet', question: 'Did it greet?', type: 'yes_no', weight: 10, fatal: false }] }],
  agent_ids: [],
};

const agent = (id: string, name: string) => ({ id, name, status: 'active' }) as unknown as Agent;

afterEach(cleanup);

describe('the scorecard builder', () => {
  it('blocks a save with no agent attached and says why', async () => {
    const onSave = vi.fn(async (_input: unknown) => {});
    render(
      <ScorecardBuilder
        initial={initial}
        agents={[agent('a1', 'Sales'), agent('a2', 'Support')]}
        canEdit
        saveLabel="Create scorecard"
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create scorecard' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getAllByText('Choose at least one agent whose calls this scorecard scores.').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Sales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create scorecard' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ agent_ids: ['a1'] });
  });

  it("ticks the workspace's only agent", async () => {
    const onSave = vi.fn(async (_input: unknown) => {});
    render(
      <ScorecardBuilder initial={initial} agents={[agent('a1', 'Sales')]} canEdit saveLabel="Create scorecard" onSave={onSave} />,
    );
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Sales' }) as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Create scorecard' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ agent_ids: ['a1'] });
  });
});
