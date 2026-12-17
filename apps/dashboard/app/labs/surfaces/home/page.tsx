import { notFound } from 'next/navigation';
import { HomeSurface } from '@/components/labs/surfaces/home';

/**
 * Surface lab: the overview page in the dash shell, Current beside Proposed,
 * from fixture workspace data. Dev only; never linked.
 */
export default function HomeSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HomeSurface />;
}
