import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CsvColumnMapper, sampleFor } from '@/components/campaigns/csv-column-mapper';
import {
  guessColumnMapping,
  parseCsv,
  type ColumnMapping,
  type ParsedCsv,
} from '@/lib/campaigns/csv-import';

/**
 * The mapper.
 *
 * Every assertion here is about a claim the table makes on screen. The two
 * that matter most: a column re-pointed away from a contact field is still in
 * the import, and a half-typed variable name never reaches the mapping.
 */

afterEach(cleanup);

let latest: ColumnMapping;

function Harness({
  csv,
  agentVariables = ['first_name', 'plan'],
  variablesUnavailable = false,
  campaignMap,
  autoMap = false,
}: {
  csv: string;
  agentVariables?: string[];
  variablesUnavailable?: boolean;
  campaignMap?: Record<string, string>;
  /** Off by default so every existing assertion keeps describing a table
   *  nothing was pre-decided on. */
  autoMap?: boolean;
}) {
  const parsed: ParsedCsv = parseCsv(csv);
  const [mapping, setMapping] = useState<ColumnMapping>(() =>
    guessColumnMapping(parsed.headers, autoMap ? { agent: agentVariables, campaignMap } : undefined),
  );
  latest = mapping;

  return (
    <CsvColumnMapper
      parsed={parsed}
      mapping={mapping}
      onChange={setMapping}
      agentVariables={agentVariables}
      variablesUnavailable={variablesUnavailable}
    />
  );
}

const CSV = 'Mobile,Full Name,Order Number,Empty\n+911,Ada,A-1,\n+912,Bo,A-2,\n+913,Cy,A-3,\n';

function destination(label: string): HTMLSelectElement {
  return screen.getByLabelText(`Destination for column ${label}`) as HTMLSelectElement;
}

/** The summary line above the table, or `null` when it is not shown.
 *
 *  Matched by its text rather than by `role="status"`: it is deliberately not
 *  a live region, because it is in the tree at first paint (where a live
 *  region is not announced) and would otherwise re-announce a falling count
 *  every time the operator took a row over. */
function banner(): HTMLElement | null {
  return screen.queryByText(/already ha(?:s|ve) (?:a )?destinations? below/);
}

const bannerText = () => banner()?.textContent ?? '';

describe('sampleFor', () => {
  it('shows the first three values that are there, and a dash when there are none', () => {
    const parsed = parseCsv(CSV);

    expect(sampleFor(parsed, 0)).toContain('+911');
    expect(sampleFor(parsed, 0)).toContain('+913');
    expect(sampleFor(parsed, 3)).toBe('—');
  });

  it('separates the samples with a non-breaking space, which HTML will not collapse', () => {
    expect(sampleFor(parseCsv(CSV), 1)).toBe('Ada  Bo  Cy');
  });
});

describe('CsvColumnMapper', () => {
  it('offers the contact fields and the agent’s own variables', () => {
    render(<Harness csv={CSV} />);

    const select = destination('Order Number');
    const groups = within(select).getAllByRole('group');

    expect(groups.map((group) => group.getAttribute('label'))).toEqual([
      'Contact',
      'Agent variable',
    ]);
    expect(within(select).getByRole('option', { name: 'Phone number' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'first_name' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'Type a new name…' })).toBeTruthy();
  });

  it('guesses the contact fields and leaves the rest as extra data', () => {
    render(<Harness csv={CSV} />);

    expect(destination('Mobile').value).toBe('contact:phone');
    expect(destination('Full Name').value).toBe('contact:name');
    expect(destination('Order Number').value).toBe('__none__');
    // Extra data is still going to be sent, so it counts as included.
    expect(screen.getByText('4 of 4 columns included')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Include column Empty'));

    expect(screen.getByText('3 of 4 columns included')).toBeTruthy();
  });

  it('says Always for a contact field instead of a box nobody can clear', () => {
    render(<Harness csv={CSV} />);

    expect(screen.queryByLabelText('Include column Mobile')).toBeNull();
    expect(screen.getAllByText('Always')).toHaveLength(2);
    expect(screen.getByLabelText('Include column Order Number')).toBeTruthy();
  });

  it('reads the sentinel two ways, by whether the column is included', () => {
    render(<Harness csv={CSV} />);

    // Included but unclaimed: it is being stored, and says so.
    expect(within(destination('Order Number')).getByRole('option', { name: 'Store as extra data' }))
      .toBeTruthy();

    fireEvent.click(screen.getByLabelText('Include column Order Number'));

    expect(within(destination('Order Number')).getByRole('option', { name: 'Skip this column' }))
      .toBeTruthy();
  });

  it('displaces the column it took a contact field from rather than dropping it', () => {
    render(<Harness csv={CSV} />);

    fireEvent.change(destination('Order Number'), { target: { value: 'contact:phone' } });

    expect(destination('Mobile').value).toBe('__none__');
    // Still in the import, as extra data — the two-state label proves it.
    expect(within(destination('Mobile')).getByRole('option', { name: 'Store as extra data' }))
      .toBeTruthy();
    expect(latest.metadata.has(0)).toBe(true);
  });

  it('keeps a half-typed variable name out of the mapping, and says why', () => {
    render(<Harness csv={CSV} />);

    fireEvent.change(destination('Order Number'), { target: { value: '__free_text__' } });

    const box = screen.getByLabelText('New variable name for column Order Number');
    fireEvent.change(box, { target: { value: '2bad' } });

    expect(
      screen.getByText('Use letters, numbers and underscores, starting with a letter or underscore.'),
    ).toBeTruthy();
    expect(latest.variables[2]).toBeUndefined();
    // And it is still stored, so fixing the name does not also re-add the column.
    expect(latest.metadata.has(2)).toBe(true);

    fireEvent.change(box, { target: { value: 'order_number' } });

    expect(latest.variables[2]).toBe('order_number');
  });

  it('reverts to skip when the new-name box is cancelled', () => {
    render(<Harness csv={CSV} />);

    fireEvent.change(destination('Order Number'), { target: { value: '__free_text__' } });
    fireEvent.click(screen.getByLabelText('Cancel new variable name for column Order Number'));

    expect(destination('Order Number').value).toBe('__none__');
    expect(latest.metadata.has(2)).toBe(false);
  });

  it('flags the second of two columns sharing a header', () => {
    render(<Harness csv={'phone,plan,plan\n+911,a,b\n'} />);

    expect(screen.getByText(/Another column is also named “plan”/)).toBeTruthy();
    expect(screen.getAllByText(/Only the last one is kept/)).toHaveLength(1);
  });

  it('blocks on two columns pointing at one variable', () => {
    render(<Harness csv={'phone,Plan A,Plan B\n+911,a,b\n'} />);

    fireEvent.change(destination('Plan A'), { target: { value: 'var:plan' } });
    fireEvent.change(destination('Plan B'), { target: { value: 'var:plan' } });

    const alerts = screen.getAllByRole('alert');
    expect(alerts.some((alert) => /both point at the agent variable plan/.test(alert.textContent ?? ''))).toBe(true);
  });

  it('asks for a phone column, and stops asking once one is mapped', () => {
    render(<Harness csv={'a,b\n1,2\n'} />);

    expect(screen.getByText('Map a column to Phone number to continue.')).toBeTruthy();

    fireEvent.change(destination('a'), { target: { value: 'contact:phone' } });

    expect(screen.queryByText('Map a column to Phone number to continue.')).toBeNull();
  });

  it('says the agent could not be read rather than showing it as having no variables', () => {
    render(<Harness csv={CSV} agentVariables={[]} variablesUnavailable />);

    expect(screen.getByText(/agent could not be read/)).toBeTruthy();
    // The free-text option survives, so a mapping can still be written.
    expect(within(destination('Order Number')).getByRole('option', { name: 'Type a new name…' }))
      .toBeTruthy();
  });
});

/**
 * What the table says about the rows it decided for the operator.
 *
 * The badge is a claim about authorship, so the assertion that matters is the
 * last one: it has to be gone the moment the operator re-points the row.
 */
describe('auto-mapped rows', () => {
  const AUTO_CSV = 'Mobile,plan,city,Notes\n+911,Gold,Pune,x\n+912,Silver,Delhi,y\n';

  it('marks a column matched against a declared agent variable', () => {
    render(<Harness csv={AUTO_CSV} autoMap />);

    expect(destination('plan').value).toBe('var:plan');
    expect(screen.getByText('matched automatically')).toBeTruthy();
  });

  it('names the campaign as the source when the campaign already mapped it', () => {
    render(<Harness csv={AUTO_CSV} autoMap campaignMap={{ city: 'customer_city' }} />);

    expect(destination('city').value).toBe('var:customer_city');
    expect(screen.getByText('from this campaign\u2019s mapping')).toBeTruthy();
  });

  it('asks the operator to check what was decided for them', () => {
    render(<Harness csv={AUTO_CSV} autoMap campaignMap={{ city: 'customer_city' }} />);

    expect(bannerText()).toContain('2 columns');
  });

  it('does not credit the agent for a row the campaign\u2019s own mapping decided', () => {
    // The two origins are worded apart on each row because they are different
    // claims; a summary that says "matched automatically" over rows every
    // badge calls "from this campaign's mapping" contradicts them.
    render(<Harness csv={AUTO_CSV} autoMap agentVariables={[]} campaignMap={{ city: 'customer_city' }} />);

    expect(bannerText()).toContain('1 column');
    expect(bannerText()).not.toContain('agent variable');
  });

  it('counts only the agent matches when both origins are on screen', () => {
    render(<Harness csv={AUTO_CSV} autoMap campaignMap={{ city: 'customer_city' }} />);

    expect(bannerText()).toContain('2 columns');
    expect(bannerText()).toContain('One was matched to an agent variable');
  });

  it('says nothing when it matched nothing', () => {
    render(<Harness csv={AUTO_CSV} autoMap agentVariables={[]} />);

    expect(banner()).toBeNull();
    expect(screen.queryByText('matched automatically')).toBeNull();
  });

  it('drops the badge and the count once the operator takes the row over', () => {
    render(<Harness csv={AUTO_CSV} autoMap />);

    fireEvent.change(destination('plan'), { target: { value: 'contact:name' } });

    expect(screen.queryByText('matched automatically')).toBeNull();
    expect(banner()).toBeNull();
    expect(latest.autoVariables[1]).toBeUndefined();
  });

  it('describes the destination with the badge, so it is spoken and not only seen', () => {
    render(<Harness csv={AUTO_CSV} autoMap />);

    const described = destination('plan').getAttribute('aria-describedby');
    expect(described).toBeTruthy();
    expect(document.getElementById(described!)?.textContent).toBe('matched automatically');
  });
});
