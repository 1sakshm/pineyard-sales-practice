import { notFound } from 'next/navigation';
import { AnalyticsSurface } from '@/components/labs/surfaces/analytics';

/** Surface lab: analytics, current and proposed, over fixtures. Dev only; never linked. */
export default function AnalyticsSurfacePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <AnalyticsSurface />;
}
