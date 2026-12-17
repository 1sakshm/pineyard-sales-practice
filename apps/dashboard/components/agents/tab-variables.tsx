'use client';

import { MonoChip, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { TabError, TabLoading } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import { ActionsPanel } from '@/components/agents/actions/actions-panel';
import { RecentRuns } from '@/components/agents/actions/recent-runs';
import { templateScope } from '@/lib/actions/scope';
import type { AgentSide, LifecycleHook } from '@/lib/types';

/**
 * Variables & actions: what the platform runs around this agent's calls, and
 * where each of the prompt's values comes from.
 *
 * The tab exists because "configured but invisible" is the failure mode: an
 * agent whose calls are preceded by a sheet lookup and followed by a CRM
 * write looked, on this page, like an agent with nothing attached at all.
 *
 * **Two kinds of row, and the difference is load-bearing.** Actions this
 * workspace configured arrive in full and are the workspace's to change;
 * actions Pineyard staff bound to a pool connection arrive as the old summary and
 * are not. Every write to an unowned row 404s, so the tab has to tell them
 * apart on sight rather than offering an edit that fails on click.
 *
 * The variables list is the agent's declared `{{name}}` placeholders (they
 * ride on the detail payload the page already holds); the actions come from
 * the lifecycle-hooks read. Provenance joins the two: a variable a pre-call
 * action supplies is labelled with that action's name, and the rest are
 * filled in per call by a campaign mapping or the API caller.
 */
export function VariablesTab({
  workspaceId,
  agentId,
  variables,
  extractionKeys = [],
  side = 'outbound',
}: {
  workspaceId: string;
  agentId: string;
  variables: string[];
  /**
   * The agent's extraction key names, which a post-call template may reference
   * as `{{extraction.<key>}}`. From the detail payload the page already holds.
   */
  extractionKeys?: string[];
  /**
   * Which configuration is being edited — the agent's own, or its inbound
   * face. Passed by the page; every request carries `?side=inbound` for the
   * face, because the platform keeps the two lists separately.
   */
  side?: AgentSide;
}) {
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}`;
  // Appended rather than always present: a backend that predates sides reads
  // an unknown query parameter as the base agent anyway, but a deploy where
  // this app is ahead should not send one at all for the ordinary case.
  const query = side === 'inbound' ? '?side=inbound' : '';
  const hooks = useLiveList<LifecycleHook>(
    `${base}/lifecycle-hooks${query}`,
    'Could not load this agent’s actions.',
  );

  if (hooks.loading) return <TabLoading what="variables and actions" />;

  // The variables ride on the detail payload this page already holds, so a
  // failed hooks read costs the *provenance* and the action panels — not the
  // list itself. Blanking information we have in hand because a different
  // request failed is the same fault as rendering a failure as an empty list.
  const provenanceKnown = hooks.error === null;

  /**
   * The face's actions exist upstream but the platform release that lets them
   * be written has not shipped (design §9). A **stated gap, not an outage**:
   * the tab says when it becomes editable and offers no controls, and
   * emphatically no "Try again" — a retry for a feature that has not shipped
   * is a button that can never work, and it reads as something being broken.
   */
  const inboundUnavailable = hooks.errorCode === 'INBOUND_ACTIONS_UNAVAILABLE';

  // Run order, not payload order. `position` is what the platform sequences
  // these by, and both things this tab claims — which action supplies a
  // variable, and what runs before what — are wrong if it is ignored. Two
  // actions can supply one name; the earlier one is the answer.
  const rows = [...(hooks.rows ?? [])].sort(byPosition);
  const preCall = rows.filter((hook) => hook.stage === 'pre_call');
  const postCall = rows.filter((hook) => hook.stage === 'post_call');
  // A stage this build does not know about is still an action that runs on
  // the customer's calls. Dropping it silently is the failure this tab exists
  // to fix, so it gets a panel of its own rather than no mention at all.
  const other = rows.filter((hook) => hook.stage !== 'pre_call' && hook.stage !== 'post_call');

  // What a template at each stage may name. Both are built from the pre-call
  // rows, because those are what supply names to anything downstream — a
  // post-call template can still refer to what a pre-call lookup fetched.
  const preScope = templateScope({ stage: 'pre_call', variables, preCallHooks: preCall });
  const postScope = templateScope({
    stage: 'post_call',
    variables,
    preCallHooks: preCall,
    extractionKeys,
  });

  // One row per name, not one per occurrence. The platform reports the
  // prompt's placeholders and nothing promises they are distinct — a prompt
  // saying `{{contact_name}}` twice would otherwise draw the same variable
  // twice, under the same React key. The backend already applies exactly this
  // reasoning to the names an action supplies.
  const declared = [...new Set(variables)];

  /**
   * Which tools this agent already has bound, read off its own rows.
   *
   * An owned row exists because its tool is bound to a connection this
   * workspace owns — that is what `owned` means — so the rows are the answer
   * and no second request is needed for it. An unowned row's slug is
   * deliberately NOT counted: its binding is to a pool connection, and the
   * create would then omit the connection this workspace must name.
   */
  const boundSlugs = rows
    .filter((hook) => hook.owned === true && hook.tool_slug)
    .map((hook) => hook.tool_slug as string);

  /** The first enabled pre-call action that fills a variable in, if any. */
  const suppliedBy = (name: string): LifecycleHook | null =>
    preCall.find((hook) => hook.enabled !== false && hook.supplies.includes(name)) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader
          title="Variables"
          meta="Placeholders the prompt refers to, and where each value comes from."
        />
        <PanelBody>
          {declared.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No variables declared. The agent uses its instructions as written on every call.
            </p>
          ) : (
            <ul aria-label="Variables" className="flex flex-col divide-y divide-[var(--border)]">
              {declared.map((name) => {
                const from = suppliedBy(name);
                return (
                  <li key={name} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                    <MonoChip>{name}</MonoChip>
                    {/* With the actions unread, neither claim can be made:
                        "Supplied at call start" would be false for exactly the
                        variables a pre-call action fills in. */}
                    {!provenanceKnown ? null : from ? (
                      <span className="text-[12.5px] text-[var(--text-muted)]">
                        From pre-call action{' '}
                        <span className="font-medium text-[var(--text)]">{from.name}</span>
                      </span>
                    ) : (
                      <span className="text-[12.5px] text-[var(--text-muted)]">
                        Supplied at call start
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </PanelBody>
      </Panel>

      {inboundUnavailable ? (
        <Panel>
          <PanelHeader title="Actions" meta="This agent’s inbound face." />
          <PanelBody>
            <p className="text-[13px] text-[var(--text-muted)]">
              Inbound actions become editable after the next platform update. Until then this
              face runs whatever the platform has configured on it, and nothing here can change
              that.
            </p>
          </PanelBody>
        </Panel>
      ) : !provenanceKnown ? (
        <TabError
          title="Could not load this agent’s actions"
          message={hooks.error ?? ''}
          onRetry={() => void hooks.reload()}
        />
      ) : (
        <>
          <ActionsPanel
            title="Pre-call actions"
            empty="No pre-call actions"
            explain="Run just before each call to gather what the agent should know."
            stage="pre_call"
            hooks={preCall}
            base={base}
            query={query}
            scope={preScope}
            boundSlugs={boundSlugs}
            extractionKeys={extractionKeys}
            onChanged={() => void hooks.reload()}
          />
          <ActionsPanel
            title="Post-call actions"
            empty="No post-call actions"
            explain="Run after each call ends, on what the call produced."
            stage="post_call"
            hooks={postCall}
            base={base}
            query={query}
            scope={postScope}
            boundSlugs={boundSlugs}
            extractionKeys={extractionKeys}
            onChanged={() => void hooks.reload()}
          />
          {other.length > 0 ? (
            <ActionsPanel
              title="Other actions"
              empty="No other actions"
              explain="Configured on this agent at a stage this page does not yet describe."
              stage={null}
              hooks={other}
              base={base}
              query={query}
              scope={null}
              boundSlugs={boundSlugs}
              extractionKeys={extractionKeys}
              onChanged={() => void hooks.reload()}
            />
          ) : null}

          <RecentRuns base={base} query={query} />
        </>
      )}
    </div>
  );
}

/** Ascending by `position`; an action the platform did not sequence sorts
 *  last, in the order the payload listed it. */
function byPosition(a: LifecycleHook, b: LifecycleHook): number {
  if (a.position === b.position) return 0;
  if (typeof a.position !== 'number') return 1;
  if (typeof b.position !== 'number') return -1;
  return a.position - b.position;
}
