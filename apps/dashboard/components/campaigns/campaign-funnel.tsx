import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { campaignFunnel, formatCount, formatShare, funnelLine, type FunnelInput } from '@/lib/campaigns/funnel';

/**
 * The Overview's funnel: one row per stage, the count, its share of the stage
 * above and what that step lost. Rules live in `lib/campaigns/funnel.ts`.
 *
 * Bars are drawn against the first stage and never wider than the one above;
 * the words carry every figure, so the bars are decoration for the eye and
 * hidden from a screen reader.
 */
export function CampaignFunnel(props: FunnelInput) {
  const funnel = campaignFunnel(props);
  // No `connect` is an older backend: a missing section, never a funnel of zeroes.
  if (!funnel) return null;

  const first = funnel.stages[0]!.count;
  const exceeds = funnel.stages.some((s) => s.exceedsPrevious);

  return (
    <Panel>
      <PanelHeader title="Funnel" meta="Each stage against the one before it" />
      <PanelBody>
        <ol className="space-y-2.5">
          {funnel.stages.map((stage) => {
            const width = first > 0 ? Math.max(1, (stage.drawn / first) * 100) : 0;
            return (
              <li
                key={stage.key}
                className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] items-center gap-x-3 text-[13px]"
              >
                <span className="truncate" title={stage.label}>
                  {stage.label}
                </span>
                <span aria-hidden className="h-2 rounded-full bg-[var(--surface-hover)]">
                  <span
                    className="block h-2 rounded-full bg-[var(--accent)]"
                    style={{ width: `${width}%` }}
                  />
                </span>
                <span className="flex items-baseline justify-end gap-2 whitespace-nowrap">
                  <span className="font-medium tabular-nums">{formatCount(stage.count)}</span>
                  {stage.ofPrevious !== null ? (
                    <span className="w-[150px] text-[12px] text-[var(--text-muted)]">
                      {formatShare(stage.ofPrevious)} of above
                      {stage.dropped ? ` · ${formatCount(stage.dropped)} ${stage.remainderWord}` : ''}
                    </span>
                  ) : (
                    <span className="w-[150px] text-[12px] text-[var(--text-faint)]">
                      {stage.exceedsPrevious ? 'more than above — see note' : ''}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>

        <p className="mt-3.5 text-[12px] text-[var(--text-faint)]">
          Dialed and Connected count contacts, from every call made to them. Qualified, Won and the
          top bucket come from each contact&apos;s most recent answered call, as the Lead buckets
          panel does.
          {exceeds
            ? ' Qualified can run above Connected: it also counts contacts since removed from the campaign, and anyone who answered by calling in.'
            : ''}
        </p>

        {funnel.stopsBecause === 'no-won-buckets' ? (
          <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
            To see Won and the top bucket, an admin can mark won buckets in Settings → Lead buckets.
          </p>
        ) : funnel.stopsBecause === 'no-bucket-key' ? (
          <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
            To follow leads past Connected, an admin can choose a lead-bucket key in Settings → Lead
            buckets.
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

/** The one-line version for a row of the campaigns list. Nothing on an older backend. */
export function CampaignFunnelLine(props: FunnelInput) {
  const funnel = campaignFunnel(props);
  if (!funnel) return null;
  return <p className="mt-1.5 text-[11.5px] leading-snug text-[var(--text-muted)] tabular-nums">{funnelLine(funnel)}</p>;
}
