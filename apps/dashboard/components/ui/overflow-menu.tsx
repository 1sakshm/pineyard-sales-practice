'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';

/**
 * The actions a surface has room to offer but not room to show.
 *
 * A **real menu widget**, not a styled dropdown: `role="menu"` promises
 * arrow-key traversal, a single tab stop, Escape, and focus that comes back
 * where it started, and a control that claims the role without keeping those
 * promises is worse than a row of plain buttons — a keyboard reader is told
 * how to drive it and then finds that they cannot.
 *
 * The rules it keeps, each one invisible to a sighted mouse user and therefore
 * the kind that does not survive review by eye:
 *
 * - the trigger says what it opens (`aria-haspopup="menu"`) and whether it is
 *   open (`aria-expanded`);
 * - the menu is one tab stop — items carry `tabIndex={-1}` and are reached
 *   with the arrow keys, which is what the role promises;
 * - traversal **wraps**, skips disabled items, and Home/End jump the ends;
 * - Escape closes and hands focus back to the trigger, as does choosing an
 *   item. Without that the focused element unmounts and focus falls to
 *   `<body>`, sending the reader's next Tab back through the whole page;
 * - dismissal handles `focusout` as well as an outside click. Pointer-only
 *   leaves a keyboard user tabbing away from a menu that stays open;
 * - a disabled item is `aria-disabled`, never `disabled`: a disabled button
 *   leaves the tab order entirely, so its reason is never announced. It is
 *   skipped by the arrows and does nothing when clicked.
 *
 * Destructive items sit **below a separator** and are drawn in `--danger`,
 * with the word doing the work — colour never carries the meaning alone.
 */

export interface OverflowMenuAction {
  key: string;
  label: string;
  onSelect: () => void;
  /** Kept in the menu and explained, rather than removed: a status-driven
   *  action is absent, but an action blocked for a stated reason stays. */
  disabled?: boolean;
  /** Extra copy for a disabled item, announced with its label. */
  hint?: string;
  destructive?: boolean;
}

export interface OverflowMenuSeparator {
  key: string;
  separator: true;
}

export type OverflowMenuItem = OverflowMenuAction | OverflowMenuSeparator;

function isAction(item: OverflowMenuItem): item is OverflowMenuAction {
  return !('separator' in item);
}

function isSelectable(item: OverflowMenuItem | undefined): item is OverflowMenuAction {
  return item !== undefined && isAction(item) && !item.disabled;
}

export function OverflowMenu({
  label = 'More actions',
  items,
  trigger,
}: {
  /** The trigger's accessible name. Names what it opens, since the glyph
   *  cannot: several of these can share a page. */
  label?: string;
  items: OverflowMenuItem[];
  /**
   * A worded trigger in place of the `…` glyph.
   *
   * The same widget underneath — one tab stop, arrow traversal, focus that
   * comes home — because a menu that opens off a word is still a menu. The
   * word is what a glyph cannot carry: "Reports" beside "Duplicate" is a
   * choice, and a second `…` beside the first is not.
   */
  trigger?: { label: string; icon?: React.ReactNode };
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  /**
   * Where the menu sits, in the viewport.
   *
   * `fixed` rather than `absolute`, because the menu opens inside containers
   * that clip: every agent-workspace panel is `overflow-hidden`, and an
   * absolute menu under the last row of one was cut off at the panel's edge —
   * the Delete item unreachable. Fixed positioning is not clipped by an
   * overflow ancestor, and the menu stays inside `rootRef`, so outside-click
   * and focusout keep working unchanged.
   */
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  const first = () => items.findIndex(isSelectable);
  const last = () => {
    for (let i = items.length - 1; i >= 0; i -= 1) if (isSelectable(items[i])) return i;
    return -1;
  };

  /**
   * The next selectable item in `step`'s direction, wrapping.
   *
   * Wrapping is part of the pattern rather than a nicety: the menu has no
   * scrollbar and no other affordance for "you are at the end", so a reader
   * holding ArrowDown on a stuck highlight has no way to know why.
   */
  const step = (from: number, direction: 1 | -1): number => {
    const count = items.length;
    for (let i = 1; i <= count; i += 1) {
      const index = (from + direction * i + count * count) % count;
      if (isSelectable(items[index])) return index;
    }
    return from;
  };

  // Focus follows the highlight, because in a menu the highlight *is* focus —
  // that is what separates this pattern from the listbox next door, which owns
  // its options through `aria-activedescendant`.
  useEffect(() => {
    if (open) itemRefs.current[active]?.focus();
  }, [open, active]);

  /**
   * Closing, and whether focus comes home.
   *
   * Escape, Tab and choosing an item all leave focus on an element that is
   * about to unmount, so it is handed back to the trigger explicitly —
   * otherwise it falls to `<body>` and the reader's next Tab starts again at
   * the top of the page. An outside click and a focusout are the opposite
   * case: the reader has already said where they want to be, and yanking them
   * back would be the menu arguing with them.
   */
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    // Pointer alone leaves a keyboard user unable to dismiss: they tab away
    // and the menu stays open over the page.
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && !rootRef.current?.contains(next)) setOpen(false);
    };

    // The position was taken from the trigger when the menu opened, so any
    // scroll or resize would leave it floating over whatever moved under it.
    const onMove = () => setOpen(false);

    const root = rootRef.current;
    document.addEventListener('mousedown', onPointerDown);
    root?.addEventListener('focusout', onFocusOut);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      root?.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  /**
   * Opening lands on `index`, or on the first item there is when every action
   * is blocked.
   *
   * An all-disabled menu still opens: each item carries the reason it cannot
   * be used, and a trigger that does nothing when pressed is the one outcome
   * that explains nothing at all.
   */
  const openAt = (index: number) => {
    const target = index === -1 ? items.findIndex(isAction) : index;
    if (target === -1) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    // Under the trigger with the old `mt-1` gap, right edges aligned as the
    // absolute menu's `right-0` had them.
    setPosition(rect ? { top: rect.bottom + 4, right: window.innerWidth - rect.right } : null);
    setActive(target);
    setOpen(true);
  };

  const choose = (item: OverflowMenuAction) => {
    // Closed first, so the handler runs against a page that is no longer
    // holding a menu over it — and focus is back on the trigger before an
    // action that opens a dialog of its own takes it somewhere else.
    close(true);
    item.onSelect();
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openAt(first());
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAt(last());
    }
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive(step(active, 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive(step(active, -1));
        break;
      case 'Home':
        event.preventDefault();
        openAt(first());
        break;
      case 'End':
        event.preventDefault();
        openAt(last());
        break;
      case 'Escape':
        event.preventDefault();
        close(true);
        break;
      case 'Tab':
        // A menu is not a place to tab through. Closing here rather than
        // trapping keeps the reader's Tab meaning what it means everywhere
        // else on the page — it moves on from the trigger.
        close(true);
        break;
      default:
        break;
    }
  };

  // Nothing to offer is nothing to show. An empty menu is a control that opens
  // onto a blank card, which reads as a fault rather than as an absence.
  if (!items.some(isAction)) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        onKeyDown={onTriggerKeyDown}
        onClick={() => (open ? close(false) : openAt(first()))}
        className={
          trigger
            ? 'inline-flex h-9 items-center justify-center gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--surface)] px-3 text-[13.5px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] focus:border-[var(--accent)] focus:outline-none'
            : 'inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius)] border border-[var(--border-control)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus:border-[var(--accent)] focus:outline-none'
        }
      >
        {trigger ? (
          <>
            {trigger.icon}
            {trigger.label}
            <ChevronDown size={14} aria-hidden className="text-[var(--text-muted)]" />
          </>
        ) : (
          <MoreHorizontal size={16} aria-hidden />
        )}
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={
            position
              ? { position: 'fixed', top: position.top, right: position.right }
              : undefined
          }
          className="absolute right-0 z-20 mt-1 min-w-[208px] rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] py-1 shadow-[var(--shadow-menu)]"
        >
          {items.map((item, index) =>
            isAction(item) ? (
              <button
                key={item.key}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                // aria-disabled, not disabled: a disabled button leaves the
                // tab order and the accessibility tree's reach, so a reader
                // never hears the item exists or why it cannot be used.
                aria-disabled={item.disabled || undefined}
                tabIndex={-1}
                onClick={() => {
                  if (item.disabled) return;
                  choose(item);
                }}
                className={`block w-full px-3 py-1.5 text-left text-[13px] ${
                  item.disabled
                    ? 'cursor-not-allowed text-[var(--text-faint)]'
                    : item.destructive
                      ? 'text-[var(--danger)] hover:bg-[var(--surface-hover)]'
                      : 'text-[var(--text)] hover:bg-[var(--surface-hover)]'
                } focus:bg-[var(--surface-hover)] focus:outline-none`}
              >
                {item.label}
                {item.hint ? (
                  <span className="mt-0.5 block text-[11.5px] text-[var(--text-faint)]">
                    {item.hint}
                  </span>
                ) : null}
              </button>
            ) : (
              <div
                key={item.key}
                role="separator"
                className="my-1 h-px bg-[var(--border)]"
                aria-orientation="horizontal"
              />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
