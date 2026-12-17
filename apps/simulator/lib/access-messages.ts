import type { PausedReason, PracticeStatus } from './types';

/**
 * Words for the screens before the practice home: no access, paused, joining
 * and picking a workspace (S2, S34/B13). The app's own sentences, never the
 * server's (CLAUDE.md rule 2).
 */

export const SIGNED_IN_AS = 'Signed in as';
export const USE_DIFFERENT_EMAIL = 'Use a different email';
export const NO_ACCESS_HINT =
  'Your manager adds people by email. Check you signed in with the address they used, or ask them to add this one.';

export const PICKER_TITLE = 'Choose where to practise';
export const PICKER_HINT = 'Your email was added by more than one team. Pick one: you can switch later.';
export const JOIN_TITLE = 'Join your team on Pineyard Sales Practice';
export const DECLINE_CONFIRM = "Not your team? Declining removes this invite. Your manager can add you again.";

export const LOAD_FAILED = "We couldn't load your practice page.";
export const LOAD_FAILED_HINT = 'Check your connection and try again.';
export const RATE_LIMITED_HINT = 'Too many requests just now. Wait a few seconds and try again.';
export const JOIN_FAILED = "We couldn't join that team. Try again.";
export const DECLINE_FAILED = "We couldn't decline that invite. Try again.";

/** Paused is never "no access" (S34): the rep's account is fine, practice is not running. */
export function pausedCopy(reason: PausedReason | null, workspaceName: string | null): { title: string; body: string } {
  const team = workspaceName ?? 'Your team';
  switch (reason) {
    case 'PLATFORM_PAUSED':
      return {
        title: 'Practice is paused right now.',
        body: 'Practice calls are paused for everyone for a short while. Check back later.',
      };
    case 'WORKSPACE_SETUP':
      return {
        title: "Practice hasn't started yet.",
        body: `${team} is still being set up. Check back soon, or ask your manager when it opens.`,
      };
    case 'WORKSPACE_OFF':
    default:
      return {
        title: 'Practice is paused right now.',
        body: `${team} has paused practice. Your account is fine: ask your manager when it is back on.`,
      };
  }
}

/** A short tag for a workspace in the picker. Null when practice is running. */
export function statusTag(status: PracticeStatus): string | null {
  if (status === 'LIVE') return null;
  if (status === 'SETUP') return 'Starting soon';
  return 'Paused';
}
