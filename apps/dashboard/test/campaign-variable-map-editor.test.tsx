import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OTHER_VARIABLE, VariableMapEditor } from '@/components/campaigns/variable-map-editor';
import {
  rowsFromVariableMap,
  variableMapIssues,
  type VariableMapRow,
} from '@/lib/campaigns/variable-map';

/**
 * The manual mapping editor.
 *
 * The CSV importer writes this map on upload. This is how it is changed
 * without re-uploading a file — which matters because the map is the only
 * setting whose value an operator routinely gets slightly wrong on the first
 * pass, and re-uploading a spreadsheet to fix one variable name is not a fix.
 */

afterEach(cleanup);

function Harness({
  map = null,
  declared = ['first_name', 'lead_city'],
  disabled = false,
  showErrors = true,
}: {
  map?: unknown;
  declared?: string[] | null;
  disabled?: boolean;
  showErrors?: boolean;
}) {
  const [rows, setRows] = useState<VariableMapRow[]>(() => rowsFromVariableMap(map));

  return (
    <VariableMapEditor
      rows={rows}
      onChange={setRows}
      declared={declared}
      disabled={disabled}
      issues={showErrors ? variableMapIssues(rows) : {}}
    />
  );
}

const columnBoxes = () => screen.getAllByLabelText(/uploaded column/i) as HTMLInputElement[];
const variablePickers = () => screen.getAllByLabelText(/agent variable/i) as HTMLSelectElement[];

describe('VariableMapEditor', () => {
  it('opens a campaign with no mapping on one empty row', () => {
    render(<Harness />);

    expect(columnBoxes()).toHaveLength(1);
    expect(columnBoxes()[0]!.value).toBe('');
  });

  it('shows the stored mapping as rows', () => {
    render(<Harness map={{ city: 'lead_city' }} />);

    expect(columnBoxes()[0]!.value).toBe('city');
    expect(variablePickers()[0]!.value).toBe('lead_city');
  });

  it('adds and removes rows', () => {
    render(<Harness map={{ city: 'lead_city' }} />);

    fireEvent.click(screen.getByRole('button', { name: /add (a )?mapping/i }));
    expect(columnBoxes()).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: /remove/i })[1]!);
    expect(columnBoxes()).toHaveLength(1);
  });

  /**
   * The select lists what the agent's prompt actually refers to, because a
   * variable the prompt never names is a value nothing reads. Free text stays
   * available beside it: the agent mirror is a snapshot, and an operator whose
   * prompt is ahead of the last sync must not be locked out of naming a
   * variable that exists.
   */
  it('offers the agent’s declared variables and an escape hatch', () => {
    render(<Harness />);

    const options = Array.from(variablePickers()[0]!.options).map((o) => o.value);
    expect(options).toContain('first_name');
    expect(options).toContain('lead_city');
    // Once, and only once. Merging the row's own value into the list put the
    // sentinel in twice the first time this was written.
    expect(options.filter((value) => value === OTHER_VARIABLE)).toHaveLength(1);
  });

  it('reveals a text box when the operator picks a name of their own', () => {
    render(<Harness />);

    fireEvent.change(variablePickers()[0]!, { target: { value: OTHER_VARIABLE } });
    const free = screen.getByLabelText(/variable name/i) as HTMLInputElement;

    fireEvent.change(free, { target: { value: 'deal_stage' } });
    expect(free.value).toBe('deal_stage');
  });

  /**
   * The escape hatch is a control, never a value.
   *
   * The sentinel happens to satisfy the platform's variable-name grammar, so a
   * row left holding it would validate and save — the agent would be handed a
   * variable named after this component's internals. Choosing it leaves the
   * row's variable EMPTY, which is the honest state of a row whose target has
   * not been named yet, and the row says so.
   */
  it('does not let the escape hatch become the variable', () => {
    render(<Harness map={{ city: 'lead_city' }} />);

    fireEvent.change(variablePickers()[0]!, { target: { value: OTHER_VARIABLE } });

    expect((screen.getByLabelText(/variable name/i) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('alert').textContent).toContain('Choose the agent variable');
  });

  /** Going back to the list is one more click, not a deleted row. */
  it('keeps the select beside the free-text box', () => {
    render(<Harness />);

    fireEvent.change(variablePickers()[0]!, { target: { value: OTHER_VARIABLE } });
    expect(screen.getByLabelText(/variable name/i)).toBeTruthy();

    fireEvent.change(variablePickers()[0]!, { target: { value: 'first_name' } });
    expect(screen.queryByLabelText(/variable name/i)).toBeNull();
    expect(variablePickers()[0]!.value).toBe('first_name');
  });

  /** A stored variable the agent no longer declares is still shown and still
   *  selected — dropping it would silently rewrite a working mapping to the
   *  first option in the list. */
  it('keeps a stored variable the agent no longer declares', () => {
    render(<Harness map={{ city: 'legacy_name' }} />);

    expect(variablePickers()[0]!.value).toBe('legacy_name');
  });

  /** The agent's variables are a snapshot that may not have loaded, and an
   *  editor that cannot offer a list must still let one be typed. */
  it('falls back to free text when the agent’s variables are unknown', () => {
    render(<Harness declared={null} />);

    expect(screen.queryByLabelText(/agent variable/i)).toBeNull();
    expect(screen.getByLabelText(/variable name/i)).toBeTruthy();
  });

  it('reports a duplicate column on the row that repeats it', () => {
    render(<Harness map={{ City: 'a' }} />);

    fireEvent.click(screen.getByRole('button', { name: /add (a )?mapping/i }));
    fireEvent.change(columnBoxes()[1]!, { target: { value: 'city' } });
    fireEvent.change(variablePickers()[1]!, { target: { value: OTHER_VARIABLE } });
    fireEvent.change(screen.getAllByLabelText(/variable name/i)[0]!, { target: { value: 'b' } });

    const alerts = screen.getAllByRole('alert').map((node) => node.textContent);
    expect(alerts.some((text) => text?.includes('already reads from “city”'))).toBe(true);
  });

  it('says nothing about a row that is merely empty', () => {
    render(<Harness />);

    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  /** MEMBERs and locked campaigns get facts, never a control that cannot
   *  save — the rule the rest of this settings surface holds. */
  it('renders read-only with no controls when disabled', () => {
    render(<Harness map={{ city: 'lead_city' }} disabled />);

    expect(screen.queryByRole('button', { name: /add (a )?mapping/i })).toBeNull();
    expect(screen.queryAllByLabelText(/uploaded column/i)).toHaveLength(0);
    expect(screen.getByText('city')).toBeTruthy();
    expect(screen.getByText('lead_city')).toBeTruthy();
  });

  it('says so plainly when a disabled editor has nothing mapped', () => {
    render(<Harness disabled />);

    expect(screen.getByText(/no contact fields/i)).toBeTruthy();
  });
});
