import type { ReactNode } from 'react';
import { Button } from '@/components/ui/primitives';
import { sectionAnchor, sectionNumber, sectionTitle, type SectionId } from './sections';

/**
 * The chrome of one numbered section. Number, heading and anchor come from
 * `SECTIONS`, never from the caller, so a section cannot be headed one thing
 * and listed as another.
 *
 * `available={false}` is the deploy-skew state: this dashboard ships ahead of
 * the backend, and a section the server does not send yet says so in words
 * rather than drawing empty tables that read as a campaign with nothing in it.
 */
export function ReportSection({
  id,
  sub,
  right,
  available = true,
  busy = false,
  children,
}: {
  id: SectionId;
  sub?: ReactNode;
  right?: ReactNode;
  available?: boolean;
  /** A read for the view the section's picker now names is in flight. */
  busy?: boolean;
  children?: ReactNode;
}) {
  const anchor = sectionAnchor(id);

  return (
    <section
      id={anchor}
      aria-labelledby={`${anchor}-h`}
      aria-busy={busy || undefined}
      className="scroll-mt-16 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-4 sm:px-[22px] sm:py-5"
    >
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          data-section-number
          className="mt-px grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px] bg-[var(--text)] text-[11.5px] font-semibold tabular-nums text-[var(--bg)]"
        >
          {sectionNumber(id)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${anchor}-h`} className="text-[14.5px] font-semibold leading-snug">
            {sectionTitle(id)}
          </h2>
          {sub && available ? (
            <p className="mt-0.5 max-w-[72ch] text-[12.5px] text-[var(--text-muted)]">{sub}</p>
          ) : null}
        </div>
        {right && available ? <div className="ml-auto flex items-center gap-2">{right}</div> : null}
      </div>

      {available ? (
        children
      ) : (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-4 py-5 text-center text-[13px] text-[var(--text-muted)]">
          Not available from this server yet
        </p>
      )}
    </section>
  );
}

/**
 * Figures for the previous view while the new one is read: dimmed, so they
 * are not mistaken for the answer to the picker beside them, but left in
 * place so the section does not collapse and jump.
 */
export const PENDING = 'opacity-50 transition-opacity motion-reduce:transition-none';

/** The read for a view the reader has just picked failed. */
export interface ViewFailure {
  message: string;
  onRetry: () => void;
}

/**
 * The error that stands in for a section's figures when the read for its new
 * view failed. The rest of the report and the picker stay, so the reader can
 * retry or pick the previous view back.
 */
export function ViewError({ failure }: { failure: ViewFailure }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-3">
      <p role="alert" className="text-[13px] text-[var(--danger)]">
        {failure.message}
      </p>
      <Button className="h-8 px-3 text-[13px]" onClick={failure.onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Shared table cell classes, so every table in the report reads as one family. */
export const TH =
  'whitespace-nowrap border-b border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-faint)]';
export const TD = 'whitespace-nowrap border-b border-[var(--border)] px-2.5 py-2 align-top';
export const TABLE_WRAP = 'overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]';

/** A percentage or ratio shown small and faint beside its count. */
export function Sub({ children }: { children: ReactNode }) {
  return <span className="ml-1 text-[11.5px] text-[var(--text-faint)]">{children}</span>;
}
