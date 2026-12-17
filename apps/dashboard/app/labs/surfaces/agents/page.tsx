import { notFound } from 'next/navigation';
import { AgentsSurface } from '@/components/labs/surfaces/agents';

/**
 * Surface lab: the agents list, Current beside Proposed, from the real
 * components with fixture data. Dev only; never linked.
 */
export default function AgentsSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <AgentsSurface />;
}
