'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { EmptyRow } from '@/components/agents/grid-list';
import { useLoad } from '@/components/evals/use-load';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { routeNotServed } from '@/lib/errors';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatDate, formatRelative, repName } from '@/lib/practice/format';
import type { NudgeAgent, NudgePanel as NudgeData, NudgeResult, ReportQuery } from '@/lib/practice/types';
import { practiceMessage } from './states';

const SKIP_REASON: Record<NudgeResult['skipped'][number]['reason'], string> = {
  COOLDOWN: 'reminded in the last 24 hours',
  REMOVED: 'removed from the team',
  DECLINED: 'declined the invite',
  NO_EMAIL_PROVIDER: "email isn't set up on this environment",
};

/** The toast after a reminder: how many went, and why any did not. */
export function nudgeOutcome(result: NudgeResult): { title: string; description?: string; ok: boolean } {
  const queued = result.queued;
  const reasons = new Map<string, number>();
  for (const skip of result.skipped) reasons.set(skip.reason, (reasons.get(skip.reason) ?? 0) + 1);
  const why = [...reasons.entries()]
    .map(([reason, n]) => `${n} ${SKIP_REASON[reason as keyof typeof SKIP_REASON] ?? reason}`)
    .join(' · ');
  if (queued === 0) return { title: 'No reminders sent', description: why || undefined, ok: false };
  return {
    title: queued === 1 ? 'Reminder on its way' : `${queued} reminders on their way`,
    description: why ? `Not sent: ${why}.` : undefined,
    ok: true,
  };
}

interface Group {
  key: string;
  title: string;
  hint: string;
  agents: NudgeAgent[];
}

const SHOWN = 5;

function NudgeGroup({
  group,
  workspaceId,
  busy,
  onNudge,
}: {
  group: Group;
  workspaceId: string;
  busy: string | null;
  onNudge: (ids: string[], key: string) => void;
}) {
  const [all, setAll] = useState(false);
  const nudgeable = group.agents.filter((a) => a.canNudge);
  const shown = all ? group.agents : group.agents.slice(0, SHOWN);
  return (
    <section aria-label={group.title} className="px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium">
          {group.title} <span className="font-normal text-[var(--text-muted)] tabular-nums">· {group.agents.length}</span>
        </h3>
        {nudgeable.length > 1 ? (
          <Button
            variant="ghost"
            className="h-7 px-2 text-[12.5px]"
            loading={busy === `group:${group.key}`}
            disabled={busy !== null}
            onClick={() => onNudge(nudgeable.map((a) => a.id), `group:${group.key}`)}
          >
            Remind all {nudgeable.length}
          </Button>
        ) : null}
      </div>
      <p className="text-[12px] text-[var(--text-faint)]">{group.hint}</p>
      <ul className="mt-1.5 space-y-1">
        {shown.map((agent) => (
          <li key={agent.id} className="flex items-center gap-2 text-[13px]">
            <Link
              href={practicePath(workspaceId, `agents/${encodeURIComponent(agent.id)}`)}
              className="min-w-0 flex-1 truncate hover:underline"
              title={agent.email}
            >
              {repName(agent)}
            </Link>
            <span className="hidden shrink-0 text-[12px] text-[var(--text-faint)] sm:inline">
              {agent.lastActiveAt ? `Active ${formatRelative(agent.lastActiveAt)}` : 'Never practised'}
            </span>
            {agent.canNudge ? (
              <Button
                variant="secondary"
                className="h-7 px-2 text-[12.5px]"
                loading={busy === agent.id}
                disabled={busy !== null}
                onClick={() => onNudge([agent.id], agent.id)}
              >
                Remind<span className="sr-only"> {repName(agent)}</span>
              </Button>
            ) : (
              <span
                className="shrink-0 text-[12px] text-[var(--text-muted)]"
                title={agent.lastNudgedAt ? formatDate(agent.lastNudgedAt) : undefined}
              >
                Reminded {agent.lastNudgedAt ? formatRelative(agent.lastNudgedAt) : 'recently'}
              </span>
            )}
          </li>
        ))}
      </ul>
      {group.agents.length > SHOWN ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
          aria-expanded={all}
        >
          {all ? 'Show fewer' : `Show all ${group.agents.length}`}
        </button>
      ) : null}
    </section>
  );
}

/**
 * "Needs a nudge" (PRD C14): reps who have not practised in the window, who
 * have gone quiet for a week, who never signed in, and who are behind on an
 * overdue assignment — each with a one-click reminder (an email; 24 h
 * cooldown per rep, so a reminded rep reads "Reminded 3 hours ago" instead
 * of offering the button again).
 *
 * A backend that does not serve the route yet renders nothing — the rest of
 * the Overview is fine without it, and an error box would be a fault report
 * about a feature the reader never had.
 */
export function NudgesPanel({ query, queryKey }: { query: ReportQuery; queryKey: string }) {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const nudges = useLoad<NudgeData>(api.workspaceId ? `practice-nudges|${api.workspaceId}|${queryKey}` : null, () =>
    api.nudges(query),
  );
  const [busy, setBusy] = useState<string | null>(null);

  if (nudges.error && routeNotServed(nudges.error)) return null;

  const nudge = async (ids: string[], key: string) => {
    setBusy(key);
    try {
      const result = await api.nudgeAgents(ids);
      const outcome = nudgeOutcome(result);
      if (outcome.ok) toast.success(outcome.title, outcome.description);
      else toast.danger(outcome.title, outcome.description);
      nudges.refresh();
    } catch (err) {
      toast.danger('Reminders not sent', practiceMessage(err, 'Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const data = nudges.data;
  const overdue = data?.overdueAssignments ?? [];
  const groups: Group[] = data
    ? [
        { key: 'never', title: 'Never signed in', hint: 'Invited but not in the practice app yet. Reminding resends the invite.', agents: data.neverSignedIn },
        { key: 'zero', title: 'No calls in this range', hint: 'Signed in, but no practice calls in the dates above.', agents: data.zeroCalls },
        { key: 'idle', title: 'Quiet for 7+ days', hint: 'Practised before, nothing in the last week.', agents: data.idle7d },
        ...overdue.map((assignment) => ({
          key: `assignment:${assignment.assignmentId}`,
          title: `Overdue: ${assignment.personaName}`,
          hint: `Assignment was due ${formatDate(assignment.dueAt, { withTime: false })}.`,
          agents: assignment.agents,
        })),
      ].filter((group) => group.agents.length > 0)
    : [];

  return (
    <Panel>
      <PanelHeader title="Needs a nudge" meta="One-click email reminders" />
      {nudges.error ? (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
          <span className="text-[var(--text-muted)]">{practiceMessage(nudges.error, 'Could not load who needs a nudge.')}</span>
          <Button variant="secondary" onClick={nudges.reload}>
            Try again
          </Button>
        </div>
      ) : !data ? (
        <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-muted)]">
          Loading…
        </p>
      ) : groups.length === 0 ? (
        <EmptyRow>Everyone is practising. Nobody needs a nudge.</EmptyRow>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {groups.map((group) => (
            <NudgeGroup key={group.key} group={group} workspaceId={workspaceId} busy={busy} onNudge={(ids, key) => void nudge(ids, key)} />
          ))}
        </div>
      )}
    </Panel>
  );
}
