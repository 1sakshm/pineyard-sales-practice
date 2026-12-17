import { act, fireEvent } from '@testing-library/react';

/**
 * Driving a React Aria date or time field from a test.
 *
 * The field is a group of `spinbutton` segments, one per part, and jsdom has
 * no way to type into a contenteditable span — React's `onBeforeInput` never
 * fires there. The arrow keys do work, and they are enough: a test that steps
 * the hour up by one and sees `10:00` leave the component has proved the
 * value crosses the boundary in the right shape, which is the claim.
 *
 * Also the two globals React Aria reads that jsdom lacks. `matchMedia` is
 * stubbed app-wide in `test/setup.ts`; these two are only needed where an
 * overlay or a field is rendered, so they are asked for by the tests that do.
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
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
}

/** The segment holding one part of the value — `hour`, `minute`, `day`, … */
export function segment(field: HTMLElement, type: string): HTMLElement {
  const el = field.querySelector<HTMLElement>(`[role="spinbutton"][data-type="${type}"]`);
  if (!el) throw new Error(`No ${type} segment in ${field.outerHTML.slice(0, 120)}`);
  return el;
}

/** The value as the reader sees it, segments and literals joined: `09:00`. */
export function readField(field: HTMLElement): string {
  return Array.from(field.querySelectorAll('[data-slot="date-input-group-segment"]'))
    .map((s) => s.textContent?.trim() ?? '')
    .join('')
    // React Aria wraps the value in bidi isolates for the screen reader.
    .replace(/[⁦-⁩]/g, '');
}

/** ArrowUp or ArrowDown on one segment, `times` over, one render each — the
 *  segment state is spread from a closure, so batched keystrokes keep only
 *  the last. */
export async function step(
  field: HTMLElement,
  type: string,
  direction: 'up' | 'down',
  times = 1,
) {
  const el = segment(field, type);
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      el.focus();
      fireEvent.keyDown(el, { key: direction === 'up' ? 'ArrowUp' : 'ArrowDown' });
    });
  }
}
