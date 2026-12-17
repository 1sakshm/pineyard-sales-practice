import { FormSkeleton, PageHeaderSkeleton } from '@/components/ui/skeleton';

export default function TransferLoading() {
  return (
    <>
      <PageHeaderSkeleton withAction={false} />
      <FormSkeleton blocks={1} />
    </>
  );
}
