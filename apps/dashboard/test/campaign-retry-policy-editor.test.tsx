import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RetryPolicyEditor, type RetryPolicyValue } from '@/components/campaigns/retry-policy-editor';

/**
 * The retry editor, which is the one control on this surface whose mistakes
 * cost money and ring a stranger's phone.
 *
 * The commit semantics are the point of most of this file. A typed count that
 * committed on every keystroke truncated eleven hand-typed gaps between the
 * "1" and the "2" of "12", and there was nothing on screen to say it had
 * happened — the rows simply came back padded from the flat gap.
 */

const KOLKATA = 'Asia/Kolkata';
const WINDOW = { fromTime: '09:00', toTime: '21:00', timezone: KOLKATA };

/** Twelve hand-typed gaps, none equal to the flat 30. */
const LADDER = [5, 10, 15, 20, 25, 35, 40, 45, 50, 55, 60, 65];

const BASE: RetryPolicyValue = {
  retryCount: 0,
  cooldownMinutes: 30,
  customCadence: false,
  retryDelaysMinutes: [],
};

/** 2026-08-14, 10:00 IST — so a projected clock is a fixed string. */
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-14T04:30:00.000Z'));
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(cleanup);

/** The parent that owns the value, as every real caller does. */
function Harness({
  initial,
  totalContacts = 0,
  showErrors = false,
}: {
  initial: Partial<RetryPolicyValue>;
  totalContacts?: number;
  showErrors?: boolean;
}) {
  const [value, setValue] = useState<RetryPolicyValue>({ ...BASE, ...initial });

  return (
    <>
      <RetryPolicyEditor
        value={value}
        onChange={(patch) => setValue((current) => ({ ...current, ...patch }))}
        disabled={false}
        dialWindow={WINDOW}
        totalContacts={totalContacts}
        showErrors={showErrors}
      />
      <output data-testid="state">{JSON.stringify(value)}</output>
    </>
  );
}

const state = (): RetryPolicyValue => JSON.parse(screen.getByTestId('state').textContent!);

const countBox = () => screen.getByLabelText('Number of retries') as HTMLInputElement;

const gapBox = (retry: number) =>
  screen.getByLabelText(`Retry ${retry} gap, minutes`) as HTMLInputElement;

const ladderRows = () => screen.getAllByLabelText(/^Retry \d+ gap, minutes$/);

/** Types into the count box the way a person does: keys, then the value. */
function type(text: string) {
  const box = countBox();
  for (const character of text) fireEvent.keyDown(box, { key: character });
  fireEvent.change(box, { target: { value: text } });
}

describe('the card', () => {
  it('says what is retried and what is not', () => {
    render(<Harness initial={{}} />);

    expect(screen.getByText('Retry unanswered calls')).toBeTruthy();
    expect(
      screen.getByText(/Blocked and failed calls are not retried\./),
    ).toBeTruthy();
  });

  it('hides the cadence controls while retries are off', () => {
    // There is no gap to configure when nothing is redialled, and a disabled
    // duration field would invite the reader to set one.
    render(<Harness initial={{}} />);

    expect(screen.queryByLabelText('Wait between retries, minutes')).toBeNull();
    expect(screen.getByText(/Retries are off\./)).toBeTruthy();
  });
});

describe('the count commits', () => {
  it('does not commit a half-typed number', () => {
    render(<Harness initial={{ retryCount: 12, customCadence: true, retryDelaysMinutes: LADDER }} />);

    type('1');

    // The box shows what was typed; the campaign still has twelve retries and
    // twelve hand-typed gaps.
    expect(countBox().value).toBe('1');
    expect(state().retryCount).toBe(12);
    expect(ladderRows()).toHaveLength(12);
    expect(gapBox(12).value).toBe('65');
  });

  it('keeps the ladder intact across the second digit', () => {
    render(<Harness initial={{ retryCount: 12, customCadence: true, retryDelaysMinutes: LADDER }} />);

    type('1');
    type('12');
    fireEvent.blur(countBox());

    expect(state().retryCount).toBe(12);
    expect(state().retryDelaysMinutes).toEqual(LADDER);
  });

  it('commits on blur', () => {
    render(<Harness initial={{ retryCount: 1 }} />);

    type('4');
    expect(state().retryCount).toBe(1);

    fireEvent.blur(countBox());
    expect(state().retryCount).toBe(4);
  });

  it('commits on Enter', () => {
    render(<Harness initial={{ retryCount: 1 }} />);

    type('4');
    fireEvent.keyDown(countBox(), { key: 'Enter' });

    expect(state().retryCount).toBe(4);
  });

  it('commits a stepper click immediately', () => {
    // A stepper click and an arrow key each produce one discrete final value,
    // so the preview keeps tracking rather than waiting for a blur.
    render(<Harness initial={{ retryCount: 1 }} />);

    fireEvent.change(countBox(), { target: { value: '2' } });

    expect(state().retryCount).toBe(2);
  });

  it('keeps the previous count when the box is cleared and left', () => {
    // A box cleared on the way to retyping is not a request for zero retries.
    render(<Harness initial={{ retryCount: 3, customCadence: true, retryDelaysMinutes: [5, 10, 15] }} />);

    fireEvent.keyDown(countBox(), { key: 'Backspace' });
    fireEvent.change(countBox(), { target: { value: '' } });
    fireEvent.blur(countBox());

    expect(state().retryCount).toBe(3);
    expect(state().retryDelaysMinutes).toEqual([5, 10, 15]);
  });

  it('clamps an overshoot to the cap', () => {
    render(<Harness initial={{ retryCount: 1 }} />);

    type('99');
    fireEvent.blur(countBox());

    expect(state().retryCount).toBe(20);
  });
});

describe('the ladder', () => {
  it('restores hand-typed gaps after a shrink and a grow', () => {
    render(<Harness initial={{ retryCount: 12, customCadence: true, retryDelaysMinutes: LADDER }} />);

    fireEvent.change(countBox(), { target: { value: '1' } });
    expect(ladderRows()).toHaveLength(1);

    fireEvent.change(countBox(), { target: { value: '12' } });

    expect(state().retryDelaysMinutes).toEqual(LADDER);
    expect(gapBox(7).value).toBe('40');
  });

  it('keeps edits across a cadence toggle off and on', () => {
    render(<Harness initial={{ retryCount: 3, customCadence: true, retryDelaysMinutes: [5, 10, 15] }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Same gap every time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Different gap each time' }));

    expect(state().retryDelaysMinutes).toEqual([5, 10, 15]);
  });

  it('resizes in the same update as the count, never leaving a trailing row', () => {
    render(<Harness initial={{ retryCount: 4, customCadence: true, retryDelaysMinutes: [5, 10, 15, 20] }} />);

    fireEvent.change(countBox(), { target: { value: '2' } });

    expect(state().retryDelaysMinutes).toEqual([5, 10]);
  });

  it('writes a row without disturbing its neighbours', () => {
    render(<Harness initial={{ retryCount: 3, customCadence: true, retryDelaysMinutes: [5, 10, 15] }} />);

    fireEvent.change(gapBox(2), { target: { value: '90' } });

    expect(state().retryDelaysMinutes).toEqual([5, 90, 15]);
  });

  /**
   * Minutes only. The unit selector is gone: a retry gap is tuned against how
   * a list is answering, and "30 minutes" beside "2 hours" beside "1 day" are
   * three numbers you have to convert before you can tell which ladder is
   * steeper.
   */
  it('takes the gap in minutes, with no unit to choose', () => {
    render(<Harness initial={{ retryCount: 1, customCadence: true, retryDelaysMinutes: [30] }} />);

    fireEvent.change(gapBox(1), { target: { value: '90' } });

    expect(gapBox(1).value).toBe('90');
    expect(state().retryDelaysMinutes).toEqual([90]);
    expect(screen.queryByLabelText(/gap, unit/i)).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  /** A gap somebody set in days before this change is shown as the minutes it
   *  always was — the wire never changed, only the control did. */
  it('shows a large stored gap as minutes rather than converting it', () => {
    render(<Harness initial={{ retryCount: 1, customCadence: true, retryDelaysMinutes: [1440] }} />);

    expect(gapBox(1).value).toBe('1440');
  });

  it('restores a usable flat gap when its control is hidden', () => {
    // The flat gap is submitted even while off screen — it is the fallback for
    // every custom row — so a value the API refuses must not be left behind a
    // control nobody can see.
    render(<Harness initial={{ retryCount: 2, cooldownMinutes: 0 }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Different gap each time' }));

    expect(state().cooldownMinutes).toBe(30);
  });
});

describe('the projected times', () => {
  it('marks a retry that lands outside the campaign’s calling hours', () => {
    render(
      <Harness initial={{ retryCount: 1, customCadence: true, retryDelaysMinutes: [660] }} />,
    );

    expect(
      screen.getByText('9:00 PM today — outside calling hours, dials at the next open hour'),
    ).toBeTruthy();
    expect(screen.getByText(/Calls are only placed between 09:00 and 21:00 in Asia\/Kolkata\./))
      .toBeTruthy();
  });

  it('says nothing about calling hours when every step is inside them', () => {
    render(<Harness initial={{ retryCount: 1, customCadence: true, retryDelaysMinutes: [60] }} />);

    expect(screen.getByText('11:00 AM today')).toBeTruthy();
    expect(screen.queryByText(/Calls are only placed between/)).toBeNull();
  });

  it('says the times assume the run starts now', () => {
    render(<Harness initial={{ retryCount: 1, customCadence: true, retryDelaysMinutes: [60] }} />);

    expect(screen.getByText(/assume the first call goes out now, in Asia\/Kolkata/)).toBeTruthy();
  });
});

describe('the cost sentence', () => {
  it('leads with the person once the policy escalates', () => {
    render(<Harness initial={{ retryCount: 20 }} totalContacts={1000} />);

    const sentence = screen.getByText(/calls to the same person/).textContent!;
    expect(sentence.indexOf('calls to the same person')).toBeLessThan(
      sentence.indexOf('1,000 contacts'),
    );
  });

  it('is announced as it changes', () => {
    render(<Harness initial={{ retryCount: 0 }} />);

    const sentence = screen.getByText(/Each contact is called once/);
    expect(sentence.getAttribute('aria-live')).toBe('polite');
  });
});

describe('validation', () => {
  it('stays quiet until a save is attempted', () => {
    render(<Harness initial={{ retryCount: 1, cooldownMinutes: 0 }} />);

    expect(screen.queryByText('The gap must be between 1 and 10,080 minutes (7 days).')).toBeNull();
  });

  it('names the problem beside the control once it is', () => {
    render(<Harness initial={{ retryCount: 1, cooldownMinutes: 0 }} showErrors />);

    expect(screen.getByText('The gap must be between 1 and 10,080 minutes (7 days).')).toBeTruthy();
  });
});

/**
 * The switch is gone, deliberately.
 *
 * Callbacks are always on, and whether one is actually booked is decided by
 * the extraction — the switch only ever gated the booking, so it was a knob
 * asking an operator to answer a question the call already answers.
 */
describe('callbacks', () => {
  it('offers no switch', () => {
    render(<Harness initial={{}} />);

    expect(screen.queryByRole('switch', { name: /callback/i })).toBeNull();
    expect(screen.queryByText(/ask about callbacks/i)).toBeNull();
  });
});
