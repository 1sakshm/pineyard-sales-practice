import { SectionCount } from '@/components/ui/section-count';

/**
 * One band of a detail page.
 *
 * Heading, true count, optional link out, then the content. Every section on
 * every detail page uses the same rhythm, so a page with four of them reads as
 * one document rather than as four cards that happen to be stacked — which is
 * what a drill-down is: one thing, described in parts.
 *
 * `total` is the count from the database, not the length of the list below it.
 * The staff API caps a detail view's relations, and a heading that counted its
 * own rows would quietly state a page size as a fact about the platform.
 */
export function Section({
  title,
  shown,
  total,
  action,
  description,
  children,
}: {
  title: string;
  shown?: number;
  total?: number;
  action?: React.ReactNode;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-[12px] font-semibold tracking-[0.04em] text-[var(--text-muted)] uppercase">
          {title}
          {shown !== undefined && total !== undefined ? (
            <span className="ml-1.5 normal-case tracking-normal">
              <SectionCount shown={shown} total={total} />
            </span>
          ) : null}
        </h2>
        {action ? <div className="shrink-0 text-[12.5px]">{action}</div> : null}
      </div>
      {description ? (
        <p className="mb-2 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">{description}</p>
      ) : null}
      {children}
    </section>
  );
}

/** The stack a detail page's sections live in — one gap value, set once. */
export function SectionStack({ children }: { children: React.ReactNode }) {
  return <div className="space-y-7">{children}</div>;
}

/** A labelled value in an identity panel. Absent values are rendered, never
 *  hidden: a field that disappears when unset makes "nobody set this"
 *  indistinguishable from "this does not exist". */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

export function FieldGrid({ children }: { children: React.ReactNode }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px]">
      {children}
    </dl>
  );
}
