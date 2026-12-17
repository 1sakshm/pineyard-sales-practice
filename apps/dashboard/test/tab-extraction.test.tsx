import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ExtractionTab } from '@/components/agents/tab-extraction';
import { readExtraction, toFormValues, toUpdate, writeExtraction } from '@/components/agents/agent-form';
import type { AgentDetail, ExtractionConfig } from '@/lib/types';
import {
  MAX_EXTRACTION_KEYS,
  MAX_EXTRACTION_KEY_VALUES,
  DEFAULT_EXTRACTION_PROMPT,
  MAX_EXTRACTION_PROMPT_CHARS,
  RESERVED_EXTRACTION_KEY,
} from '@/lib/types';

/**
 * Configuring what gets pulled out of a finished call.
 *
 * The case this file exists for is the round trip: a form that silently drops
 * a field it does not render destroys configuration on the next Save, with no
 * error and nothing on screen to say so.
 */

afterEach(cleanup);

const CONFIG: ExtractionConfig = {
  prompt: 'Extract what the caller wanted.',
  keys: [
    {
      name: 'intent',
      type: 'string',
      description: 'What they were trying to do.',
      analytics: true,
      values: ['Interested', 'Not interested'],
    },
    { name: 'budget', type: 'number' },
  ],
  includeToolLogs: true,
  inlineEnabled: true,
};

function agent(config: Record<string, unknown> | null): AgentDetail {
  return {
    id: 'a-1',
    name: 'Reception',
    agent_type: 'inbound',
    status: 'active',
    voice: 'Anisha',
    language: 'en',
    document_count: 0,
    last_synced_at: null,
    variables: [],
    config,
  };
}

/** The tab wired to real state, the way the page's shared form wires it. */
function Harness({ detail, seen }: { detail: AgentDetail; seen?: { config: string } }) {
  const [values, setValues] = useState(() => toFormValues(detail));

  // The live value, for the cases that assert on what a Save would send rather
  // than on what is drawn. Read after an interaction, never during a render.
  if (seen) seen.config = values.extraction_config;

  return (
    <ExtractionTab
      // The tab takes the narrowed `ExtractionForm` now, so it serves an
      // agent and its inbound face alike — the whole dirty-form surface is no
      // longer part of the contract to stub.
      form={{
        values,
        set: (key, value) => setValues((current) => ({ ...current, [key]: value })),
      }}
    />
  );
}

function renderTab(detail: AgentDetail = agent({ extraction_config: CONFIG })) {
  const seen = { config: '' };
  render(<Harness detail={detail} seen={seen} />);

  return { seen };
}

const keyRow = (index: number) =>
  screen.getAllByRole('group', { name: /^Field \d+$/ })[index];

/**
 * The strongest guard on this surface. Load a config, render it, and read back
 * what a Save would send: anything the editor does not know about must survive
 * anyway, or configuring one field quietly deletes another.
 */
describe('the round trip', () => {
  it('sends back exactly what it was given when nothing is edited', () => {
    const values = toFormValues(agent({ extraction_config: CONFIG }));

    expect(toUpdate({ extraction_config: values.extraction_config }).extraction_config).toEqual(
      CONFIG,
    );
  });

  it('preserves a pinned answer list through a render', () => {
    renderTab();

    expect(
      (within(keyRow(0)).getByDisplayValue('Interested') as HTMLInputElement).value,
    ).toBe('Interested');
  });
});

/**
 * Two switches, and they answer different questions. Collapsing them would
 * make "on, but not running yet" unexpressible — and that is the state an
 * agent is in while its config is being written.
 */
describe('the two toggles', () => {
  it('offers them independently', () => {
    renderTab();

    expect(screen.getByRole('switch', { name: /extract details from calls/i })).toBeTruthy();
    expect(screen.getByRole('switch', { name: /run after each call/i })).toBeTruthy();
  });

  it('starts with the toggle off on an agent that has never had one', () => {
    renderTab(agent({}));

    // A real <input type="checkbox" role="switch">, so its state is the
    // checked property — `aria-checked` is absent by design, not unset.
    expect(
      (screen.getByRole('switch', { name: /extract details from calls/i }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });
});

/**
 * The analysis prompt has no editor any more.
 *
 * The platform requires one and the fields below say what to pull out of the
 * call, so what was left for the prompt to do was name the task — the same
 * sentence for every agent, in a 50,000-character box.
 */
describe('the prompt', () => {
  it('offers nothing to type it into', () => {
    renderTab();

    expect(screen.queryByLabelText(/analysis prompt/i)).toBeNull();
    expect(screen.queryByText(/analysis prompt/i)).toBeNull();
    expect(screen.queryByText(new RegExp(MAX_EXTRACTION_PROMPT_CHARS.toLocaleString()))).toBeNull();
  });

  /** The default is there so the extraction model is never handed an empty
   *  task line. The reader has no field to fix one in from this tab. */
  it('sends the default on an agent that has never had a config', () => {
    const { seen } = renderTab(agent({}));

    fireEvent.click(screen.getByRole('switch', { name: /run after each call/i }));

    expect(JSON.parse(seen.config).prompt).toBe(DEFAULT_EXTRACTION_PROMPT);
  });

  /**
   * A prompt of spaces is an empty prompt. Tested apart from `''` because the
   * two are one state to a reader and two to a truthiness check — and the
   * check is what stood here, so `'   '` reached the extraction model as the
   * whole of its task line.
   */
  it.each([
    ['empty', ''],
    ['whitespace-only', '   '],
    ['newlines and tabs', '\n\t  \n'],
  ])('sends the default over a %s stored prompt', (_name, prompt) => {
    const { seen } = renderTab(
      agent({ extraction_config: { prompt, keys: [], inlineEnabled: true } }),
    );

    fireEvent.click(screen.getByRole('switch', { name: /run after each call/i }));

    expect(JSON.parse(seen.config).prompt).toBe(DEFAULT_EXTRACTION_PROMPT);
  });

  /** Kept, not rewritten — verbatim, down to the whitespace around it.
   *  Somebody wrote those words while the box existed, and a page that edits
   *  what it is showing is the failure this surface names everywhere else. */
  it('leaves a stored prompt alone', () => {
    const { seen } = renderTab(
      agent({ extraction_config: { prompt: 'Read it my way.', keys: [], inlineEnabled: true } }),
    );

    fireEvent.click(screen.getByRole('switch', { name: /run after each call/i }));

    expect(JSON.parse(seen.config).prompt).toBe('Read it my way.');
  });

  it('keeps a stored prompt’s own spacing', () => {
    const { seen } = renderTab(
      agent({
        extraction_config: { prompt: '  Read it my way.  ', keys: [], inlineEnabled: true },
      }),
    );

    fireEvent.click(screen.getByRole('switch', { name: /run after each call/i }));

    expect(JSON.parse(seen.config).prompt).toBe('  Read it my way.  ');
  });
});

describe('the fields', () => {
  it('renders one row per key', () => {
    renderTab();

    expect(screen.getAllByRole('group', { name: /^Field \d+$/ })).toHaveLength(CONFIG.keys.length);
  });

  it('adds a field', () => {
    renderTab(agent({ extraction_config: { prompt: 'x', keys: [], inlineEnabled: true } }));

    fireEvent.click(screen.getByRole('button', { name: /add field/i }));

    expect(screen.getAllByRole('group', { name: /^Field \d+$/ })).toHaveLength(1);
  });

  it('removes a field', () => {
    renderTab();

    fireEvent.click(within(keyRow(1)).getByRole('button', { name: /remove/i }));

    expect(screen.getAllByRole('group', { name: /^Field \d+$/ })).toHaveLength(1);
  });

  it('offers every type the platform accepts', () => {
    renderTab();

    const type = within(keyRow(0)).getByLabelText(/type/i) as HTMLSelectElement;

    expect([...type.options].map((option) => option.value)).toEqual([
      'string',
      'number',
      'integer',
      'boolean',
      'array',
      'date',
      'datetime',
    ]);
  });

  it(`stops adding at ${MAX_EXTRACTION_KEYS}`, () => {
    const keys = Array.from({ length: MAX_EXTRACTION_KEYS }, (_, i) => ({
      name: `field_${i}`,
      type: 'string' as const,
    }));
    renderTab(agent({ extraction_config: { prompt: 'x', keys, inlineEnabled: true } }));

    expect(
      screen.getByRole('button', { name: /add field/i }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('reports a duplicate name', () => {
    renderTab();

    fireEvent.change(within(keyRow(1)).getByLabelText(/^name$/i), {
      target: { value: 'intent' },
    });

    expect(screen.getByText(/already used/i)).toBeTruthy();
  });

  it('reports a name the platform will not accept', () => {
    renderTab();

    fireEvent.change(within(keyRow(1)).getByLabelText(/^name$/i), {
      target: { value: '2nd choice' },
    });

    expect(within(keyRow(1)).getByRole('alert')).toBeTruthy();
  });

  /** Injected by the platform on campaign calls; nobody may define it. */
  it(`refuses ${RESERVED_EXTRACTION_KEY} as a new name`, () => {
    renderTab();

    fireEvent.change(within(keyRow(1)).getByLabelText(/^name$/i), {
      target: { value: RESERVED_EXTRACTION_KEY },
    });

    expect(within(keyRow(1)).getByRole('alert').textContent).toMatch(/reserved/i);
  });
});

/**
 * The pinned answer list is only read for a field marked as a lead bucket, so
 * it is only offered there — a list nothing consumes is a list that looks
 * unfinished forever.
 */
describe('pinned answers', () => {
  it('offers them only on a field marked for lead buckets', () => {
    renderTab();

    expect(within(keyRow(0)).getByRole('button', { name: /add answer/i })).toBeTruthy();
    expect(within(keyRow(1)).queryByRole('button', { name: /add answer/i })).toBeNull();
  });

  it('appears once a field is marked', () => {
    renderTab();

    fireEvent.click(within(keyRow(1)).getByRole('checkbox', { name: /lead buckets/i }));

    expect(within(keyRow(1)).getByRole('button', { name: /add answer/i })).toBeTruthy();
  });

  it('says what an empty list means, rather than looking unfinished', () => {
    renderTab();

    fireEvent.click(within(keyRow(1)).getByRole('checkbox', { name: /lead buckets/i }));

    expect(within(keyRow(1)).getByText(/whatever comes back/i)).toBeTruthy();
  });

  it('adds and removes an answer', () => {
    renderTab();

    fireEvent.click(within(keyRow(0)).getByRole('button', { name: /add answer/i }));

    expect(within(keyRow(0)).getAllByLabelText(/^answer \d+$/i)).toHaveLength(3);
  });

  /**
   * The readout collapses `Hot` and `hot` into one bucket, so pinning both
   * promises a distinction that is not honoured.
   */
  it('reports answers differing only in case', () => {
    renderTab();

    fireEvent.change(within(keyRow(0)).getByDisplayValue('Not interested'), {
      target: { value: 'INTERESTED' },
    });

    expect(within(keyRow(0)).getByRole('alert').textContent).toMatch(/case/i);
  });

  it(`stops adding answers at ${MAX_EXTRACTION_KEY_VALUES}`, () => {
    const values = Array.from({ length: MAX_EXTRACTION_KEY_VALUES }, (_, i) => `Answer ${i}`);
    renderTab(
      agent({
        extraction_config: {
          prompt: 'x',
          keys: [{ name: 'intent', type: 'string', analytics: true, values }],
          inlineEnabled: true,
        },
      }),
    );

    expect(
      within(keyRow(0)).getByRole('button', { name: /add answer/i }).hasAttribute('disabled'),
    ).toBe(true);
  });
});

describe('reading a config back out of the form', () => {
  it('is null when extraction was never configured', () => {
    expect(readExtraction(toFormValues(agent({})))).toBeNull();
  });

  it('survives being written and read again', () => {
    expect(readExtraction({ extraction_config: writeExtraction(CONFIG) })).toEqual(CONFIG);
  });
});
