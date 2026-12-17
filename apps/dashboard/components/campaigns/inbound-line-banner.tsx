import { AlertTriangle, PauseCircle } from 'lucide-react';
import { PhoneCell, phoneState } from '@/components/campaigns/phone-cell';
import type { Campaign } from '@/lib/types';

/**
 * Whether the phone is being answered, right now.
 *
 * The inbound counterpart of the outbound Overview's dialer banner, and the
 * one thing this page exists to say: a line that has stopped picking up is the
 * most expensive fact an inbound campaign can fail to report, and every figure
 * beside it — calls, callers, talk time — goes on reading exactly the same
 * while it happens, because they are all lifetime totals of calls that already
 * came in.
 *
 * Three rules, each of which is a wrong banner without it:
 *
 * - **A word for every state, never a colour alone.** Paused and
 *   nobody-is-answering are different problems with different remedies, and
 *   the difference has to survive a greyscale screenshot pasted into a support
 *   thread.
 * - **`haltReason` is the backend's sentence and is printed verbatim.** Every
 *   writer of PAUSED and STOPPED sets it, and inventing a second status-keyed
 *   sentence here is how the two come to disagree.
 * - **Nothing is claimed about a number the payload does not describe.** An
 *   API that predates `phoneNumber` omits it, and `phoneState` already tells
 *   "we were not told" from "it is gone".
 */

/** The states the banner draws, in the order it decides between them. */
type Line =
  | { kind: 'unanswered'; why: string }
  | { kind: 'paused' }
  | { kind: 'stopped' }
  | { kind: 'answering' };

function lineOf(campaign: Campaign): Line {
  if (campaign.status === 'STOPPED' || campaign.status === 'COMPLETED') {
    return { kind: 'stopped' };
  }

  if (campaign.status !== 'RUNNING') return { kind: 'paused' };

  // RUNNING, and still not answering: the two ways a live campaign rings out.
  // Checked in this order because a released number is the one the operator
  // cannot fix from the agent page.
  if (phoneState(campaign) === 'unavailable') {
    return {
      kind: 'unanswered',
      why: 'The number this campaign answered on is no longer this workspace’s, so calls to it ring out.',
    };
  }

  if (!campaign.agentId) {
    return {
      kind: 'unanswered',
      why: 'No agent is set, so nothing picks up.',
    };
  }

  // `agent: null` with an `agentId` set is the backend withholding an agent
  // that left the workspace or was retired — the same UPDATE-no-constraint-can-
  // see hazard the campaign page's own agent cell handles. `undefined` is an
  // older payload that omits the relation, and claims nothing.
  if (campaign.agent === null) {
    return {
      kind: 'unanswered',
      why: 'The agent this campaign answers with is no longer available, so calls ring out.',
    };
  }

  return { kind: 'answering' };
}

export function InboundLineBanner({
  campaign,
  /** Calls that arrived today, in the campaign's own zone. */
  today,
  /** Calls still on the line. Derived from the newest calls, so it is a count
   *  of rows that have arrived and not ended — never a guess from a duration. */
  live,
}: {
  campaign: Campaign;
  today: number | null;
  live: number;
}) {
  const line = lineOf(campaign);
  const named = phoneState(campaign) === 'set';

  if (line.kind === 'unanswered') {
    return (
      <Shell tone="danger" icon={<AlertTriangle size={17} aria-hidden />}>
        <p className="text-[13.5px] font-medium text-[var(--danger)]">
          Nothing is answering this number
        </p>
        <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">{line.why}</p>
      </Shell>
    );
  }

  if (line.kind === 'paused' || line.kind === 'stopped') {
    return (
      <Shell tone="warning" icon={<PauseCircle size={17} aria-hidden />}>
        <p className="text-[13.5px] font-medium text-[var(--warning)]">Not answering</p>
        <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
          {named ? (
            <>
              Calls to <PhoneCell campaign={campaign} /> ring out while this campaign is{' '}
              {line.kind === 'stopped' ? 'stopped' : 'paused'}.
            </>
          ) : (
            <>This campaign is {line.kind === 'stopped' ? 'stopped' : 'paused'}.</>
          )}{' '}
          {/* The backend's own sentence, printed as it came. */}
          {campaign.haltReason ?? ''}
        </p>
      </Shell>
    );
  }

  return (
    <Shell tone="ok" icon={<span className="block h-2.5 w-2.5 rounded-full bg-[var(--success)]" />}>
      <p className="text-[13.5px] font-medium">
        {named ? <>Answering on <PhoneCell campaign={campaign} /></> : 'Answering'}
      </p>
      <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
        {campaign.agent ? `${campaign.agent.name} picks up` : 'Ready to pick up'}
        {' · '}
        {live > 0 ? (
          <span className="font-medium text-[var(--text)]">
            {live === 1 ? '1 call on the line now' : `${live} calls on the line now`}
          </span>
        ) : (
          'no call on the line right now'
        )}
        {/* Absent rather than zero: the day's figure comes from a separate
            read, and "0 answered today" on a page whose grid failed to load
            is a measurement nobody made. */}
        {today === null ? null : (
          <> · {today === 1 ? '1 call answered today' : `${today.toLocaleString()} calls answered today`}</>
        )}
      </p>
    </Shell>
  );
}

const TONES = {
  ok: 'border-l-[var(--success)] bg-[var(--surface)]',
  warning: 'border-l-[var(--warning)] bg-[var(--surface)]',
  danger: 'border-l-[var(--danger)] bg-[var(--surface)]',
} as const;

const ICON_TONES = {
  ok: 'text-[var(--success)]',
  warning: 'text-[var(--warning)]',
  danger: 'text-[var(--danger)]',
} as const;

function Shell({
  tone,
  icon,
  children,
}: {
  tone: keyof typeof TONES;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // `role="status"` because this is the line that changes under a reader who
    // is not looking at it: the tab polls, and a campaign that stops answering
    // while the page is open must announce itself.
    <div
      role="status"
      className={`flex items-center gap-3.5 rounded-[var(--radius-lg)] border border-l-[3px] border-[var(--border)] px-4 py-3 ${TONES[tone]}`}
    >
      <span className={`flex shrink-0 items-center ${ICON_TONES[tone]}`}>{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
