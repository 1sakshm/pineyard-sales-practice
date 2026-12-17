import { START_BUSY } from './start-with-retry';

/*
 * Every sentence an agent reads that is not a label. The server's own wording
 * never reaches the screen (CLAUDE.md rule 2), and nothing here mentions a
 * score, a pass, a criterion, feedback or a transcript (rule 1).
 */

export const NO_ACCESS = "This email doesn't have access. Ask your manager.";
export const PAUSED = 'Practice is paused right now.';
/** Without a reset time. Prefer `dailyLimitMessage(resetsAt)`. */
export const DAILY_LIMIT = "You've reached today's limit.";
export const LAST_CALL_TODAY = 'This is your last practice call today.';
export const NO_PERSONAS = 'No practice customers yet. Your manager is setting them up.';
export const CONSENT = 'Practice calls are recorded and reviewed by your manager.';
export const SAVED = 'Conversation saved';
export const ONE_MINUTE_LEFT = '1 minute left — the call ends on its own';
export const UNDER_MIN_NOTICE = "Calls under 1 minute aren't reviewed.";
export const TOO_SHORT = "Saved, but too short to be reviewed. This didn't count toward your progress.";
export const AGENT_SILENT =
  "Saved, but we couldn't hear you on this call, so it won't be reviewed. Check your microphone before the next one.";
export const NOT_CONNECTED = "The call didn't connect. It doesn't count toward today's limit.";
export const CONNECT_TIMEOUT =
  "The call couldn't connect. If you're on a VPN, office Wi-Fi or a firewall, try another network, then try again.";
export const NOT_PICKED_UP = "The customer didn't pick up. Try again in a moment.";
export const DROPPED = 'The call dropped.';
export const CUSTOMER_LEFT = 'The customer ended the call.';
export const CANT_HEAR_YOU = "We can't hear you. Check your microphone isn't muted or unplugged.";
export const TIME_LIMIT_REACHED = 'The call reached its time limit.';

/** "5:30 AM", or "Tue 5:30 AM" when the reset is not today where the agent is. */
export function formatResetTime(resetsAt: string, now: Date = new Date()): string {
  const at = new Date(resetsAt);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (at.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** The limit, with when it lifts in the agent's own time zone (the day resets at IST midnight). */
export function dailyLimitMessage(resetsAt: string | null | undefined, now?: Date): string {
  const when = resetsAt ? formatResetTime(resetsAt, now) : '';
  if (!when) return `${DAILY_LIMIT} Come back tomorrow.`;
  const prefix = /^\d/.test(when) ? 'at ' : when.startsWith('tomorrow') ? '' : 'on ';
  return `${DAILY_LIMIT} You can practise again ${prefix}${when}.`;
}

/** "3 practice calls today · 47 left". */
export function todayCounter(count: number, limit: number): string {
  const left = Math.max(0, limit - count);
  return `${count} practice ${count === 1 ? 'call' : 'calls'} today · ${left} left`;
}

function detail<T>(details: unknown, key: string): T | undefined {
  return details && typeof details === 'object' ? ((details as Record<string, unknown>)[key] as T | undefined) : undefined;
}

/** The sentence an agent sees when a start is refused. Never the server's raw text. */
export function startErrorMessage(code: string, details?: unknown): string {
  switch (code) {
    case 'PRACTICE_LINES_BUSY':
    case 'PRACTICE_PLATFORM_BUSY':
      return 'All practice lines are busy, try again in a minute.';
    case 'PRACTICE_DAILY_LIMIT':
      return dailyLimitMessage(detail<string>(details, 'resetsAt'));
    case 'INSUFFICIENT_CREDITS':
      return 'Practice is paused. Ask your manager.';
    case 'PRACTICE_PERSONA_UNAVAILABLE':
    case 'PRACTICE_AGENT_IN_USE':
    case 'NOT_FOUND':
      return "This customer isn't available right now. Pick another one.";
    case 'PRACTICE_PERSONA_NOT_READY':
      return "This customer isn't ready yet. Pick another one.";
    case 'PRACTICE_NOT_ENABLED':
      return PAUSED;
    case 'PRACTICE_CALL_OPEN':
      return 'You already have a practice call open.';
    case START_BUSY:
      return 'Lots of people are practising right now. Wait a minute, then press Start again.';
    case 'PRACTICE_START_THROTTLED':
    case 'RATE_LIMITED':
      return 'Too many tries in a short time. Wait a minute, then try again.';
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
      return 'Could not reach the server. Check your connection and try again.';
    default:
      return 'The conversation could not be started. Try again.';
  }
}

/** For the "something went wrong" form after a call. */
export function flagErrorMessage(code: string): string {
  switch (code) {
    case 'PRACTICE_FLAG_WINDOW_CLOSED':
      return 'Problems can be reported up to a day after the call.';
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
      return 'Could not reach the server. Check your connection and try again.';
    default:
      return "We couldn't send that. Try again.";
  }
}
