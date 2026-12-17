import {
  MAX_AGENT_VARIABLES,
  findAddablePlaceholders,
  type VariableRegistry,
} from './registry';

export interface DeclarationPlan {
  /** The list to send. Identical to `declared` when nothing is registered. */
  variables: string[];
  /** Names this save will register that the agent did not already declare. */
  added: string[];
  /** Names the ceiling left out. Each renders empty on every call. */
  dropped: string[];
  /** True when the actions are not known, so nothing could be decided. */
  unknown: boolean;
}

/**
 * What a save will register, decided in one place.
 *
 * The notice shown while writing and the payload sent on save both read this,
 * so the screen cannot promise something the request does not do — and a
 * reader who sees "will register order_id" gets exactly that.
 *
 * **A `null` registry means the agent's pre-call actions are not known yet,
 * and nothing is registered.** That is the whole reason this decision lives in
 * the browser rather than on the server: only this side can see the actions,
 * and a name an action already supplies must never be declared as a per-call
 * variable — declaring it converts a visible "renders empty" warning into a
 * confident per-call pill that nothing ever fills. Deciding without them would
 * be the server's blind guess wearing a different coat.
 *
 * On a create there are no actions *by construction* — the agent does not
 * exist — so that caller passes a real, empty registry rather than `null`.
 * Absent and empty are different claims here, and only one of them is safe to
 * act on.
 */
export function planDeclaration(
  texts: readonly string[],
  declared: readonly string[],
  registry: VariableRegistry | null,
): DeclarationPlan {
  const unchanged = { variables: [...declared], added: [], dropped: [] };

  if (!registry) return { ...unchanged, unknown: true };

  const detected = findAddablePlaceholders(texts, registry);
  if (detected.length === 0) return { ...unchanged, unknown: false };

  /**
   * The ceiling, applied here rather than discovered upstream.
   *
   * Exceeding it fails the **whole** write, not just the extra names — so a
   * plan that added its way past it would turn a prompt edit into a rejected
   * save naming variables the author never typed. Registering what fits and
   * saying what did not beats losing the rest of somebody's work.
   */
  const room = MAX_AGENT_VARIABLES - declared.length;
  if (room <= 0) return { ...unchanged, dropped: detected, unknown: false };

  const added = detected.slice(0, room);

  return {
    variables: [...declared, ...added],
    added,
    dropped: detected.slice(room),
    unknown: false,
  };
}
