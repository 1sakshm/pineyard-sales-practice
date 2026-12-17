import { notFound } from 'next/navigation';
import { AgentSurface } from '@/components/labs/surfaces/agent';

/**
 * Surface lab: the agent detail page (Settings tab, Test tab idle and live),
 * Current beside Proposed, from the real components with fixture data. Dev
 * only; never linked. Nothing here places a call.
 */
export default function AgentSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <AgentSurface />;
}
