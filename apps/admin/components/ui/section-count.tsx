/**
 * A section heading's count, and whether the list under it is all of them.
 *
 * The staff API caps a detail view's relations at 100 rows and reports the
 * true total separately. A heading that counted the rows it was given would
 * quietly say a workspace has 100 members when it has 340 — a number staff
 * would act on.
 */
export function SectionCount({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return <>({total})</>;

  return (
    <>
      ({total}){' '}
      <span className="font-normal text-[var(--warning)]">first {shown} shown</span>
    </>
  );
}
