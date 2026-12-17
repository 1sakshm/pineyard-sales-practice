import { notFound } from 'next/navigation';
import { OnboardingSurface } from '@/components/labs/surfaces/onboarding';

/**
 * Surface lab: onboarding, Current beside Proposed, from the page's card with
 * fixture invites. Dev only; never linked.
 */
export default function OnboardingSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <OnboardingSurface />;
}
