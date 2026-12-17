import { notFound } from 'next/navigation';
import { NumbersSurface } from '@/components/labs/surfaces/numbers';

/**
 * Design lab: the phone numbers surface, Current beside Proposed, built from the
 * real components against fixtures. Dev only; never linked.
 */
export default function NumbersSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <NumbersSurface />;
}
