import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function ConcurrencyLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      {/* The pool figures sit above the table and are four across, so the
          table below them must not move when they arrive. */}
      <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i}>
              <Skeleton className="h-2.5 w-[80px]" />
              <Skeleton className="mt-1.5 h-5 w-[60px]" />
              <Skeleton className="mt-1.5 h-2.5 w-[120px]" />
            </div>
          ))}
        </div>
        <Skeleton className="mt-3 h-2.5 w-[280px]" />
      </div>
      <TableSkeleton columns={3} rows={6} />
    </>
  );
}
