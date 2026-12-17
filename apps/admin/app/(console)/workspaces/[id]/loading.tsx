import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function WorkspaceDetailLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <div className="space-y-7">
        <div>
          <Skeleton className="mb-2 h-3 w-[80px]" />
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i}>
                  <Skeleton className="h-2.5 w-[70px]" />
                  <Skeleton className="mt-1.5 h-3.5 w-[190px]" />
                </div>
              ))}
            </div>
          </div>
        </div>
        {[4, 5, 3].map((columns, i) => (
          <div key={i}>
            <Skeleton className="mb-2 h-3 w-[120px]" />
            <TableSkeleton columns={columns} rows={3} />
          </div>
        ))}
      </div>
    </>
  );
}
