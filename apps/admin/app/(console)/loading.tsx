import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

/** The overview's own shape, at its own dimensions. Navigation should not flash
 *  blank, and the tiles must not move when the counts arrive. */
export default function OverviewLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
          >
            <Skeleton className="h-2.5 w-[70px]" />
            <Skeleton className="mt-2.5 h-6 w-[90px]" />
            <Skeleton className="mt-2.5 h-2.5 w-[130px]" />
          </div>
        ))}
      </div>

      <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div className="space-y-7">
          <div>
            <Skeleton className="mb-2 h-3 w-[110px]" />
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)]">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="border-b border-[var(--border)] px-4 py-3 last:border-b-0">
                  <Skeleton className="h-3.5 w-[220px]" />
                  <Skeleton className="mt-2 h-2.5 w-[340px] max-w-full" />
                </div>
              ))}
            </div>
          </div>
          <div>
            <Skeleton className="mb-2 h-3 w-[170px]" />
            <TableSkeleton columns={4} rows={6} />
          </div>
        </div>
        <div>
          <Skeleton className="mb-2 h-3 w-[150px]" />
          <TableSkeleton columns={2} rows={6} />
        </div>
      </div>
    </>
  );
}
