/**
 * Reading the answers an action write gets that are not a plain failure.
 *
 * Shared by the dialog that adds and edits an action and by the list that
 * pauses, reorders and deletes one: the same refusal must read the same way
 * whichever control produced it.
 */

import { ApiError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { MirroredWrite } from '@/lib/types';

/**
 * A 501 whose base half applied: the agent's own action changed and only its
 * inbound face could not follow. That is a save that HAPPENED, so it is shown
 * as the mirror notice, never as "could not". A plain 501 — no flag — says
 * nothing about the write and stays a failure.
 */
export function appliedWithoutMirror(err: unknown): err is ApiError {
  if (!(err instanceof ApiError) || err.code !== 'INBOUND_ACTIONS_UNAVAILABLE') return false;
  const details = err.details;
  return (
    !!details &&
    typeof details === 'object' &&
    (details as { baseWriteApplied?: unknown }).baseWriteApplied === true
  );
}

/**
 * The action this write named is not there any more — deleted in another tab,
 * or by staff. Retrying cannot help; the list is stale, so it is re-read.
 */
export function actionGone(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.code === 'RESOURCE_NOT_FOUND';
}

export const ACTION_GONE_MESSAGE = 'That action no longer exists. The list has been refreshed.';

/**
 * What the list is told about the inbound copy after a write.
 *
 * The wire's `MirroredWrite`, plus one flag that never crosses the wire:
 * `unavailable` marks the 501 whose base half applied, where the inbound
 * route is absent rather than failing.
 */
export interface MirrorOutcome extends MirroredWrite {
  unavailable?: boolean;
}

/** The outcome a base-applied 501 stands for. */
export const UNAVAILABLE_MIRROR: MirrorOutcome = { inboundActionsSynced: false, unavailable: true };

const NO_REASON = 'the voice platform did not say why';

/**
 * The one sentence for a write that landed here but not on the inbound face,
 * or `null` when there is nothing to say.
 *
 * An ABSENT flag is not a failed sync — an agent with no face, or a backend
 * that does not mirror, sends nothing — so only an explicit `false` speaks.
 *
 * - The reason goes through `userMessage`, the one place this app decides
 *   whether a backend sentence is shown or replaced; a blank one becomes the
 *   fallback instead of "updated: .".
 * - A reason that already ends a sentence — `.`, `?`, `!` or `…` — keeps its
 *   own ending rather than gaining a full stop after it.
 * - "The next successful change tries again" is said only where it is true:
 *   a mirror that failed this time. Where the inbound route is absent, no
 *   later change reaches it either.
 */
export function mirrorNotice(result: unknown): string | null {
  const outcome = result as MirrorOutcome | null;
  if (outcome?.inboundActionsSynced !== false) return null;

  if (outcome.unavailable) {
    return (
      'Saved, but the inbound copy was not updated: inbound actions are not available on the ' +
      'voice platform yet, so this change will not reach it on its own.'
    );
  }

  return (
    `Saved, but the inbound copy was not updated: ${reasonSentence(outcome.inboundActionsError)} ` +
    'The next successful change tries again.'
  );
}

/**
 * The backend's reason an inbound copy did not follow, as one sentence.
 *
 * Shared with the restore notice, whose configuration and actions reasons
 * are written by the backend the same way — so the same decision about
 * whether to show them applies.
 */
export function reasonSentence(raw: string | undefined): string {
  const reason = userMessage(
    new ApiError('INBOUND_ACTIONS_NOT_SYNCED', raw ?? '', 200),
    NO_REASON,
  ).trim();
  return /[.?!…]$/.test(reason) ? reason : `${reason}.`;
}
