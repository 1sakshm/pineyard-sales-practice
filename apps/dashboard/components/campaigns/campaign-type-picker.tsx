'use client';

import type { CampaignType } from '@/lib/types';

/**
 * The campaign's direction, as three radio cards.
 *
 * Native radios in a radiogroup rather than a custom listbox: three fixed
 * options with a line of explanation each — the control follows the data, the
 * way the dialing window's native selects do. It decides what the campaign IS,
 * so it is editable in DRAFT only; elsewhere it renders as a fact, not here.
 */

export function isInboundFacing(type: CampaignType): boolean {
  return type === 'INBOUND' || type === 'BOTH';
}

const OPTIONS: { value: CampaignType; label: string; description: string }[] = [
  { value: 'OUTBOUND', label: 'Outbound', description: 'Places calls to your contacts.' },
  { value: 'INBOUND', label: 'Inbound', description: 'Answers calls that come in on this campaign’s numbers.' },
  { value: 'BOTH', label: 'Both', description: 'Places calls and answers the ones that come back.' },
];

/** The human label for a type, for the read-only shapes. */
export function campaignTypeLabel(type: CampaignType): string {
  return OPTIONS.find((o) => o.value === type)?.label ?? type;
}

export function CampaignTypePicker({
  value,
  onChange,
  disabled = false,
  name = 'campaign-type',
}: {
  value: CampaignType;
  onChange: (type: CampaignType) => void;
  disabled?: boolean;
  name?: string;
}) {
  return (
    <div role="radiogroup" aria-label="Campaign type" className="flex flex-col gap-2">
      {OPTIONS.map((opt) => {
        const selected = value === opt.value;
        return (
          <label
            key={opt.value}
            className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition-colors"
            style={{
              borderColor: selected ? 'var(--accent)' : 'var(--border-control)',
              background: selected ? 'var(--surface)' : 'transparent',
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled && !selected ? 0.6 : 1,
            }}
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={selected}
              disabled={disabled}
              onChange={() => onChange(opt.value)}
              className="mt-0.5 h-4 w-4"
              style={{ accentColor: 'var(--accent)' }}
            />
            <span className="flex flex-col">
              <span className="text-[13px] font-medium text-[var(--text)]">{opt.label}</span>
              <span className="text-[12px] text-[var(--text-muted)]">{opt.description}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
