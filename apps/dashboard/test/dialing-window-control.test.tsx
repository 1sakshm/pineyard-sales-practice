import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DialingWindow } from '@/components/campaigns/dialing-window';
import { readField, segment, step, stubReactAria } from './helpers/time-field';

beforeAll(stubReactAria);
afterEach(cleanup);

function setup(
  value: { fromTime: string; toTime: string; timezone: string; dialDays?: number[] },
  props: { disabled?: boolean; error?: string | null } = {},
) {
  const onChange = vi.fn();
  render(
    <DialingWindow
      value={value}
      onChange={onChange}
      disabled={props.disabled ?? false}
      error={props.error ?? null}
    />,
  );
  return { onChange };
}

const SET = { fromTime: '09:00', toTime: '18:00', timezone: 'Asia/Kolkata' };
const EMPTY = { fromTime: '', toTime: '', timezone: 'Asia/Kolkata' };

/** The field named `label`. React Aria names both the group and the input
 *  inside it, so the one holding the segments is the inner one. */
const field = (label: RegExp) => screen.getAllByRole('group', { name: label }).at(-1)!;
const zone = () => screen.getByRole('combobox', { name: 'Timezone' }) as HTMLInputElement;

async function pickZone(name: string) {
  await act(async () => {
    fireEvent.click(zone().parentElement!.querySelector('button')!);
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name }));
  });
}

describe('DialingWindow', () => {
  it('reads as a sentence: call between a start and an end, in a zone', () => {
    setup(SET);

    expect(readField(field(/start/i))).toBe('09:00');
    expect(readField(field(/end/i))).toBe('18:00');
    expect(zone().value).toBe('Asia/Kolkata');
  });

  it('shows the live summary of the current window', () => {
    setup(SET);

    expect(screen.getByText(/Calls go out 09:00–18:00 IST/)).toBeTruthy();
  });

  it('says what no window means rather than going blank', () => {
    setup(EMPTY);

    expect(screen.getByText(/may be dialed at any time/i)).toBeTruthy();
  });

  it('writes both ends from one preset click', () => {
    const { onChange } = setup(EMPTY);

    fireEvent.click(screen.getByRole('button', { name: /business hours/i }));

    // One change carrying both, not two. Two would let a re-render land between
    // them and briefly hold a half window that fails its own validation.
    expect(onChange).toHaveBeenCalledWith({ fromTime: '09:00', toTime: '18:00' });
  });

  it('fills the fields from each preset', () => {
    const { onChange } = setup(EMPTY);

    fireEvent.click(screen.getByRole('button', { name: /extended/i }));
    expect(onChange).toHaveBeenLastCalledWith({ fromTime: '08:00', toTime: '21:00' });

    fireEvent.click(screen.getByRole('button', { name: /all day/i }));
    expect(onChange).toHaveBeenLastCalledWith({ fromTime: '00:00', toTime: '23:30' });
  });

  it('empties both ends from Clear', () => {
    const { onChange } = setup(SET);

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));

    expect(onChange).toHaveBeenCalledWith({ fromTime: '', toTime: '' });
  });

  it('shows a stored off-grid time as it is rather than rewriting it', () => {
    setup({ ...SET, fromTime: '09:15' });

    expect(readField(field(/start/i))).toBe('09:15');
  });

  it('writes each end back as the HH:MM the API stores', async () => {
    const { onChange } = setup(SET);

    await step(field(/start/i), 'hour', 'up');
    expect(onChange).toHaveBeenLastCalledWith({ fromTime: '10:00' });

    // The minute wraps within its hour, as a spinbutton does.
    await step(field(/end/i), 'minute', 'down');
    expect(onChange).toHaveBeenLastCalledWith({ toTime: '18:59' });
  });

  it('is 24-hour: the hour segment runs to 23, never to a meridiem', () => {
    setup(SET);

    const hour = segment(field(/end/i), 'hour');
    expect(hour.getAttribute('aria-valuemax')).toBe('23');
    expect(field(/end/i).querySelector('[data-type="dayPeriod"]')).toBeNull();
  });

  it('writes the zone back as its IANA id', async () => {
    const { onChange } = setup(SET);

    await pickZone('Asia/Dubai');

    expect(onChange).toHaveBeenLastCalledWith({ timezone: 'Asia/Dubai' });
  });

  it('keeps "no zone" reachable, and writes it as the empty string', async () => {
    const { onChange } = setup(SET);

    await pickZone('Not set');

    expect(onChange).toHaveBeenLastCalledWith({ timezone: '' });
  });

  it('shows "Not set" for a campaign with no zone', () => {
    setup({ ...SET, timezone: '' });

    expect(zone().value).toBe('Not set');
  });

  it('shows a validation error and ties it to the controls', () => {
    setup(SET, { error: 'The start time must be before the end time.' });

    const message = screen.getByRole('alert');
    expect(message.textContent).toMatch(/must be before/i);

    const start = field(/start/i);
    expect(start.getAttribute('aria-describedby')).toContain(message.id);
    expect(segment(start, 'hour').getAttribute('aria-invalid')).toBe('true');
    expect(zone().getAttribute('aria-describedby')).toContain(message.id);
  });

  it('disables every control, presets included, when editing is not allowed', () => {
    setup(SET, { disabled: true });

    expect(field(/start/i).getAttribute('aria-disabled')).toBe('true');
    expect(field(/end/i).getAttribute('aria-disabled')).toBe('true');
    expect(zone().disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: /business hours/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

/**
 * Which days a campaign calls on.
 *
 * The control is stateless — value in, patch out — so what is asserted here is
 * the patch, not what the boxes look like afterwards.
 */
describe('the days row', () => {
  it('draws a box per weekday, all ticked when nothing is restricted', () => {
    setup({ ...SET, dialDays: [0, 1, 2, 3, 4, 5, 6] });

    for (const day of ['Monday', 'Friday', 'Saturday', 'Sunday']) {
      expect((screen.getByRole('checkbox', { name: day }) as HTMLInputElement).checked).toBe(true);
    }
  });

  it('shows a restricted week as it is stored', () => {
    setup({ ...SET, dialDays: [1, 2, 3, 4, 5] });

    expect((screen.getByRole('checkbox', { name: 'Monday' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Sunday' }) as HTMLInputElement).checked).toBe(false);
  });

  it('sends the whole week back when a day is unticked', () => {
    const { onChange } = setup({ ...SET, dialDays: [0, 1, 2, 3, 4, 5, 6] });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Sunday' }));

    expect(onChange).toHaveBeenCalledWith({ dialDays: [1, 2, 3, 4, 5, 6] });
  });

  it('ticks a day back on', () => {
    const { onChange } = setup({ ...SET, dialDays: [1, 2, 3, 4, 5] });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Saturday' }));

    expect(onChange).toHaveBeenCalledWith({ dialDays: [1, 2, 3, 4, 5, 6] });
  });

  /** One change, not five. Five would let a render land between them and hold
   *  a half-chosen week — the reason the hour presets write both ends at once. */
  it('writes a whole week from a preset in one change', () => {
    const { onChange } = setup({ ...SET, dialDays: [0, 1, 2, 3, 4, 5, 6] });

    fireEvent.click(screen.getByRole('button', { name: 'Weekdays' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ dialDays: [1, 2, 3, 4, 5] });
  });

  it('restores every day from its own preset', () => {
    const { onChange } = setup({ ...SET, dialDays: [1, 2, 3, 4, 5] });

    fireEvent.click(screen.getByRole('button', { name: 'Every day' }));

    expect(onChange).toHaveBeenCalledWith({ dialDays: [0, 1, 2, 3, 4, 5, 6] });
  });

  it('names the days in the summary', () => {
    setup({ ...SET, dialDays: [1, 2, 3, 4, 5] });

    expect(screen.getByText(/Mon–Fri, 09:00–18:00/)).toBeTruthy();
  });

  /** An older campaign carries no day list at all, and must not read as one
   *  that dials on nothing. */
  it('treats an absent day list as every day', () => {
    setup(SET);

    expect((screen.getByRole('checkbox', { name: 'Sunday' }) as HTMLInputElement).checked).toBe(true);
  });
});
