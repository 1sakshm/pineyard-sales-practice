import type { Delivery, DeliveryAverages } from '@/lib/practice/types';

/**
 * How the rep spoke, measured from the transcript with no model call
 * (bigger bet "Delivery metrics"): talk ratio, longest monologue, questions
 * asked and filler words (Hinglish fillers included). Kept out of the score —
 * the panel says so, so nobody reads a talk ratio as the reason a call failed.
 *
 * Every figure keeps its unit and its null: a call with no timestamps has no
 * talk time to report, and shows a dash rather than a zero.
 */

function secs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const whole = Math.round(value);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  // The backend sends talk ratio as a share; accept 0–1 or 0–100.
  const share = value <= 1 ? value * 100 : value;
  return `${Math.round(share)}%`;
}

function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return digits ? value.toFixed(digits) : Math.round(value).toLocaleString();
}

/** A talk ratio far from a conversation's: the agent talking too much or too little. */
function talkHint(ratio: number | null | undefined): string | null {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  const share = ratio <= 1 ? ratio * 100 : ratio;
  if (share > 70) return 'Mostly the rep talking';
  if (share < 30) return 'Mostly the customer talking';
  return null;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string | null }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3" role="group" aria-label={label}>
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd className="text-[17px] font-semibold tabular-nums">{value}</dd>
      {hint ? <dd className="text-[11.5px] text-[var(--text-faint)]">{hint}</dd> : null}
    </div>
  );
}

export function DeliveryMetrics({ delivery }: { delivery: Delivery | null | undefined }) {
  if (!delivery) {
    return (
      <p className="px-4 py-6 text-center text-[13px] text-[var(--text-faint)]">
        Delivery is measured once a call has a transcript.
      </p>
    );
  }
  return (
    <div>
      <dl className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
        <div className="bg-[var(--bg)]">
          <Metric
            label="Rep talk share"
            value={pct(delivery.talkRatio)}
            hint={
              talkHint(delivery.talkRatio) ??
              (delivery.repTalkSecs !== null && delivery.customerTalkSecs !== null
                ? `${secs(delivery.repTalkSecs)} vs ${secs(delivery.customerTalkSecs)}`
                : null)
            }
          />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric label="Longest monologue" value={secs(delivery.longestMonologueSecs)} />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric label="Questions asked" value={num(delivery.questionCount)} />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric
            label="Filler words"
            value={num(delivery.fillerCount)}
            hint={delivery.fillerPerMin !== null ? `${num(delivery.fillerPerMin, 1)} a minute` : null}
          />
        </div>
      </dl>
      <p className="border-t border-[var(--border)] px-4 py-2 text-[11.5px] text-[var(--text-faint)]">
        Measured from the transcript. Not part of the score.
      </p>
    </div>
  );
}

/** Team averages over the window, for the Overview (`overview.delivery`). */
export function DeliveryAveragesStrip({ averages }: { averages: DeliveryAverages | null | undefined }) {
  if (!averages || averages.calls === 0) {
    return <p className="px-4 py-6 text-center text-[13px] text-[var(--text-faint)]">No transcripts to measure in this range.</p>;
  }
  return (
    <div>
      <dl className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
        <div className="bg-[var(--bg)]">
          <Metric label="Rep talk share" value={pct(averages.talkRatio)} hint={talkHint(averages.talkRatio)} />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric label="Longest monologue" value={secs(averages.longestMonologueSecs)} />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric label="Questions a call" value={num(averages.questionCount, 1)} />
        </div>
        <div className="bg-[var(--bg)]">
          <Metric label="Fillers a minute" value={num(averages.fillerPerMin, 1)} />
        </div>
      </dl>
      <p className="border-t border-[var(--border)] px-4 py-2 text-[11.5px] text-[var(--text-faint)]">
        Averages over {averages.calls.toLocaleString()} {averages.calls === 1 ? 'call' : 'calls'}. Not part of the score.
      </p>
    </div>
  );
}
