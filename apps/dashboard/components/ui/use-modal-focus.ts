'use client';

import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), audio[controls], [tabindex]:not([tabindex="-1"])';

/**
 * Everything `aria-modal="true"` promises, in one place.
 *
 * That attribute tells assistive technology the rest of the page is
 * unavailable. Moving focus in once does not keep the promise: Tab walks
 * straight back out into the sidebar and whatever the surface behind is
 * showing, which stays clickable through a 20%-alpha scrim — so a reader can
 * operate the page they were told was inert, and a screen-reader user is
 * simply lost.
 *
 * Written once because it was got right once, for the phone-numbers
 * confirmation, and then written again — minus the trap, minus the initial
 * focus, minus the restore — for the calls slide-over. A second `aria-modal`
 * surface arriving without it is the signal to lift it out rather than to
 * re-derive it a third time.
 *
 * The panel takes focus itself on open (it needs `tabIndex={-1}`) and hands it
 * back to whatever opened it on close, or a keyboard user is returned to the
 * top of the document with their place lost.
 *
 * @param panel     the element carrying `role="dialog"`
 * @param onDismiss Escape, or null while dismissal must be refused — mid-request,
 *                  where the reader must not be left unsure whether it went through
 */
export function useModalFocus(
  panel: RefObject<HTMLElement | null>,
  onDismiss: (() => void) | null,
): void {
  // The control that opened it. Captured on mount, before focus moves.
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    panel.current?.focus();

    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [panel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && onDismiss) {
        onDismiss();
        return;
      }

      if (event.key !== 'Tab' || !panel.current) return;

      const focusable = panel.current.querySelectorAll<HTMLElement>(FOCUSABLE);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      // The panel itself holds focus until something inside is reached, so a
      // Tab from the container has to be redirected explicitly.
      const active = document.activeElement;
      if (!panel.current.contains(active) || active === panel.current) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panel, onDismiss]);
}
