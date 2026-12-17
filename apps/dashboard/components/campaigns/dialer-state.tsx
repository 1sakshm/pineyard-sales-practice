import Link from 'next/link';
import type { CampaignStatus, CampaignDialerState } from '@/lib/types';

/**
 * Why this campaign is, or is not, calling anybody right now.
 *
 * A campaign with two hundred pending contacts and two calls out looks broken.
 * Almost every sentence in this file exists to turn a suspected fault into a
 * fact the reader can act on — and each state gets its **own** sentence,
 * because a reader acts differently on "top up your credits" than on "it is
 * 11pm and this campaign only calls in the morning".
 *
 * The one rule: never say "not calling" without saying why, and never imply a
 * campaign will resume on its own when it will not.
 */

type Tone = 'info' | 'warn' | 'idle';

const TONES: Record<Tone, string> = {
  info: 'border-[var(--border)] text-[var(--text-muted)]',
  warn: 'border-[var(--warning,var(--danger))] text-[var(--danger)]',
  idle: 'border-[var(--border)] text-[var(--text-faint)]',
};

interface Note {
  tone: Tone;
  text: string;
  action?: { href: string; label: string };
}

/**
 * When a closed window next opens, in the **campaign's** zone.
 *
 * The backend resolves the instant, because the window is defined in the
 * campaign's timezone and not the reader's. Rendered here in the reader's
 * locale, which is the honest presentation of an instant: it is the same
 * moment however it is spelled.
 */
function nextOpens(opensAt: string): string | null {
  const at = new Date(opensAt);
  if (Number.isNaN(at.getTime())) return null;

  return at.toLocaleString(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function dialerNote(
  status: CampaignStatus,
  dialer: CampaignDialerState,
  /**
   * The backend's own answer to "why is this not dialing" — the dialer's
   * reason for a pause, or who pressed pause or stop. Printed as it arrives:
   * the wording is the backend's, and the same sentence its notification
   * carried, so the page and the bell cannot disagree. Absent on an older
   * backend and on a campaign halted before it recorded one.
   */
  haltReason: string | null = null,
): Note | null {
  /**
   * The deployment-level state, and it outranks everything.
   *
   * On a deployment with the dialer switched off, a campaign cannot even be
   * started — so explaining its window or its lines would be describing
   * machinery that will not run.
   */
  if (!dialer.enabled) {
    return {
      tone: 'warn',
      text: 'Outbound calling is switched off on this deployment, so no campaign will dial.',
    };
  }

  if (status === 'PAUSED') {
    return {
      tone: 'warn',
      text: haltReason
        ? `${haltReason} Nobody is called until this campaign is resumed.`
        : 'This campaign is paused. Check your notifications for why, then resume it.',
    };
  }

  // The dialer's own sentence about which event ran the balance out, when it
  // recorded one; the overview drops its generic status line in favour of
  // it. No link to billing: that page is ADMIN-only and every member reads
  // this one, and the sentence already says what to do.
  if (status === 'CREDIT_EXHAUSTED') {
    return haltReason ? { tone: 'warn', text: haltReason } : null;
  }

  // Who stopped it. The status line says the queue was skipped and it cannot
  // be resumed; this says by whom.
  if (status === 'STOPPED') {
    return haltReason ? { tone: 'idle', text: haltReason } : null;
  }

  if (status === 'COMPLETED') {
    return { tone: 'idle', text: 'Every contact on this campaign has been called.' };
  }

  if (status !== 'RUNNING') return null;

  // A window that is not a window. The backend pauses on this, so a running
  // campaign showing it is one that is about to stop — said plainly rather
  // than left to be discovered.
  if (dialer.window.state === 'incomplete') {
    return {
      tone: 'warn',
      text:
        'This campaign’s dialing window is incomplete, so it cannot call. ' +
        'Set both a start and an end time and a timezone on the Overview tab.',
    };
  }

  if (dialer.window.state === 'closed') {
    const when = nextOpens(dialer.window.opensAt);

    return {
      tone: 'idle',
      // Nothing is wrong here, so the tone is idle rather than warning: the
      // campaign is doing exactly what it was configured to do.
      text: when
        ? `Outside its dialing window. Calling resumes ${when}.`
        : 'Outside its dialing window right now.',
    };
  }

  const atCampaignCap = dialer.inFlight >= dialer.campaignConcurrency;
  const atAccountCap = dialer.accountInFlight >= dialer.accountConcurrency;

  /**
   * The distinction that matters most on this page.
   *
   * Zero lines is a stop, not a queue: an account allotted none will never
   * dial, and telling the reader to wait would be false.
   */
  if (dialer.accountConcurrency === 0) {
    return {
      tone: 'warn',
      text: 'This account has no calling lines allotted, so no campaign can dial. Contact support.',
    };
  }

  if (atAccountCap) {
    return {
      tone: 'info',
      text:
        `All ${dialer.accountConcurrency} of this account’s calling lines are in use, ` +
        'across every campaign it is running. More lines are available on request.',
    };
  }

  if (atCampaignCap) {
    return {
      tone: 'info',
      text:
        `This campaign is using its ${dialer.campaignConcurrency} simultaneous ` +
        `call${dialer.campaignConcurrency === 1 ? '' : 's'}. Raise its limit on the Overview tab to go faster.`,
    };
  }

  return null;
}

export function DialerNote({
  status,
  dialer,
  haltReason = null,
}: {
  status: CampaignStatus;
  dialer: CampaignDialerState;
  haltReason?: string | null;
}) {
  const note = dialerNote(status, dialer, haltReason);
  if (!note) return null;

  return (
    <p
      role="status"
      className={`rounded-[var(--radius)] border px-3.5 py-2.5 text-[13px] ${TONES[note.tone]}`}
    >
      {note.text}
      {note.action ? (
        <>
          {' '}
          <Link href={note.action.href} className="underline underline-offset-2">
            {note.action.label}
          </Link>
        </>
      ) : null}
    </p>
  );
}
