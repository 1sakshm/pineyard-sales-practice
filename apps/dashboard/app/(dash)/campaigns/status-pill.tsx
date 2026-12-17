import {
  CAMPAIGN_STATUS_META,
  CONTACT_STATUS_META,
  humaniseEnum,
  type Meta,
  type Tone,
} from '@/lib/campaigns/presentation';
import type { CampaignContactStatus, CampaignStatus } from '@/lib/types';

/**
 * Where something stands in its own process — a campaign in its lifecycle, a
 * contact in the queue.
 *
 * **Filled**, and that is what tells it apart from `DispositionBadge`, which is
 * outlined and says something different: what the telephone network reported
 * about the last dial. The two appear in adjacent columns and answer questions
 * a reader acts on differently, so they never share a treatment. A contact
 * whose status is Completed may have reached voicemail.
 *
 * Colour is never the only signal: every pill carries its label, so the states
 * stay distinguishable without relying on hue.
 *
 * Both vocabularies are resolved here because the pill is shared chrome, not
 * because the vocabularies are one. They overlap on `COMPLETED` alone — where
 * they agree — and every other value belongs to exactly one of them, so the
 * lookup is unambiguous. The words themselves live in
 * `lib/campaigns/presentation.ts`, with the tier and tri-state copy, so there
 * is one place a label is written.
 */
const TONE: Record<Tone, string> = {
  neutral: 'text-[var(--text-muted)] border-[var(--border-strong)]',
  accent: 'text-[var(--accent)] border-[var(--accent)]',
  success: 'text-[var(--success)] border-[var(--success)]',
  warning: 'text-[var(--warning)] border-[var(--warning)]',
  danger: 'text-[var(--danger)] border-[var(--danger)]',
  faint: 'text-[var(--text-faint)] border-[var(--border-strong)]',
};

function meta(status: string): Meta {
  return (
    CAMPAIGN_STATUS_META[status] ??
    CONTACT_STATUS_META[status] ?? { label: humaniseEnum(status), tone: 'neutral' }
  );
}

export function StatusPill({ status }: { status: CampaignStatus | CampaignContactStatus }) {
  const { label, tone } = meta(status);

  return (
    <span
      className={`inline-flex h-[21px] items-center whitespace-nowrap rounded-full border bg-[var(--surface)] px-2 text-[11.5px] font-medium ${TONE[tone]}`}
    >
      {label}
    </span>
  );
}
