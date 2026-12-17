import type {
  Criterion,
  Difficulty,
  Persona,
  PersonaAudience,
  PersonaBrief,
  PersonaInput,
  PromptFields,
} from '@/lib/practice/types';

/**
 * The persona builder's draft and its rules, kept pure so they are testable
 * without a DOM. The limits mirror the backend's schema
 * (`createPersonaSchema`, v2 contract §2/§5.2); the backend stays the
 * authority and its own sentence is shown when it refuses.
 */

export const LIMITS = {
  name: 60,
  identity: 600,
  situation: 1000,
  objections: 1000,
  push: 400,
  agree: 600,
  question: 300,
  appliesWhen: 200,
  guidance: 300,
  modelAnswer: 500,
  roleCompany: 80,
  scenario: 140,
  goal: 140,
  minCriteria: 1,
  maxCriteria: 30,
  /** The shortest per-persona call cap, in minutes (the workspace floor is 120 s). */
  minCallCapMins: 2,
} as const;

export const PROMPT_FIELDS: Array<{
  key: keyof PromptFields;
  label: string;
  help: string;
  placeholder: string;
  rows: number;
}> = [
  {
    key: 'identity',
    label: 'Who they are',
    help: 'Name, role, company and what kind of person they are.',
    placeholder: 'Manoj Sharma, owner of a 40-person logistics firm in Pune. Practical, short on time.',
    rows: 2,
  },
  {
    key: 'situation',
    label: 'Their situation',
    help: 'What they do today, what is not working, and why they took this call.',
    placeholder: 'Tracks deliveries in spreadsheets; two big clients complained about late updates last month.',
    rows: 3,
  },
  {
    key: 'objections',
    label: 'Objections to raise',
    help: 'The concerns they bring up, in their own words.',
    placeholder: 'It sounds expensive. We tried software before and nobody used it. Not this quarter.',
    rows: 3,
  },
  {
    key: 'push',
    label: 'How hard to push',
    help: 'How firmly they hold their objections. The difficulty adds to this.',
    placeholder: 'Repeats the price objection if the answer is vague.',
    rows: 2,
  },
  {
    key: 'agree',
    label: 'When to agree',
    help: 'What the sales agent has to do before they agree to a next step.',
    placeholder: 'Agrees to a demo if the agent asks about his process and gives a clear price range.',
    rows: 2,
  },
];

/**
 * A scorecard row as the editor holds it. `uid` is the row's identity on
 * screen only — never sent — so removing or moving a row cannot shift another
 * row's label, error or focus onto it (B24). `key` is the server's identity
 * and is sent back unchanged, so rewording a point keeps its history.
 */
export interface DraftCriterion extends Criterion {
  uid?: string;
}

export interface BriefDraft {
  roleCompany: string;
  scenario: string;
  goal: string;
  opener: 'REP' | 'CUSTOMER';
}

export interface PersonaDraft {
  name: string;
  difficulty: Difficulty;
  voiceId: string;
  promptFields: PromptFields;
  criteria: DraftCriterion[];
  passScore: string;
  brief: BriefDraft;
  audience: PersonaAudience;
  /** Super admin only, with audience TEAM. A lead's TEAM persona is theirs. */
  teamLeadId: string | null;
  /** Per-persona cap in whole minutes; '' means the workspace's cap. */
  callCapMins: string;
}

let uidSeq = 0;
export function newUid(): string {
  uidSeq += 1;
  return `c${uidSeq}`;
}

/** Every row with a uid; rows that already have one keep it. */
export function withUids(criteria: DraftCriterion[]): DraftCriterion[] {
  return criteria.map((c) => (c.uid ? c : { ...c, uid: newUid() }));
}

export function blankCriterion(): DraftCriterion {
  return { uid: newUid(), question: '', type: 'yes_no', weight: 1, fatal: false };
}

export function blankPromptFields(): PromptFields {
  return { identity: '', situation: '', objections: '', push: '', agree: '' };
}

export function blankBrief(): BriefDraft {
  return { roleCompany: '', scenario: '', goal: '', opener: 'REP' };
}

export function briefDraftFrom(brief: PersonaBrief | null | undefined): BriefDraft {
  if (!brief) return blankBrief();
  return {
    roleCompany: brief.roleCompany ?? '',
    scenario: brief.scenario ?? '',
    goal: brief.goal ?? '',
    opener: brief.opener === 'CUSTOMER' ? 'CUSTOMER' : 'REP',
  };
}

export function draftFrom(persona: Persona | null, defaultPassScore: number): PersonaDraft {
  if (!persona) {
    return {
      name: '',
      difficulty: 'MEDIUM',
      voiceId: '',
      promptFields: blankPromptFields(),
      criteria: [blankCriterion()],
      passScore: String(defaultPassScore),
      brief: blankBrief(),
      audience: 'WORKSPACE',
      teamLeadId: null,
      callCapMins: '',
    };
  }
  return {
    name: persona.name,
    difficulty: persona.difficulty,
    voiceId: persona.voiceId ?? '',
    promptFields: { ...blankPromptFields(), ...persona.promptFields },
    criteria: withUids(persona.criteria.map((c) => ({ ...c }))),
    passScore: String(persona.passScore),
    brief: briefDraftFrom(persona.brief),
    audience: persona.audience ?? 'WORKSPACE',
    teamLeadId: persona.teamLeadId ?? null,
    callCapMins:
      persona.callCapSecs === null || persona.callCapSecs === undefined ? '' : String(Math.round(persona.callCapSecs / 60)),
  };
}

/** A draft built from a library entry, for "Edit before copying". */
export function draftFromLibrary(
  entry: { name: string; difficulty: Difficulty; promptFields: PromptFields; criteria: Criterion[]; passScore: number; brief?: PersonaBrief | null },
): PersonaDraft {
  return {
    ...draftFrom(null, entry.passScore),
    name: entry.name,
    difficulty: entry.difficulty,
    promptFields: { ...blankPromptFields(), ...entry.promptFields },
    criteria: withUids(entry.criteria.map((c) => ({ ...c }))),
    brief: briefDraftFrom(entry.brief),
  };
}

export type DraftErrors = Partial<Record<string, string>>;

export interface DraftRules {
  /** The workspace's call cap; a per-persona cap may not exceed it. */
  maxCallCapSecs?: number;
  /** A super admin must name the lead whose team a TEAM persona belongs to. */
  requireTeamLead?: boolean;
}

function wholeIn(value: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(value.trim())) return false;
  const n = Number(value);
  return n >= min && n <= max;
}

function briefTouched(brief: BriefDraft): boolean {
  return Boolean(brief.roleCompany.trim() || brief.scenario.trim() || brief.goal.trim());
}

/** Every problem with the draft, keyed by field (`criteria.2.question`, …). Empty means it can be sent. */
export function draftErrors(draft: PersonaDraft, rules: DraftRules = {}): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.name.trim()) errors.name = 'Give the persona a name.';
  if (!draft.voiceId) errors.voiceId = 'Pick a voice.';
  for (const field of PROMPT_FIELDS) {
    if (!draft.promptFields[field.key].trim()) errors[`promptFields.${field.key}`] = 'Fill this in.';
  }

  const brief = draft.brief ?? blankBrief();
  if (briefTouched(brief)) {
    if (!brief.roleCompany.trim()) errors['brief.roleCompany'] = 'Say who the customer is, or clear the brief.';
    if (!brief.scenario.trim()) errors['brief.scenario'] = 'Describe the scenario, or clear the brief.';
    if (!brief.goal.trim()) errors['brief.goal'] = 'Say what the agent is trying to get, or clear the brief.';
  }

  if (!wholeIn(draft.passScore, 0, 100)) errors.passScore = 'Enter a whole number from 0 to 100.';

  const capMins = (draft.callCapMins ?? '').trim();
  if (capMins !== '') {
    const maxMins = rules.maxCallCapSecs ? Math.floor(rules.maxCallCapSecs / 60) : 60;
    if (!wholeIn(capMins, LIMITS.minCallCapMins, maxMins)) {
      errors.callCapMins = `Enter whole minutes from ${LIMITS.minCallCapMins} to ${maxMins}, or leave it blank.`;
    }
  }

  if (draft.audience === 'TEAM' && rules.requireTeamLead && !draft.teamLeadId) {
    errors.teamLeadId = 'Pick the lead whose team sees it.';
  }

  if (draft.criteria.length < LIMITS.minCriteria) {
    errors.criteria = 'Add at least one scorecard point.';
  } else if (draft.criteria.length > LIMITS.maxCriteria) {
    errors.criteria = `A scorecard holds at most ${LIMITS.maxCriteria} points.`;
  }
  draft.criteria.forEach((c, i) => {
    if (!c.question.trim()) errors[`criteria.${i}.question`] = 'Write the question.';
    if (!Number.isInteger(c.weight) || c.weight < 1 || c.weight > 5) errors[`criteria.${i}.weight`] = 'Weight is 1 to 5.';
    if (c.fatal && c.type !== 'yes_no') {
      errors[`criteria.${i}.fatal`] = 'Must-pass is only for yes/no questions.';
    }
    // A string (even empty) means the row is marked conditional; it then needs its condition.
    if (typeof c.appliesWhen === 'string' && c.appliesWhen.trim() === '') {
      errors[`criteria.${i}.appliesWhen`] = 'Say when this point applies, or make it always apply.';
    }
  });
  return errors;
}

const orNull = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

export function briefToInput(brief: BriefDraft | undefined): PersonaBrief | null {
  if (!brief || !briefTouched(brief)) return null;
  return {
    roleCompany: brief.roleCompany.trim(),
    scenario: brief.scenario.trim(),
    goal: brief.goal.trim(),
    opener: brief.opener,
  };
}

export function criterionToInput(c: DraftCriterion): Criterion {
  return {
    ...(c.key ? { key: c.key } : {}),
    question: c.question.trim(),
    type: c.type,
    weight: c.weight,
    fatal: c.type === 'yes_no' ? c.fatal : false,
    appliesWhen: orNull(c.appliesWhen),
    guidance: orNull(c.guidance),
    modelAnswer: orNull(c.modelAnswer),
  };
}

export function draftToInput(draft: PersonaDraft): PersonaInput {
  const capMins = (draft.callCapMins ?? '').trim();
  const audience = draft.audience ?? 'WORKSPACE';
  return {
    name: draft.name.trim(),
    difficulty: draft.difficulty,
    voiceId: draft.voiceId,
    promptFields: {
      identity: draft.promptFields.identity.trim(),
      situation: draft.promptFields.situation.trim(),
      objections: draft.promptFields.objections.trim(),
      push: draft.promptFields.push.trim(),
      agree: draft.promptFields.agree.trim(),
    },
    criteria: draft.criteria.map(criterionToInput),
    passScore: Number(draft.passScore),
    brief: briefToInput(draft.brief),
    audience,
    ...(audience === 'TEAM' && draft.teamLeadId ? { teamLeadId: draft.teamLeadId } : {}),
    callCapSecs: capMins === '' || !/^\d+$/.test(capMins) ? null : Number(capMins) * 60,
  };
}

/** Whether the draft differs from what it was loaded from, compared as what would be sent. */
export function isDraftDirty(initial: PersonaDraft, draft: PersonaDraft): boolean {
  return JSON.stringify(draftToInput(initial)) !== JSON.stringify(draftToInput(draft));
}

/** The fields that decide a score (§2): a change to any starts a new scorecard version. */
function scoringShape(draft: PersonaDraft): unknown {
  return {
    passScore: Number(draft.passScore),
    criteria: draft.criteria.map((c) => {
      const input = criterionToInput(c);
      return {
        key: input.key ?? null,
        question: input.question,
        type: input.type,
        weight: input.weight,
        fatal: input.fatal,
        appliesWhen: input.appliesWhen,
        guidance: input.guidance,
      };
    }),
  };
}

/** True when saving would start a new scorecard version (a model-answer-only edit does not). */
export function scorecardChanged(initial: PersonaDraft, draft: PersonaDraft): boolean {
  return JSON.stringify(scoringShape(initial)) !== JSON.stringify(scoringShape(draft));
}

/** The fields of `next` that differ from the stored persona. */
export function personaPatch(persona: Persona, next: PersonaInput): Partial<PersonaInput> {
  const before = draftToInput(draftFrom(persona, persona.passScore));
  const patch: Partial<PersonaInput> = {};
  if (next.name !== before.name) patch.name = next.name;
  if (next.difficulty !== before.difficulty) patch.difficulty = next.difficulty;
  if (next.voiceId !== before.voiceId) patch.voiceId = next.voiceId;
  if (JSON.stringify(next.promptFields) !== JSON.stringify(before.promptFields)) patch.promptFields = next.promptFields;
  if (JSON.stringify(next.criteria) !== JSON.stringify(before.criteria)) patch.criteria = next.criteria;
  if (next.passScore !== before.passScore) patch.passScore = next.passScore;
  if (JSON.stringify(next.brief ?? null) !== JSON.stringify(before.brief ?? null)) patch.brief = next.brief ?? null;
  if ((next.audience ?? 'WORKSPACE') !== (before.audience ?? 'WORKSPACE') || next.teamLeadId !== before.teamLeadId) {
    patch.audience = next.audience;
    if (next.teamLeadId !== undefined) patch.teamLeadId = next.teamLeadId;
  }
  if ((next.callCapSecs ?? null) !== (before.callCapSecs ?? null)) patch.callCapSecs = next.callCapSecs ?? null;
  return patch;
}

// ---------------------------------------------------------------------------
// Scorecard rows

/** Moves one row up (-1) or down (+1); out of range is a no-op. */
export function moveCriterion<T>(rows: T[], index: number, by: -1 | 1): T[] {
  const target = index + by;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return rows;
  const next = rows.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * Adds criteria from a template or another persona. Their keys belong to
 * whatever they came from, so they are dropped (the server mints new ones);
 * a question already on the scorecard is skipped; the cap is respected.
 */
export function importCriteria(
  existing: DraftCriterion[],
  incoming: Criterion[],
): { criteria: DraftCriterion[]; added: number; skipped: number } {
  const seen = new Set(existing.map((c) => c.question.trim().toLowerCase()).filter(Boolean));
  // A lone untouched blank row is replaced rather than kept above the import.
  const base = existing.length === 1 && !existing[0].question.trim() && !existing[0].key ? [] : existing.slice();
  let added = 0;
  let skipped = 0;
  for (const c of incoming) {
    const question = c.question.trim();
    if (!question || seen.has(question.toLowerCase()) || base.length >= LIMITS.maxCriteria) {
      skipped += 1;
      continue;
    }
    seen.add(question.toLowerCase());
    base.push({
      uid: newUid(),
      question,
      type: c.type,
      weight: c.weight,
      fatal: c.type === 'yes_no' ? Boolean(c.fatal) : false,
      appliesWhen: c.appliesWhen ?? null,
      guidance: c.guidance ?? null,
    });
    added += 1;
  }
  return { criteria: base, added, skipped };
}

const CUSTOMER_SUBJECT = /^\s*(did|does|do|was|were|is|has|had|will|would|can|could)\s+(the\s+)?(customer|prospect|client|buyer|caller|persona|lead|they|he|she)\b/i;
/** A statement with the customer as its subject: "Customer agreed to a demo". */
const CUSTOMER_STATEMENT =
  /^\s*(the\s+)?(customer|prospect|client|buyer|caller)\s+(agreed|agrees|said|says|was|were|is|felt|feels|seemed|seems|liked|likes|wanted|wants|accepted|accepts|booked|books|bought|buys|signed|signs|asked|asks|raised|raises)\b/i;

/**
 * Style problems with a question that the AI would still answer — but answer
 * about the wrong thing. Advice, never a blocker.
 */
export function questionLint(question: string, type: Criterion['type']): string | null {
  const q = question.trim();
  if (!q) return null;
  if (CUSTOMER_SUBJECT.test(q) || CUSTOMER_STATEMENT.test(q)) {
    return 'This asks about the customer. Points are about what the rep did — try “Did the rep …?”';
  }
  if (type === 'yes_no' && /^\s*how\b/i.test(q)) {
    return 'A “How well…” question suits the 0–10 scale better than yes/no.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Score math (mirrors the backend's rules v2, practiceScoring.ts)

export type TryAnswer = 'yes' | 'no' | 'na' | number;

export interface ScoreMath {
  totalWeight: number;
  /** Each point's share of a perfect score, 0–100, in row order. */
  shares: number[];
  /** The least weight an agent must earn (all-or-nothing points) to reach the pass score. */
  weightToPass: number;
  /** Passing needs every point. */
  needsEveryPoint: boolean;
  mustPass: number;
}

export function scoreMath(criteria: Array<Pick<Criterion, 'weight' | 'fatal'>>, passScore: number): ScoreMath {
  const weights = criteria.map((c) => (Number.isFinite(c.weight) && c.weight > 0 ? c.weight : 0));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const shares = weights.map((w) => (totalWeight === 0 ? 0 : (100 * w) / totalWeight));
  const pass = Number.isFinite(passScore) ? Math.max(0, Math.min(100, passScore)) : 0;
  // round(100 × earned / total) ≥ pass  ⇔  earned ≥ (pass − 0.5) × total / 100
  const weightToPass = totalWeight === 0 ? 0 : Math.max(0, Math.ceil(((pass - 0.5) * totalWeight) / 100 - 1e-9));
  return {
    totalWeight,
    shares,
    weightToPass,
    needsEveryPoint: totalWeight > 0 && weightToPass >= totalWeight,
    mustPass: criteria.filter((c) => c.fatal).length,
  };
}

/** What a call answering `answers` would score, by the same rule the server applies. */
export function tryScore(
  criteria: Array<Pick<Criterion, 'weight' | 'fatal' | 'type'>>,
  answers: TryAnswer[],
  passScore: number,
): { score: number | null; passed: boolean | null; fatalFailed: boolean } {
  let possible = 0;
  let earned = 0;
  let fatalFailed = false;
  criteria.forEach((c, i) => {
    const answer = answers[i] ?? (c.type === 'yes_no' ? 'yes' : 10);
    if (answer === 'na') return;
    possible += c.weight;
    if (c.type === 'yes_no') {
      if (answer === 'yes') earned += c.weight;
      else if (c.fatal) fatalFailed = true;
    } else if (typeof answer === 'number') {
      earned += (c.weight * Math.max(0, Math.min(10, answer))) / 10;
    }
  });
  if (possible === 0) return { score: null, passed: null, fatalFailed: false };
  const raw = Math.round((100 * earned) / possible);
  const score = fatalFailed ? 0 : raw;
  return { score, passed: !fatalFailed && score >= passScore, fatalFailed };
}
