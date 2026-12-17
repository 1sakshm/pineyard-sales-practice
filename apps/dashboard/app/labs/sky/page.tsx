import { notFound } from 'next/navigation';
import { SkyStudy } from '@/components/labs/sky-study';

/**
 * Design lab: three token-derived sky palettes for the cloud shader, and the
 * sign-in / onboarding compositions that would carry it. Dev only; never
 * linked. `?palette=S1|S2|S3` picks the palette used by the compositions.
 */
export default function SkyLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <SkyStudy />;
}
