import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function PhoneNumbersLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <div className="mb-3 flex gap-1">
        <Skeleton className="h-[26px] w-[62px]" />
        <Skeleton className="h-[26px] w-[86px]" />
        <Skeleton className="h-[26px] w-[110px]" />
        <Skeleton className="h-[26px] w-[86px]" />
        <Skeleton className="h-[26px] w-[122px]" />
        <Skeleton className="h-[26px] w-[92px]" />
        <Skeleton className="h-[26px] w-[80px]" />
      </div>
      <TableSkeleton columns={10} />
    </>
  );
}
