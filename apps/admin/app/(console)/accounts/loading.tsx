import { PageHeaderSkeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function AccountsLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <TableSkeleton columns={6} />
    </>
  );
}
