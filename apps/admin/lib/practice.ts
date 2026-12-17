/**
 * Sales Practice, the parts of it that are rules rather than rendering.
 *
 * Pure and importable from both sides of the wire: the server actions use the
 * validators (a server action is a POST endpoint of its own, so its arguments
 * are whatever a caller sends — S29), and the client components use the same
 * validators before the round trip, so the two can never disagree about what
 * a valid limit is.
 */

import type {
  PracticeAuditRow,
  PracticeBackfillResult,
  PracticeBilling,
  PracticeInviteStatus,
  PracticeLead,
  PracticePlatform,
  PracticeSettingsPatch,
  PracticeStatus,
  WorkspacePractice,
} from '@/lib/types';
import type { Tone } from '@/components/ui/status-pill';

export const PRACTICE_STATUSES: readonly PracticeStatus[] = ['OFF', 'SETUP', 'LIVE'];

export function isPracticeStatus(value: unknown): value is PracticeStatus {
  return typeof value === 'string' && (PRACTICE_STATUSES as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------------ */
/* Settings                                                                  */
/* ------------------------------------------------------------------------ */

export type PracticeSettingKey = Exclude<keyof PracticeSettingsPatch, 'status'>;

interface SettingRule {
  /** In the API's units — seconds for the two call caps. */
  min: number;
  max: number;
  /** The value must be a multiple of this (60 for the caps, which the console
   *  edits in whole minutes). */
  step?: number;
  /** `null` is a value of its own ("no limit"), not an absent one. */
  nullable?: boolean;
  /** How the bound reads in an error, in the units the operator typed. */
  invalid: string;
}

/**
 * The PATCH body's bounds, per the v2 contract (§6). A plain object read only
 * through `Object.hasOwn`, so `constructor`, `toString` and `__proto__` are
 * not settings — they used to pass the old `LIMITS[key]` lookup (S29).
 *
 * `liveCallCap`'s upper bound is the platform's `PRACTICE_MAX_LIVE_CALL_CAP`,
 * which the API reports as `max_live_call_cap` on the practice read. The form
 * checks against that (or {@link DEFAULT_MAX_LIVE_CALL_CAP}, the backend's own
 * default, when an older API omits it) through `bounds`. The 200 below is only
 * the outer bound the server action applies, since it holds no read of the
 * ceiling; the API refuses anything over the real one either way.
 */
export const PRACTICE_SETTING_RULES: Readonly<Record<PracticeSettingKey, SettingRule>> = {
  liveCallCap: {
    min: 1,
    max: 200,
    invalid: 'The live-call cap must be a whole number from 1 to 200.',
  },
  dailyLimit: {
    min: 1,
    max: 500,
    invalid: 'The daily limit must be a whole number from 1 to 500.',
  },
  callCapSecs: {
    min: 120,
    max: 3600,
    step: 60,
    invalid: 'The call cap must be a whole number of minutes from 2 to 60.',
  },
  maxCallCapSecs: {
    min: 120,
    max: 3600,
    step: 60,
    invalid: 'The longest call a lead may allow must be a whole number of minutes from 2 to 60.',
  },
  defaultPassScore: {
    min: 0,
    max: 100,
    invalid: 'The default pass score must be a whole number from 0 to 100.',
  },
  seatLimit: {
    min: 1,
    max: 10000,
    nullable: true,
    invalid: 'The seat limit must be a whole number from 1 to 10,000, or no limit.',
  },
  retentionDays: {
    min: 30,
    max: 3650,
    nullable: true,
    invalid: 'Retention must be a whole number of days from 30 to 3,650, or kept forever.',
  },
};

export function isPracticeSettingKey(key: unknown): key is PracticeSettingKey {
  return typeof key === 'string' && Object.hasOwn(PRACTICE_SETTING_RULES, key);
}

/** `PRACTICE_MAX_LIVE_CALL_CAP`'s default on the backend, used when the API does not report it. */
export const DEFAULT_MAX_LIVE_CALL_CAP = 50;

/** Bounds read from the API that tighten the static rules. */
export interface SettingBounds {
  /** The platform's live-call ceiling (`max_live_call_cap`). */
  maxLiveCallCap?: number;
}

function ruleFor(key: PracticeSettingKey, bounds?: SettingBounds): SettingRule {
  const rule = PRACTICE_SETTING_RULES[key];
  const ceiling = bounds?.maxLiveCallCap;
  if (key === 'liveCallCap' && typeof ceiling === 'number' && Number.isInteger(ceiling) && ceiling >= rule.min) {
    return {
      ...rule,
      max: ceiling,
      invalid: `The live-call cap must be a whole number from 1 to ${ceiling}, the platform's ceiling.`,
    };
  }
  return rule;
}

/** One value against its rule; the error sentence, or null when it is fine. */
export function settingError(
  key: PracticeSettingKey,
  value: unknown,
  bounds?: SettingBounds,
): string | null {
  const rule = ruleFor(key, bounds);
  if (value === null) return rule.nullable ? null : rule.invalid;
  if (typeof value !== 'number' || !Number.isInteger(value)) return rule.invalid;
  if (value < rule.min || value > rule.max) return rule.invalid;
  if (rule.step && value % rule.step !== 0) return rule.invalid;
  return null;
}

export type SettingsPatchCheck =
  | { ok: true; patch: Omit<PracticeSettingsPatch, 'status'> }
  | { ok: false; message: string };

/**
 * A settings PATCH, checked whole. Refuses a non-object, an unknown key
 * (including every inherited one), a value of the wrong type or out of range,
 * an empty patch, and a call cap above the ceiling sent beside it.
 */
export function checkSettingsPatch(input: unknown, bounds?: SettingBounds): SettingsPatchCheck {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, message: 'Those are not Sales Practice settings.' };
  }

  const patch: Record<string, number | null> = {};
  for (const key of Object.keys(input)) {
    if (!isPracticeSettingKey(key)) {
      return { ok: false, message: 'That is not a Sales Practice setting.' };
    }
    const value = (input as Record<string, unknown>)[key];
    const error = settingError(key, value, bounds);
    if (error) return { ok: false, message: error };
    patch[key] = value as number | null;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, message: 'Nothing was changed.' };
  }

  const cap = patch.callCapSecs;
  const ceiling = patch.maxCallCapSecs;
  if (typeof cap === 'number' && typeof ceiling === 'number' && cap > ceiling) {
    return {
      ok: false,
      message: 'The call cap cannot be longer than the longest call a lead may allow.',
    };
  }

  return { ok: true, patch: patch as Omit<PracticeSettingsPatch, 'status'> };
}

/* ------------------------------------------------------------------------ */
/* The view, read defensively                                                */
/* ------------------------------------------------------------------------ */

/**
 * What the section renders from, with everything the v2 contract added marked
 * as reported or not. This console ships ahead of the backend: an older API
 * answers `enabled` and nine numbers, and a field it does not send must read as
 * "not reported", never as zero or off.
 */
export interface PracticeView {
  status: PracticeStatus;
  /** False when `status` was derived from the deprecated `enabled`. */
  statusReported: boolean;
  liveCallCap: number;
  /** The platform's ceiling on the live-call cap; {@link DEFAULT_MAX_LIVE_CALL_CAP} when not reported. */
  maxLiveCallCap: number;
  dailyLimit: number;
  callCapSecs: number;
  maxCallCapSecs: number | null;
  defaultPassScore: number;
  seatLimit: number | null | undefined;
  weeklyGoalCalls: number | null | undefined;
  retentionDays: number | null | undefined;
  leads: number;
  agents: number;
  seatsUsed: number | null;
  publishedPersonas: number;
  calls: number;
  liveCalls: number;
  agentsAtLimitToday: number | null;
  readiness: WorkspacePractice['readiness'] | null;
  platform: PracticePlatform | null;
}

export function practiceView(raw: Partial<WorkspacePractice>): PracticeView {
  const statusReported = isPracticeStatus(raw.status);
  const status: PracticeStatus = statusReported
    ? (raw.status as PracticeStatus)
    : raw.enabled
      ? 'LIVE'
      : 'OFF';

  return {
    status,
    statusReported,
    liveCallCap: raw.live_call_cap ?? 20,
    maxLiveCallCap:
      typeof raw.max_live_call_cap === 'number' &&
      Number.isInteger(raw.max_live_call_cap) &&
      raw.max_live_call_cap >= 1
        ? raw.max_live_call_cap
        : DEFAULT_MAX_LIVE_CALL_CAP,
    dailyLimit: raw.daily_limit ?? 50,
    callCapSecs: raw.call_cap_secs ?? 600,
    maxCallCapSecs: raw.max_call_cap_secs ?? null,
    defaultPassScore: raw.default_pass_score ?? 70,
    seatLimit: raw.seat_limit,
    weeklyGoalCalls: raw.weekly_goal_calls,
    retentionDays: raw.retention_days,
    leads: raw.leads ?? 0,
    agents: raw.agents ?? 0,
    seatsUsed: raw.seats_used ?? null,
    publishedPersonas: raw.published_personas ?? 0,
    calls: raw.calls ?? 0,
    liveCalls: raw.live_calls ?? 0,
    agentsAtLimitToday: raw.agents_at_limit_today ?? null,
    readiness: raw.readiness ?? null,
    platform: raw.platform ?? null,
  };
}

export const STATUS_COPY: Record<PracticeStatus, { label: string; tone: Tone; sentence: string }> = {
  OFF: {
    label: 'Off',
    tone: 'quiet',
    sentence: 'Sales Practice is not available to anyone in this workspace.',
  },
  SETUP: {
    label: 'Setup',
    tone: 'warning',
    sentence:
      'Sales leads can build and test personas and add agents. Sales agents cannot start calls yet, and their invites wait until it goes live.',
  },
  LIVE: {
    label: 'Live',
    tone: 'positive',
    sentence:
      'Sales agents in this workspace can start practice calls, and its sales leads use the Sales Practice pages.',
  },
};

export interface ReadinessItem {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

/**
 * What going live depends on, each from live data. Not a gate — staff may go
 * live with gaps — but every gap is something a sales agent would meet as a
 * dead end on their first call.
 */
export function readinessItems(view: PracticeView): ReadinessItem[] | null {
  const r = view.readiness;
  if (!r) return null;

  return [
    {
      key: 'lead',
      label: 'An active sales lead',
      ok: r.active_lead,
      detail: r.active_lead
        ? 'Someone runs it from the dashboard.'
        : 'Add one below. Without a lead nobody manages personas or agents.',
    },
    {
      key: 'signed-in',
      label: 'A lead who has signed in',
      ok: r.lead_signed_in,
      detail: r.lead_signed_in
        ? 'At least one lead has opened the dashboard.'
        : 'No lead has signed in yet, so nobody has checked the personas.',
    },
    {
      key: 'personas',
      label: 'Published personas',
      ok: r.published_personas > 0,
      detail:
        r.published_personas > 0
          ? `${r.published_personas} published.`
          : 'None published. Sales agents would have nobody to practise against.',
    },
    {
      key: 'credits',
      label: 'Credits',
      ok: r.credits.sufficient,
      detail:
        r.credits.balance === null
          ? 'The owner’s balance could not be read.'
          : r.credits.sufficient
            ? `The owner holds ${r.credits.balance} credits.`
            : `The owner holds ${r.credits.balance} credits, under half an hour of practice. Calls will be refused.`,
    },
  ];
}

export const PAUSED_REASON: Record<NonNullable<PracticeBilling['paused_reason']>, string> = {
  OUT_OF_CREDITS: 'Paused: the owner is out of credits, so calls are refused.',
  STAFF_OFF: 'Paused: staff turned Sales Practice off.',
  SETUP: 'Not live yet: the workspace is in setup.',
  KILL_SWITCH: 'Paused platform-wide: the practice kill switch is on.',
};

/* ------------------------------------------------------------------------ */
/* Leads                                                                     */
/* ------------------------------------------------------------------------ */

const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export function isEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 320 && EMAIL.test(value.trim());
}

export const LEAD_NAME_MAX = 80;
export const BULK_LEAD_MAX = 100;

export interface LeadEntry {
  email: string;
  name?: string;
}

/**
 * A pasted list of leads, one per line: `email`, `Name, email`, `email, Name`
 * or `Name <email>`. Lines that hold no address come back in `invalid` with
 * their text, so the operator can see which ones were not understood; repeated
 * addresses are folded (case-insensitively) into the first.
 */
export function parseLeadLines(text: string): { entries: LeadEntry[]; invalid: string[] } {
  const entries: LeadEntry[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    let email: string | undefined;
    let name: string | undefined;

    const angled = /^(.*)<([^>]+)>\s*$/.exec(line);
    if (angled) {
      email = angled[2].trim();
      name = angled[1].trim().replace(/^"|"$/g, '');
    } else {
      const parts = line.split(/[,;\t]/).map((part) => part.trim()).filter(Boolean);
      const at = parts.findIndex((part) => isEmail(part));
      if (at >= 0) {
        email = parts[at];
        name = parts.filter((_, i) => i !== at).join(' ');
      }
    }

    if (!email || !isEmail(email)) {
      invalid.push(line);
      continue;
    }

    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const trimmedName = name?.trim().slice(0, LEAD_NAME_MAX);
    entries.push(trimmedName ? { email, name: trimmedName } : { email });
  }

  return { entries, invalid };
}

/** Checks a list of entries arriving at a server action. */
export function checkLeadEntries(
  input: unknown,
): { ok: true; entries: LeadEntry[] } | { ok: false; message: string } {
  return checkEntries(input, BULK_LEAD_MAX, 'sales lead', 'sales leads');
}

/** The staff add-agents request takes up to 500, as the lead dashboard's does. */
export const BULK_AGENT_MAX = 500;

/** Checks a list of sales agents arriving at a server action. */
export function checkAgentEntries(
  input: unknown,
): { ok: true; entries: LeadEntry[] } | { ok: false; message: string } {
  return checkEntries(input, BULK_AGENT_MAX, 'sales agent', 'sales agents');
}

function checkEntries(
  input: unknown,
  max: number,
  noun: string,
  nouns: string,
): { ok: true; entries: LeadEntry[] } | { ok: false; message: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, message: 'Paste at least one email address.' };
  }
  if (input.length > max) {
    return { ok: false, message: `Add at most ${max} ${nouns} at a time.` };
  }

  const entries: LeadEntry[] = [];
  for (const item of input) {
    if (typeof item !== 'object' || item === null) {
      return { ok: false, message: `Each ${noun} needs an email address.` };
    }
    const { email, name } = item as Record<string, unknown>;
    if (!isEmail(email)) {
      return { ok: false, message: `Each ${noun} needs a valid email address.` };
    }
    if (name !== undefined && (typeof name !== 'string' || name.length > LEAD_NAME_MAX)) {
      return { ok: false, message: `A name can be at most ${LEAD_NAME_MAX} characters.` };
    }
    const trimmed = typeof name === 'string' ? name.trim() : '';
    entries.push(trimmed ? { email: email.trim(), name: trimmed } : { email: email.trim() });
  }
  return { ok: true, entries };
}

/**
 * Where a lead's invitation stands, in words. A lead who has signed in is past
 * the invitation entirely; one who has not is "Invited" — never "No" — until
 * they do, with the invite's own state beside it.
 */
export function leadAccess(lead: PracticeLead): { label: string; tone: Tone; detail: string | null } {
  if (lead.signedIn) {
    return { label: 'Signed in', tone: 'positive', detail: null };
  }
  return inviteState(lead.inviteStatus ?? null);
}

export function inviteState(status: PracticeInviteStatus | null): {
  label: string;
  tone: Tone;
  detail: string | null;
} {
  switch (status) {
    case 'SENT':
      return { label: 'Invited', tone: 'accent', detail: 'Invite sent; not signed in yet.' };
    case 'EXISTING_USER':
      return {
        label: 'Invited',
        tone: 'accent',
        detail: 'Already had an Pineyard sign-in, so they were sent a sign-in link.',
      };
    case 'QUEUED':
      return { label: 'Invite queued', tone: 'neutral', detail: 'Goes out within a minute.' };
    case 'HELD':
      return {
        label: 'Invite held',
        tone: 'warning',
        detail: 'Sent when Sales Practice leaves Off.',
      };
    case 'FAILED':
      return { label: 'Invite failed', tone: 'danger', detail: 'Resend it, or check the address.' };
    case 'NOT_SENT':
      return {
        label: 'Not invited',
        tone: 'warning',
        detail: 'No email was sent. Ask them to sign up at the dashboard with this address.',
      };
    default:
      return { label: 'Not signed in', tone: 'quiet', detail: null };
  }
}

/** The sentence after adding one lead, from what the API answered. */
export function addedLeadMessage(lead: {
  email: string;
  inviteStatus?: PracticeInviteStatus | null;
  invited?: boolean;
  restoredAgents?: number;
}): string {
  const restored =
    lead.restoredAgents && lead.restoredAgents > 0
      ? ` Restored with ${lead.restoredAgents} ${lead.restoredAgents === 1 ? 'agent' : 'agents'}.`
      : '';
  const head = `${lead.email} is now a sales lead.${restored}`;

  switch (lead.inviteStatus) {
    case 'SENT':
      return `${head} Invite sent.`;
    case 'EXISTING_USER':
      return `${head} They already have an Pineyard sign-in, so they were emailed a link to sign in rather than an invite.`;
    case 'QUEUED':
      return `${head} Invite queued; it goes out within a minute.`;
    case 'HELD':
      return `${head} Invite held: Sales Practice is off, so it is sent when the workspace leaves Off.`;
    case 'FAILED':
      return `${head} The invite failed — use Resend on their row.`;
    case 'NOT_SENT':
      return `${head} Invite not sent — ask them to sign up at the dashboard with this email.`;
    default:
      // An API that predates `inviteStatus` answers `invited` instead.
      if (lead.invited === true) return `${head} Invite sent.`;
      if (lead.invited === false) {
        return `${head} Invite not sent — ask them to sign up at the dashboard with this email.`;
      }
      return head;
  }
}

export const REJECT_REASON: Record<string, string> = {
  INVALID_EMAIL: 'not an email address',
  DUPLICATE: 'listed twice',
  ALREADY_ADDED: 'already a sales lead',
};

export const AGENT_REJECT_REASON: Record<string, string> = {
  INVALID_EMAIL: 'not an email address',
  DUPLICATE: 'listed twice',
  ALREADY_ADDED: 'already on the team',
  NOT_AVAILABLE: 'not available to add',
};

/** Active first, then by email — whatever order the API sent (B12). */
export function sortLeads(leads: PracticeLead[]): PracticeLead[] {
  return [...leads].sort((a, b) => {
    const removed = Number(a.removedAt !== null) - Number(b.removedAt !== null);
    return removed !== 0 ? removed : a.email.localeCompare(b.email);
  });
}

/* ------------------------------------------------------------------------ */
/* Scoring-rules backfill                                                    */
/* ------------------------------------------------------------------------ */

/** The sentence after one backfill pass, from what the API answered. */
export function backfillMessage(
  result: PracticeBackfillResult,
  scope: 'workspace' | 'platform',
): string {
  const where = scope === 'platform' ? ' across the platform' : '';
  if (result.rescored === 0 && result.skipped === 0 && result.remaining === 0) {
    return `Every call${where} is already scored under the current rules.`;
  }
  const parts = [`${plural(result.rescored, 'call')} re-scored`];
  if (result.skipped > 0) parts.push(`${result.skipped} skipped (nothing left to score them from)`);
  return `${parts.join(', ')}.${
    result.remaining > 0
      ? ` ${plural(result.remaining, 'call')} still on the old rules${where}. Run it again to continue.`
      : ` No calls${where} are left on the old rules.`
  }`;
}

/* ------------------------------------------------------------------------ */
/* Audit                                                                     */
/* ------------------------------------------------------------------------ */

const AUDIT_ACTIONS: Record<string, string> = {
  STATUS_CHANGED: 'Status changed',
  SETTINGS_UPDATED: 'Settings changed',
  LEAD_ADDED: 'Lead added',
  LEAD_REMOVED: 'Lead removed',
  LEAD_RESTORED: 'Lead restored',
  LEAD_PURGED: 'Lead deleted',
  LEAD_EMAIL_CHANGED: 'Lead email changed',
  AGENTS_ADDED: 'Agents added',
  AGENT_REMOVED: 'Agent removed',
  AGENT_RESTORED: 'Agent restored',
  AGENTS_MOVED: 'Agents moved',
  AGENT_ERASED: 'Agent erased',
  PERSONA_CREATED: 'Persona created',
  PERSONA_UPDATED: 'Persona edited',
  PERSONA_PUBLISHED: 'Persona published',
  PERSONA_UNPUBLISHED: 'Persona unpublished',
  PERSONA_DELETED: 'Persona deleted',
  SCORE_OVERRIDDEN: 'Score overridden',
  OVERRIDE_REVERTED: 'Override reverted',
  RESCORE_BACKFILL: 'Calls re-scored',
  START_REFUSED_CREDITS: 'Call refused: credits',
};

/** An action this console has not been taught still renders, as itself. */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTIONS[action] ?? action;
}

const ACTOR_TYPES: Record<PracticeAuditRow['actor_type'], string> = {
  STAFF: 'Staff',
  SUPER_ADMIN: 'Super admin',
  LEAD: 'Sales lead',
  AGENT: 'Sales agent',
  SYSTEM: 'System',
};

export function auditActorType(type: string): string {
  return (ACTOR_TYPES as Record<string, string>)[type] ?? type;
}

/**
 * A row's details as short `key: value` pairs. Objects with `before`/`after`
 * read as a change; nested values are flattened to JSON rather than dropped.
 */
export function auditDetails(details: Record<string, unknown> | null): string[] {
  if (!details) return [];
  return Object.entries(details).map(([key, value]) => {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      ('before' in value || 'after' in value)
    ) {
      const change = value as { before?: unknown; after?: unknown };
      return `${key}: ${show(change.before)} → ${show(change.after)}`;
    }
    return `${key}: ${show(value)}`;
  });
}

function show(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/* ------------------------------------------------------------------------ */
/* Small formatters                                                          */
/* ------------------------------------------------------------------------ */

/** Seconds as whole minutes, for the call caps. */
export function minutes(secs: number): number {
  return Math.round(secs / 60);
}

export function plural(count: number, noun: string, many = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : many}`;
}
