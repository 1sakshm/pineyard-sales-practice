/**
 * Delivery metrics for one practice call (v2 §3.4, "bigger bets: delivery
 * metrics"). Pure and model-free: read off the transcript the platform
 * returned, never part of the score in v1 — a coaching signal beside it.
 *
 * - The sales agent is the `user` side; everything else said is the customer.
 * - Talk time comes from turn timestamps when EVERY spoken turn carries one
 *   (a turn lasts until the next turn starts). Without them there is no honest
 *   number of seconds, so the seconds fields are null and the talk ratio falls
 *   back to the agent's share of the words spoken.
 * - Questions: the agent's turns' question marks (a run like "??" is one).
 * - Fillers: English and Hinglish fillers in the agent's turns ("um", "uh",
 *   "like", "basically", "actually", "matlab", "na", "haan", "toh", …), per
 *   minute of the agent's own talk when known, else per minute of the call
 *   scaled by the agent's word share.
 */

export interface DeliveryMetrics {
  /** The agent's share of the talking, 0-100, one decimal. */
  talkRatio: number | null;
  repTalkSecs: number | null;
  customerTalkSecs: number | null;
  /** The longest unbroken stretch of the agent talking. */
  longestMonologueSecs: number | null;
  questionCount: number;
  fillerCount: number;
  fillerPerMin: number | null;
  repWords: number;
}

/** Words that are fillers wherever they appear. */
const FILLERS = new Set(['like', 'basically', 'actually', 'matlab', 'na', 'haan', 'toh', 'umm', 'um', 'uh', 'uhh', 'er', 'erm', 'hmm']);
const REPEATED_FILLER = /^(u+m+|u+h+|h+m+|e+r+m*)$/;
/** A last turn has no next turn to end it: estimate it from its words at 150 a minute. */
const WORDS_PER_SEC = 2.5;
/** A gap longer than this between turns is silence, not talk. */
const MAX_TURN_SECS = 120;

interface Turn {
  rep: boolean;
  words: string[];
  content: string;
  at: number | null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}'\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Seconds on one timeline, or null. Accepts epoch ms, epoch/offset seconds, numeric text and ISO text. */
export function readTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e11 ? raw / 1000 : raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const text = raw.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) return readTimestamp(Number(text));
    const ms = Date.parse(text);
    return Number.isNaN(ms) ? null : ms / 1000;
  }
  return null;
}

function readTurns(transcript: unknown): Turn[] {
  if (!Array.isArray(transcript)) return [];
  const turns: Turn[] = [];
  for (const t of transcript) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
    const r = t as Record<string, unknown>;
    const content = typeof r.content === 'string' ? r.content : typeof r.text === 'string' ? r.text : null;
    if (content === null || content.trim() === '') continue;
    const role = typeof r.role === 'string' ? r.role : typeof r.speaker === 'string' ? r.speaker : '';
    if (role === 'system' || role === 'tool') continue;
    turns.push({ rep: role === 'user', words: wordsOf(content), content, at: readTimestamp(r.timestamp ?? r.at) });
  }
  return turns;
}

function isFiller(word: string): boolean {
  return FILLERS.has(word) || REPEATED_FILLER.test(word);
}

/** Null when there was no conversation to measure. */
export function deliveryMetrics(transcript: unknown, durationSecs?: number | null): DeliveryMetrics | null {
  const turns = readTurns(transcript);
  if (turns.length === 0) return null;
  const repTurns = turns.filter((t) => t.rep);
  const repWords = repTurns.reduce((n, t) => n + t.words.length, 0);
  const allWords = turns.reduce((n, t) => n + t.words.length, 0);
  const questionCount = repTurns.reduce((n, t) => n + (t.content.match(/[?？]+/g)?.length ?? 0), 0);
  const fillerCount = repTurns.reduce((n, t) => n + t.words.filter(isFiller).length, 0);

  // Seconds only when every turn is on one timeline, in order.
  const timed = turns.every((t) => t.at !== null) && turns.every((t, i) => i === 0 || t.at! >= turns[i - 1]!.at!);
  let repTalkSecs: number | null = null;
  let customerTalkSecs: number | null = null;
  let longestMonologueSecs: number | null = null;
  if (timed && turns.length >= 2) {
    const lengths = turns.map((t, i) => {
      const next = turns[i + 1];
      const secs = next ? next.at! - t.at! : t.words.length / WORDS_PER_SEC;
      return Math.min(MAX_TURN_SECS, Math.max(0, secs));
    });
    repTalkSecs = 0;
    customerTalkSecs = 0;
    let run = 0;
    let longest = 0;
    turns.forEach((t, i) => {
      if (t.rep) {
        repTalkSecs! += lengths[i]!;
        run += lengths[i]!;
        longest = Math.max(longest, run);
      } else {
        customerTalkSecs! += lengths[i]!;
        run = 0;
      }
    });
    repTalkSecs = Math.round(repTalkSecs);
    customerTalkSecs = Math.round(customerTalkSecs);
    longestMonologueSecs = Math.round(longest);
  }

  let talkRatio: number | null = null;
  if (repTalkSecs !== null && customerTalkSecs !== null && repTalkSecs + customerTalkSecs > 0) {
    talkRatio = round1((100 * repTalkSecs) / (repTalkSecs + customerTalkSecs));
  } else if (allWords > 0) {
    talkRatio = round1((100 * repWords) / allWords);
  }

  const repMinutes =
    repTalkSecs !== null
      ? repTalkSecs / 60
      : durationSecs && durationSecs > 0 && allWords > 0
        ? (durationSecs * (repWords / allWords)) / 60
        : null;
  const fillerPerMin = repMinutes !== null && repMinutes > 0 ? round1(fillerCount / repMinutes) : null;

  return { talkRatio, repTalkSecs, customerTalkSecs, longestMonologueSecs, questionCount, fillerCount, fillerPerMin, repWords };
}

/** `PracticeSession.delivery` read defensively; null when absent or malformed. */
export function readDelivery(raw: unknown): DeliveryMetrics | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    talkRatio: num(r.talkRatio),
    repTalkSecs: num(r.repTalkSecs),
    customerTalkSecs: num(r.customerTalkSecs),
    longestMonologueSecs: num(r.longestMonologueSecs),
    questionCount: num(r.questionCount) ?? 0,
    fillerCount: num(r.fillerCount) ?? 0,
    fillerPerMin: num(r.fillerPerMin),
    repWords: num(r.repWords) ?? 0,
  };
}
