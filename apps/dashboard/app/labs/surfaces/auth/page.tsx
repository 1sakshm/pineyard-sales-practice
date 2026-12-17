import { notFound } from 'next/navigation';
import { AuthSurface } from '@/components/labs/surfaces/auth';

/**
 * Surface lab: sign-in / sign-up, Current beside Proposed, from the real
 * AuthCard with fixture copy. Dev only; never linked. `?palette=S1|S2|S3`.
 */
export default function AuthSurfaceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <AuthSurface />;
}
