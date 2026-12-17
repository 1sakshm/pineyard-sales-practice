import type { InsightTier } from '@/lib/types';
import { tierColor } from '@/lib/campaigns/tiers';

/**
 * A lead-bucket tier as a label with its colour behind it. The name is always
 * printed — colour reinforces the tier, it never carries it. `null` renders a
 * quiet dash, the table convention for "no bucket".
 */
export function TierBadge({
  tier,
  tiers,
}: {
  tier: Pick<InsightTier, 'key' | 'name'> | null | undefined;
  /** The list the tier belongs to, in rank order, so slots stay stable. */
  tiers?: readonly Pick<InsightTier, 'key'>[] | null;
}) {
  if (!tier) {
    return (
      <span className="text-[var(--text-faint)]" aria-label="No bucket">
        –
      </span>
    );
  }

  const color = tierColor(tier.key, tiers);

  return (
    <span
      className="inline-flex h-5 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-[11px] font-semibold tracking-[0.03em]"
      style={{
        color: color.ink,
        borderColor: `color-mix(in srgb, ${color.fill} 40%, transparent)`,
        background: `color-mix(in srgb, ${color.fill} 11%, transparent)`,
      }}
    >
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color.fill }} />
      <span className="truncate">{tier.name}</span>
    </span>
  );
}
