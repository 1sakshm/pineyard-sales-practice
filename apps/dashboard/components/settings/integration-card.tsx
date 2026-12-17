'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { PendingNotice } from '@/components/agents/tab-state';
import type { IntegrationConnection, IntegrationTool } from '@/lib/types';

/**
 * One tool a workspace can connect a Google account to, and the accounts it
 * has connected.
 *
 * Connecting leaves the product: the button asks the backend for a hosted
 * consent URL and hands the browser over. So the card never claims a
 * connection was made — it says what the last read found, and the page
 * re-reads when the browser comes back.
 *
 * A MEMBER reads everything here and is offered no control at all, rather
 * than disabled ones: a greyed-out button promises a capability that is
 * coming, and for them it is not. The sentence names who can instead.
 */

/** What the tool is for, in the reader's terms rather than Google's. */
const PURPOSE: Record<string, string> = {
  google_sheets: 'Look up and record leads in a spreadsheet.',
  google_calendar: 'Book follow-ups in a calendar.',
  gmail: 'Send summaries by email.',
};

/**
 * What stops working when the account is disconnected.
 *
 * Named per tool because "your agents will lose access" is not a fact anybody
 * can act on, and this is the last screen before an irreversible click: a
 * reconnection is a whole round trip through Google, not an undo.
 */
const CONSEQUENCE: Record<string, string> = {
  google_sheets: 'read or write the spreadsheets this account can reach',
  google_calendar: 'read this account’s calendar or book anything in it',
  gmail: 'send mail from this account',
};

/**
 * The connection's own state, which is not a call status and does not share
 * the shared pill's vocabulary — so it resolves here, beside the two words it
 * has, the way the campaigns surface resolves its own.
 *
 * `EXPIRED` and `ERROR` are amber rather than red on purpose: nothing is
 * broken and nothing was lost — Google simply needs asking again — and a red
 * pill on a settings page reads as damage the reader must chase.
 */
const STATUS: Record<string, { label: string; tone: string; needsAttention: boolean }> = {
  ACTIVE: {
    label: 'Active',
    tone: 'text-[var(--success)] border-[var(--success)]',
    needsAttention: false,
  },
  EXPIRED: {
    label: 'Expired',
    tone: 'text-[var(--warning)] border-[var(--warning)]',
    needsAttention: true,
  },
  ERROR: {
    label: 'Needs attention',
    tone: 'text-[var(--warning)] border-[var(--warning)]',
    needsAttention: true,
  },
};

/** An unrecognised status keeps its own word in neutral styling. The platform
 *  publishes these and can add one without this dashboard deploying; forcing a
 *  new value into a colour would misreport it, and a reader scanning for amber
 *  would act on the guess. */
function statusOf(status: string | null) {
  const known = status ? STATUS[status.trim().toUpperCase()] : undefined;
  if (known) return known;
  if (!status?.trim()) return null;
  return {
    label: status.trim().replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    tone: 'text-[var(--text-muted)] border-[var(--border-strong)]',
    needsAttention: false,
  };
}

function StatusPill({ status }: { status: string | null }) {
  const meta = statusOf(status);
  if (!meta) return null;
  return (
    <span
      className={`inline-flex h-[21px] items-center whitespace-nowrap rounded-full border bg-[var(--surface)] px-2 text-[11.5px] font-medium ${meta.tone}`}
    >
      {meta.label}
    </span>
  );
}

export function IntegrationCard({
  tool,
  isAdmin,
  onConnect,
  onDisconnect,
}: {
  tool: IntegrationTool;
  isAdmin: boolean;
  /** Throws with the sentence to render; resolving means the browser is leaving. */
  onConnect: () => Promise<void>;
  onDisconnect: (connectionId: string) => Promise<void>;
}) {
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<IntegrationConnection | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  const connections = tool.connections ?? [];
  const name = tool.name?.trim() || tool.slug;

  const connect = async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      await onConnect();
      // Deliberately left spinning. The browser is on its way to Google, and
      // a card that snapped back to "Connect" while the navigation was in
      // flight would invite a second click that mints a second link.
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'That did not work.');
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    if (!confirming) return;
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      await onDisconnect(confirming.id);
      setConfirming(null);
    } catch (err) {
      // Rendered in the dialog, where the click happened. A toast can be
      // missed, and a disconnect the reader believes went through is the
      // costly outcome: they would go on thinking the agent cannot reach the
      // account, and only find out mid-call that it still can.
      setDisconnectError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <li className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[13.5px] font-medium">{name}</p>
          <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
            {PURPOSE[tool.slug] ?? 'Connect a Google account for this agent tool.'}
          </p>
        </div>

        {connections.length === 0 ? (
          isAdmin ? (
            <Button variant="primary" loading={connecting} onClick={() => void connect()}>
              Connect
            </Button>
          ) : (
            <p className="shrink-0 text-[13px] text-[var(--text-faint)]">
              Ask an admin to connect it
            </p>
          )
        ) : null}
      </div>

      {connections.length > 0 ? (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {connections.map((conn) => {
            const meta = statusOf(conn.status);
            return (
              <li
                key={conn.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5"
              >
                <span className="flex items-center gap-2 text-[13px]">
                  {/* No invented address. The platform withholds one sometimes,
                      and "Connected as unknown" would be a claim about the
                      reader's Google account that nothing supports. */}
                  {conn.providerEmail?.trim()
                    ? `Connected as ${conn.providerEmail.trim()}`
                    : 'Connected'}
                  <StatusPill status={conn.status} />
                </span>

                {isAdmin ? (
                  <span className="flex items-center gap-2">
                    {meta?.needsAttention ? (
                      <Button loading={connecting} onClick={() => void connect()}>
                        Reconnect
                      </Button>
                    ) : null}
                    <Button variant="danger" onClick={() => setConfirming(conn)}>
                      Disconnect
                    </Button>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {/* Minting the link is a round trip to the voice platform, and then the
          browser leaves: said so the spinning button reads as on its way. */}
      {connecting ? (
        <PendingNotice className="mt-3">
          Opening Google to connect an account. This can take a few seconds.
        </PendingNotice>
      ) : null}

      {connectError ? (
        <p role="alert" className="mt-3 text-[12.5px] text-[var(--danger)]">
          {connectError}
        </p>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={`Disconnect ${name}?`}
          confirmLabel="Disconnect"
          tone="danger"
          busy={disconnecting}
          busyNotice="Disconnecting the account on the voice platform."
          error={disconnectError}
          onConfirm={() => void disconnect()}
          onCancel={() => {
            setConfirming(null);
            setDisconnectError(null);
          }}
        >
          <p>
            Agents using this connection will stop being able to{' '}
            {CONSEQUENCE[tool.slug] ?? 'use this account'}.
          </p>
          <p>
            {confirming.providerEmail?.trim()
              ? `The account is ${confirming.providerEmail.trim()}.`
              : 'The Google account stays untouched — only this workspace’s access to it ends.'}{' '}
            Connecting again means going back through Google.
          </p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}
