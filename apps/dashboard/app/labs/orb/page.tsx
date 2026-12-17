import { notFound } from 'next/navigation';
import { OrbStudy } from '@/components/labs/orb-study';

/**
 * Design lab: Orb colour schemes and agent-list placements, rendered from the
 * real component with the dashboard's tokens. Dev only; never linked.
 */
export default async function OrbLabPage({
  searchParams,
}: {
  searchParams: Promise<{ option?: string; view?: string }>;
}) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { option = 'A', view = 'orb' } = await searchParams;
  return <OrbStudy option={option} view={view} />;
}
