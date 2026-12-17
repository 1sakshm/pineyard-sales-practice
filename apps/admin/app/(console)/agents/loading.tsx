import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function AgentsLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <div className="mb-3 flex gap-1">
        <Skeleton className="h-[26px] w-[64px]" />
        <Skeleton className="h-[26px] w-[92px]" />
        <Skeleton className="h-[26px] w-[104px]" />
      </div>
      <TableSkeleton columns={7} />
    </>
  );
}
