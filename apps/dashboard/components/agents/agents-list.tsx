'use client';

import { StatusPill } from '@/components/ui/status-pill';
import { AgentMark } from '@/components/agents/agent-mark';
import { GridCell, GridList, GridRow, RowLink } from '@/components/agents/grid-list';
import { NotSet } from '@/components/agents/panel';
import { absoluteTime, relativeTime } from '@/lib/format';
import { direction } from '@/lib/agents/direction';
import type { Agent } from '@/lib/types';

/**
 * The workspace's agents.
 *
 * Grid rows rather than a `<table>`: the agent's name is a link into its
 * workspace, stretched across the row so the whole row is the target — larger,
 * and closer to where a reader actually clicks, without the row itself having
 * to impersonate a link and lose the role in the process.
 */

const TEMPLATE = 'minmax(0,1.6fr) 0.8fr 0.7fr minmax(0,1fr) 0.6fr 0.9fr';

const COLUMNS = [
  { key: 'name', label: 'Agent' },
  { key: 'direction', label: 'Direction' },
  { key: 'status', label: 'Status' },
  { key: 'voice', label: 'Voice' },
  { key: 'docs', label: 'Sources', align: 'end' as const },
  { key: 'synced', label: 'Last synced', align: 'end' as const },
];

export function AgentsList({ agents }: { agents: Agent[] }) {
  return (
    <GridList label="Agents" template={TEMPLATE} columns={COLUMNS}>
      {agents.map((agent, index) => (
        <GridRow key={agent.id} template={TEMPLATE} interactive>
          {/* The link is the agent's name, stretched over the row. Putting
              `role="row"` on the anchor instead would replace its link role,
              and the only way into an agent would stop being announced as a
              link at all. */}
          <GridCell className="font-medium text-[13.5px]">
            <span className="flex items-center gap-2.5">
              <AgentMark id={agent.id} index={index} />
              <RowLink href={`/agents/${agent.id}`}>{agent.name}</RowLink>
            </span>
          </GridCell>
          <GridCell className="text-[var(--text-muted)]">{direction(agent)}</GridCell>
          <GridCell>
            <StatusPill status={agent.status} />
          </GridCell>
          <GridCell className="text-[var(--text-muted)]">{agent.voice ?? <NotSet />}</GridCell>
          {/* A count of zero is a real answer and shows as 0; a count the
              platform never sent is not zero, and shows as absent. */}
          <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">
            {agent.document_count ?? <NotSet />}
          </GridCell>
          <GridCell align="end" className="text-[var(--text-muted)]">
            {agent.last_synced_at ? (
              <time
                dateTime={agent.last_synced_at}
                title={absoluteTime(agent.last_synced_at)}
                aria-label={absoluteTime(agent.last_synced_at)}
              >
                {relativeTime(agent.last_synced_at)}
              </time>
            ) : (
              <NotSet />
            )}
          </GridCell>
        </GridRow>
      ))}
    </GridList>
  );
}

/**
 * The empty state.
 *
 * Names the action rather than describing the absence, because this workspace
 * can now do something about it — which is the whole change in this slice.
 */
export function NoAgents() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-12 text-center">
      <p className="text-[13.5px] font-medium">No agents yet</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
        Create one to give this workspace a voice agent, or ask the Pineyard team to assign an
        existing one.
      </p>
    </div>
  );
}
