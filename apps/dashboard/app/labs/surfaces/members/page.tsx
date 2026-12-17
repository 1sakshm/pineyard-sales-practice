import { notFound } from 'next/navigation';
import { MembersSurface } from '@/components/labs/surfaces/members';

/**
 * Design lab: the members surface, Current beside Proposed, built from the
 * real components against fixtures. Dev only; never linked.
 */
export default function MembersSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <MembersSurface />;
}
