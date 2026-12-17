'use client';

import { useEffect } from 'react';

/**
 * The one question asked before unsaved work is thrown away, and the one place
 * that knows whether there is any.
 *
 * **A partial guard is worse than none.** Guarding the six tab links while
 * leaving the "← Agents" link directly above them unguarded does not protect
 * half the exits — it teaches the reader that this page asks before it
 * discards, and then discards silently on the route most of them take. So the
 * check does not live on individual links: a page declares that it holds
 * unsaved work, and every way out consults that.
 *
 * `beforeunload` covers a reload, a close and a real navigation. It never
 * fires on a client-side route change, which is how a reader actually leaves
 * a page in this app — hence the capture-phase click guard, which sees an
 * in-app anchor before the router does. The browser's Back button is the one
 * exit that cannot be intercepted this way: `popstate` fires after the history
 * entry has already changed and cannot be cancelled. Nothing here pretends
 * otherwise.
 */

export const UNSAVED_PROMPT = 'You have unsaved changes. Leave without saving?';

/** Tokens held by whatever currently has unsaved work. A count rather than a
 *  boolean so two holders cannot clear each other's claim on unmount. */
const holders = new Set<symbol>();

export function hasUnsavedWork(): boolean {
  return holders.size > 0;
}

/** True when it is safe to proceed: either nothing would be lost, or the
 *  reader said to discard it. */
export function confirmDiscard(dirty: boolean): boolean {
  if (!dirty) return true;

  // `confirm` is deliberate rather than a styled dialog. This has to answer
  // synchronously from inside an event handler that must decide *now* whether
  // to cancel a navigation; an async dialog cannot, and would let the
  // navigation through while still asking.
  return window.confirm(UNSAVED_PROMPT);
}

/**
 * Asked by anything that would navigate away. Returns true when the caller may
 * proceed. Navigation that is not an anchor — the workspace switcher, which
 * changes what the current URL means without moving — calls this directly.
 */
export function confirmLeaveUnsaved(): boolean {
  return confirmDiscard(hasUnsavedWork());
}

export interface UnsavedGuardOptions {
  /**
   * Whether a tab change on THIS page throws the form away.
   *
   * Default false, which is the agent surface: its tabs are a query change the
   * App Router serves without unmounting the page, so the form survives and
   * asking would be the prompt that means nothing (see the same-path rule
   * below). The campaign detail page renders its tabs as a ternary, so
   * switching tabs unmounts the settings form and everything typed into it —
   * there, silence IS the silent loss.
   *
   * It is a property of the page rather than of the link, which is why it is
   * declared here beside `dirty` and not sniffed from the URL: nothing in an
   * href says whether the component behind it will survive the click.
   */
  discardsOnTabChange?: boolean;
}

/**
 * Declares that this component holds unsaved work, and guards every exit while
 * it does.
 */
export function useUnsavedGuard(dirty: boolean, options: UnsavedGuardOptions = {}): void {
  const { discardsOnTabChange = false } = options;

  useEffect(() => {
    if (!dirty) return;

    const token = Symbol('unsaved');
    holders.add(token);

    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);

    const onClick = (event: MouseEvent) => {
      // Modified clicks open elsewhere and leave this page where it is, so
      // there is nothing to lose and nothing to ask about.
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const href = anchor.getAttribute('href') ?? '';
      // A same-page fragment does not unmount anything.
      if (href.startsWith('#')) return;

      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin) return;

      // Same path, different query — a tab change. The App Router keeps the
      // page component mounted across these, so on a page whose tabs are all
      // rendered together the form and everything typed into it survive: there
      // is nothing to lose, and asking anyway is worse than not asking. A
      // reader who is told "leave without saving?", says yes, and then finds
      // their changes still there and Save still armed has learnt that this
      // prompt does not mean what it says — which is exactly what makes them
      // click through it on the exit that does discard.
      //
      // Unless the page says otherwise. A page that renders one tab at a time
      // unmounts the form on this very click, and there the silence is the
      // loss rather than the courtesy.
      if (!discardsOnTabChange && destination.pathname === window.location.pathname) return;

      if (!confirmDiscard(true)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    // Capture, so this runs before the router's own handler and can still
    // cancel the navigation.
    document.addEventListener('click', onClick, true);

    return () => {
      holders.delete(token);
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, discardsOnTabChange]);
}
