import { PageHeaderSkeleton, TableSkeleton } from '@/components/ui/skeleton';

export default function SuperAdminActivityLoading() {
  return (
    <>
      {/* The default, reserving the action slot: this page renders a
          `SearchField` there, and a header that skips it collapses and re-pops
          on every search submit. */}
      <PageHeaderSkeleton />
      <TableSkeleton columns={5} />
    </>
  );
}
