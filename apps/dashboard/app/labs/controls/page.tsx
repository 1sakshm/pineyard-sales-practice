import { notFound } from 'next/navigation';
import { ControlsStudy } from '@/components/labs/controls-study';

/**
 * Design lab: HeroUI controls on Pineyard tokens, beside the dashboard's own
 * primitives, with the cascade winners printed by computed style. Dev only;
 * never linked.
 */
export default function ControlsLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <ControlsStudy />;
}
