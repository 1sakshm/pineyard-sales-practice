/**
 * Every page's first band.
 *
 * The subtitle states what the rows *are* rather than what the page is called
 * again — "an account owns the credit balance" tells a reader something the
 * title cannot, and on a console where several listings look alike that
 * sentence is what stops them acting on the wrong one.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** The way back up, on a detail page. Above the title, because it is where
   *  the reader came from rather than something to do here. */
  breadcrumb?: React.ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {breadcrumb ? <div className="mb-1 text-[12.5px]">{breadcrumb}</div> : null}
        <h1 className="truncate text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
        {subtitle ? (
          <p className="mt-0.5 max-w-[86ch] text-[13px] text-[var(--text-muted)]">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
