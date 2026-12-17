import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TransferDestinations, slugifyKey } from '@/components/agents/transfer-destinations';
import type { TransferDestination } from '@/lib/types';
import { MAX_TRANSFER_DESTINATIONS } from '@/lib/types';

/**
 * The transfer catalogue editor.
 *
 * The rule this file mostly exists to hold: **one destination is the simple
 * case and must stay simple.** A workspace with a single number never sees the
 * array shape, and the editor cannot make it the price of admission.
 */

afterEach(cleanup);

function destination(overrides: Partial<TransferDestination> = {}): TransferDestination {
  return {
    key: 'sales_desk',
    label: 'Sales desk',
    number: '+919876543210',
    llmDescription: 'Pricing and new business.',
    ...overrides,
  };
}

/** The editor with the parent held still — for asserting what it *reports*. */
function setup(destinations: TransferDestination[] = [], number = '+919999999999') {
  const onChange = vi.fn();
  const onNumberChange = vi.fn();

  render(
    <TransferDestinations
      destinations={destinations}
      onChange={onChange}
      number={number}
      onNumberChange={onNumberChange}
    />,
  );

  return { onChange, onNumberChange };
}

/**
 * The editor wired to real state, as the form wires it.
 *
 * Needed for anything that asserts on what is *rendered after* an edit: the
 * component is controlled, so a held-still parent never feeds the change back
 * and the field under test still holds its old value.
 */
function Harness({ initial }: { initial: TransferDestination[] }) {
  const [destinations, setDestinations] = useState(initial);
  const [number, setNumber] = useState('+919999999999');

  return (
    <TransferDestinations
      destinations={destinations}
      onChange={setDestinations}
      number={number}
      onNumberChange={setNumber}
    />
  );
}

/**
 * The single-number field, found by id rather than by label text: the
 * destination rows each carry a "Number" label too, and matching on the words
 * alone would find those instead and report the field as present when it is
 * not — the exact claim these cases are checking.
 */
// The id is namespaced by `idPrefix`, which defaults to `settings` — two
// copies of this editor sharing a bare `id` would break the label association
// on the second.
const singleNumberField = () => document.querySelector('#settings-transfer-number');

function rowAt(index: number): HTMLElement {
  return screen.getAllByRole('group', { name: /^Destination \d+$/ })[index];
}

const addButton = () => screen.getByRole('button', { name: /add destination/i });

describe('the single-number case', () => {
  it('offers one number field while the catalogue is empty', () => {
    setup([]);

    expect(singleNumberField()).toBeTruthy();
  });

  /**
   * Hidden, not cleared. The platform prefers the catalogue when it has one
   * and falls back to this number when it does not, so the stored value is
   * still meaningful — and emptying the catalogue must bring it back rather
   * than reveal a field somebody has to fill in again.
   */
  it('hides the number field once a destination exists, without clearing it', () => {
    const { onNumberChange } = setup([destination()], '+919999999999');

    expect(singleNumberField()).toBeNull();
    expect(onNumberChange).not.toHaveBeenCalled();
  });

  it('shows it again when the last destination is removed', () => {
    render(<Harness initial={[destination()]} />);

    expect(singleNumberField()).toBeNull();

    fireEvent.click(within(rowAt(0)).getByRole('button', { name: /remove/i }));

    expect(singleNumberField()).toBeTruthy();
  });
});

describe('adding and removing', () => {
  it('adds an empty destination', () => {
    const { onChange } = setup([]);

    fireEvent.click(screen.getByRole('button', { name: /add destination/i }));

    expect(onChange).toHaveBeenCalledWith([{ key: '', label: '', number: '', llmDescription: '' }]);
  });

  it('removes the one named', () => {
    const { onChange } = setup([destination({ key: 'a' }), destination({ key: 'b' })]);

    fireEvent.click(within(rowAt(0)).getByRole('button', { name: /remove/i }));

    expect(onChange).toHaveBeenCalledWith([destination({ key: 'b' })]);
  });

  it(`stops adding at ${MAX_TRANSFER_DESTINATIONS} and says why`, () => {
    const full = Array.from({ length: MAX_TRANSFER_DESTINATIONS }, (_, i) =>
      destination({ key: `desk_${i}` }),
    );
    setup(full);

    expect(addButton().hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByText(new RegExp(`${MAX_TRANSFER_DESTINATIONS} is the most`)),
    ).toBeTruthy();
  });
});

/**
 * Order is the order the model is shown the branches in, so it is meaningful
 * and the reader controls it.
 */
describe('ordering', () => {
  it('moves a destination up', () => {
    const { onChange } = setup([destination({ key: 'a' }), destination({ key: 'b' })]);

    fireEvent.click(within(rowAt(1)).getByRole('button', { name: /move destination \d+ up/i }));

    expect(onChange).toHaveBeenCalledWith([destination({ key: 'b' }), destination({ key: 'a' })]);
  });

  it('moves a destination down', () => {
    const { onChange } = setup([destination({ key: 'a' }), destination({ key: 'b' })]);

    fireEvent.click(within(rowAt(0)).getByRole('button', { name: /move destination \d+ down/i }));

    expect(onChange).toHaveBeenCalledWith([destination({ key: 'b' }), destination({ key: 'a' })]);
  });

  it('cannot move the first up or the last down', () => {
    setup([destination({ key: 'a' }), destination({ key: 'b' })]);

    expect(within(rowAt(0)).getByRole('button', { name: /move destination \d+ up/i }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(
      within(rowAt(1)).getByRole('button', { name: /move destination \d+ down/i }).hasAttribute('disabled'),
    ).toBe(true);
  });
});

/**
 * A required field with a regex, sitting next to a plain-English label that
 * could generate it, is a form asking the reader to do the computer's job.
 */
describe('the key', () => {
  it('derives from the label', () => {
    const { onChange } = setup([{ key: '', label: '', number: '', llmDescription: '' }]);

    fireEvent.change(within(rowAt(0)).getByLabelText(/^label$/i), {
      target: { value: 'Sales Desk — Mumbai' },
    });

    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ label: 'Sales Desk — Mumbai', key: 'sales_desk_mumbai' }),
    ]);
  });

  it('keeps tracking the label while it has not been edited directly', () => {
    const { onChange } = setup([destination({ key: 'sales', label: 'Sales' })]);

    fireEvent.change(within(rowAt(0)).getByLabelText(/^label$/i), { target: { value: 'Support' } });

    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ key: 'support' })]);
  });

  /** It is the value the model sees, so it stays editable — and once edited
   *  it is the reader's, not something a later label edit overwrites. */
  it('stops tracking the label once it is edited directly', () => {
    render(<Harness initial={[destination({ key: 'sales', label: 'Sales' })]} />);

    // Edited through the field, which is what makes the key the reader's.
    fireEvent.change(within(rowAt(0)).getByLabelText(/name the agent sees/i), {
      target: { value: 'chosen_by_hand' },
    });
    fireEvent.change(within(rowAt(0)).getByLabelText(/^label$/i), {
      target: { value: 'Support' },
    });

    expect(
      (within(rowAt(0)).getByLabelText(/name the agent sees/i) as HTMLInputElement).value,
    ).toBe('chosen_by_hand');
    expect((within(rowAt(0)).getByLabelText(/^label$/i) as HTMLInputElement).value).toBe(
      'Support',
    );
  });

  it.each([
    ['Sales Desk', 'sales_desk'],
    ['Sales — Mumbai', 'sales_mumbai'],
    ['  Spaced  out  ', 'spaced_out'],
    ['24/7 Support', 'support'],
    ['!!!', ''],
  ])('slugifies %o to %o', (label, expected) => {
    expect(slugifyKey(label)).toBe(expected);
  });
});

/**
 * Pressing "Add destination" and being met with three red messages for fields
 * nobody has typed in yet is hostile. Errors appear per field, once that field
 * has been touched.
 */
describe('validation', () => {
  const blank = { key: '', label: '', number: '', llmDescription: '' };

  it('shows no errors on a freshly added, untouched row', () => {
    setup([blank]);

    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  it('reports a label that was filled in and then emptied', () => {
    render(<Harness initial={[blank]} />);
    const label = within(rowAt(0)).getByLabelText(/^label$/i);

    fireEvent.change(label, { target: { value: 'x' } });
    fireEvent.change(label, { target: { value: '' } });
    fireEvent.blur(label);

    expect(within(rowAt(0)).getByRole('alert').textContent).toMatch(/label/i);
  });

  it('reports a number that is not one', () => {
    render(<Harness initial={[blank]} />);
    const number = within(rowAt(0)).getByLabelText(/^number$/i);

    fireEvent.change(number, { target: { value: 'not a number' } });
    fireEvent.blur(number);

    expect(within(rowAt(0)).getByRole('alert').textContent).toMatch(/E\.164|template/i);
  });

  it('accepts a templated number', () => {
    render(<Harness initial={[blank]} />);
    const number = within(rowAt(0)).getByLabelText(/^number$/i);

    fireEvent.change(number, { target: { value: '{{manager_phone}}' } });
    fireEvent.blur(number);

    expect(within(rowAt(0)).queryAllByRole('alert')).toHaveLength(0);
  });

  it('reports a duplicate key', () => {
    setup([destination({ key: 'sales' }), destination({ key: 'sales', label: 'Other' })]);

    expect(screen.getByText(/already used/i)).toBeTruthy();
  });

  /** Required, and the one field whose absence the model cannot recover from. */
  it('reports a missing when-to-use description', () => {
    render(<Harness initial={[blank]} />);
    const description = within(rowAt(0)).getByLabelText(/when to use/i);

    fireEvent.change(description, { target: { value: 'x' } });
    fireEvent.change(description, { target: { value: '' } });
    fireEvent.blur(description);

    expect(within(rowAt(0)).getByRole('alert')).toBeTruthy();
  });
});
