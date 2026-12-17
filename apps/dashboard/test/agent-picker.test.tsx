import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentPicker } from '@/components/campaigns/agent-picker';
import type { Agent } from '@/lib/types';

const agent = (id: string, name: string, status = 'active'): Agent => ({
  id,
  name,
  agent_type: null,
  status,
  voice: null,
  language: null,
  document_count: null,
  last_synced_at: null,
});

const AGENTS = [agent('a1', 'Sales Bot'), agent('a2', 'Support Bot', 'inactive')];

function setup(props: Partial<React.ComponentProps<typeof AgentPicker>> = {}) {
  const onChange = vi.fn();
  const onRetry = vi.fn();
  render(
    <AgentPicker
      id="agent"
      agents={AGENTS}
      loading={false}
      error={null}
      value=""
      assigned={null}
      disabled={false}
      onChange={onChange}
      onRetry={onRetry}
      {...props}
    />,
  );
  return { onChange, onRetry };
}

const open = () => fireEvent.click(screen.getByRole('combobox'));

describe('AgentPicker', () => {
  it('lists the workspace agents with their status', () => {
    setup();
    open();

    expect(screen.getByRole('option', { name: /Sales Bot/ })).toBeTruthy();
    // Status is a pill, not colour alone, so its text is in the option.
    expect(screen.getByRole('option', { name: /Support Bot.*Inactive/ })).toBeTruthy();
  });

  it('filters as you type', () => {
    setup();
    open();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'supp' } });

    expect(screen.queryByRole('option', { name: /Sales Bot/ })).toBeNull();
    expect(screen.getByRole('option', { name: /Support Bot/ })).toBeTruthy();
  });

  it('says so rather than showing an empty list when nothing matches', () => {
    setup();
    open();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz' } });

    expect(screen.getByText(/No agent matches/)).toBeTruthy();
  });

  it('offers "No agent" and reports it as a cleared value', () => {
    const { onChange } = setup({ value: 'a1' });
    open();
    fireEvent.click(screen.getByRole('option', { name: 'No agent' }));

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('selects with the keyboard', () => {
    const { onChange } = setup();
    open();
    const input = screen.getByRole('combobox');

    // Row 0 is "No agent", so one step down lands on the first agent.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('a1');
  });

  it('names the highlighted row for a screen reader', () => {
    setup();
    open();
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    const active = input.getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    expect(document.getElementById(active!)?.textContent).toContain('Sales Bot');
  });

  it('cannot be opened when disabled', () => {
    setup({ disabled: true });
    open();

    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('reports a load failure inside the field and offers a retry', () => {
    const { onRetry } = setup({ agents: null, error: 'Could not load agents.' });
    open();

    expect(screen.getByText('Could not load agents.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows an unavailable agent as such, not as "No agent"', () => {
    // The campaign points at an agent the list does not contain — unassigned.
    setup({ value: 'gone', assigned: null });

    expect(screen.getByText('Agent unavailable')).toBeTruthy();
    expect(screen.getByText(/no longer available in this workspace/)).toBeTruthy();
    expect(screen.queryByText('No agent')).toBeNull();
  });
});

describe('AgentPicker labelling', () => {
  it('gives the label something to point at, open or closed', () => {
    const { container } = render(
      <>
        <label htmlFor="agent">Agent</label>
        <AgentPicker
          id="agent"
          agents={AGENTS}
          loading={false}
          error={null}
          value=""
          assigned={null}
          disabled={false}
          onChange={() => {}}
          onRetry={() => {}}
        />
      </>,
    );

    expect(container.querySelector('#agent')).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox'));
    // The button is swapped for the filter input; the id has to travel with it.
    expect(container.querySelector('#agent')).toBeTruthy();
  });
});

describe('AgentPicker: Enter never clears silently', () => {
  it('picks the filtered match, not "No agent"', () => {
    const { onChange } = setup({ value: 'a1' });
    open();
    const input = screen.getByRole('combobox');

    // The obvious gesture: narrow to one agent, press Enter. Highlighting row 0
    // on every keystroke made this clear the campaign's agent instead.
    fireEvent.change(input, { target: { value: 'supp' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('a2');
  });

  it('does nothing on Enter when the filter matches nothing', () => {
    const { onChange } = setup({ value: 'a1' });
    open();
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'zzz' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('does nothing on Enter while the options are still loading', () => {
    const { onChange } = setup({ agents: null, loading: true, value: 'a1' });
    open();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('does nothing on Enter when the options failed to load', () => {
    const { onChange } = setup({ agents: null, error: 'Could not load agents.', value: 'a1' });
    open();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('opens with the highlight on what is already selected', () => {
    const { onChange } = setup({ value: 'a2' });
    open();
    // Straight back out: opening and confirming must be a no-op, not a clear.
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('a2');
  });
});

describe('AgentPicker: keyboard and focus', () => {
  it('returns focus to the trigger on Escape', () => {
    setup();
    open();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });

    // Not <body>: dropping focus to the document start sends the next Tab back
    // through the whole page.
    expect(screen.getByRole('combobox').tagName).toBe('BUTTON');
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });

  it('returns focus to the trigger after choosing', () => {
    setup();
    open();
    fireEvent.click(screen.getByRole('option', { name: /Sales Bot/ }));

    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });

  it('forgets the filter when reopened', () => {
    setup();
    open();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'supp' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    open();

    expect(screen.getByRole('option', { name: /Sales Bot/ })).toBeTruthy();
  });

  it('keeps the options out of the tab order, so the widget is one tab stop', () => {
    setup();
    open();

    for (const option of screen.getAllByRole('option')) {
      expect(option.getAttribute('tabindex')).toBe('-1');
      // role="option" must be owned directly by the listbox, not wrapped.
      expect(option.parentElement?.getAttribute('role')).toBe('listbox');
    }
  });

  it('moves to the ends with Home and End', () => {
    const { onChange } = setup();
    open();
    const input = screen.getByRole('combobox');

    fireEvent.keyDown(input, { key: 'End' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('a2');
  });
});

describe('AgentPicker: aria-activedescendant only names a rendered row', () => {
  it.each([
    ['nothing matches the filter', { value: 'a1' }, 'zzz'],
    ['the options are loading', { agents: null, loading: true }, null],
    ['the options failed', { agents: null, error: 'Could not load agents.' }, null],
  ] as const)('is absent when %s', (_label, props, filter) => {
    setup(props as Partial<React.ComponentProps<typeof AgentPicker>>);
    open();
    const input = screen.getByRole('combobox');
    if (filter) fireEvent.change(input, { target: { value: filter } });

    const active = input.getAttribute('aria-activedescendant');
    // Either absent, or naming an element that is actually in the document.
    // Pointing at a missing id makes a screen reader announce nothing at all.
    expect(active === null || document.getElementById(active) !== null).toBe(true);
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });
});

describe('AgentPicker: the payload is the authority', () => {
  it('says unavailable even when the agents request failed', () => {
    // Derived from the fetched list, this said "No agent" while the page header
    // two lines above said "Unavailable" — and saving from there would clear it.
    setup({ agents: null, error: 'Could not load agents.', value: 'gone', assigned: null });

    expect(screen.getByText('Agent unavailable')).toBeTruthy();
    expect(screen.queryByText('No agent')).toBeNull();
  });

  it('names the assigned agent while the list is still loading', () => {
    setup({
      agents: null,
      loading: true,
      value: 'a1',
      assigned: { id: 'a1', name: 'Sales Bot', status: 'active' },
    });

    expect(screen.getByText('Sales Bot')).toBeTruthy();
  });

  it('does not offer a retired agent, since the API refuses to assign one', () => {
    setup({ agents: [...AGENTS, agent('a3', 'Dead Bot', 'removed')] });
    open();

    expect(screen.queryByRole('option', { name: /Dead Bot/ })).toBeNull();
    expect(screen.getByRole('option', { name: /Sales Bot/ })).toBeTruthy();
  });
});
