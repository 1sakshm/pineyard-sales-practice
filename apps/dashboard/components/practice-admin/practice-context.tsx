'use client';

import { createContext, useContext } from 'react';
import type { PracticeContext } from '@/lib/practice/types';

/**
 * `GET .../practice/context`, loaded once by the Sales Practice layout and
 * read by every page under it: who the caller is here (lead or super admin),
 * the leads a super admin may filter by, the limits, seats, credits and the
 * setup checklist.
 */
const Ctx = createContext<PracticeContext | null>(null);

export const PracticeContextProvider = Ctx.Provider;

/** Null outside the layout (and in tests that render a page alone). */
export function usePracticeContext(): PracticeContext | null {
  return useContext(Ctx);
}

export function useIsPracticeSuperAdmin(): boolean {
  return usePracticeContext()?.as === 'SUPER_ADMIN';
}

/**
 * Re-reads the context quietly — after a write that moves something it
 * carries (adding reps moves seats and the checklist; a settings save moves
 * the limits). Keeps what is on screen if the re-read fails. A no-op outside
 * the layout.
 */
const ReloadCtx = createContext<() => void>(() => {});

export const PracticeContextReloadProvider = ReloadCtx.Provider;

export function useReloadPracticeContext(): () => void {
  return useContext(ReloadCtx);
}
