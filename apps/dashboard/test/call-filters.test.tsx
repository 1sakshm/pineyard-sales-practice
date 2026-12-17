import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { CallFilters, EMPTY_FILTERS } from '@/components/calls/call-filters';
import type { Campaign } from '@/lib/types';
import { fillSegments, segmentsText, stubReactAria } from './helpers/react-aria-stubs';

beforeAll(stubReactAria);

const campaign = (id: string, name: string) => ({ id, name }) as Campaign;
const CAMPAIGNS = [
  campaign('cmp_1', 'Spring renewals'),
  campaign('cmp_2', 'Summer win-back'),
  campaign('cmp_3', 'Winter outreach'),
];

function setup(values: Partial<typeof EMPTY_FILTERS> = {}, onChange = vi.fn()) {
  render(
    <CallFilters
      values={{ ...EMPTY_FILTERS, ...values }}
      agents={[]}
      campaigns={CAMPAIGNS}
      onChange={onChange}
      onClear={vi.fn()}
    />,
  );
  return onChange;
}

describe('choosing a status or an outcome', () => {
  it('offers the known values rather than making them be guessed at', () => {
    // A bare text field put the burden of the carrier's spelling on the reader
    // — `no_answer` or `no answer` or `No Answer` — and a wrong guess returns
    // an empty list that looks exactly like a fact about their calls.
    setup();

    fireEvent.click(screen.getByRole('combobox', { name: /status/i }));

    expect(screen.getByRole('option', { name: 'Completed' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'No answer' })).toBeTruthy();
  });

  it('commits a pick at once — a choice from a list is a finished thought', () => {
    // No debounce here, unlike the text field this replaced: the reason to wait
    // was a half-typed word, and picking from a list does not have one.
    const onChange = setup();

    fireEvent.click(screen.getByRole('combobox', { name: /status/i }));
    fireEvent.click(screen.getByRole('option', { name: 'No answer' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    // The carrier's own spelling, not the label. The API matches on the former.
    expect(onChange.mock.calls[0][0].status).toBe('no_answer');
  });

  it('still accepts a carrier value nobody listed', () => {
    // The set grows without this dashboard deploying, so the escape hatch is
    // the whole reason this is not a plain <select>.
    const onChange = setup();

    fireEvent.click(screen.getByRole('combobox', { name: /outcome/i }));
    const search = screen.getByRole('textbox');
    fireEvent.change(search, { target: { value: 'carrier_specific' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].disposition).toBe('carrier_specific');
  });

  it('offers a way back to no filter at all', () => {
    const onChange = setup({ status: 'busy' });

    fireEvent.click(screen.getByRole('combobox', { name: /status/i }));
    fireEvent.click(screen.getByRole('option', { name: /any status/i }));

    expect(onChange.mock.calls[0][0].status).toBe('');
  });

});

describe('choosing dates', () => {
  it('shows the range the link carries', () => {
    setup({ from: '2026-08-27', to: '2026-09-02' });

    expect(segmentsText(screen.getByTestId('filter-dates-start'))).toBe('8/27/2026');
    expect(segmentsText(screen.getByTestId('filter-dates-end'))).toBe('9/2/2026');
  });

  it('commits both bounds as plain days in one change', async () => {
    // Two edits would apply a half-range in between, and each is a listing
    // request the backend walks two thousand rows for.
    const onChange = setup();

    await fillSegments(screen.getByTestId('filter-dates-start'));
    await fillSegments(screen.getByTestId('filter-dates-end'));

    const last = onChange.mock.calls.at(-1)![0];
    expect(last.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(last.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('clears both bounds together', () => {
    const onChange = setup({ from: '2026-08-27', to: '2026-09-02', status: 'busy' });

    fireEvent.click(screen.getByRole('button', { name: 'Clear dates' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toMatchObject({ from: '', to: '', status: 'busy' });
  });
});

describe('choosing a campaign', () => {
  it('filters the campaigns by name and commits the picked id', async () => {
    const onChange = setup();
    const input = screen.getByRole('combobox', { name: 'Campaign' });

    await act(async () => {
      input.focus();
    });
    await act(async () => {
      fireEvent.input(input, { target: { value: 'win' } });
    });

    const listbox = await screen.findByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Summer win-back', 'Winter outreach']);

    await act(async () => {
      fireEvent.click(options[0]);
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    // The id, not the name — the same value the select wrote.
    expect(onChange.mock.calls[0][0].campaignId).toBe('cmp_2');
  });

  it('shows the campaign a link names, and offers a way back to all of them', async () => {
    const onChange = setup({ campaignId: 'cmp_3' });
    const input = screen.getByRole('combobox', { name: 'Campaign' }) as HTMLInputElement;
    expect(input.value).toBe('Winter outreach');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /show suggestions/i }));
    });
    const listbox = await screen.findByRole('listbox');
    await act(async () => {
      fireEvent.click(within(listbox).getByRole('option', { name: 'All campaigns' }));
    });

    expect(onChange.mock.calls[0][0].campaignId).toBe('');
  });

  it('does not drop the filter when the input is emptied to retype a name', async () => {
    // React Stately reports a cleared selection the moment an uncontrolled
    // input empties. Select-all and Backspace is how a name gets retyped, and
    // it must not write the URL, fire a listing request, or reset the text.
    const onChange = setup({ campaignId: 'cmp_3' });
    const input = screen.getByRole('combobox', { name: 'Campaign' }) as HTMLInputElement;

    await act(async () => {
      input.focus();
    });
    await act(async () => {
      fireEvent.input(input, { target: { value: '' } });
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('');

    await act(async () => {
      fireEvent.input(input, { target: { value: 'Su' } });
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('Su');

    const listbox = await screen.findByRole('listbox');
    await act(async () => {
      fireEvent.click(within(listbox).getByRole('option', { name: 'Summer win-back' }));
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].campaignId).toBe('cmp_2');
    expect(input.value).toBe('Summer win-back');
  });

  it('puts the selection’s name back when the field is left with the text half-typed', async () => {
    const onChange = setup({ campaignId: 'cmp_3' });
    const input = screen.getByRole('combobox', { name: 'Campaign' }) as HTMLInputElement;

    await act(async () => {
      input.focus();
    });
    await act(async () => {
      fireEvent.input(input, { target: { value: 'Win' } });
    });
    await act(async () => {
      input.blur();
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('Winter outreach');
  });
});
