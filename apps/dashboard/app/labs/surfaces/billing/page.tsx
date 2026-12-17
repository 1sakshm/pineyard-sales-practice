import { notFound } from 'next/navigation';
import { BillingSurface } from '@/components/labs/surfaces/billing';

/**
 * Design lab: the billing surface, Current beside Proposed, built from the
 * real components against fixtures. Dev only; never linked.
 */
export default function BillingSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <BillingSurface />;
}
