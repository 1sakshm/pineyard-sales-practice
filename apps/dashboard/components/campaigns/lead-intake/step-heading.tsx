import type { ReactNode } from 'react';

/**
 * One step of setting up lead intake, numbered, because the steps are done in
 * order: choose how leads arrive, get the URL, watch them land.
 *
 * The badge is for the eye; a screen reader hears "Step 1:" instead, not
 * "1How leads arrive".
 */
export function StepHeading({ step, children }: { step: number; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-[13.5px] font-medium">
      <span
        aria-hidden
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] text-[11.5px] font-medium text-[var(--text-muted)] tabular-nums"
      >
        {step}
      </span>
      <span className="sr-only">Step {step}: </span>
      {children}
    </h3>
  );
}
