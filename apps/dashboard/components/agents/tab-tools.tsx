'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { GridCell, GridList, GridRow } from '@/components/agents/grid-list';
import { MonoChip, NotSet } from '@/components/agents/panel';
import { Switch } from '@/components/agents/switch';
import { Select } from '@/components/ui/primitives';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { TabEmpty, TabError, TabLoading } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import type { AgentTool, Connection } from '@/lib/types';

/** The connection cell before its read has come back. Announced, not just
 *  drawn: `Spinner` is decorative, and this cell is making a claim. */
function Pending() {
  return <span className="text-[var(--text-faint)]">Loading…</span>;
}

/**
 * A key per row, from what the row *is* rather than where it sits.
 *
 * The slug alone cannot do it — upstream serves one row per connection, so two
 * mapped connections for one tool share a slug — and the index cannot either:
 * the backend groups bound rows ahead of candidates, so switching a tool on
 * moves its row past the ones above it. An index-keyed list then carries the
 * spinner, and any uncontrolled control, from the row that was there before to
 * whatever slid into its place. Identity keys are order-independent, which is
 * the point: they are right whichever order the payload arrives in.
 *
 * Two rows can still be identical on the wire — an unowned row has its
 * `providerEmail` withheld — so a repeat is suffixed rather than left to
 * collide. Rows that identical render identically, so which of them takes
 * which key is not observable.
 */
/**
 * The connection switching a row ON binds to.
 *
 * The backend refuses an enable that names none — its fallback is chosen from
 * the partner account, which holds every workspace's Google accounts — and a
 * row never carries its connection's id. So it is found here: the connection
 * for this tool whose account the row shows, else the only one there is.
 * `null` when the row cannot say which of several it means; the picker is
 * then on screen and is how the reader says.
 */
export function connectionToEnable(tool: AgentTool, eligible: Connection[]): string | null {
  if (tool.providerEmail) {
    const match = eligible.find((row) => row.providerEmail === tool.providerEmail);
    if (match?.id) return match.id;
  }
  return eligible.length === 1 ? (eligible[0].id ?? null) : null;
}

function rowKeys(rows: AgentTool[]): string[] {
  const seen = new Map<string, number>();

  return rows.map((tool) => {
    const identity = `${tool.toolSlug ?? ''}:${tool.providerEmail ?? ''}:${tool.enabled}`;
    const nth = seen.get(identity) ?? 0;
    seen.set(identity, nth + 1);
    return nth === 0 ? identity : `${identity}#${nth}`;
  });
}

const TEMPLATE = 'minmax(0,1.2fr) minmax(0,1.4fr) 0.7fr 110px';

const COLUMNS = [
  { key: 'tool', label: 'Tool' },
  { key: 'connection', label: 'Connection' },
  { key: 'status', label: 'Status' },
  { key: 'enabled', label: 'Enabled', align: 'end' as const },
];

/**
 * What this agent can reach for mid-call.
 *
 * The list the backend serves is already narrowed to connections this
 * workspace owns, so nothing here can show another customer's integration —
 * and an empty list is a real, common state rather than a fault, because
 * connecting an integration happens elsewhere: the consent screen is Google's
 * and the page that starts it is Settings → Integrations, which the empty
 * state links to rather than merely naming.
 */
export function ToolsTab({ workspaceId, agentId }: { workspaceId: string; agentId: string }) {
  const api = useApi();
  const isAdmin = useWorkspace().activeWorkspace?.role === 'ADMIN';
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}`;

  const tools = useLiveList<AgentTool>(`${base}/tools`, 'Could not load tools.');
  // `null` until read, so an unreachable endpoint is not mistaken for "this
  // workspace owns no connections" — which would silently remove the picker
  // from a tool that has three of them and offer no explanation.
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);
  // `connections === null` cannot tell "still reading" from "read, and there
  // are none" — and the two render differently, as everywhere else on this
  // surface. Without this the in-flight case fell through to the settled
  // branch and answered "Not set": a claim that this tool has no connection,
  // made while the connections were still being fetched, and replaced a
  // moment later by a picker with two options in it.
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  // Keyed by row identity, not by slug and not by position. Upstream serves
  // one row per connection, so a workspace with two mapped connections for one
  // tool — or a bound row whose connection it does not own beside a candidate
  // it does — has two rows under a single slug, and a slug-keyed spinner spun
  // on both. Position cannot key it either: the row moves when it is switched
  // on, and the spinner would be left on whatever moved into its place.
  const [pendingRow, setPendingRow] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // The same currency guard `useLiveList` applies to the tools list, applied
  // by hand to the tab's second request because nothing else does it.
  // Switching agent or workspace does not unmount this tab, so a slow
  // `available-connections` response for the agent the reader has left will
  // otherwise land and paint that agent's connections under the current one —
  // and picking one of them writes another agent's connection id. The ticket
  // is the second half: a retry can race the request it was meant to replace,
  // and only the newest issued read may write.
  const shownRef = useRef(base);
  shownRef.current = base;
  const issuedRef = useRef(0);

  const loadConnections = useCallback(async () => {
    const ticket = ++issuedRef.current;
    const current = () => shownRef.current === base && issuedRef.current === ticket;

    setConnectionsLoading(true);

    try {
      const data = await api<Connection[]>(`${base}/available-connections`);
      if (current()) {
        setConnections(data);
        setConnectionsError(null);
      }
    } catch (err) {
      // A failure here costs the connection picker, not the tools list —
      // which is the more important of the two and loads separately. It is
      // still said out loud: a missing picker with no reason reads as a
      // product that has decided this tool cannot be reconnected.
      if (current()) {
        setConnections(null);
        setConnectionsError(
          userMessage(err, 'Connections could not be loaded, so they cannot be changed.'),
        );
      }
    } finally {
      if (current()) setConnectionsLoading(false);
    }
  }, [api, base]);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const setEnabled = async (
    tool: AgentTool,
    row: string,
    enabled: boolean,
    connectionId?: string,
  ) => {
    if (!tool.toolSlug) return;

    setPendingRow(row);
    setActionError(null);
    try {
      await api(`${base}/tools/${encodeURIComponent(tool.toolSlug)}`, {
        method: 'PUT',
        body: { enabled, ...(connectionId ? { connection_id: connectionId } : {}) },
      });
      await tools.reload();
    } catch (err) {
      // The switch is driven by the reloaded list, so a failed change simply
      // never lands — the control returns to what the platform actually holds
      // rather than showing a state that was never saved.
      setActionError(userMessage(err, 'Could not change that tool.'));
    } finally {
      setPendingRow(null);
    }
  };

  if (tools.loading) return <TabLoading what="tools" />;

  if (tools.error) {
    return (
      <TabError
        title="Could not load tools"
        message={tools.error}
        onRetry={() => {
          // A retry is a load of the whole tab, and the connection picker is
          // part of the tab — leaving it unrefetched kept a transient failure
          // there permanent until a remount.
          void tools.reload();
          void loadConnections();
        }}
      />
    );
  }

  const connectionsNotice = (suffix: string) =>
    connectionsError ? (
      <p
        role="status"
        className="rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]"
      >
        Connections could not be loaded — {connectionsError} {suffix}
      </p>
    ) : null;

  if (!tools.rows || tools.rows.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {/* Said even over an empty list: "nothing to configure" and "the
            picker could not be read" are different claims, and hiding the
            second behind the first made it unreportable. */}
        {connectionsNotice('The list below may be incomplete until it can be read.')}
        <TabEmpty title="No integrations available yet">
          Connect a Google account under{' '}
          <Link
            href="/settings/integrations"
            className="text-[var(--accent)] underline underline-offset-2"
          >
            Settings → Integrations
          </Link>{' '}
          and it will appear here ready to switch on.
        </TabEmpty>
      </div>
    );
  }

  const keys = rowKeys(tools.rows);

  /**
   * Whether a row is locked for this reader: a MEMBER on a tool that sits on a
   * connection. Binding, rebinding or unbinding one steers a Google account an
   * admin connected, and the backend 403s it. A built-in with no connection
   * stays any member's to switch.
   *
   * "Sits on a connection" is read off the row (an account or a connection
   * status) or off the connections this workspace has for the slug. While
   * those are being read a bare row is undecided (`Loading…`, not a switch);
   * once they could not be read it is locked rather than offered: a switch
   * whose every use may be a 403 is the failure this exists to prevent.
   */
  const lockedFor = (tool: AgentTool, eligible: Connection[]): boolean => {
    if (isAdmin || tool.owned === false) return false;
    if (tool.providerEmail || tool.connectionStatus || eligible.length > 0) return true;
    return connections === null && !connectionsLoading;
  };
  const undecided = (tool: AgentTool): boolean =>
    !isAdmin &&
    tool.owned !== false &&
    connectionsLoading &&
    !tool.providerEmail &&
    !tool.connectionStatus;

  const anyLocked = tools.rows.some((tool) =>
    lockedFor(tool, (connections ?? []).filter((row) => row.toolSlug === tool.toolSlug)),
  );

  return (
    <div className="flex flex-col gap-3">
      {connectionsNotice('The switches below still reflect what the platform holds.')}

      {anyLocked ? (
        <p className="flex items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
          <Lock aria-hidden className="size-3.5 shrink-0" />
          Only workspace admins can connect, change or switch tools that use a connected Google
          account.
        </p>
      ) : null}

      {actionError ? (
        <p
          role="alert"
          className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {actionError}
        </p>
      ) : null}

      <GridList label="Tools" template={TEMPLATE} columns={COLUMNS}>
        {tools.rows.map((tool, index) => {
          const key = keys[index];
          const eligible = (connections ?? []).filter((row) => row.toolSlug === tool.toolSlug);
          const off = tool.enabled !== true;
          // A binding the Pineyard team made with a connection this workspace does
          // not own. The agent really calls it, so the row is here — but
          // there is nothing on it this workspace may change, and a switch
          // that can only ever fail is worse than none.
          const managed = tool.owned === false;
          const locked = lockedFor(tool, eligible);

          return (
            <GridRow key={key} template={TEMPLATE}>
              <GridCell className={`font-medium ${off ? 'text-[var(--text-faint)]' : ''}`}>
                {tool.toolName ?? tool.toolSlug ?? <NotSet />}
                {tool.toolSlug ? (
                  <span className="ml-2">
                    <MonoChip>{tool.toolSlug}</MonoChip>
                  </span>
                ) : null}
              </GridCell>

              <GridCell className="text-[var(--text-muted)]" raised>
                {/* A picker only when there is genuinely a choice. One
                    connection with a dropdown around it is a control that
                    cannot be used, which reads as something being wrong. */}
                {managed ? (
                  'Managed by the Pineyard team'
                ) : isAdmin && eligible.length > 1 ? (
                  <Select
                    // Named by its connection where there is one, for the
                    // reason the switch below is: two rows can share a slug,
                    // and two pickers called "Connection for Google Sheets"
                    // leave a screen-reader user unable to tell which row
                    // they just rebound — and this control writes.
                    aria-label={`Connection for ${tool.toolName ?? tool.toolSlug}${
                      tool.providerEmail ? ` (${tool.providerEmail})` : ''
                    }`}
                    defaultValue=""
                    disabled={pendingRow === key}
                    onChange={(event) =>
                      void setEnabled(tool, key, tool.enabled === true, event.target.value)
                    }
                  >
                    <option value="" disabled>
                      {tool.providerEmail ?? 'Choose a connection'}
                    </option>
                    {eligible.map((row) => (
                      <option key={row.id ?? ''} value={row.id ?? ''}>
                        {row.providerEmail ?? row.id}
                      </option>
                    ))}
                  </Select>
                ) : (
                  // The connection it already has is a settled fact and is
                  // shown either way; only the absence of one has to wait for
                  // the read that would prove it.
                  (tool.providerEmail ?? (connectionsLoading ? <Pending /> : <NotSet />))
                )}
              </GridCell>

              <GridCell className="text-[var(--text-muted)]">
                {tool.connectionStatus ?? <NotSet />}
              </GridCell>

              <GridCell align="end" raised>
                {/* A tool whose state the platform never reported is not off.
                    Showing it as an off switch invites a reader to "correct"
                    something they were told wrongly, and that correction is a
                    real write. */}
                {tool.enabled === null ? (
                  <NotSet />
                ) : managed ? (
                  <span className="text-[13px] text-[var(--text-muted)]">
                    {tool.enabled ? 'On' : 'Off'}
                  </span>
                ) : !locked && undecided(tool) ? (
                  <Pending />
                ) : locked ? (
                  // The state as words, and the lock as words beside it: the
                  // sentence above the list says why.
                  <span className="inline-flex items-center gap-1 text-[13px] text-[var(--text-muted)]">
                    {tool.enabled ? 'On' : 'Off'}
                    <Lock aria-hidden className="size-3" />
                    <span className="text-[12px] text-[var(--text-faint)]">Admins only</span>
                  </span>
                ) : (
                  <Switch
                    // Named by its connection where there is one: two rows can
                    // share a slug, and two switches called "Enable Google
                    // Sheets" are indistinguishable to a screen reader.
                    label={`Enable ${tool.toolName ?? tool.toolSlug ?? 'tool'}${
                      tool.providerEmail ? ` (${tool.providerEmail})` : ''
                    }`}
                    checked={tool.enabled}
                    pending={pendingRow === key}
                    onChange={(next) => {
                      if (!next) {
                        void setEnabled(tool, key, false);
                        return;
                      }
                      const connectionId = connectionToEnable(tool, eligible);
                      if (!connectionId) {
                        setActionError(
                          eligible.length === 0
                            ? 'No connection for this tool is available to this workspace yet. ' +
                                'Connect one under Settings → Integrations.'
                            : 'Choose a connection for this tool first.',
                        );
                        return;
                      }
                      void setEnabled(tool, key, true, connectionId);
                    }}
                  />
                )}
              </GridCell>
            </GridRow>
          );
        })}
      </GridList>
    </div>
  );
}
