import { notFound } from 'next/navigation';
import { VoiceStudy } from '@/components/labs/voice-study';

/**
 * Design lab: the vendored ElevenLabs UI voice components, each rendered with
 * the dashboard's tokens and static fixtures. Dev only; never linked.
 */
export default function VoiceLabPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <VoiceStudy />;
}
