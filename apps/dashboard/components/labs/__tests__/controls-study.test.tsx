import { beforeAll, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ControlsStudy } from '@/components/labs/controls-study';

// React Aria measures overlays and toasts and escapes ids with CSS.escape;
// jsdom has none of these.
beforeAll(() => {
  if (!globalThis.CSS) {
    globalThis.CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    } as unknown as typeof CSS;
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!globalThis.matchMedia) {
    globalThis.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    })) as unknown as typeof globalThis.matchMedia;
  }
});

const SECTIONS = [
  'calendar',
  'daterange',
  'combobox',
  'toast',
  'pagination',
  'buttons',
  'existing',
  'computed',
];

/** The visible text of a date input, segments joined, e.g. "8/27/2026". */
const segmentsText = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('[data-slot="date-input-group-segment"]'))
    .map((s) => s.textContent?.trim() ?? '')
    .join('');

describe('ControlsStudy', () => {
  it('renders every section', () => {
    const { container } = render(<ControlsStudy />);
    for (const id of SECTIONS) {
      expect(container.querySelector(`section#${id}`), id).not.toBeNull();
    }
  });

  it('shows the last 7 days as the default range', () => {
    render(<ControlsStudy />);
    const end = new Date();
    const start = new Date(end);
    start.setDate(end.getDate() - 6);
    const fmt = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;

    expect(segmentsText(screen.getByTestId('range-start'))).toBe(fmt(start));
    expect(segmentsText(screen.getByTestId('range-end'))).toBe(fmt(end));
  });

  it('opens the combobox and filters the agents', async () => {
    render(<ControlsStudy />);
    const input = screen.getByRole('combobox', { name: 'Agent' });
    expect(screen.getByTestId('combobox-selection').textContent).toContain('Cleo');

    await act(async () => {
      input.focus();
    });
    await act(async () => {
      fireEvent.input(input, { target: { value: 'Gre' } });
    });

    const listbox = await screen.findByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain('Greta');

    await act(async () => {
      fireEvent.click(options[0]);
    });
    expect(screen.getByTestId('combobox-selection').textContent).toContain('Greta (Support callback)');
  });

  it('changes page on click', async () => {
    render(<ControlsStudy />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });
    expect(within(nav).getByRole('button', { name: 'Page 1' }).getAttribute('aria-current')).toBe('page');

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: 'Page 5' }));
    });
    expect(within(nav).getByRole('button', { name: 'Page 5' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('button', { name: 'Page 1' }).getAttribute('aria-current')).toBeNull();

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: /Next/ }));
    });
    expect(within(nav).getByRole('button', { name: 'Page 6' }).getAttribute('aria-current')).toBe('page');
  });

  it('raises a toast on click', async () => {
    render(<ControlsStudy />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start campaign' }));
    });
    expect(await screen.findByText('Campaign started')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Release number' }));
    });
    expect(await screen.findByText('Number release failed')).toBeTruthy();
  });
});
