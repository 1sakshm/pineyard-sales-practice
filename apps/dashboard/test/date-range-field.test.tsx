import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DateRangeField } from '@/components/ui/date-range-field';
import { fillSegments, segmentsText, stubReactAria } from './helpers/react-aria-stubs';

beforeAll(stubReactAria);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

describe('DateRangeField', () => {
  it('shows a whole range given as plain days', () => {
    render(
      <DateRangeField
        id="range"
        label="Dates"
        value={{ from: '2026-08-27', to: '2026-09-02' }}
        onChange={vi.fn()}
      />,
    );

    expect(segmentsText(screen.getByTestId('range-start'))).toBe('8/27/2026');
    expect(segmentsText(screen.getByTestId('range-end'))).toBe('9/2/2026');
  });

  it('reports a picked range as plain days, never as instants', async () => {
    const onChange = vi.fn();
    render(<DateRangeField id="range" label="Dates" value={{ from: null, to: null }} onChange={onChange} />);

    await fillSegments(screen.getByTestId('range-start'));
    await fillSegments(screen.getByTestId('range-end'));

    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls.at(-1)![0];
    expect(last.from).toMatch(DAY);
    expect(last.to).toMatch(DAY);
  });

  it('offers a named clear control only once there is something to clear', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DateRangeField id="range" label="Dates" value={{ from: null, to: null }} onChange={onChange} />,
    );
    expect(screen.queryByRole('button', { name: 'Clear dates' })).toBeNull();

    rerender(
      <DateRangeField
        id="range"
        label="Dates"
        value={{ from: '2026-08-27', to: '2026-09-02' }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }));

    expect(onChange).toHaveBeenCalledWith({ from: null, to: null });
  });

  it('keeps the clear control for a half range it cannot draw', () => {
    // A hand-edited link with only `from`. The picker shows nothing, but the
    // filter is still applied and the reader still needs a way to drop it.
    render(
      <DateRangeField id="range" label="Dates" value={{ from: '2026-08-27', to: null }} onChange={vi.fn()} />,
    );

    expect(screen.getByRole('button', { name: 'Clear dates' })).toBeTruthy();
    expect(segmentsText(screen.getByTestId('range-start'))).toBe('mm/dd/yyyy');
  });

  it('treats a date the calendar cannot read as no date', () => {
    render(
      <DateRangeField id="range" label="Dates" value={{ from: 'yesterday', to: 'now' }} onChange={vi.fn()} />,
    );

    expect(segmentsText(screen.getByTestId('range-start'))).toBe('mm/dd/yyyy');
  });
});
