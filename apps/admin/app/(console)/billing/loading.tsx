import { PageHeaderSkeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function BillingLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <TableSkeleton columns={6} />
    </>
  );
}
