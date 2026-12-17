import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function AccountDetailLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div className="space-y-7">
          <div>
            <Skeleton className="mb-2 h-3 w-[80px]" />
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                {Array.from({ length: 4 }, (_, i) => (
                  <div key={i}>
                    <Skeleton className="h-2.5 w-[70px]" />
                    <Skeleton className="mt-1.5 h-3.5 w-[170px]" />
                  </div>
                ))}
              </div>
            </div>
          </div>
          {[5, 3, 5].map((columns, i) => (
            <div key={i}>
              <Skeleton className="mb-2 h-3 w-[130px]" />
              <TableSkeleton columns={columns} rows={3} />
            </div>
          ))}
        </div>
        <div className="space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <Skeleton className="h-2.5 w-[100px]" />
            <Skeleton className="mt-2 h-6 w-[120px]" />
          </div>
          <Skeleton className="h-[240px] w-full rounded-[var(--radius-lg)]" />
        </div>
      </div>
    </>
  );
}
