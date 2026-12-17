import { PageHeaderSkeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function TiersLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <TableSkeleton columns={7} rows={5} />
    </>
  );
}
