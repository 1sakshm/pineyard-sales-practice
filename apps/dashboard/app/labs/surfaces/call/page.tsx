import { notFound } from 'next/navigation';
import { CallSurface } from '@/components/labs/surfaces/call';

/** Surface lab: one call's detail, current and proposed, over fixtures. Dev only; never linked. */
export default function CallSurfacePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <CallSurface />;
}
