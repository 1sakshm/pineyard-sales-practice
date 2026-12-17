import type { Answer, Criterion, CriterionResult, CriterionType, Section } from './types';

/**
 * Evals rules as pure functions: how a score reads, how an answer is named,
 * how a scorecard's weights add up, and how evidence finds its line.
 *
 * In `lib/` for the reason the dialing window's rules are: a rule reachable
 * only through a render acquires a second, different copy the first time
 * another screen needs it.
 */

/* ------------------------------------------------------------------ Scores */

export type ScoreTone = 'positive' | 'caution' | 'negative' | 'muted';

/**
 * The tone a score is drawn in.
 *
 * Against the scorecard's own pass mark when one is known, because 68 is a
 * pass on a card that asks for 60 and a fail on one that asks for 70. A fatal
 * failure is negative whatever the number says. Pending is muted: not a
 * result yet.
 */
export function scoreTone({
  score,
  passed,
  fatal,
}: {
  score: number | null;
  passed: boolean | null;
  fatal?: boolean;
}): ScoreTone {
  if (score === null) return 'muted';
  if (fatal) return 'negative';
  if (passed === true) return 'positive';
  if (passed === false) return score >= 50 ? 'caution' : 'negative';
  return 'muted';
}

/** `82%` from 0-1, or null. A real but tiny share stays visible as `<1%`. */
export function percent(rate: number | null | undefined): string | null {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return null;
  const value = rate * 100;
  if (value > 0 && value < 1) return '<1%';
  if (value < 100 && value > 99) return '>99%';
  return `${Math.round(value)}%`;
}

/** A 0-100 score as a whole number, or null. */
export function scoreText(score: number | null | undefined): string | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  return String(Math.round(score));
}

/* ----------------------------------------------------------------- Answers */

/** How an answer reads on screen. */
export function answerLabel(answer: Answer, type: CriterionType): string {
  if (answer === 'na') return 'N/A';
  if (answer === 'yes') return 'Yes';
  if (answer === 'no') return 'No';
  if (typeof answer === 'number') return type === 'scale_0_10' ? `${answer}/10` : String(answer);
  return String(answer);
}

/** Whether an answer counts against the call. */
export function answerTone(answer: Answer, type: CriterionType): ScoreTone {
  if (answer === 'na') return 'muted';
  if (type === 'yes_no') return answer === 'yes' ? 'positive' : 'negative';
  if (typeof answer === 'number') return answer >= 7 ? 'positive' : answer >= 4 ? 'caution' : 'negative';
  return 'muted';
}

/** Whether a criterion counts as failed, for "failed questions" lists. */
export function criterionFailed(result: Pick<CriterionResult, 'answer' | 'type'>): boolean {
  if (result.answer === 'na') return false;
  if (result.type === 'yes_no') return result.answer === 'no';
  return typeof result.answer === 'number' && result.answer < 5;
}

export const TYPE_LABEL: Record<CriterionType, string> = {
  yes_no: 'Yes / No',
  scale_0_10: 'Scale 0–10',
};

/* ------------------------------------------------------------- Scorecards */

/**
 * The scoring rule, mirrored for the builder's preview only.
 *
 * The backend is the authority on every real score; this exists so a section
 * header can say what share of the card it carries while somebody edits it.
 */
export function weightTotal(sections: Section[]): number {
  return sections.reduce(
    (sum, section) =>
      sum + section.criteria.reduce((inner, c) => inner + (Number.isFinite(c.weight) ? c.weight : 0), 0),
    0,
  );
}

/** A weight as its share of the whole card, `0` for an empty card. */
export function weightShare(weight: number, total: number): number {
  if (!total || !Number.isFinite(weight)) return 0;
  return weight / total;
}

/** Earned and possible points of one section on a scored call. */
export function sectionPoints(results: CriterionResult[]): { earned: number; possible: number } {
  let earned = 0;
  let possible = 0;
  for (const result of results) {
    if (result.answer === 'na') continue;
    possible += result.weight;
    if (result.type === 'yes_no') earned += result.answer === 'yes' ? result.weight : 0;
    else if (typeof result.answer === 'number') earned += (result.weight * result.answer) / 10;
  }
  return { earned, possible };
}

const KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * A criterion key from its question, unique against `taken`.
 *
 * The key is what an override names and what a report groups by, so once a
 * scorecard is saved an existing criterion keeps the key it was given even if
 * its question is reworded. Only a new criterion gets one derived.
 */
export function deriveKey(question: string, taken: Set<string>): string {
  let base = question
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  if (!base) base = 'question';
  else if (!/^[a-z]/.test(base)) base = `q_${base}`;
  if (!KEY_PATTERN.test(base)) base = 'question';

  let key = base;
  let n = 2;
  while (taken.has(key)) {
    key = `${base}_${n}`;
    n += 1;
  }
  return key;
}

export interface ScorecardProblem {
  /** `name`, `sections`, `s0.name`, `s0.c1.question`, `s0.c1.weight`. */
  path: string;
  message: string;
}

/** Every reason the builder refuses to save, each named for its control. */
/** The longest scorecard name the API accepts. */
export const SCORECARD_NAME_MAX = 86;

export function scorecardProblems(draft: {
  name: string;
  pass_score: number;
  sections: Section[];
  /** The attached agents. Omitted, the check is skipped (templates carry none). */
  agent_ids?: string[];
}): ScorecardProblem[] {
  const problems: ScorecardProblem[] = [];

  if (!draft.name.trim()) problems.push({ path: 'name', message: 'Give the scorecard a name.' });
  else if (draft.name.trim().length > SCORECARD_NAME_MAX) {
    problems.push({ path: 'name', message: `Keep the name to ${SCORECARD_NAME_MAX} characters.` });
  }
  if (!Number.isInteger(draft.pass_score) || draft.pass_score < 0 || draft.pass_score > 100) {
    problems.push({ path: 'pass_score', message: 'Pass mark is a whole number from 0 to 100.' });
  }
  if (draft.sections.length === 0) {
    problems.push({ path: 'sections', message: 'Add at least one section with a question in it.' });
  }
  // A scorecard scores the calls of the agents it is attached to, so one with
  // none would score nothing; the API refuses it.
  if (draft.agent_ids && draft.agent_ids.length === 0) {
    problems.push({ path: 'agents', message: 'Choose at least one agent whose calls this scorecard scores.' });
  }

  draft.sections.forEach((section, s) => {
    if (!section.name.trim()) problems.push({ path: `s${s}.name`, message: 'Name this section.' });
    if (section.criteria.length === 0) {
      problems.push({ path: `s${s}.criteria`, message: 'Add a question to this section, or remove it.' });
    }
    section.criteria.forEach((criterion, c) => {
      const question = criterion.question.trim();
      if (!question) problems.push({ path: `s${s}.c${c}.question`, message: 'Write the question.' });
      else if (question.length > 300) {
        problems.push({ path: `s${s}.c${c}.question`, message: 'Keep the question under 300 characters.' });
      }
      if (!Number.isInteger(criterion.weight) || criterion.weight < 1 || criterion.weight > 100) {
        problems.push({ path: `s${s}.c${c}.weight`, message: 'Weight is 1 to 100.' });
      }
    });
  });

  return problems;
}

/** Strips what the API does not take and fixes fatal on scale questions. */
export function cleanSections(sections: Section[]): Section[] {
  return sections.map((section) => ({
    name: section.name.trim(),
    criteria: section.criteria.map(
      (c): Criterion => ({
        key: c.key,
        question: c.question.trim(),
        type: c.type,
        weight: c.weight,
        fatal: c.type === 'yes_no' ? c.fatal : false,
      }),
    ),
  }));
}

/* --------------------------------------------------------------- Evidence */

function normalise(text: string): string {
  return text
    .toLowerCase()
    // Apostrophes vanish rather than split a word: "it's" and "its" are one
    // word to a reader, and a quote is written by whoever summarised the call.
    .replace(/['‘’]/g, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SIDE: Record<string, 'agent' | 'user'> = {
  agent: 'agent',
  bot: 'agent',
  assistant: 'agent',
  user: 'user',
  customer: 'user',
  caller: 'user',
};

/**
 * The transcript line a piece of evidence quotes, or null.
 *
 * Matched on the quote's words rather than its exact characters, because a
 * quote is a fragment and punctuation drifts between a transcript and the
 * reasoning written over it. Same speaker first, then any speaker; then the
 * line at the same point in the call. A quote nothing matches is not attached to a
 * guess: pointing the reader at the wrong line is worse than pointing at none.
 */
export function findEvidenceLine(
  transcript: { role: string; content: string; timestamp: string | null; offset?: string | null }[],
  evidence: { role: string; quote: string; timestamp: string | null },
): number | null {
  const quote = normalise(evidence.quote);
  const side = SIDE[evidence.role.toLowerCase()];

  if (quote) {
    const probes = [quote, quote.split(' ').slice(0, 8).join(' ')].filter(
      (probe, i, all) => probe.length >= 6 && all.indexOf(probe) === i,
    );
    for (const probe of probes) {
      const sameSide = transcript.findIndex(
        (line) => SIDE[line.role.toLowerCase()] === side && normalise(line.content).includes(probe),
      );
      if (sameSide !== -1) return sameSide;
      const anySide = transcript.findIndex((line) => normalise(line.content).includes(probe));
      if (anySide !== -1) return anySide;
    }
  }

  if (evidence.timestamp) {
    // An evidence stamp is `mm:ss` into the call; a line carries the same
    // form as `offset` when the server sends it, else an instant.
    const at = transcript.findIndex(
      (line) => line.offset === evidence.timestamp || line.timestamp === evidence.timestamp,
    );
    if (at !== -1) return at;
  }

  return null;
}

/* ------------------------------------------------------------------ Dates */

/** `YYYY-MM-DD` days from `from` to `to` inclusive, in UTC, for a dense series. */
export function utcDays(fromIso: string, toIso: string, limit = 120): string[] {
  const start = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) return [];

  const days: string[] = [];
  for (let at = start; at <= end && days.length < limit; at = new Date(at.getTime() + 86_400_000)) {
    days.push(at.toISOString().slice(0, 10));
  }
  return days;
}

/** `Mon 14 Oct` from a `YYYY-MM-DD`, read as that calendar day. */
export function shortDay(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  if (!Number.isFinite(at.getTime())) return day;
  return at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** A call's start as `14 Oct, 4:05 pm` in the reader's zone. */
export function callTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return null;
  return at.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/* ---------------------------------------------------------------- Reports */

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** `9:00 am` for an hour 0-23. */
export function hourLabel(hour: number): string {
  const suffix = hour < 12 ? 'am' : 'pm';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:00 ${suffix}`;
}

/** A zone's short name (`IST`), or the zone itself. */
export function zoneShort(timeZone: string): string {
  for (const locale of ['en-IN', 'en-US']) {
    try {
      const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' })
        .formatToParts(new Date())
        .find((p) => p.type === 'timeZoneName')?.value;
      if (part && !/^GMT[+-]/.test(part)) return part;
    } catch {
      return timeZone;
    }
  }
  return timeZone;
}

/** "Every Monday at 9:00 am IST" / "Every day at 6:00 pm IST". */
export function scheduleSentence(report: {
  frequency: 'daily' | 'weekly';
  day_of_week: number | null;
  hour: number;
  timezone: string;
}): string {
  const when =
    report.frequency === 'weekly'
      ? `Every ${WEEKDAYS[report.day_of_week ?? 1] ?? 'week'}`
      : 'Every day';
  return `${when} at ${hourLabel(report.hour)} ${zoneShort(report.timezone)}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}
