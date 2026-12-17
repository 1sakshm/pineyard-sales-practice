import { PageHeaderSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function WalletLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <div className="space-y-7">
        {/* The balance figure, at the size it lands at, so the sections below
            it do not move when it arrives. */}
        <div>
          <Skeleton className="h-2.5 w-[70px]" />
          <Skeleton className="mt-2 h-6 w-[120px]" />
          <Skeleton className="mt-1.5 h-2.5 w-[240px]" />
        </div>
        <div>
          <Skeleton className="h-2.5 w-[90px]" />
          <Skeleton className="mt-2 h-8 w-[260px]" />
          <Skeleton className="mt-2 h-9 w-[220px]" />
        </div>
        <TableSkeleton columns={6} rows={5} />
      </div>
    </>
  );
}
