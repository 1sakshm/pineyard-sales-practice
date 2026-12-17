'use client';

import { Field, FieldGrid } from '@/components/ui/section';
import { plural, practiceView, type PracticeView } from '@/lib/practice';
import type { WorkspacePractice } from '@/lib/types';
import { PracticeSettingsForm } from './practice-settings-form';
import { PracticeStatusControl } from './practice-status';

export { SalesLeads } from './practice-leads';

/**
 * One workspace's Sales Practice product: its status (Off, Setup, Live) and
 * what going live depends on, what it holds right now, and the staff-set
 * limits in one form.
 *
 * The read goes through `practiceView` so an API older than the v2 contract —
 * which sends `enabled` and nine numbers — renders as what it is: on/off only,
 * with the newer controls absent rather than shown as zero.
 */
export function SalesPracticeSection({
  workspaceId,
  practice,
}: {
  workspaceId: string;
  practice: WorkspacePractice;
}) {
  const view = practiceView(practice);

  return (
    <div className="space-y-4">
      <PracticeStatusControl workspaceId={workspaceId} view={view} />
      <PracticeFigures view={view} />
      <PracticeSettingsForm workspaceId={workspaceId} view={view} />
    </div>
  );
}

function PracticeFigures({ view }: { view: PracticeView }) {
  return (
    <FieldGrid>
      <Field label="Sales leads">
        <span className="tabular-nums">{view.leads}</span>
      </Field>
      <Field label="Sales agents">
        <span className="tabular-nums">{view.agents}</span>
      </Field>
      {view.seatsUsed !== null && view.seatLimit !== undefined ? (
        <Field label="Seats">
          <Seats used={view.seatsUsed} limit={view.seatLimit} />
        </Field>
      ) : null}
      <Field label="Published personas">
        <span className="tabular-nums">{view.publishedPersonas}</span>
      </Field>
      <Field label="Practice calls">
        <span className="tabular-nums">{view.calls}</span>
      </Field>
      <Field label="Live calls now">
        <span className="tabular-nums">
          {view.liveCalls}
          <span className="text-[var(--text-faint)]"> of {view.liveCallCap} allowed</span>
        </span>
      </Field>
      {view.agentsAtLimitToday !== null ? (
        <Field label="Agents at the daily limit today">
          <span className={`tabular-nums ${view.agentsAtLimitToday > 0 ? 'font-medium text-[var(--warning)]' : ''}`}>
            {view.agentsAtLimitToday}
          </span>
          {view.agentsAtLimitToday > 0 ? (
            <span className="block text-[12px] text-[var(--text-faint)]">
              They can&apos;t start another call until 00:00 IST.
            </span>
          ) : null}
        </Field>
      ) : null}
      {view.weeklyGoalCalls !== undefined ? (
        <Field label="Weekly goal (set by leads)">
          {view.weeklyGoalCalls === null ? (
            <span className="text-[var(--text-faint)]">Not set</span>
          ) : (
            <span className="tabular-nums">{plural(view.weeklyGoalCalls, 'call')} per agent</span>
          )}
        </Field>
      ) : null}
    </FieldGrid>
  );
}

/** "12 of 50 seats", with a bar whose fill is never the only signal. */
function Seats({ used, limit }: { used: number; limit: number | null }) {
  if (limit === null) {
    return (
      <span className="tabular-nums">
        {used} <span className="text-[var(--text-faint)]">· no limit</span>
      </span>
    );
  }
  const share = Math.min(1, limit > 0 ? used / limit : 1);
  const full = used >= limit;
  return (
    <span className="block">
      <span className={`tabular-nums ${full ? 'font-medium text-[var(--warning)]' : ''}`}>
        {used} of {limit}
        {full ? ' — full' : ` · ${limit - used} left`}
      </span>
      <span
        aria-hidden
        className="mt-1 block h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-[var(--border)]"
      >
        <span
          className={`block h-full rounded-full ${full ? 'bg-[var(--warning)]' : 'bg-[var(--accent)]'}`}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </span>
    </span>
  );
}
