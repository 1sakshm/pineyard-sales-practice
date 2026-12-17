import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { VoiceCombobox } from '@/components/agents/voice-combobox';
import { voicePalette } from '@/components/ui/flow-tile';
import { VOICE_PALETTES } from '@/components/ui/voice-palettes';
import type { Voice } from '@/lib/types';

/**
 * The Voice Picker on Settings: the chosen voice as a flowing tile on the
 * trigger, the catalogue as tiles in a plain list.
 *
 * An agent's `language` is read-only upstream and *follows its voice*, so
 * there is no separate language field to set — which is why language is a
 * plain list.  Every assertion on filtering went with the search bar.
 */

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

/** A 2D context that accepts every call the field makes and records none. */
function fakeContext(): CanvasRenderingContext2D {
  const noop = () => {};
  return {
    clearRect: noop,
    fillRect: noop,
    drawImage: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    fillStyle: '',
    filter: '',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
  } as unknown as CanvasRenderingContext2D;
}

const raf = vi.fn(() => 1);

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(fakeContext) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  // Never calls back: each call is one animation loop *started*, which is
  // exactly what the static-tile assertion counts.
  globalThis.requestAnimationFrame = raf as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = vi.fn() as unknown as typeof cancelAnimationFrame;
  // jsdom lacks these; radix's popper and cmdk's list touch them on open.
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  cleanup();
  raf.mockClear();
});

function setup(props: Partial<Parameters<typeof VoiceCombobox>[0]> = {}) {
  const onChange = vi.fn();
  render(<VoiceCombobox voices={CATALOGUE} error={null} value={null} onChange={onChange} {...props} />);
  return { onChange };
}

function trigger(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Voice' });
}

async function open(): Promise<void> {
  fireEvent.click(trigger());
  await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
}

/** The listed voices, by name, in render order. */
function listed(): string[] {
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((row) => row.getAttribute('data-voice-name') ?? '');
}

describe('the trigger', () => {
  it('shows the selected voice as a tile with its name and language · gender · tier', () => {
    setup({ value: 'v-hi-1' });

    const button = trigger();
    expect(button.getAttribute('data-voice-name')).toBe('Meera');
    expect(within(button).getByText('Meera')).toBeTruthy();
    expect(within(button).getByText('Hindi · female · va-1')).toBeTruthy();
    expect(within(button).getByTestId('flow-mark')).toBeTruthy();
  });

  it('asks for a voice when none is set', () => {
    setup();

    expect(trigger().textContent).toMatch(/Select a voice/);
    expect(within(trigger()).queryByTestId('flow-mark')).toBeNull();
  });

  /** One live canvas: the trigger's. */
  it('animates its tile', () => {
    setup({ value: 'v-hi-1' });

    expect(raf).toHaveBeenCalledTimes(1);
  });
});

describe('the list', () => {
  it('opens with every voice, each as a tile with its meta line', async () => {
    setup();
    await open();

    expect(listed()).toEqual(['Anisha', 'Rohan', 'Meera', 'Kavya']);
    const row = screen.getByRole('option', { name: /Rohan/ });
    expect(within(row).getByTestId('flow-mark')).toBeTruthy();
    expect(within(row).getByText('English · male · va-1-pro')).toBeTruthy();
  });

  /**
   * Forty voices must not mean forty animation loops. Every list tile draws
   * once and stops; only the trigger's runs.
   */
  it('draws its tiles once, without starting an animation per row', async () => {
    setup({ value: 'v-hi-1' });
    expect(raf).toHaveBeenCalledTimes(1);

    await open();

    expect(raf).toHaveBeenCalledTimes(1);
    const rows = within(screen.getByRole('listbox')).getAllByRole('option');
    for (const row of rows) {
      expect(row.querySelector('canvas')?.getAttribute('data-static')).toBe('true');
    }
  });

  it('has no search bar: the catalogue is short and reads as a plain list', async () => {
    setup();
    await open();

    expect(screen.queryByPlaceholderText(/Search/)).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Search/ })).toBeNull();
    expect(listed()).toEqual(['Anisha', 'Rohan', 'Meera', 'Kavya']);
  });

  it('marks the selected voice', async () => {
    setup({ value: 'v-hi-1' });
    await open();

    expect(screen.getByRole('option', { name: /Meera/ }).getAttribute('data-checked')).toBe('true');
    expect(screen.getByRole('option', { name: /Anisha/ }).getAttribute('data-checked')).toBeNull();
  });

  it('reports the chosen voice by id and closes', async () => {
    const { onChange } = setup();
    await open();

    fireEvent.click(screen.getByRole('option', { name: /Kavya/ }));

    expect(onChange).toHaveBeenCalledWith('v-mr-1');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('can be driven from the keyboard', async () => {
    const { onChange } = setup();
    await open();

    const list = screen.getByRole('listbox');
    const root = list.closest('[cmdk-root]') ?? list;
    fireEvent.keyDown(root, { key: 'ArrowDown' });
    fireEvent.keyDown(root, { key: 'ArrowDown' });
    fireEvent.keyDown(root, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^v-/));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('the palette', () => {
  it('uses the decoded artwork when a voice name maps to it', () => {
    expect(voicePalette({ id: 'x', name: 'Husky Storyteller' })).toBe(VOICE_PALETTES['husky-storyteller'].colors);
    expect(voicePalette({ id: 'x', name: 'James — Husky Storyteller' })).toBe(VOICE_PALETTES['husky-storyteller'].colors);
  });

  it('generates a stable 64-colour palette from any other name', () => {
    const a = voicePalette({ id: 'v-1', name: 'Anisha' });

    expect(a).toHaveLength(64);
    expect(a.every((hex) => /^#[0-9a-f]{6}$/.test(hex))).toBe(true);
    expect(voicePalette({ id: 'v-9', name: 'Anisha' })).toEqual(a);
    expect(voicePalette({ id: 'v-1', name: 'Rohan' })).not.toEqual(a);
  });
});

describe('when there is nothing to choose from', () => {
  /** An unreachable catalogue is not an empty one, and must not read as one. */
  it('reports a load failure instead of an empty list', () => {
    render(<VoiceCombobox voices={null} error="Could not load the voice list." value={null} onChange={vi.fn()} />);

    expect(screen.getByRole('alert').textContent).toMatch(/Could not load the voice list/);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('says so while still loading, rather than showing nothing', () => {
    render(<VoiceCombobox voices={null} error={null} value={null} onChange={vi.fn()} />);

    expect(screen.getByText(/Loading/i)).toBeTruthy();
  });

  it('explains a genuinely empty catalogue', () => {
    render(<VoiceCombobox voices={[]} error={null} value={null} onChange={vi.fn()} />);

    expect(screen.getByText(/no voices/i)).toBeTruthy();
  });
});
