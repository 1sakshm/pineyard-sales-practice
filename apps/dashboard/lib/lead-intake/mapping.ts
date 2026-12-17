import type { LeadMapping, SkipRule } from '@/lib/types';

/**
 * The mapper's edits as pure functions over a `LeadMapping`, and the rules a
 * mapping is checked against before it is sent.
 *
 * The limits mirror the backend's validation so a save is refused here, beside
 * the control, rather than as a 400 naming a field path the reader has to
 * decode. The backend stays the authority; these only keep the form honest.
 */

export type ContactField = keyof LeadMapping['fields'];

/** Where a path can be put: one of the contact fields, or an agent variable. */
export type SlotTarget = { kind: 'field'; field: ContactField } | { kind: 'variable'; name: string };

export const MAX_PATHS_PER_SLOT = 5;
export const MAX_VARIABLES = 50;
export const MAX_SKIP_RULES = 10;
/** The longest variable name the backend stores as a contact field. */
export const MAX_VARIABLE_NAME = 100;
/** The longest value a skip rule may compare with. */
export const MAX_RULE_VALUE = 200;
/** The backend's path schema: at most this long, and at most this many dotted parts. */
export const MAX_PATH_LENGTH = 200;
export const MAX_PATH_SEGMENTS = 10;

/**
 * Names an object already carries; a variable named so would not be its own.
 * The backend's `isObjectBuiltinKey` exactly — `toString` or `valueOf` would
 * pass a shorter list here and come back as a 400 nothing on the form names.
 */
function isObjectBuiltinKey(name: string): boolean {
  return name === 'prototype' || name in Object.prototype;
}

export const FIELD_LABELS: Record<ContactField, string> = {
  phone: 'Phone',
  name: 'Name',
  email: 'Email',
  tags: 'Tags',
};

export const CONTACT_FIELDS: ContactField[] = ['phone', 'name', 'email', 'tags'];

export function emptyMapping(): LeadMapping {
  return {
    listPath: null,
    fields: { phone: [], name: [], email: [], tags: [] },
    variables: {},
    skipIf: [],
  };
}

/**
 * A stored mapping in the full shape, whatever an older or partial response
 * left out, copied so editing the draft never mutates the saved one.
 */
export function readMapping(mapping: LeadMapping | null | undefined): LeadMapping {
  const empty = emptyMapping();
  if (!mapping) return empty;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p) => typeof p === 'string') : []);
  const variables: Record<string, string[]> = {};
  for (const [name, paths] of Object.entries(mapping.variables ?? {})) variables[name] = list(paths);
  return {
    listPath: mapping.listPath ?? null,
    fields: {
      phone: list(mapping.fields?.phone),
      name: list(mapping.fields?.name),
      email: list(mapping.fields?.email),
      tags: list(mapping.fields?.tags),
    },
    variables,
    skipIf: Array.isArray(mapping.skipIf) ? mapping.skipIf.map((rule) => ({ ...rule })) : [],
  };
}

const RULE_NEEDS_VALUE: Record<SkipRule['op'], boolean> = {
  equals: true,
  notEquals: true,
  isEmpty: false,
  isNotEmpty: false,
};

export function ruleNeedsValue(op: SkipRule['op']): boolean {
  return RULE_NEEDS_VALUE[op];
}

/** Whether a rule's value is longer than the backend will compare with. */
export function ruleValueTooLong(rule: SkipRule): boolean {
  return ruleNeedsValue(rule.op) && (rule.value ?? '').length > MAX_RULE_VALUE;
}

/** Why a variable name would be refused, or null when it is fine. */
export function variableNameProblem(name: string): string | null {
  if (!name) return 'Give the variable a name.';
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    return 'Use letters, digits and underscores only, starting with a letter or underscore.';
  }
  if (name.length > MAX_VARIABLE_NAME) return `A variable name may be at most ${MAX_VARIABLE_NAME} characters.`;
  if (isObjectBuiltinKey(name)) return `${name} cannot be used as a variable name.`;
  if (name.toLowerCase().startsWith('pineyard_')) return 'Names starting with pineyard_ are reserved.';
  return null;
}

/**
 * Why the backend's path schema would refuse `path`, as the tail of a sentence
 * about it ("The list path …", "Skip rule 2 field …"), or null when it is
 * fine. One reason, the first that applies, as the backend reports it.
 */
export function pathProblem(path: string): string | null {
  if (path.length === 0) return `must be 1 to ${MAX_PATH_LENGTH} characters.`;
  if (path.length > MAX_PATH_LENGTH) return `may be at most ${MAX_PATH_LENGTH} characters.`;
  const segments = path.split('.');
  if (segments.length > MAX_PATH_SEGMENTS) return `may have at most ${MAX_PATH_SEGMENTS} parts.`;
  if (segments.some((segment) => segment.length === 0)) {
    return 'cannot have an empty part (two dots in a row, or a dot at either end).';
  }
  return null;
}

function slotPaths(mapping: LeadMapping, target: SlotTarget): string[] {
  return target.kind === 'field' ? mapping.fields[target.field] : (mapping.variables[target.name] ?? []);
}

function withSlot(mapping: LeadMapping, target: SlotTarget, paths: string[]): LeadMapping {
  if (target.kind === 'field') {
    return { ...mapping, fields: { ...mapping.fields, [target.field]: paths } };
  }
  return { ...mapping, variables: { ...mapping.variables, [target.name]: paths } };
}

export function slotLabel(target: SlotTarget): string {
  return target.kind === 'field' ? FIELD_LABELS[target.field] : target.name;
}

/**
 * Puts `path` last in a slot, creating a variable slot that does not exist
 * yet. Returns the reason instead when the slot cannot take it.
 */
export function addPath(
  mapping: LeadMapping,
  target: SlotTarget,
  path: string,
): { mapping: LeadMapping } | { problem: string } {
  if (target.kind === 'variable') {
    const problem = variableNameProblem(target.name);
    if (problem) return { problem };
    const exists = Object.hasOwn(mapping.variables, target.name);
    if (!exists && Object.keys(mapping.variables).length >= MAX_VARIABLES) {
      return { problem: `A mapping holds at most ${MAX_VARIABLES} variables.` };
    }
  }
  const paths = slotPaths(mapping, target);
  if (paths.includes(path)) return { mapping };
  if (paths.length >= MAX_PATHS_PER_SLOT) {
    return { problem: `${slotLabel(target)} already has ${MAX_PATHS_PER_SLOT} fields.` };
  }
  return { mapping: withSlot(mapping, target, [...paths, path]) };
}

export function removePath(mapping: LeadMapping, target: SlotTarget, path: string): LeadMapping {
  return withSlot(
    mapping,
    target,
    slotPaths(mapping, target).filter((p) => p !== path),
  );
}

export function movePath(
  mapping: LeadMapping,
  target: SlotTarget,
  index: number,
  direction: -1 | 1,
): LeadMapping {
  const paths = [...slotPaths(mapping, target)];
  const to = index + direction;
  if (to < 0 || to >= paths.length) return mapping;
  [paths[index], paths[to]] = [paths[to], paths[index]];
  return withSlot(mapping, target, paths);
}

export function addVariable(mapping: LeadMapping, name: string): { mapping: LeadMapping } | { problem: string } {
  const problem = variableNameProblem(name);
  if (problem) return { problem };
  if (Object.hasOwn(mapping.variables, name)) return { problem: `There is already a variable named ${name}.` };
  if (Object.keys(mapping.variables).length >= MAX_VARIABLES) {
    return { problem: `A mapping holds at most ${MAX_VARIABLES} variables.` };
  }
  return { mapping: { ...mapping, variables: { ...mapping.variables, [name]: [] } } };
}

export function removeVariable(mapping: LeadMapping, name: string): LeadMapping {
  const variables = { ...mapping.variables };
  delete variables[name];
  return { ...mapping, variables };
}

/**
 * The mapping as it is sent: list path trimmed (blank is the whole body),
 * variables with no fields dropped — a name pointing at nothing reads nothing
 * — and skip rules carrying a value only where their condition reads one.
 */
export function mappingForSave(mapping: LeadMapping): LeadMapping {
  const listPath = mapping.listPath?.trim() || null;
  const variables: Record<string, string[]> = {};
  for (const [name, paths] of Object.entries(mapping.variables)) {
    if (paths.length > 0) variables[name] = [...paths];
  }
  return {
    listPath,
    fields: {
      phone: [...mapping.fields.phone],
      name: [...mapping.fields.name],
      email: [...mapping.fields.email],
      tags: [...mapping.fields.tags],
    },
    variables,
    skipIf: mapping.skipIf.map((rule) => {
      const path = rule.path.trim();
      return ruleNeedsValue(rule.op) ? { path, op: rule.op, value: rule.value ?? '' } : { path, op: rule.op };
    }),
  };
}

export interface MappingIssue {
  /**
   * The control it belongs to, so the form can draw it beside the box:
   * `fields.phone`, `listPath`, `skipIf.{i}.path` or `skipIf.{i}.value`.
   */
  field: string;
  message: string;
}

/**
 * What stops this mapping being sent, in the order the form shows it, each
 * naming its control. One issue per skip rule — the first thing wrong with
 * it — the way the backend reports one issue per path.
 */
export function mappingIssues(mapping: LeadMapping): MappingIssue[] {
  const issues: MappingIssue[] = [];
  if (mapping.fields.phone.length === 0) {
    issues.push({ field: 'fields.phone', message: 'Choose at least one field for Phone.' });
  }
  // Blank is the whole body and is sent as null, so it is not a path at all.
  const listPath = mapping.listPath?.trim();
  const listProblem = listPath ? pathProblem(listPath) : null;
  if (listProblem) issues.push({ field: 'listPath', message: `The list path ${listProblem}` });
  mapping.skipIf.forEach((rule, i) => {
    const n = i + 1;
    const path = rule.path.trim();
    const problem = path ? pathProblem(path) : null;
    if (!path) issues.push({ field: `skipIf.${i}.path`, message: `Skip rule ${n} needs a field.` });
    else if (problem) issues.push({ field: `skipIf.${i}.path`, message: `Skip rule ${n} field ${problem}` });
    else if (ruleNeedsValue(rule.op) && !(rule.value ?? '').trim()) {
      issues.push({ field: `skipIf.${i}.value`, message: `Skip rule ${n} needs a value to compare with.` });
    } else if (ruleValueTooLong(rule)) {
      issues.push({
        field: `skipIf.${i}.value`,
        message: `Skip rule ${n} value may be at most ${MAX_RULE_VALUE} characters.`,
      });
    }
  });
  return issues;
}

/** The same problems as sentences only, for a banner. */
export function mappingProblems(mapping: LeadMapping): string[] {
  return mappingIssues(mapping).map((issue) => issue.message);
}

/** Whether two mappings would save the same thing. */
export function sameMapping(a: LeadMapping, b: LeadMapping): boolean {
  return JSON.stringify(mappingForSave(a)) === JSON.stringify(mappingForSave(b));
}
