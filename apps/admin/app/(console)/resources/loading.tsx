import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function ResourcesLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <div className="mb-3 flex gap-1">
        <Skeleton className="h-[26px] w-[56px]" />
        <Skeleton className="h-[26px] w-[104px]" />
        <Skeleton className="h-[26px] w-[98px]" />
        <Skeleton className="h-[26px] w-[112px]" />
        <Skeleton className="h-[26px] w-[92px]" />
      </div>
      <Skeleton className="mb-4 h-[120px] w-full rounded-[var(--radius-lg)]" />
      <TableSkeleton columns={5} rows={5} />
    </>
  );
}
