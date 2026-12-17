/**
 * `/api/practice/*` (pineyard-voice-backend, docs/2026-11-24-sales-practice-v2.md §4 —
 * this file is that contract's canonical simulator copy).
 *
 * No field ever carries a score, a pass/fail, criteria, feedback or a
 * transcript. The brief, call history (persona/date/duration/status) and
 * score-free stats (counts, streaks, goals) are the only things an agent sees.
 */

export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type PracticeStatus = 'OFF' | 'SETUP' | 'LIVE';

/** What the agent reads before a call. */
export interface PersonaBrief {
  roleCompany: string;
  scenario: string;
  goal: string;
  /** Who speaks first. */
  opener: 'REP' | 'CUSTOMER';
}

export interface Persona {
  id: string;
  name: string;
  difficulty: Difficulty;
  /** "Manoj (Hard)". */
  label: string;
  brief: PersonaBrief | null;
  /** The cap for a call with this persona, in seconds. */
  callCapSecs: number;
  practisedCount: number;
  lastPractisedAt: string | null;
}

/** One workspace this email was added to. Joining is always the agent's explicit choice. */
export interface Membership {
  practiceAgentId: string;
  workspaceId: string;
  workspaceName: string;
  /** The lead's name or email, so the agent recognises who invited them. */
  invitedBy: string | null;
  joined: boolean;
  practiceStatus: PracticeStatus;
  addedAt: string;
}

/** Score-free: a call count is the only progress shown. */
export interface RepAssignment {
  id: string;
  personaId: string;
  personaName: string;
  dueAt: string | null;
  note: string | null;
  targetCalls: number | null;
  callsDone: number;
  overdue: boolean;
}

export interface RepStats {
  streakDays: number;
  callsThisWeek: number;
  weeklyGoal: number | null;
  totalCalls: number;
  practisedPersonas: number;
  suggestedPersonaId: string | null;
}

export type PausedReason = 'PLATFORM_PAUSED' | 'WORKSPACE_OFF' | 'WORKSPACE_SETUP';

export interface PracticeHome {
  agent: { id: string; email: string; name: string | null };
  workspace: { id: string; name: string };
  practiceStatus: PracticeStatus;
  personas: Persona[];
  assignments: RepAssignment[];
  /** `resetsAt` is the next IST midnight as an instant: show it in local time. */
  today: { count: number; limit: number; resetsAt: string };
  callCapSecs: number;
  practicePaused: boolean;
  pausedReason: PausedReason | null;
  openCall: { id: string; personaId: string; personaName: string; startedAt: string } | null;
  stats: RepStats;
}

/** `GET /api/practice/me[?workspaceId=]`. `home` is null until a joined workspace is chosen. */
export interface PracticeMe {
  account: { email: string; name: string | null };
  memberships: Membership[];
  home: PracticeHome | null;
}

export interface StartSessionInput {
  workspaceId: string;
  personaId: string;
  /** End the agent's open call (another tab) and start this one. */
  replaceOpenCall?: boolean;
}

export interface PracticeSession {
  id: string;
  room_url: string;
  token: string;
  max_duration_secs: number;
  /** One-time key for the tab-close beacon. */
  end_key: string;
  /** Give up on "Connecting…" after this and end with CONNECT_FAILED. */
  connect_timeout_secs: number;
  /** Calls shorter than this are saved but not reviewed. */
  min_scored_secs: number;
}

export type EndReason = 'REP' | 'TIME_CAP' | 'ERROR' | 'CONNECT_FAILED';

export type RepCallStatus = 'IN_PROGRESS' | 'PROCESSING' | 'COMPLETED' | 'TOO_SHORT' | 'NOT_CONNECTED';

export interface RepCall {
  id: string;
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  startedAt: string;
  durationSecs: number | null;
  status: RepCallStatus;
  countsTowardProgress: boolean;
}

export interface RepCallList {
  items: RepCall[];
  nextCursor: string | null;
}

/** `GET /api/practice/sessions/:id` — the after-call card. */
export interface RepCallResult extends RepCall {
  tooShortReason: 'UNDER_MIN_DURATION' | 'AGENT_SILENT' | null;
  minScoredSecs: number;
  flagged: boolean;
  flagWindowOpen: boolean;
}

export type RepFlagReason = 'AUDIO' | 'BROKE_CHARACTER' | 'CUT_OFF' | 'OTHER';

export interface RepFlagInput {
  reasons: RepFlagReason[];
  note?: string;
}

// ---------------------------------------------------------------------------
// sim-auth additions below

// ---------------------------------------------------------------------------
// sim-call additions below
