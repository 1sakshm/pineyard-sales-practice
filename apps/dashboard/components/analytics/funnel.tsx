export interface FunnelStage {
  label: string;
  value: number;
}

/**
 * A funnel as labelled horizontal bars.
 *
 * Three rules that look like styling and are not.
 *
 * **Percentages are of the first stage, and the label says so.** Stage-over-
 * stage is the more common choice and reads as a conversion rate — which is a
 * measurement this campaign is not making, and one an operator would act on.
 * "25% of contacts" is a claim the data supports; "42%" beside Connected is not.
 *
 * **A zero stage is rendered, never hidden.** A stage can legitimately be zero
 * while a later one is not — a contact excluded mid-flight, an outcome landing
 * after an attempt count moved — and dropping the row makes the funnel look
 * like it has fewer steps than it has.
 *
 * **Nothing is carried by colour.** Every stage has its name, its count and its
 * share in text; the bar is a second reading of a fact already stated.
 *
 * Note that `connected` counts CALLS while the stages around it count contacts,
 * so this is not a strictly narrowing funnel — one contact may connect on its
 * third attempt. The page labels the stage accordingly rather than pretending
 * otherwise, and a bar wider than the one above it is clamped rather than
 * overflowing its track.
 */
export function Funnel({ stages }: { stages: FunnelStage[] }) {
  const top = stages[0]?.value ?? 0;

  return (
    <ol className="space-y-2.5">
      {stages.map((stage) => {
        // No denominator, no percentage. "0% of contacts" on a campaign with no
        // contacts asserts a ratio nobody computed.
        const share = top === 0 ? null : Math.round((stage.value / top) * 100);

        return (
          <li key={stage.label}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium">{stage.label}</span>
              <span className="flex items-baseline gap-2">
                <span className="text-[15px] font-semibold tabular-nums">{stage.value}</span>
                {share === null ? null : (
                  <span className="text-[12px] text-[var(--text-faint)]">
                    {share}% of contacts
                  </span>
                )}
              </span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-hover)]">
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                // Clamped at 100: `connected` counts calls against a contact
                // denominator, so it can exceed the top of the funnel, and a bar
                // wider than its track renders as a full one either way.
                style={{ width: `${share === null ? 0 : Math.min(share, 100)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
