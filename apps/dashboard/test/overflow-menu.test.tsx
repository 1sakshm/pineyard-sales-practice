import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OverflowMenu, type OverflowMenuItem } from '@/components/ui/overflow-menu';

/**
 * What a menu has to do besides look like one.
 *
 * `role="menu"` is a promise — arrow-key traversal, one tab stop, Escape,
 * focus that comes back — and every claim here is one a sighted mouse user
 * never notices being broken, which is exactly why none of them survive review
 * by eye. A control that claims the role and keeps none of it is worse than a
 * row of plain buttons: a keyboard reader is told how to drive it and then
 * finds that they cannot.
 */

afterEach(() => cleanup());

const pause = vi.fn();
const duplicate = vi.fn();
const remove = vi.fn();
const locked = vi.fn();

function menu(items?: OverflowMenuItem[]) {
  pause.mockClear();
  duplicate.mockClear();
  remove.mockClear();
  locked.mockClear();

  render(
    <OverflowMenu
      items={
        items ?? [
          { key: 'pause', label: 'Pause', onSelect: pause },
          { key: 'schedule', label: 'Schedule start', onSelect: locked, disabled: true },
          { key: 'duplicate', label: 'Duplicate', onSelect: duplicate },
          { key: 'sep', separator: true },
          { key: 'delete', label: 'Delete', onSelect: remove, destructive: true },
        ]
      }
    />,
  );

  return screen.getByRole('button', { name: 'More actions' });
}

const item = (name: string) => screen.getByRole('menuitem', { name });

describe('the trigger', () => {
  it('says what it opens and whether it is open', () => {
    const trigger = menu();

    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(trigger);

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('opens on ArrowDown at the first item and on ArrowUp at the last', () => {
    const trigger = menu();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Pause'));

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('Delete'));
  });

  it('moves focus into the menu on open', () => {
    // Opening a menu and leaving focus behind means the arrow keys the role
    // promises go to the page instead.
    fireEvent.click(menu());

    expect(document.activeElement).toBe(item('Pause'));
  });
});

describe('traversal', () => {
  it('walks with the arrows and wraps at both ends', () => {
    fireEvent.click(menu());
    const list = screen.getByRole('menu');

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Duplicate'));

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Delete'));

    // No scrollbar and no other affordance says "you are at the end", so a
    // stuck highlight leaves a reader holding the key with no explanation.
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Pause'));

    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('Delete'));
  });

  it('skips a disabled item rather than stopping on it', () => {
    fireEvent.click(menu());

    // "Schedule start" sits between Pause and Duplicate and is blocked.
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });

    expect(document.activeElement).toBe(item('Duplicate'));
    expect(document.activeElement).not.toBe(item('Schedule start'));
  });

  it('jumps the ends with Home and End', () => {
    fireEvent.click(menu());
    const list = screen.getByRole('menu');

    fireEvent.keyDown(list, { key: 'End' });
    expect(document.activeElement).toBe(item('Delete'));

    fireEvent.keyDown(list, { key: 'Home' });
    expect(document.activeElement).toBe(item('Pause'));
  });

  it('is one tab stop: no item is in the tab order', () => {
    fireEvent.click(menu());

    for (const el of screen.getAllByRole('menuitem')) {
      expect(el.getAttribute('tabindex')).toBe('-1');
    }
  });

  it('does not put the separator in the traversal', () => {
    fireEvent.click(menu());

    const separator = screen.getByRole('separator');
    expect(separator.tagName).not.toBe('BUTTON');
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
  });
});

describe('choosing', () => {
  it('runs the action, closes, and hands focus back to the trigger', () => {
    const trigger = menu();
    fireEvent.click(trigger);
    fireEvent.click(item('Duplicate'));

    expect(duplicate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    // The chosen item has just unmounted. Without this, focus falls to <body>
    // and the reader's next Tab starts again at the top of the page.
    expect(document.activeElement).toBe(trigger);
  });

  it('does nothing at all when a disabled item is clicked', () => {
    fireEvent.click(menu());
    fireEvent.click(item('Schedule start'));

    expect(locked).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('marks a disabled item aria-disabled rather than disabled', () => {
    // `disabled` takes the item out of the tab order and out of reach, so its
    // reason is never announced — the point of keeping it in the menu.
    fireEvent.click(menu());
    const blocked = item('Schedule start');

    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    expect((blocked as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('dismissal', () => {
  it('closes on Escape and returns focus', () => {
    const trigger = menu();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes when focus leaves it', () => {
    // Pointer-only dismissal leaves a keyboard reader tabbing away from a menu
    // that stays open over the page.
    const outside = document.createElement('button');
    document.body.appendChild(outside);

    fireEvent.click(menu());
    fireEvent.focusOut(screen.getByRole('menu'), { relatedTarget: outside });

    expect(screen.queryByRole('menu')).toBeNull();
    outside.remove();
  });

  it('stays open while focus moves between its own items', () => {
    fireEvent.click(menu());
    const list = screen.getByRole('menu');

    fireEvent.focusOut(list, { relatedTarget: item('Delete') });

    expect(screen.queryByRole('menu')).toBeTruthy();
  });

  it('closes on a click outside, and leaves focus where the reader put it', () => {
    fireEvent.click(menu());
    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Tab rather than trapping it', () => {
    fireEvent.click(menu());
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' });

    expect(screen.queryByRole('menu')).toBeNull();
  });

  // The menu is anchored to where the trigger was when it opened, so a scroll
  // would leave it floating over whatever row slid under it.
  it('closes when the page scrolls', () => {
    fireEvent.click(menu());
    fireEvent.scroll(window);

    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('inside a container that clips', () => {
  /**
   * Every agent-workspace panel is `overflow-hidden` (for its rounded head),
   * and an `absolute` menu opened inside one was cut off at the panel's edge:
   * on 2026-09-24 the action row's Delete showed 8 px of itself below the last
   * row, unreachable with a mouse. `fixed` is not clipped by an overflow
   * ancestor, so the menu is placed in the viewport, under the trigger, and
   * right-aligned to it as before.
   */
  it('is placed in the viewport under the trigger, not inside the container', () => {
    const trigger = menu();
    trigger.getBoundingClientRect = () =>
      ({ top: 500, bottom: 532, left: 900, right: 932, width: 32, height: 32, x: 900, y: 500 }) as DOMRect;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });

    fireEvent.click(trigger);
    const style = screen.getByRole('menu').style;

    expect(style.position).toBe('fixed');
    expect(style.top).toBe('536px');
    expect(style.right).toBe('268px');
  });
});

describe('destructive items', () => {
  it('are fenced off by a separator and drawn in danger, with the word doing the work', () => {
    fireEvent.click(menu());
    const remove = item('Delete');

    expect(remove.className).toContain('--danger');
    expect(remove.textContent).toBe('Delete');
    expect(screen.getByRole('separator')).toBeTruthy();
  });
});

describe('nothing to offer', () => {
  it('renders no trigger at all when there is no action', () => {
    render(<OverflowMenu items={[{ key: 'sep', separator: true }]} />);

    // Absent, not disabled: a menu that opens onto a blank card reads as a
    // fault rather than as an absence.
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  });

  it('still opens when every action is blocked, so the reasons can be read', () => {
    const trigger = menu([
      { key: 'a', label: 'Mark complete', onSelect: locked, disabled: true, hint: 'Calls are still connected.' },
    ]);

    fireEvent.click(trigger);

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByText('Calls are still connected.')).toBeTruthy();
  });
});
