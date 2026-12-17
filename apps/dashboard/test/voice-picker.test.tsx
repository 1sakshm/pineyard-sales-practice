import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { VoicePicker } from '@/components/agents/voice-picker';
import type { Voice } from '@/lib/types';

/**
 * The voice control.
 *
 * An agent's `language` is read-only upstream and *follows its voice*, so
 * there is no separate language field to set — which is precisely what makes a
 * language filter over voice cards the right control, and two independent
 * pickers that can disagree the wrong one.
 */

afterEach(cleanup);

function voice(overrides: Partial<Voice> = {}): Voice {
  return {
    id: 'voice-1',
    name: 'Anisha',
    description: 'Warm, unhurried.',
    language: 'en',
    gender: 'female',
    tier: 'va-1-pro',
    ...overrides,
  };
}

const CATALOGUE: Voice[] = [
  voice({ id: 'v-en-1', name: 'Anisha', language: 'en' }),
  voice({ id: 'v-en-2', name: 'Rohan', language: 'en', gender: 'male' }),
  voice({ id: 'v-hi-1', name: 'Meera', language: 'hi', tier: 'va-1' }),
  voice({ id: 'v-mr-1', name: 'Kavya', language: 'mr' }),
];

function setup(props: Partial<Parameters<typeof VoicePicker>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <VoicePicker voices={CATALOGUE} error={null} value={null} onChange={onChange} {...props} />,
  );
  return { onChange };
}

/**
 * The voice cards, by name, in render order.
 *
 * Scoped to the voice group rather than to every `radio` on the page: the
 * language filter's chips are radios too, and reading both groups at once
 * would count a filter as a voice.
 */
function cardNames(): string[] {
  return within(screen.getByRole('radiogroup', { name: 'Voice' }))
    .getAllByRole('radio')
    .map((card) => card.getAttribute('data-voice-name') ?? '');
}

/** Clicks one of the language filter's chips. */
function filterBy(label: string): void {
  fireEvent.click(
    within(screen.getByRole('radiogroup', { name: /language/i })).getByRole('radio', {
      name: new RegExp(`^${label}`),
    }),
  );
}

describe('the cards', () => {
  it('renders one per voice, with its language and tier', () => {
    setup();

    const card = screen.getByRole('radio', { name: /Anisha/ });

    expect(within(card).getByText('en')).toBeTruthy();
    expect(within(card).getByText('va-1-pro')).toBeTruthy();
  });

  it('reports the chosen voice by id', () => {
    const { onChange } = setup();

    fireEvent.click(screen.getByRole('radio', { name: /Meera/ }));

    expect(onChange).toHaveBeenCalledWith('v-hi-1');
  });

  it('marks the current voice as the selected one', () => {
    setup({ value: 'v-hi-1' });
    // Explicitly All: the picker otherwise opens on the selected voice's own
    // language, and this case is about the mark, not about the filter.
    filterBy('All');

    expect(screen.getByRole('radio', { name: /Meera/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /Anisha/ }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });
});

describe('the language filter', () => {
  /**
   * Derived from what came back, never hardcoded. The platform adds languages
   * on its own schedule, and a fixed list would silently hide the new one —
   * the voice would still be in the grid but unreachable by filter.
   */
  it('offers exactly the languages the catalogue actually contains', () => {
    setup();

    const filter = screen.getByRole('radiogroup', { name: /language/i });
    const options = within(filter)
      .getAllByRole('radio')
      .map((option) => option.textContent ?? '');

    expect(options.some((label) => label.includes('All'))).toBe(true);
    expect(options.some((label) => label.includes('en'))).toBe(true);
    expect(options.some((label) => label.includes('hi'))).toBe(true);
    expect(options.some((label) => label.includes('mr'))).toBe(true);
    expect(options.some((label) => label.includes('ta'))).toBe(false);
  });

  it('narrows the grid to one language', () => {
    setup();

    filterBy('en');

    expect(cardNames()).toEqual(['Anisha', 'Rohan']);
  });

  it('shows every voice again under All', () => {
    setup();

    filterBy('hi');
    filterBy('All');

    expect(cardNames()).toHaveLength(CATALOGUE.length);
  });

  /**
   * Opening on the selected voice's language, rather than on All, is what
   * makes the filter useful on an agent that already has a voice: the reader
   * lands among the alternatives to what they have.
   */
  it('opens on the selected voice’s language', () => {
    setup({ value: 'v-hi-1' });

    expect(cardNames()).toEqual(['Meera']);
  });

  /**
   * A picker that hides the current selection reads as having lost it. The
   * selected voice is always rendered, whatever the filter says.
   */
  it('keeps the selected voice visible under a filter that excludes it', () => {
    setup({ value: 'v-hi-1' });

    filterBy('mr');

    expect(cardNames()).toContain('Meera');
    expect(cardNames()).toContain('Kavya');
  });
});

describe('when there is nothing to choose from', () => {
  /** An unreachable catalogue is not an empty one, and must not read as one. */
  it('reports a load failure instead of an empty grid', () => {
    render(
      <VoicePicker voices={null} error="Could not load the voice list." value={null} onChange={vi.fn()} />,
    );

    expect(screen.getByText(/Could not load the voice list/)).toBeTruthy();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('says so while still loading, rather than showing nothing', () => {
    render(<VoicePicker voices={null} error={null} value={null} onChange={vi.fn()} />);

    expect(screen.getByText(/Loading/i)).toBeTruthy();
  });

  it('explains a genuinely empty catalogue', () => {
    render(<VoicePicker voices={[]} error={null} value={null} onChange={vi.fn()} />);

    expect(screen.getByText(/no voices/i)).toBeTruthy();
  });
});
