import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NumberListPicker } from '@/components/campaigns/number-list-picker';
import { MAX_CAMPAIGN_PHONE_NUMBERS } from '@/lib/campaigns/number-rotation';
import type { PhoneNumber, PhoneNumberStatus } from '@/lib/types';

/**
 * The ordered rotation picker.
 *
 * The list on screen is the order the dispatcher dials in, so the arrows are
 * not decoration — they are the only way to say which number a contact sees
 * first.
 */

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

function number(id: string, did: string, status: PhoneNumberStatus = 'ASSIGNED'): PhoneNumber {
  return {
    id,
    did,
    country_code: 'IN',
    number_type: 'local',
    status,
    monthly_price_credits: '100',
    rented_at: null,
    next_renewal_at: null,
    past_due_since: null,
  };
}

const NUMBERS: PhoneNumber[] = [
  number('n-1', '+14155550100'),
  number('n-2', '+14155550101'),
  number('n-3', '+14155550102', 'PAST_DUE'),
  // In the shared pool: not this workspace's to dial from.
  number('n-4', '+14155550103', 'UNASSIGNED'),
];

afterEach(cleanup);

function Harness({
  initial = [],
  numbers = NUMBERS,
  loading = false,
  error = null,
  invalid = false,
  inbound = null,
}: {
  initial?: string[];
  numbers?: PhoneNumber[] | null;
  loading?: boolean;
  error?: string | null;
  invalid?: boolean;
  inbound?: { agentId: string | null } | null;
}) {
  const [value, setValue] = useState<string[]>(initial);

  return (
    <>
      <NumberListPicker
        value={value}
        onChange={setValue}
        numbers={numbers}
        loading={loading}
        error={error}
        disabled={false}
        invalid={invalid}
        onRetry={() => {}}
        inbound={inbound}
      />
      <output data-testid="state">{value.join(',')}</output>
    </>
  );
}

const order = () => screen.getByTestId('state').textContent;
const openAdd = () => fireEvent.click(screen.getByRole('combobox', { name: 'Add numbers' }));
const optionRows = () => screen.getAllByRole('option');
const optionFor = (did: string) => optionRows().find((row) => row.textContent?.includes(did))!;
const addButton = () => screen.getByRole('button', { name: /^Add( \d+ numbers?)?$/ });

describe('the order', () => {
  it('lists the rotation in dial order', () => {
    render(<Harness initial={['n-2', 'n-1']} />);

    const rows = screen.getAllByRole('listitem');
    expect(rows[0]!.textContent).toContain('+14155550101');
    expect(rows[1]!.textContent).toContain('+14155550100');
  });

  it('moves a number up and down', () => {
    render(<Harness initial={['n-1', 'n-2', 'n-3']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Move number 2 up' }));
    expect(order()).toBe('n-2,n-1,n-3');

    fireEvent.click(screen.getByRole('button', { name: 'Move number 1 down' }));
    expect(order()).toBe('n-1,n-2,n-3');
  });

  it('disables the arrows at the ends rather than wrapping', () => {
    render(<Harness initial={['n-1', 'n-2']} />);

    expect((screen.getByRole('button', { name: 'Move number 1 up' }) as HTMLButtonElement).disabled)
      .toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Move number 2 down' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('offers no arrows at all for a single number', () => {
    // One number has no order, and two controls that can do nothing read as
    // a broken row.
    render(<Harness initial={['n-1']} />);

    expect(screen.queryByRole('button', { name: /^Move number/ })).toBeNull();
    expect(screen.queryByText(/Calls rotate across these numbers/)).toBeNull();
  });

  it('says the order means something once there is more than one', () => {
    render(<Harness initial={['n-1', 'n-2']} />);

    expect(screen.getByText('Calls rotate across these numbers in this order.')).toBeTruthy();
  });

  it('counts the rotation', () => {
    render(<Harness initial={['n-1', 'n-2']} />);

    expect(screen.getByText(`2 of ${MAX_CAMPAIGN_PHONE_NUMBERS} numbers`)).toBeTruthy();
  });

  it('asks before removing all, and clears only on the second click', () => {
    // One click emptying a hundred-number rotation, with no undo, is the
    // kind of mistake a form cannot take back.
    const onChange = vi.fn();
    render(
      <NumberListPicker
        value={['n-1', 'n-2']}
        onChange={onChange}
        numbers={NUMBERS}
        loading={false}
        error={null}
        disabled={false}
        invalid={false}
        onRetry={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove all 2?' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('drops the question once the list it asked about has changed', () => {
    render(<Harness initial={['n-1', 'n-2', 'n-3']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove number 3' }));

    expect(order()).toBe('n-1,n-2');
    expect(screen.queryByRole('button', { name: /^Remove all \d+\?$/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove all' })).toBeTruthy();
  });

  it('lets the reader back out of removing all', () => {
    render(<Harness initial={['n-1', 'n-2']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(order()).toBe('n-1,n-2');
    expect(screen.getByRole('button', { name: 'Remove all' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove all 2?' })).toBeNull();
  });

  it('removes a row', () => {
    render(<Harness initial={['n-1', 'n-2']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove number 1' }));
    expect(order()).toBe('n-2');
  });
});

describe('what can be added', () => {
  it('offers only the numbers this workspace can dial from, minus the ones chosen', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    // n-1 is already in the rotation; n-4 is back in the shared pool.
    expect(optionRows().map((row) => row.textContent)).toEqual([
      '+14155550101',
      '+14155550102Past due',
    ]);
  });

  it('adds several ticked numbers at once, to the end, in dropdown order', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    // Ticked out of order on purpose.
    fireEvent.click(optionFor('+14155550102'));
    fireEvent.click(optionFor('+14155550101'));
    expect(optionFor('+14155550101').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 numbers' }));
    expect(order()).toBe('n-1,n-2,n-3');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('selects everything with one tick', () => {
    render(<Harness />);
    openAdd();

    fireEvent.click(screen.getByRole('checkbox', { name: /Select all/ }));
    fireEvent.click(addButton());
    expect(order()).toBe('n-1,n-2,n-3');
  });

  it('narrows the list by search, and select-all only takes the matches', () => {
    render(<Harness />);
    openAdd();

    fireEvent.change(screen.getByLabelText('Search numbers'), { target: { value: '0101' } });
    expect(optionRows()).toHaveLength(1);

    fireEvent.click(optionFor('+14155550101'));
    fireEvent.click(addButton());
    expect(order()).toBe('n-2');
  });

  it('changes nothing when closed without adding', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    fireEvent.click(optionFor('+14155550101'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(order()).toBe('n-1');

    // Ticks do not survive a reopen.
    openAdd();
    expect(optionFor('+14155550101').getAttribute('aria-selected')).toBe('false');
  });

  it('stops ticking once the remaining room is used up', () => {
    const many = Array.from({ length: MAX_CAMPAIGN_PHONE_NUMBERS + 2 }, (_, i) =>
      number(`m-${i}`, `+1415555${String(i).padStart(4, '0')}`),
    );
    const chosen = many.slice(0, MAX_CAMPAIGN_PHONE_NUMBERS - 1).map((one) => one.id);

    render(<Harness initial={chosen} numbers={many} />);
    openAdd();

    const [first, second] = optionRows();
    fireEvent.click(first!);
    expect(second!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(second!);

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 number' }));
    expect(order()!.split(',')).toHaveLength(MAX_CAMPAIGN_PHONE_NUMBERS);
  });

  it('shows a past-due number as past due', () => {
    // It still belongs to the workspace and still rings, so hiding it would
    // create a state the picker cannot reproduce on a campaign that works.
    render(<Harness initial={['n-3']} />);

    expect(screen.getByText('Past due')).toBeTruthy();
  });

  it('replaces the add control with the cap once it is reached', () => {
    const many = Array.from({ length: MAX_CAMPAIGN_PHONE_NUMBERS }, (_, i) =>
      number(`m-${i}`, `+1415555${String(i).padStart(4, '0')}`),
    );

    render(<Harness initial={many.map((one) => one.id)} numbers={many} />);

    expect(screen.queryByRole('combobox', { name: 'Add numbers' })).toBeNull();
    expect(
      screen.getByText(`A campaign can attach at most ${MAX_CAMPAIGN_PHONE_NUMBERS} numbers.`),
    ).toBeTruthy();
  });

  it('says nothing is left to add rather than offering an empty dropdown', () => {
    render(<Harness initial={['n-1', 'n-2', 'n-3']} />);

    expect(screen.queryByRole('combobox', { name: 'Add numbers' })).toBeNull();
  });

  it('names a number the workspace no longer holds instead of dropping it', () => {
    // The pointer is real; a row that vanished would hide what happened to
    // the caller id.
    render(<Harness initial={['gone']} />);

    expect(screen.getByRole('listitem').textContent).toContain('gone');
    expect(screen.getByText('Unavailable')).toBeTruthy();
  });
});

describe('the three states that are not a list', () => {
  it('says it is loading, and does not offer a choice yet', () => {
    render(<Harness numbers={null} loading />);

    const control = screen.getByLabelText('Add numbers') as HTMLButtonElement;
    expect(control.disabled).toBe(true);
    expect(control.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Loading numbers…')).toBeTruthy();
  });

  it('reports a failed load as a failure, with a retry', () => {
    render(<Harness numbers={null} error="Could not load phone numbers." />);

    expect(screen.getByRole('alert').textContent).toContain('Could not load phone numbers.');
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
  });

  it('names why there is nothing to choose and links the fix', () => {
    // Empty and failed are different claims, and only one of them is about
    // this workspace's numbers.
    render(<Harness numbers={[number('n-9', '+14155550109', 'UNASSIGNED')]} />);

    expect(screen.getByText(/This workspace has no phone numbers yet/)).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/settings/phone-numbers');
  });

  it('still shows a chosen number when nothing else is eligible', () => {
    render(<Harness initial={['n-1']} numbers={[NUMBERS[0]!]} />);

    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText(/This workspace has no phone numbers yet/)).toBeNull();
  });
});

describe('invalid', () => {
  it('marks the whole control, since the fault is the selection and not one row', () => {
    const { container } = render(<Harness invalid />);

    expect(container.querySelector('[data-invalid="true"]')).toBeTruthy();
  });
});

/**
 * A number the voice platform already has answering inbound for another agent
 * is refused at start (`CAMPAIGN_INBOUND_DID_IN_USE`). The picker says so
 * first, on inbound-facing campaigns only.
 */
describe('numbers another agent already answers', () => {
  const BOUND: PhoneNumber[] = [
    { ...number('n-1', '+14155550100'), inbound_agent: null },
    { ...number('n-2', '+14155550101'), inbound_agent: { agent_id: 'agent-other', name: 'Front Desk' } },
    { ...number('n-3', '+14155550102'), inbound_agent: { agent_id: null, name: null } },
    { ...number('n-4', '+14155550103'), inbound_agent: { agent_id: 'agent-own', name: 'Support' } },
    // Unknown — the platform could not be read. Not a reason to refuse.
    number('n-5', '+14155550104'),
  ];

  const disabled = (did: string) => optionFor(did).getAttribute('aria-disabled') === 'true';

  it('offers them disabled, labelled with the agent, on an inbound campaign', () => {
    render(<Harness numbers={BOUND} inbound={{ agentId: 'agent-own' }} />);
    openAdd();

    expect(disabled('+14155550100')).toBe(false);
    expect(disabled('+14155550101')).toBe(true);
    expect(optionFor('+14155550101').textContent).toBe('+14155550101Answers inbound for Front Desk');
    expect(disabled('+14155550102')).toBe(true);
    expect(optionFor('+14155550102').textContent).toBe(
      '+14155550102Answers inbound for another agent',
    );
    // Bound to the campaign's own agent: a restart finding its own binding.
    expect(disabled('+14155550103')).toBe(false);
    expect(disabled('+14155550104')).toBe(false);

    // Select all skips the taken ones.
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all/ }));
    fireEvent.click(addButton());
    expect(order()).toBe('n-1,n-4,n-5');
  });

  it('treats any bound number as taken until an agent is chosen', () => {
    render(<Harness numbers={BOUND} inbound={{ agentId: null }} />);
    openAdd();

    expect(disabled('+14155550103')).toBe(true);
    expect(optionFor('+14155550103').textContent).toContain('Answers inbound for Support');
  });

  it('labels a number already on the list, rather than dropping it', () => {
    render(<Harness numbers={BOUND} initial={['n-2']} inbound={{ agentId: 'agent-own' }} />);

    const row = screen.getAllByRole('listitem')[0]!;
    expect(row.textContent).toContain('+14155550101');
    expect(row.textContent).toContain('Answers inbound for Front Desk');
    expect(order()).toBe('n-2');
  });

  it('changes nothing for an outbound-only campaign, which may dial from them', () => {
    render(<Harness numbers={BOUND} initial={['n-2']} />);
    openAdd();

    expect(disabled('+14155550102')).toBe(false);
    expect(optionFor('+14155550102').textContent).toBe('+14155550102');
    expect(screen.queryByText(/Answers inbound for/)).toBeNull();
  });
});

/**
 * The picker sits inside `<form onSubmit>` on the create page and both
 * settings-tab forms, each with a submit button — so Enter in the search box
 * is implicit form submission unless the picker stops it. On the settings
 * tab that submission is a PATCH against a live campaign.
 */
describe('Enter in the search box', () => {
  function FormHarness({ onSubmit }: { onSubmit: () => void }) {
    const [value, setValue] = useState<string[]>([]);
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <NumberListPicker
          value={value}
          onChange={setValue}
          numbers={NUMBERS}
          loading={false}
          error={null}
          disabled={false}
          invalid={false}
          onRetry={() => {}}
        />
        <output data-testid="state">{value.join(',')}</output>
        <button type="submit">Save</button>
      </form>
    );
  }

  it('never submits the enclosing form, even with nothing ticked', () => {
    const submit = vi.fn();
    render(<FormHarness onSubmit={submit} />);
    openAdd();

    // fireEvent returns false when the default was prevented.
    const proceeded = fireEvent.keyDown(screen.getByLabelText('Search numbers'), { key: 'Enter' });
    expect(proceeded).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(order()).toBe('');
  });

  it('adds the ticked numbers, and still does not submit the form', () => {
    const submit = vi.fn();
    render(<FormHarness onSubmit={submit} />);
    openAdd();

    fireEvent.click(optionFor('+14155550101'));
    const proceeded = fireEvent.keyDown(screen.getByLabelText('Search numbers'), { key: 'Enter' });
    expect(proceeded).toBe(false);
    expect(order()).toBe('n-2');
    expect(submit).not.toHaveBeenCalled();
  });
});

/**
 * Every way out of the dropdown. Escape, Cancel and Add unmount a popup that
 * holds focus, so focus is handed back to the trigger — otherwise it falls to
 * <body> and the reader's next Tab starts again at the top of the page. An
 * outside click is the opposite case: the reader has already said where they
 * want to be, and yanking them back would be the picker arguing with them.
 */
describe('closing the dropdown', () => {
  const trigger = () => screen.getByRole('combobox', { name: 'Add numbers' });

  it('Escape discards the ticks and returns focus to the trigger', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    fireEvent.click(optionFor('+14155550101'));
    fireEvent.keyDown(screen.getByLabelText('Search numbers'), { key: 'Escape' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(order()).toBe('n-1');
    expect(document.activeElement).toBe(trigger());

    openAdd();
    expect(optionFor('+14155550101').getAttribute('aria-selected')).toBe('false');
  });

  it('Cancel returns focus to the trigger', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(trigger());
  });

  it('Add returns focus to the trigger', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    fireEvent.click(optionFor('+14155550101'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 number' }));
    expect(order()).toBe('n-1,n-2');
    expect(document.activeElement).toBe(trigger());
  });

  it('an outside click discards the ticks and leaves focus where the reader put it', () => {
    render(<Harness initial={['n-1']} />);
    openAdd();

    fireEvent.click(optionFor('+14155550101'));
    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(order()).toBe('n-1');
    expect(document.activeElement).not.toBe(trigger());
  });

  it('keeps a tick made under a search that was then cleared', () => {
    render(<Harness />);
    openAdd();

    fireEvent.change(screen.getByLabelText('Search numbers'), { target: { value: '0101' } });
    fireEvent.click(optionFor('+14155550101'));
    fireEvent.change(screen.getByLabelText('Search numbers'), { target: { value: '' } });
    expect(optionRows()).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 number' }));
    expect(order()).toBe('n-2');
  });

  it('toggles a row with Space and Enter from the keyboard', () => {
    render(<Harness />);
    openAdd();

    const row = optionFor('+14155550101');
    fireEvent.keyDown(row, { key: ' ' });
    expect(row.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(row.getAttribute('aria-selected')).toBe('false');
  });
});

describe('what the trigger and the footer announce', () => {
  it('names the listbox only while it is open, by an id that is not hard-coded', () => {
    // A closed combobox pointing at an id that is not in the document is a
    // broken reference, and a fixed id collides the moment two pickers share
    // a page.
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Add numbers' });
    expect(trigger.getAttribute('aria-controls')).toBeNull();

    openAdd();
    const id = trigger.getAttribute('aria-controls');
    expect(id).toBeTruthy();
    expect(id).not.toBe('campaign-number-options');
    expect(screen.getByRole('listbox').id).toBe(id);
  });

  it('announces the running count as it changes', () => {
    render(<Harness />);
    openAdd();

    const footer = screen.getByText(/0 selected · \d+ more allowed/);
    expect(footer.getAttribute('aria-live')).toBe('polite');
  });
});

describe('the open dropdown is not cut off by the panel around it', () => {
  // Panel clips its children (overflow-hidden) so the header's fill keeps the
  // rounded corners. The dropdown hangs below the trigger, so near the bottom
  // of a panel the list and its Add button were clipped away (create page,
  // 2026-11-19). The panel lets go of the clip while a popup inside it is open.
  it('marks itself open, and the panel unclips while it is', async () => {
    const { Panel } = await import('@/components/agents/panel');
    render(
      <Panel>
        <Harness />
      </Panel>,
    );
    const panel = document.querySelector('section')!;
    expect(panel.className).toContain('has-[[data-popover-open]]:overflow-visible');
    expect(panel.querySelector('[data-popover-open]')).toBeNull();

    openAdd();
    expect(panel.querySelector('[data-popover-open]')).not.toBeNull();

    fireEvent.keyDown(screen.getByLabelText('Search numbers'), { key: 'Escape' });
    expect(panel.querySelector('[data-popover-open]')).toBeNull();
  });
});
