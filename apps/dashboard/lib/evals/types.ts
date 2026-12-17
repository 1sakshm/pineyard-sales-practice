/**
 * Evals: the shapes the backend's `/evals` routes return.
 *
 * snake_case on purpose. These are the platform contract's own payloads,
 * passed through by the backend unchanged, so a field here is spelled exactly
 * as it arrives and nothing is renamed at the boundary.
 */

export type CriterionType = 'yes_no' | 'scale_0_10';

/** A scored answer. `na` is excluded from both sides of the score. */
export type Answer = 'yes' | 'no' | 'na' | number;

export interface Criterion {
  /** `^[a-z][a-z0-9_]{0,63}$`, unique within the scorecard. */
  key: string;
  question: string;
  type: CriterionType;
  /** 1-100. */
  weight: number;
  /** yes_no only: a "no" sets the whole call's score to 0. */
  fatal: boolean;
}

export interface Section {
  name: string;
  criteria: Criterion[];
}

export interface Scorecard {
  id: string;
  name: string;
  description: string | null;
  /** 0-100. */
  pass_score: number;
  sections: Section[];
  agent_ids: string[];
  criteria_count: number;
  /** Only on the list. */
  evaluation_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ScorecardInput {
  name: string;
  description?: string | null;
  pass_score?: number;
  sections: Section[];
  agent_ids?: string[];
}

export interface Evidence {
  role: 'agent' | 'user';
  quote: string;
  timestamp: string | null;
}

export interface CriterionResult {
  key: string;
  section: string;
  question: string;
  type: CriterionType;
  weight: number;
  fatal: boolean;
  /** Current answer; a reviewer's change wins. */
  answer: Answer;
  /** What the automatic scoring said. */
  ai_answer: Answer;
  overridden: boolean;
  reason: string;
  evidence: Evidence[];
  reviewer_note?: string;
}

export type EvaluationStatus = 'pending' | 'completed' | 'failed';

export interface EvaluationRow {
  session_id: string;
  call_id: string | null;
  agent_id: string | null;
  agent_name: string | null;
  scorecard_id: string | null;
  scorecard_name: string | null;
  status: EvaluationStatus | null;
  score: number | null;
  passed: boolean | null;
  fatal_failed: boolean;
  /** The questions that failed, as written on the scorecard. */
  failed_criteria: string[];
  reviewed: boolean;
  started_at: string | null;
  duration_seconds: number | null;
  created_at: string;
}

export interface TranscriptLine {
  role: string;
  content: string;
  timestamp: string | null;
  /** `mm:ss` into the call, when the server sends it. Evidence timestamps use the same form. */
  offset?: string | null;
}

export interface EvaluationDetail extends EvaluationRow {
  summary: string | null;
  results: CriterionResult[];
  transcript: TranscriptLine[];
  /**
   * Whether the call has a recording. The URL is never sent to the browser:
   * it plays through `.../calls/:call_id/recording-token`, the calls page's
   * own route, so it needs `call_id` as well.
   */
  has_recording: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export interface EvaluationList {
  items: EvaluationRow[];
  total: number;
  /**
   * True when the unfiltered list (merged across agents) cannot page any
   * deeper. Optional: an older backend does not send it, and absent reads as
   * false.
   */
  truncated?: boolean;
}

export interface EvaluationQuery {
  agent_id?: string;
  scorecard_id?: string;
  passed?: boolean;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface Override {
  key: string;
  answer: Answer;
  note?: string;
}

export interface Summary {
  from: string | null;
  to: string | null;
  total_evaluated: number;
  avg_score: number | null;
  /** 0-1. */
  pass_rate: number | null;
  fatal_count: number;
  reviewed_count: number;
  /** 0-1, or null when nothing has been reviewed. */
  ai_human_agreement: number | null;
  by_day: { date: string; evaluated: number; avg_score: number | null; pass_rate: number | null }[];
  /** Worst first. */
  by_criterion: {
    key: string;
    question: string;
    section: string;
    fail_rate: number | null;
    evaluated: number;
  }[];
  by_agent: {
    agent_id: string | null;
    agent_name: string | null;
    evaluated: number;
    avg_score: number | null;
    pass_rate: number | null;
  }[];
  worst_calls: EvaluationRow[];
}

/* ------------------------------------------------------------ Test callers */

export interface Scenario {
  id: string;
  name: string;
  persona: string;
  goal: string;
  success_criteria: string[];
}

export type ScenarioDraft = Omit<Scenario, 'id'> & { id?: string };

export type ScenarioStatus = 'passed' | 'failed' | 'not_run';

export interface ScenarioResult {
  scenario_id: string;
  scenario_name: string | null;
  status: ScenarioStatus;
  checks: { criterion: string | null; passed: boolean; reason: string | null }[];
  transcript: { role: string; content: string; timestamp: string | null }[];
  duration_seconds: number | null;
  note?: string;
}

export interface RunSummary {
  id: string;
  status: 'running' | 'completed' | null;
  passed: number | null;
  failed: number | null;
  created_at: string | null;
}

export interface Suite {
  id: string;
  agent_id: string;
  agent_name: string | null;
  name: string;
  scenarios: Scenario[];
  scenario_count: number;
  last_run: RunSummary | null;
  created_at: string;
  updated_at: string;
}

export interface Run {
  id: string;
  suite_id: string;
  status: 'running' | 'completed';
  progress: { done: number; total: number };
  passed: number;
  failed: number;
  not_run: number;
  /** Only the finished ones while running. Absent on the history list. */
  results?: ScenarioResult[];
  created_at: string;
  completed_at: string | null;
}

/* ----------------------------------------------------------------- Reports */

export type ReportFrequency = 'daily' | 'weekly';

export interface Report {
  id: string;
  name: string;
  frequency: ReportFrequency;
  /** 0 = Sunday .. 6, weekly only. */
  day_of_week: number | null;
  /** 0-23, in `timezone`. */
  hour: number;
  timezone: string;
  recipients: string[];
  agent_id: string | null;
  scorecard_id: string | null;
  enabled: boolean;
  last_sent_at: string | null;
  next_run_at: string;
  created_at: string;
  updated_at: string;
}

export interface ReportInput {
  name: string;
  frequency: ReportFrequency;
  day_of_week?: number | null;
  hour: number;
  timezone?: string;
  recipients: string[];
  /** Required: a report is about one agent's calls. */
  agent_id: string;
  scorecard_id?: string | null;
  enabled?: boolean;
}

export interface SendResult {
  sent: boolean;
  reason?: 'not_configured' | string;
  recipients: string[];
}

export interface ReportPreview {
  subject: string;
  html: string;
}
