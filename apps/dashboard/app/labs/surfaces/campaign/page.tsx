import { notFound } from 'next/navigation';
import { CampaignSurface } from '@/components/labs/surfaces/campaign';

/**
 * Design lab: the campaign detail surface, Current beside Proposed, built from the
 * real components against fixtures. Dev only; never linked.
 */
export default function CampaignSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <CampaignSurface />;
}
