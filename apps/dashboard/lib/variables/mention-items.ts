import { CALL_TIME_NAME_LIST, type HookColor, type VariableRegistry } from './registry';

export interface MentionItem {
  /** Inserted verbatim — the editor renders it as `{{name}}`. */
  name: string;
  /** Section heading this item sits under. */
  group: string;
  /** Palette slot, when the source is a pre-call action. */
  swatch?: HookColor;
  /**
   * What the name will hold, shown faintly at the end of its row.
   *
   * Unused by the prompt's own list, whose names are the author's own and
   * explain themselves. An action's template scope needs it: `ended_at_offset`
   * and `pineyard_attempt_no` name nothing to somebody who has not read the
   * platform's contract.
   */
  hint?: string;
}

export const PER_CALL_GROUP = 'Per-call values';
export const BUILTIN_GROUP = 'Built-in';

/**
 * The `@` suggestion list for the prompt and greeting editors.
 *
 * The list this replaces read **only** the agent's declared per-call
 * variables, so a field produced by a pre-call action could not be inserted at
 * all — the author had to know the exact name and type it by hand. That is the
 * first link in the chain that ends with an agent referencing columns which
 * resolve to nothing: the picker offers no way to name them, and the obvious
 * fallback — declaring them as per-call variables — silences the warning
 * without supplying a value.
 *
 * Action groups rank first: an action is a concrete, already-configured
 * source, where a per-call variable is only whatever the caller happens to
 * pass.
 *
 * **Only bare names are offered.** The platform flattens declared columns to
 * the top level, so `{{business_name}}` is the working form; the dotted
 * `{{lead.business_name}}` stays typeable and correctly highlighted, it is
 * just not what the picker pushes. Offering both doubles a list that is
 * already long for a single sheet.
 *
 * Lives here rather than beside the editor so it is testable without mounting
 * one — its previous form was the bug, and a bug that needs a rich-text editor
 * to reproduce is a bug nobody writes a test for.
 */
export function buildMentionItems(
  query: string,
  variables: readonly string[],
  registry: VariableRegistry | null,
): MentionItem[] {
  const q = query.toLowerCase();
  const match = (name: string) => name.toLowerCase().startsWith(q);

  // No registry: the create page, or the actions read still in flight. Fall
  // back to the declared variables rather than showing an empty list, which
  // reads as "this agent has none" instead of "we do not know yet".
  if (!registry) {
    return variables.filter(match).map((name) => ({ name, group: PER_CALL_GROUP }));
  }

  const items: MentionItem[] = [];
  const fromHooks = new Set<string>();

  for (const hook of registry.hooks) {
    for (const name of [...hook.declaredFields].filter(match).sort()) {
      fromHooks.add(name);
      items.push({ name, group: `From ${hook.name}`, swatch: hook.color });
    }
  }

  // A name an action produces is listed under that action and never twice —
  // the action is the source that actually wins at call time.
  const fromPerCall = new Set<string>();
  for (const name of variables.filter((n) => match(n) && !fromHooks.has(n))) {
    fromPerCall.add(name);
    items.push({ name, group: PER_CALL_GROUP });
  }

  /**
   * The platform's own names, and only when a pre-call action runs at all —
   * with none they do not exist, and offering them would be a lie.
   *
   * Listed under Built-in but ranked LAST inside it, and skipped when shadowed,
   * because at call time they lose to both an action's declared columns and a
   * per-call variable. Naming a source that loses is the failure this whole
   * module exists to remove.
   */
  if (registry.hasPreCallHooks) {
    for (const name of [...CALL_TIME_NAME_LIST].sort()) {
      if (!match(name) || fromHooks.has(name) || fromPerCall.has(name)) continue;
      items.push({ name, group: BUILTIN_GROUP });
    }

    if (match('pre_call_degraded') && !fromHooks.has('pre_call_degraded')) {
      items.push({ name: 'pre_call_degraded', group: BUILTIN_GROUP });
    }
  }

  return items;
}
