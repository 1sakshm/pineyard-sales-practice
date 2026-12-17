import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ComboFilter } from '@/components/calls/combo-filter';

const OPTIONS = ['completed', 'no_answer', 'busy', 'failed'];

function open() {
  fireEvent.click(screen.getByRole('combobox'));
}

describe('ComboFilter', () => {
  it('offers the known values as options instead of making them be typed', () => {
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={() => {}} />);
    open();

    expect(screen.getByRole('option', { name: 'Completed' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'No answer' })).toBeTruthy();
  });

  it('commits the raw value, not the label it displays', () => {
    // The API matches on the carrier's own word. Sending "No answer" where it
    // expects "no_answer" filters to nothing and looks like there were none.
    const onCommit = vi.fn();
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={onCommit} />);
    open();
    fireEvent.click(screen.getByRole('option', { name: 'No answer' }));

    expect(onCommit).toHaveBeenCalledWith('no_answer');
  });

  it('still accepts a value nobody listed', () => {
    // The whole reason this was free text: carrier vocabularies grow without
    // this dashboard deploying, and a closed dropdown would make a real
    // disposition unfilterable.
    const onCommit = vi.fn();
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={onCommit} />);
    open();

    const search = screen.getByRole('textbox');
    fireEvent.change(search, { target: { value: 'carrier_specific' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(onCommit).toHaveBeenCalledWith('carrier_specific');
  });

  it('narrows the list as the reader types, without hiding the escape hatch', () => {
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={() => {}} />);
    open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ans' } });

    expect(screen.getByRole('option', { name: 'No answer' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Completed' })).toBeNull();
  });

  it('says so when nothing matches, and still offers to use what was typed', () => {
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={() => {}} />);
    open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'zzz' } });

    expect(screen.getByText(/use “zzz”/i)).toBeTruthy();
  });

  it('shows the current value, humanised, when one is set', () => {
    render(
      <ComboFilter id="status" label="Status" value="no_answer" options={OPTIONS} onCommit={() => {}} />,
    );

    expect(screen.getByRole('combobox').textContent).toContain('No answer');
  });

  it('offers a way back to no filter at all', () => {
    const onCommit = vi.fn();
    render(
      <ComboFilter id="status" label="Status" value="busy" options={OPTIONS} onCommit={onCommit} />,
    );
    open();
    fireEvent.click(screen.getByRole('option', { name: /any status/i }));

    expect(onCommit).toHaveBeenCalledWith('');
  });

  it('closes on Escape without committing anything', () => {
    const onCommit = vi.fn();
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={onCommit} />);
    open();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('includes a value that is set but absent from the known list', () => {
    // A filter restored from a shared link may name a carrier value this build
    // has never heard of. It must still show as the current selection.
    render(
      <ComboFilter id="status" label="Status" value="weird_one" options={OPTIONS} onCommit={() => {}} />,
    );

    expect(screen.getByRole('combobox').textContent).toContain('Weird one');
  });
});

describe('ComboFilter accessibility', () => {
  it('names the listbox it controls, as the combobox role requires', () => {
    render(<ComboFilter id="status" label="Status" value="" options={OPTIONS} onCommit={() => {}} />);

    const control = screen.getByRole('combobox');
    expect(control.getAttribute('aria-expanded')).toBe('false');

    open();
    expect(control.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);
    expect(control.getAttribute('aria-expanded')).toBe('true');
  });
});
