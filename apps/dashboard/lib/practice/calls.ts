import type {
  Answer,
  AnsweredCriterion,
  CallDetail,
  CallResult,
  CallRow,
  CallSort,
  CallsQuery,
  CallStatusView,
  ScoreStatus,
  TranscriptTurn,
  VersionFilter,
} from './types';

/**
 * The pure half of the practice calls surface (dash-calls): the calls list's
 * URL filters, how the call view polls, where a quote sits in a transcript,
 * and the words for a call's result. No React here, so each rule is tested on
 * its own.
 */

// ---------------------------------------------------------------------------
// The calls list's own filters, held in the URL beside the shared report
// filters (`days`, `persona`, `difficulty`, `agent`, `lead`).

export const SCORE_STATUSES: ScoreStatus[] = ['SCORED', 'PENDING', 'TOO_SHORT', 'FAILED'];

export const CALL_RESULT_LABEL: Record<CallResult, string> = {
  passed: 'Passed',
  not_passed: 'Not passed',
  must_pass_missed: 'Must-pass missed',
};

export const CALL_SORT_LABEL: Record<CallSort, string> = {
  '-startedAt': 'Newest first',
  startedAt: 'Oldest first',
  '-score': 'Highest score',
  score: 'Lowest score',
  '-duration': 'Longest',
  duration: 'Shortest',
};

/** Minimum-duration choices, in seconds. */
export const MIN_DURATION_OPTIONS = [60, 120, 300, 600] as const;

/**
 * Every URL parameter the calls list reads besides the shared report filters.
 * The call view carries these back (Back) and forward (Previous / Next).
 */
export const CALL_LIST_PARAMS = [
  'score',
  'result',
  'minScore',
  'maxScore',
  'minDur',
  'sort',
  'review',
  'flagged',
  'hideShort',
  'missed',
  'assignment',
  'versions',
  'page',
] as const;

/** The report filters every practice page shares, as `withFilters` keeps them. */
export const SHARED_FILTER_PARAMS = ['days', 'range', 'from', 'to', 'persona', 'difficulty', 'agent', 'lead'] as const;

function intIn(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

function oneOf<T extends string>(raw: string | null, allowed: readonly T[]): T | undefined {
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

/** `<personaId>:<key>`, both non-empty; anything else is dropped rather than sent. */
export function parseMissed(raw: string | null): { personaId: string; key: string } | null {
  if (!raw) return null;
  const at = raw.indexOf(':');
  if (at <= 0 || at === raw.length - 1) return null;
  return { personaId: raw.slice(0, at), key: raw.slice(at + 1) };
}

export function missedParam(personaId: string, key: string): string {
  return `${personaId}:${key}`;
}

/** The calls-specific part of the API query, read from the URL. Junk is ignored, never sent. */
export function readCallsQuery(params: URLSearchParams): Partial<CallsQuery> {
  const minScore = intIn(params.get('minScore'), 0, 100);
  const maxScore = intIn(params.get('maxScore'), 0, 100);
  const missed = parseMissed(params.get('missed'));
  const review = params.get('review');
  const assignment = params.get('assignment');
  const versions = oneOf<VersionFilter>(params.get('versions'), ['all', 'latest']);
  const sort = oneOf<CallSort>(params.get('sort'), Object.keys(CALL_SORT_LABEL) as CallSort[]);
  return {
    ...(oneOf(params.get('score'), SCORE_STATUSES) ? { scoreStatus: params.get('score') as ScoreStatus } : {}),
    ...(oneOf<CallResult>(params.get('result'), ['passed', 'not_passed', 'must_pass_missed'])
      ? { result: params.get('result') as CallResult }
      : {}),
    // A range the wrong way round is sent as the reader meant it.
    ...(minScore !== undefined && maxScore !== undefined && minScore > maxScore
      ? { minScore: maxScore, maxScore: minScore }
      : {
          ...(minScore !== undefined ? { minScore } : {}),
          ...(maxScore !== undefined ? { maxScore } : {}),
        }),
    ...(intIn(params.get('minDur'), 1, 86_400) !== undefined ? { minDurationSecs: Number(params.get('minDur')) } : {}),
    ...(sort && sort !== '-startedAt' ? { sort } : {}),
    ...(review === 'needs' ? { needsReview: true } : review === 'reviewed' ? { reviewed: true } : {}),
    ...(params.get('flagged') === '1' ? { flagged: true } : {}),
    ...(params.get('hideShort') === '1' ? { hideTooShort: true } : {}),
    ...(missed ? { missed: missedParam(missed.personaId, missed.key) } : {}),
    ...(assignment ? { assignmentId: assignment } : {}),
    ...(versions && versions !== 'all' ? { versions } : {}),
  };
}

/** Stable text for a load key. */
export function callsQueryKey(query: object): string {
  return Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}=${String(value)}`)
    .join('&');
}

/**
 * The part of a query string worth carrying between the list and a call: the
 * shared report filters plus the list's own. Everything else (a stray
 * parameter, a tracking tag) is left behind.
 */
export function carriedSearch(params: URLSearchParams, { keepPage = true } = {}): string {
  const out = new URLSearchParams();
  for (const name of [...SHARED_FILTER_PARAMS, ...CALL_LIST_PARAMS]) {
    if (!keepPage && name === 'page') continue;
    const value = params.get(name);
    if (value) out.set(name, value);
  }
  const text = out.toString();
  return text ? `?${text}` : '';
}

// ---------------------------------------------------------------------------
// The call view's polling (S23).
//
// A call is PENDING from the moment it starts until it is scored: through the
// whole live call (up to the cap), then up to the 30-minute score window. A
// fixed 3 s beat for all of that, in every open tab, used up the workspace's
// read budget for every lead (S23). So: quick at first (a call that just
// ended usually scores within a minute), backing off, slow while the call is
// still live (nothing changes then), paused while the tab is hidden, and given
// up after the score window with a sentence and a Refresh button.

export const POLL_STEPS_MS = [3_000, 3_000, 5_000, 10_000, 10_000, 20_000, 30_000] as const;
export const LIVE_POLL_MS = 30_000;
/** The longest a call view keeps asking: a capped call plus the score window. */
export const POLL_GIVE_UP_MS = 45 * 60_000;

/** The wait before the next read, or null to stop polling. */
export function nextPollDelay(attempt: number, opts: { live: boolean; elapsedMs: number }): number | null {
  if (opts.elapsedMs >= POLL_GIVE_UP_MS) return null;
  if (opts.live) return LIVE_POLL_MS;
  return POLL_STEPS_MS[Math.min(attempt, POLL_STEPS_MS.length - 1)];
}

/** Whether a call can still change on its own (and so is worth polling). */
export function callSettling(call: Pick<CallRow, 'scoreStatus'> | null | undefined): boolean {
  return call?.scoreStatus === 'PENDING';
}

/**
 * Whether the cheap status read says the call moved since the detail on
 * screen was read — and so the whole call is worth reading again. A status
 * that is missing or malformed counts as moved: the full read is the safe side.
 */
export function statusMoved(
  call: Pick<CallDetail, 'status' | 'scoreStatus' | 'durationSecs' | 'score'> | null | undefined,
  status: Pick<CallStatusView, 'status' | 'scoreStatus' | 'durationSecs' | 'scored'> | null | undefined,
): boolean {
  if (!call || !status || typeof status.status !== 'string' || typeof status.scoreStatus !== 'string') return true;
  return (
    status.status !== call.status ||
    status.scoreStatus !== call.scoreStatus ||
    (status.durationSecs ?? null) !== (call.durationSecs ?? null) ||
    Boolean(status.scored) !== (call.score !== null && call.score !== undefined)
  );
}

// ---------------------------------------------------------------------------
// The transcript.

/** Only object entries are turns: the platform's transcript is untyped JSON. */
export function transcriptTurns(raw: unknown): TranscriptTurn[] | null {
  if (!Array.isArray(raw)) return null;
  return (raw as unknown[]).filter((turn): turn is TranscriptTurn => turn !== null && typeof turn === 'object');
}

export function isAgentTurn(turn: TranscriptTurn): boolean {
  return turn.role === 'user';
}

export function isPersonaTurn(turn: TranscriptTurn): boolean {
  return turn.role === 'assistant' || turn.role === 'bot';
}

/** A timestamp as milliseconds, or null. Numbers under 10^6 are seconds into the call. */
function instantMs(value: unknown): { ms: number; relative: boolean } | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value >= 0 && value < 1e6) return { ms: value * 1000, relative: true };
    // Epoch seconds or milliseconds.
    return { ms: value < 1e12 ? value * 1000 : value, relative: false };
  }
  if (typeof value === 'string' && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return instantMs(asNumber);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return { ms: parsed, relative: false };
  }
  return null;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Each turn's time into the call as `m:ss`, measured from the first turn that
 * carries a readable timestamp (or from the call's start when the platform
 * sent absolute instants). A turn with nothing readable gets null, and the
 * view leaves its time off rather than inventing one.
 */
export function turnClocks(turns: TranscriptTurn[], startedAt?: string | null): Array<string | null> {
  const read = turns.map((turn) => instantMs(turn.timestamp));
  const firstAbsolute = read.find((r) => r && !r.relative);
  const start = startedAt ? Date.parse(startedAt) : NaN;
  // Absolute instants: from the call's start when it comes before the first
  // turn, else from the first turn (a clock skew must not show negative times).
  const origin = firstAbsolute
    ? Number.isFinite(start) && start <= firstAbsolute.ms
      ? start
      : firstAbsolute.ms
    : 0;
  return read.map((r) => (r ? clock(r.relative ? r.ms : r.ms - origin) : null));
}

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    // Letters in any script (Hinglish transcripts mix Latin and Devanagari),
    // digits and apostrophes survive; punctuation becomes a space.
    .replace(/[^a-z0-9À-￿' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The transcript turn an evidence quote came from: the agent turn containing
 * it, else the turn sharing most of its words (the model paraphrases
 * punctuation and casing), else null. Persona turns are a fallback only, for a
 * quote the model took from the wrong speaker.
 */
export function findQuoteTurn(turns: TranscriptTurn[], quote: string | null | undefined): number | null {
  const needle = normalise(quote ?? '');
  if (needle.length < 3) return null;
  const texts = turns.map((turn) => (typeof turn.content === 'string' ? normalise(turn.content) : ''));
  const order = [...turns.keys()].sort((a, b) => Number(isAgentTurn(turns[b])) - Number(isAgentTurn(turns[a])));
  for (const index of order) if (texts[index].includes(needle)) return index;
  const words = new Set(needle.split(' ').filter((w) => w.length > 2));
  if (words.size === 0) return null;
  let best: { index: number; share: number } | null = null;
  for (const index of order) {
    const have = new Set(texts[index].split(' '));
    let hits = 0;
    for (const word of words) if (have.has(word)) hits += 1;
    const share = hits / words.size;
    if (share > (best?.share ?? 0)) best = { index, share };
  }
  return best && best.share >= 0.6 ? best.index : null;
}

// ---------------------------------------------------------------------------
// Results and answers.

/** Why a call did not pass, or how it passed, in words for a table cell. */
export function resultWords(row: Pick<CallRow, 'scoreStatus' | 'passed' | 'fatalFailed'>): string | null {
  if (row.scoreStatus !== 'SCORED') return null;
  if (row.passed === true) return 'Passed';
  if (row.fatalFailed) return 'Must-pass missed';
  if (row.passed === false) return 'Not passed';
  return null;
}

export const TOO_SHORT_REASON_LABEL: Record<string, string> = {
  UNDER_MIN_DURATION: 'Under a minute',
  AGENT_SILENT: 'The rep said nothing',
  NOT_CONNECTED: 'Never connected',
};

export const REVIEW_REASON_LABEL: Record<string, string> = {
  OUTLIER_JUMP: 'Big jump from their usual score',
  SHORT_PERFECT: 'Perfect score on a short call',
  LOW_COVERAGE: 'Most points did not apply',
  REP_FLAG: 'The rep reported a problem',
  OVERRIDE_PENDING: 'A change is waiting for review',
};

export const REP_FLAG_LABEL: Record<string, string> = {
  AUDIO: 'Audio problems',
  BROKE_CHARACTER: 'Customer broke character',
  CUT_OFF: 'Call cut off early',
  OTHER: 'Something else',
};

/** The answers a lead may set on a criterion: N/A only where the point is conditional. */
export function answerChoices(criterion: Pick<AnsweredCriterion, 'type' | 'appliesWhen'>): Answer[] {
  const base: Answer[] =
    criterion.type === 'scale_0_10' ? Array.from({ length: 11 }, (_, i) => i) : ['yes', 'no'];
  return criterion.appliesWhen ? [...base, 'na'] : base;
}

/** Whether a scored answer counts as missed: `no`, or a 0–10 answer under 7. */
export function answerMissed(answer: Answer): boolean {
  return answer === 'no' || (typeof answer === 'number' && answer < 7);
}

export function sameAnswer(a: Answer | undefined, b: Answer | undefined): boolean {
  return a !== undefined && b !== undefined && String(a) === String(b);
}

/** Overrides are offered on scored calls whose content is still kept. */
export function canOverride(call: Pick<CallDetail, 'scoreStatus'>): boolean {
  return call.scoreStatus === 'SCORED';
}

// ---------------------------------------------------------------------------
// The agent report's comparisons.

/** "+4 pts vs team (71)", "−2 pp vs team (60%)", "Same as the team average", or null when either side is unknown. */
export function vsTeamNote(
  mine: number | null | undefined,
  team: number | null | undefined,
  unit: 'pts' | 'pp' = 'pts',
): string | null {
  if (mine === null || mine === undefined || team === null || team === undefined) return null;
  const diff = Math.round((mine - team) * 10) / 10;
  if (diff === 0) return 'Same as the team average';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff)} ${unit} vs team (${Math.round(team)}${unit === 'pp' ? '%' : ''})`;
}

/** An improvement in score points, signed ("+6 pts", "−2.5 pts", "0 pts"), or null when not measured. */
export function improvementText(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)} pts`;
}

/** A rep as people read them: name first, email when there is no name. */
export function agentName(agent: { name?: string | null; email: string } | null | undefined, fallback = 'Unknown rep'): string {
  if (!agent) return fallback;
  return agent.name?.trim() || agent.email;
}
