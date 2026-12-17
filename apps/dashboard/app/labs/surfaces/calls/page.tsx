import { notFound } from 'next/navigation';
import { CallsSurface } from '@/components/labs/surfaces/calls';

/** Surface lab: the calls list, current and proposed, over fixtures. Dev only; never linked. */
export default function CallsSurfacePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <CallsSurface />;
}
