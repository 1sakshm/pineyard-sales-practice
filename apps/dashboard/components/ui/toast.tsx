'use client';

import type { ReactNode } from 'react';
import { ToastProvider, toast as heroToast } from '@heroui/react';

/**
 * The one toast region, and the two verbs the dashboard says through it.
 *
 * Mounted once, in the dash layout, after the page: the queue is global, so a
 * toast raised by a page survives that page navigating away — a deleted
 * campaign can still say so from the list it lands on. Bottom-centre, as the
 * labs settled it, and above the modals: the region shares their z-index and
 * comes later in the document, so a refusal raised from a dialog is not
 * painted behind it.
 *
 * Only `success` and `danger` are offered. Every colour is HeroUI's, fed from
 * the Pineyard tokens that `globals.css` maps into its variables, so a call site
 * never chooses one — and cannot choose wrong. The region is a live region by
 * construction (each toast is an `alertdialog` holding an `alert`), which is
 * what the `role="status"` banners these replace were promising.
 */

/** What one toast can carry. Anything longer belongs on the page. */
type Copy = [title: string, description?: ReactNode];

export const toast = {
  /** Something happened, and it is the thing the reader asked for. */
  success: (...[title, description]: Copy) => heroToast.success(title, { description }),
  /** The request was refused; `description` is the server's own sentence. */
  danger: (...[title, description]: Copy) => heroToast.danger(title, { description }),
};

export function ToastRegion() {
  return <ToastProvider placement="bottom" />;
}
