import { act, fireEvent } from '@testing-library/react';

/**
 * What React Aria touches that jsdom does not have.
 *
 * Overlays are measured with ResizeObserver, ids are escaped with CSS.escape,
 * and media queries are read on mount. Stubbed rather than mocked away, so a
 * component that starts depending on real behaviour fails loudly instead of
 * silently. Call from a `beforeAll`.
 */
export function stubReactAria() {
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
}

/** The visible text of a date input, segments joined, e.g. "8/27/2026". */
export function segmentsText(el: HTMLElement): string {
  return Array.from(el.querySelectorAll('[data-slot="date-input-group-segment"]'))
    .map((s) => s.textContent?.trim() ?? '')
    .join('');
}

/**
 * Fills every segment of a date input with the keyboard: ArrowUp on an empty
 * segment commits the placeholder's value for that part, and once each part
 * holds one the field has a date. The date it lands on is today-shaped and
 * not asserted on; what matters is that a whole value was committed.
 *
 * One `act` per keystroke, deliberately: the segment state is spread from a
 * closure on each change, so two keystrokes batched into one render keep only
 * the second.
 */
export async function fillSegments(el: HTMLElement) {
  for (const segment of el.querySelectorAll<HTMLElement>('[role="spinbutton"]')) {
    await act(async () => {
      segment.focus();
      fireEvent.keyDown(segment, { key: 'ArrowUp' });
    });
  }
}
