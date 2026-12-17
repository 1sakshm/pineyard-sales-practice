/**
 * Sales Practice, as the dashboard reads it from
 * `/api/workspaces/:workspaceId/practice/*` (pineyard-voice-backend,
 * docs/2026-11-23-sales-practice-api.md and the v2 contract
 * docs/2026-11-24-sales-practice-v2.md — this file is that contract's
 * canonical dashboard copy). Sales leads and Pineyard super admins only; sales
 * agents use a separate app and never see a score.
 *
 * Percentages (`passRate`, `passShare`, `coveragePct`) arrive as 0–100, one
 * decimal. Credits arrive as display decimal strings.
 *
 * Implementers: add types in your own banner section at the bottom; do not
 * reshape a type another page reads.
 */

export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type CriterionType = 'yes_no' | 'scale_0_10';
export type Answer = 'yes' | 'no' | 'na' | number;
export type AgentStatus = 'INVITED' | 'ACTIVE' | 'REMOVED';
export type ScoreStatus = 'PENDING' | 'SCORED' | 'TOO_SHORT' | 'FAILED';
export type TrendDirection = 'up' | 'flat' | 'down';
export type PracticeStatus = 'OFF' | 'SETUP' | 'LIVE';
export type InviteStatus = 'QUEUED' | 'HELD' | 'SENT' | 'EXISTING_USER' | 'FAILED' | 'NOT_SENT';
export type PersonaAudience = 'WORKSPACE' | 'TEAM';
export type ReviewReason = 'OUTLIER_JUMP' | 'SHORT_PERFECT' | 'LOW_COVERAGE' | 'REP_FLAG' | 'OVERRIDE_PENDING';
export type RepFlagReason = 'AUDIO' | 'BROKE_CHARACTER' | 'CUT_OFF' | 'OTHER';
export type TooShortReason = 'UNDER_MIN_DURATION' | 'AGENT_SILENT' | 'NOT_CONNECTED';
export type EndReason =
  | 'REP'
  | 'TIME_CAP'
  | 'ERROR'
  | 'TAB_CLOSED'
  | 'REPLACED'
  | 'PLATFORM'
  | 'CONNECT_FAILED'
  | 'REMOVED';
export type CallResult = 'passed' | 'not_passed' | 'must_pass_missed';
export type CallSort = 'startedAt' | '-startedAt' | 'score' | '-score' | 'duration' | '-duration';
export type VersionFilter = 'all' | 'latest';

export interface Trend {
  direction: TrendDirection;
  change: number;
}

export interface Lead {
  id: string;
  email: string;
  name: string | null;
  signedIn: boolean;
  createdBy: string | null;
  createdAt: string;
  removedAt: string | null;
  lastSeenAt: string | null;
  agents: number | null;
}

// ---------------------------------------------------------------------------
// Context and settings

export interface PracticeSettingsView {
  liveCallCap: number;
  dailyLimit: number;
  /** Lead-editable, within [120, maxCallCapSecs], a whole number of minutes. */
  callCapSecs: number;
  /** Pineyard staff's ceiling for callCapSecs. */
  maxCallCapSecs: number;
  defaultPassScore: number;
  seatLimit: number | null;
  weeklyGoalCalls: number | null;
  retentionDays: number | null;
}

export interface SetupChecklist {
  personas: number;
  publishedByDifficulty: Record<Difficulty, number>;
  agents: number;
  agentsSignedIn: number;
  firstCallAt: string | null;
}

export interface PracticeContext {
  workspace: { id: string; name: string; slug: string };
  as: 'LEAD' | 'SUPER_ADMIN';
  leadId: string | null;
  /** OFF never reaches the dashboard (404 PRACTICE_NOT_ENABLED). */
  status: 'SETUP' | 'LIVE';
  settings: PracticeSettingsView;
  seats: { used: number; limit: number | null };
  credits: { balance: string | null; low: boolean; refusedStarts24h: number };
  platform: { practicePaused: boolean };
  me: { email: string; name: string | null; digestOptOut: boolean };
  setup: SetupChecklist;
  /** Calls waiting for review in this scope. */
  reviewQueue: number;
  practiceAppUrl: string | null;
  /** Super admins only; empty for a lead. */
  leads: Lead[];
}

export interface SettingsInput {
  callCapSecs?: number;
  defaultPassScore?: number;
  weeklyGoalCalls?: number | null;
}

export interface MeInput {
  digestOptOut?: boolean;
  name?: string | null;
}

// ---------------------------------------------------------------------------
// Personas

export interface PromptFields {
  identity: string;
  situation: string;
  objections: string;
  push: string;
  agree: string;
}

/** What agents read before a call. */
export interface PersonaBrief {
  roleCompany: string;
  /** ≤ 140 characters. */
  scenario: string;
  goal: string;
  /** Who speaks first. */
  opener: 'REP' | 'CUSTOMER';
}

export interface Criterion {
  key?: string;
  question: string;
  type: CriterionType;
  weight: number;
  fatal: boolean;
  /** Set = conditional: the AI may answer N/A when this does not apply. Unset = must be answered (missing = no). */
  appliesWhen?: string | null;
  /** "What counts as yes", passed to the AI. */
  guidance?: string | null;
  /** Lead-pinned model answer (learn from the best). Not scoring-relevant: no version bump. */
  modelAnswer?: string | null;
}

export interface Persona {
  id: string;
  /** The local agent id. */
  agentId: string;
  name: string;
  label: string;
  difficulty: Difficulty;
  promptFields: PromptFields;
  criteria: Array<Criterion & { key: string }>;
  passScore: number;
  scorecardVersion: number;
  published: boolean;
  premadeKey: string | null;
  voiceId: string | null;
  voiceName: string | null;
  language: string | null;
  calls: number;
  averageScore: number | null;
  passRate: number | null;
  lastCallAt: string | null;
  hasCalls: boolean;
  brief: PersonaBrief | null;
  audience: PersonaAudience;
  teamLeadId: string | null;
  createdBy: { accountId: string; email: string | null };
  /** Per-persona override, or null to use the workspace cap. */
  callCapSecs: number | null;
  effectiveCallCapSecs: number;
  /** Last connected lead test call; cleared when the prompt, voice or scorecard changes. */
  testedAt: string | null;
  extractionRulesVersion: number;
  canEdit: boolean;
  /** Detail only: agents who would lose it on unpublish. */
  audienceAgents?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonaBasic {
  id: string;
  name: string;
  difficulty: Difficulty;
  published: boolean;
  audience: PersonaAudience;
}

export interface LibraryPersona {
  key: string;
  name: string;
  difficulty: Difficulty;
  summary: string;
  promptFields: PromptFields;
  criteria: Array<Criterion & { key: string }>;
  passScore: number;
  brief: PersonaBrief | null;
  /** A persona copied from this entry already exists in the workspace. */
  inUse: boolean;
}

export interface ScorecardTemplate {
  key: 'cold_call' | 'discovery' | 'objection' | 'closing';
  name: string;
  description: string;
  criteria: Criterion[];
}

export interface PersonaInput {
  name: string;
  difficulty: Difficulty;
  voiceId: string;
  promptFields: PromptFields;
  criteria: Criterion[];
  passScore?: number;
  brief?: PersonaBrief | null;
  audience?: PersonaAudience;
  /** Super admin only, with audience TEAM. */
  teamLeadId?: string | null;
  callCapSecs?: number | null;
}

/** POST /personas/from-library — "Edit before copying" sends the overrides. */
export interface FromLibraryInput {
  key: string;
  voiceId: string;
  name?: string;
  difficulty?: Difficulty;
  promptFields?: PromptFields;
  criteria?: Criterion[];
  passScore?: number;
  brief?: PersonaBrief | null;
}

export interface PersonaPerformance {
  personaId: string;
  scorecardVersion: number;
  totals: { calls: number; scoredCalls: number; averageScore: number | null; passRate: number | null };
  distribution: Array<{ from: number; to: number; count: number }>;
  criteria: Array<{ key: string; question: string; applied: number; passed: number; passShare: number | null }>;
  versions: Array<{ version: number; createdAt: string; calls: number; averageScore: number | null; passRate: number | null }>;
  flag: 'TOO_HARD' | 'TOO_EASY' | null;
}

/** POST /personas/:id/test-call — connect with the Pipecat client like the agent Test button. */
export interface TestCallSession {
  id: string;
  room_url: string;
  token: string;
  max_duration_secs: number;
  end_key: string;
  connect_timeout_secs: number;
}

export interface BestExamples {
  key: string;
  question: string;
  modelAnswer: string | null;
  examples: Array<{
    callId: string;
    agent: AgentRef;
    quote: string;
    reason: string;
    score: number;
    startedAt: string;
  }>;
}

// ---------------------------------------------------------------------------
// Team

export interface AgentRef {
  id: string;
  email: string;
  name: string | null;
}

export interface Totals {
  testCalls: number;
  scoredCalls: number;
  practiceSecs: number;
  averageScore: number | null;
  bestScore: number | null;
  passRate: number | null;
  trend: Trend | null;
  lastActiveAt: string | null;
  credits: string | null;
}

export interface PracticeAgent {
  id: string;
  email: string;
  name: string | null;
  status: AgentStatus;
  leadId: string | null;
  leadEmail: string | null;
  addedAt: string;
  activatedAt: string | null;
  removedAt: string | null;
  lastActiveAt: string | null;
  inviteStatus: InviteStatus | null;
  invitedAt: string | null;
  joinedAt: string | null;
  declinedAt: string | null;
  lastNudgedAt: string | null;
  erasedAt: string | null;
}

export interface AgentBasic {
  id: string;
  email: string;
  name: string | null;
  status: AgentStatus;
  leadId: string | null;
}

export interface AgentWithTotals extends PracticeAgent {
  totals: Totals;
}

export interface AddAgentsInput {
  entries: Array<{ email: string; name?: string }>;
  leadId?: string;
}

export interface AddedAgent {
  id: string;
  email: string;
  name: string | null;
  inviteStatus: InviteStatus | null;
}

export interface AddAgentsResult {
  added: AddedAgent[];
  restored: AddedAgent[];
  rejected: Array<{
    email: string;
    reason: 'INVALID_EMAIL' | 'DUPLICATE' | 'ALREADY_ADDED' | 'NOT_AVAILABLE';
    inviteStatus?: InviteStatus | null;
  }>;
  seats: { used: number; limit: number | null };
}

export interface NudgeAgent extends AgentRef {
  lastActiveAt: string | null;
  lastNudgedAt: string | null;
  canNudge: boolean;
}

export interface NudgePanel {
  zeroCalls: NudgeAgent[];
  idle7d: NudgeAgent[];
  neverSignedIn: NudgeAgent[];
  overdueAssignments: Array<{ assignmentId: string; personaName: string; dueAt: string; agents: NudgeAgent[] }>;
}

export interface NudgeResult {
  queued: number;
  skipped: Array<{ agentId: string; reason: 'COOLDOWN' | 'REMOVED' | 'DECLINED' | 'NO_EMAIL_PROVIDER' }>;
}

// ---------------------------------------------------------------------------
// Reports

export interface RankedAgent {
  agent: PracticeAgent;
  rank: number | null;
  totals: Totals;
  /** Scored calls per difficulty (leaderboard only). */
  mix?: Record<Difficulty, number>;
}

export interface PersonaStats {
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  testCalls: number;
  scoredCalls: number;
  averageScore: number | null;
  passRate: number | null;
}

export interface CriterionStats {
  /** Null only for `groupBy=question` rows, which merge personas. */
  personaId: string | null;
  personaName: string | null;
  personaIds?: string[];
  key: string;
  question: string;
  type: string;
  applied: number;
  passed: number;
  passShare: number | null;
}

export interface ScorecardChange {
  personaId: string;
  personaName: string;
  fromVersion: number;
  toVersion: number;
  changedAt: string;
  callsBefore: number;
  callsAfter: number;
}

export interface Agreement {
  reviewedCalls: number;
  overriddenCalls: number;
  reviewedCriteria: number;
  overriddenCriteria: number;
  criteriaAgreementPct: number | null;
  callAgreementPct: number | null;
  /** The PRD success metric. */
  target: number;
}

export interface Delivery {
  talkRatio: number | null;
  repTalkSecs: number | null;
  customerTalkSecs: number | null;
  longestMonologueSecs: number | null;
  questionCount: number;
  fillerCount: number;
  fillerPerMin: number | null;
  repWords: number;
}

export interface DeliveryAverages {
  talkRatio: number | null;
  longestMonologueSecs: number | null;
  questionCount: number | null;
  fillerPerMin: number | null;
  calls: number;
}

export interface Overview {
  window: { from: string; to: string };
  totals: {
    calls: number;
    scoredCalls: number;
    activeAgents: number;
    averageScore: number | null;
    passRate: number | null;
    practiceMinutes: number;
    creditsSpent: string | number | null;
  };
  change: { calls: number; activeAgents: number; averageScore: number | null; passRate: number | null };
  team: { agents: number; neverSignedIn: number };
  top: RankedAgent[];
  bottom: RankedAgent[];
  personas: PersonaStats[];
  biggestGaps: BiggestGap[];
  scorecardChanges: ScorecardChange[];
  agreement: Agreement;
  /** PRD metric: average of calls 4–6 minus calls 1–3 on the same persona. */
  improvement: { samePersona: number | null; agents: number };
  assignments: { open: number; overdue: number };
  reviewQueue: number;
  delivery: DeliveryAverages | null;
  rulesBackfill: { pending: number };
}

/** A rep who misses an Overview gap most (≤ 2 per gap, most misses first). */
export interface GapMisser {
  agentId: string;
  agentName: string | null;
  email: string;
  missed: number;
  applied: number;
}

/** An Overview "Biggest gaps" row. `topMissers` is optional for deploy skew. */
export interface BiggestGap extends CriterionStats {
  topMissers?: GapMisser[];
}

export interface Leaderboard {
  ranked: RankedAgent[];
  unranked: RankedAgent[];
  minCalls: number;
  scorecardChanges: ScorecardChange[];
}

export interface GapRow extends CriterionStats {
  agents: Array<{ agentId: string; agent: string; agentName: string | null; missed: number; applied: number }>;
}

export interface CallRow {
  id: string;
  agentId: string | null;
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  status: string;
  scoreStatus: ScoreStatus;
  score: number | null;
  passed: boolean | null;
  durationSecs: number | null;
  startedAt: string;
  endReason: string | null;
  agent?: AgentRef | null;
  fatalFailed?: boolean | null;
  needsReview?: boolean;
  reviewed?: boolean;
  overridden?: boolean;
  repFlagged?: boolean;
  /** A display decimal string; v1 rows may carry a number. */
  credits?: string | number | null;
  scorecardVersion?: number | null;
  isLeadTest?: boolean;
  tooShortReason?: TooShortReason | null;
  /** Set when the list was filtered with `missed=`. */
  missed?: { key: string; question: string } | null;
}

export interface CallList {
  items: CallRow[];
  total: number;
  page: number;
  limit: number;
  truncated?: boolean;
}

export interface Evidence {
  reason: string;
  quote: string;
}

export interface CriterionOverride {
  answer: Answer;
  note: string | null;
  byEmail: string;
  at: string;
}

export interface AnsweredCriterion {
  key: string;
  question: string;
  type: CriterionType;
  weight: number;
  fatal: boolean;
  appliesWhen?: string | null;
  guidance?: string | null;
  /** The extraction value as it arrived. */
  raw: unknown;
  /** Effective answer: the override when there is one, else the AI's. */
  answer: Answer;
  /** What the AI answered (absent on v1 calls: same as answer). */
  aiAnswer?: Answer;
  evidence?: Evidence | null;
  override?: CriterionOverride | null;
}

export interface TranscriptTurn {
  role: string;
  content: string;
  timestamp?: string | number | null;
}

export interface CallNote {
  id: string;
  body: string;
  authorEmail: string;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
}

export interface CallDetail extends CallRow {
  agent: AgentRef | null;
  endedAt: string | null;
  passScore: number | null;
  fatalFailed: boolean | null;
  scorecardVersion: number | null;
  answers: AnsweredCriterion[];
  scorecard: Criterion[];
  extracted: Record<string, unknown> | null;
  transcript: TranscriptTurn[] | null;
  credits: string | number | null;
  coveragePct: number | null;
  aiScore: number | null;
  aiPassed: boolean | null;
  scoringRulesVersion: number;
  delivery: Delivery | null;
  /** `at` is null when the backend has no flag time for an older flag. */
  repFlag: { reasons: RepFlagReason[]; note: string | null; at: string | null } | null;
  notes: CallNote[];
  review: { needsReview: boolean; reasons: ReviewReason[]; reviewedAt: string | null; reviewedByEmail: string | null };
  recording: { available: boolean };
  assignmentId: string | null;
  contentPruned: boolean;
}

export interface CallNeighbors {
  prevId: string | null;
  nextId: string | null;
}

export interface OverrideInput {
  answer: Answer;
  note?: string;
}

export interface TrendPoint {
  callId: string;
  at: string;
  score: number;
  passed: boolean | null;
  passScore: number;
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  scorecardVersion: number;
}

export interface AgentReport {
  agent: PracticeAgent;
  totals: Totals;
  personas: PersonaStats[];
  weakest: CriterionStats[];
  trend: TrendPoint[];
  trendByPersona: Array<{
    personaId: string;
    personaName: string;
    difficulty: Difficulty;
    points: TrendPoint[];
    improvement: number | null;
  }>;
  improvement: number | null;
  vsTeam: { averageScore: number | null; passRate: number | null };
  assignments: Assignment[];
  criteriaHistory: Array<{
    personaId: string;
    key: string;
    question: string;
    results: Array<{ callId: string; at: string; passed: boolean | null }>;
  }>;
  scorecardChanges: ScorecardChange[];
  /** v1 panel, kept for compatibility. */
  extracted: Record<string, unknown[]>;
  calls: CallRow[];
  /** Set when the call history was capped: `calls` and the trend cover the most recent calls only. */
  truncated?: boolean;
}

/** Report filters as the API takes them. */
export interface ReportQuery {
  from?: string;
  to?: string;
  personaId?: string;
  difficulty?: Difficulty;
  agentId?: string;
  leadId?: string;
  versions?: VersionFilter;
}

export interface CallsQuery extends ReportQuery {
  page?: number;
  limit?: number;
  scoreStatus?: ScoreStatus;
  /** `<personaId>:<key>` */
  missed?: string;
  result?: CallResult;
  minScore?: number;
  maxScore?: number;
  minDurationSecs?: number;
  sort?: CallSort;
  needsReview?: boolean;
  reviewed?: boolean;
  flagged?: boolean;
  hideTooShort?: boolean;
  assignmentId?: string;
}

export type ExportKind = 'leaderboard' | 'agents' | 'calls' | 'gaps' | 'agent';

export interface BackfillStatus {
  pending: number;
  currentRulesVersion: number;
  personasToUpgrade: number;
}

export interface BackfillResult {
  rescored: number;
  skipped: number;
  remaining: number;
}

// ---------------------------------------------------------------------------
// Assignments

export interface Assignment {
  id: string;
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  leadId: string | null;
  createdByEmail: string;
  dueAt: string | null;
  targetCalls: number | null;
  targetPasses: number | null;
  targetScore: number | null;
  criterionKey: string | null;
  criterionQuestion: string | null;
  note: string | null;
  cancelledAt: string | null;
  createdAt: string;
  overdue: boolean;
  agents: number;
  completed: number;
}

export interface AssignmentDetail extends Assignment {
  progress: Array<{
    agentId: string;
    agent: AgentRef;
    callsDone: number;
    passesDone: number;
    bestScore: number | null;
    completedAt: string | null;
  }>;
}

export interface AssignmentInput {
  personaId: string;
  agentIds: string[];
  dueAt?: string | null;
  targetCalls?: number | null;
  targetPasses?: number | null;
  targetScore?: number | null;
  criterionKey?: string | null;
  note?: string | null;
}

export type AssignmentStatusFilter = 'open' | 'overdue' | 'completed' | 'cancelled' | 'all';

// ---------------------------------------------------------------------------
// Recording

export interface RecordingToken {
  /** API-relative path carrying `?token=`; prefix with the API base for an <audio> src. */
  url: string;
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// dash-shell additions below

// ---------------------------------------------------------------------------
// dash-personas additions below

// ---------------------------------------------------------------------------
// dash-calls additions below

/**
 * `GET /calls/:id/status` — a few columns, on its own poll budget (S23). The
 * call view polls this and re-reads the whole call only when it moved.
 */
/** `GET /review-queue` rows: a CallRow plus why the call is in the queue (§8). */
export interface ReviewRow extends CallRow {
  /** Optional for deploy skew; may carry a reason this build does not know. */
  reviewReasons?: Array<ReviewReason | (string & {})>;
}

export interface ReviewList extends Omit<CallList, 'items'> {
  items: ReviewRow[];
}

export interface CallStatusView {
  id: string;
  status: string;
  scoreStatus: ScoreStatus;
  durationSecs: number | null;
  scored: boolean;
  endedAt: string | null;
  updatedAt: string;
}
