import { notFound } from 'next/navigation';
import { CampaignsSurface } from '@/components/labs/surfaces/campaigns';

/**
 * Design lab: the campaigns list surface, Current beside Proposed, built from the
 * real components against fixtures. Dev only; never linked.
 */
export default function CampaignsSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <CampaignsSurface />;
}
