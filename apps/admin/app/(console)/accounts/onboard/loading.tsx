import { FormSkeleton, PageHeaderSkeleton } from '@/components/ui/skeleton';

export default function OnboardLoading() {
  return (
    <>
      <PageHeaderSkeleton />
      <FormSkeleton />
    </>
  );
}
