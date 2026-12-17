import { PageHeaderSkeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function WorkspacesLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <TableSkeleton columns={6} />
    </>
  );
}
