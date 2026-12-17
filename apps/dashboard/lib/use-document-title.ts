'use client';

import { useEffect, useId } from 'react';

/**
 * The browser tab's title, per route.
 *
 * Every page used to read "Pineyard", which leaves a reader with five tabs of the
 * dashboard open nothing to tell them apart by, and a screen-reader user no
 * announcement when a client-side navigation lands.
 *
 * Several components on one screen may ask for a title — a layout names the
 * section, a page inside it names the record — and React runs a parent's
 * effects AFTER its children's, so "last effect wins" would let the layout's
 * generic title overwrite the page's specific one. Each caller therefore
 * passes a `depth`; the deepest live request wins, ties to the most recent.
 * When the last request unmounts the title goes back to what it was before
 * any of them, so leaving the section does not strand its title on another
 * page.
 */

interface Request {
  title: string;
  depth: number;
  seq: number;
}

const requests = new Map<string, Request>();
let seq = 0;
let original: string | null = null;

/** The title the registry would set now; exported for tests. */
export function resolveDocumentTitle(): string | null {
  let best: Request | null = null;
  for (const request of requests.values()) {
    if (!best || request.depth > best.depth || (request.depth === best.depth && request.seq > best.seq)) {
      best = request;
    }
  }
  return best?.title ?? null;
}

function apply(): void {
  if (typeof document === 'undefined') return;
  const next = resolveDocumentTitle();
  if (next !== null) {
    document.title = next;
  } else if (original !== null) {
    document.title = original;
    original = null;
  }
}

/** "Calls · Sales Practice · Pineyard" — the product name last, where tabs truncate it first. */
export function titleOf(...parts: Array<string | null | undefined | false>): string {
  return [...parts.filter((part): part is string => typeof part === 'string' && part.trim().length > 0), 'Pineyard'].join(
    ' · ',
  );
}

export function useDocumentTitle(title: string | null | undefined, depth = 1): void {
  const id = useId();
  useEffect(() => {
    if (!title) return;
    if (original === null && requests.size === 0 && typeof document !== 'undefined') original = document.title;
    requests.set(id, { title, depth, seq: ++seq });
    apply();
    return () => {
      requests.delete(id);
      apply();
    };
  }, [id, title, depth]);
}
