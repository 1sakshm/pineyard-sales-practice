/**
 * What a `{{placeholder}}` in an agent's prompt or greeting will actually
 * resolve to at call time — so the editor can colour it, and flag the ones
 * that resolve to nothing.
 *
 * Two namespaces reach a prompt, and they behave differently:
 *
 * 1. **Per-call variables** (`Agent.variables`) — flat names like
 *    `{{callee_name}}`, filled per call by the API caller, the test panel, or
 *    a campaign's CSV mapping.
 * 2. **Pre-call action output** — an action stores its result under its own
 *    expose-as key, so it is referenced dotted: `{{lead.first_name}}`.
 *
 * A dotted name is a path INTO a variable, never a variable name itself, which
 * is why nothing here ever offers one for declaration: the platform validates
 * variable names and would reject `lead.first_name`.
 *
 * The whole module exists to stop one failure: **naming the wrong source**. A
 * placeholder rendered as a confident pill is what stops somebody looking
 * further, so a pill that credits a source which loses at call time is worse
 * than no pill at all.
 */

import type { LifecycleHook } from '@/lib/types';

/**
 * `{{name}}` plus dotted paths like `{{lead.first_name}}`.
 *
 * One source of truth: the editor parses its initial content with this and the
 * scanner below finds candidates with it. Two copies drift, and the failure is
 * silent — a placeholder that renders as a pill but is never scanned.
 *
 * Stateful (`g`), so callers must use `String.matchAll`, which takes its own
 * copy of `lastIndex`. A stray `.test()` would park it and silently drop the
 * first placeholder of every later parse.
 */
export const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)*)\s*\}\}/g;

/** Mirrors the platform's rule for a declarable variable name. */
export const VARIABLE_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * The ceiling the agent write enforces on `variables`. Exceeding it fails the
 * whole payload, not just the extra names, so a save that merged its way past
 * it would be rejected naming variables the author never typed.
 */
export const MAX_AGENT_VARIABLES = 200;

/**
 * Names the platform itself supplies, and it does so only when the agent has
 * at least one pre-call action — with none, these do not exist. Treating them
 * as always-valid would suppress a genuine "renders empty" warning on exactly
 * the agents that have nothing to fill them.
 *
 * **Two tiers, and the split is load-bearing.** The platform builds the scope
 * roughly as `{...callTime, ...flattenedColumns, ...actionResults, pre_call,
 * pre_call_degraded}` — so `BUILTIN_NAMES`/`BUILTIN_ROOT` are written LAST and
 * beat an action's declared column, while `CALL_TIME_NAMES` are written first
 * and LOSE to one. Ranked accordingly below. One flat list would give an agent
 * whose sheet maps a column to `agent_name` a confident "Built-in" pill while
 * the call renders the sheet value — the editor naming the loser.
 *
 * Nothing enforces that this list matches the platform's; it is a mirror of an
 * external contract, and a name here the platform does not seed gets a
 * confident pill and renders empty.
 */
const BUILTIN_NAMES = new Set(['pre_call_degraded']);
const BUILTIN_ROOT = 'pre_call';

export const CALL_TIME_NAME_LIST = [
  'from_number',
  'to_number',
  'caller_phone',
  'callee_phone',
  'call_direction',
  'session_id',
  'agent_name',
] as const;

const CALL_TIME_NAMES: ReadonlySet<string> = new Set(CALL_TIME_NAME_LIST);

/**
 * Colour slots for action sources, assigned by position.
 *
 * The categorical chart palette, reused rather than extended: every entry is
 * already contrast-checked against `--bg` and `--surface`, and this surface
 * adds no token of its own.
 */
export const HOOK_COLOR_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type HookColor = (typeof HOOK_COLOR_SLOTS)[number];

export interface HookSource {
  id: string;
  /** The action's own name, shown in tooltips and the legend. */
  name: string;
  exposeAs: string;
  /** Palette slot, derived from rank so it is stable across reloads. */
  color: HookColor;
  /** Field names this action's configuration names. Empty when it names none. */
  declaredFields: Set<string>;
  /** True when this action enumerates its output fields at all. */
  declaresFields: boolean;
}

export type VariableKind = 'manual' | 'hook' | 'hook-unverified' | 'builtin' | 'unknown';

export interface Resolution {
  kind: VariableKind;
  /** Present for `hook` and `hook-unverified`. */
  hook?: HookSource;
  /** Human-readable source, for the pill's tooltip. */
  sourceLabel: string;
}

export interface VariableRegistry {
  manual: Set<string>;
  /** Pre-call actions that expose something, in run order. */
  hooks: HookSource[];
  byExposeAs: Map<string, HookSource>;
  /**
   * Declared field name → the actions producing it, in run order.
   *
   * The platform lifts these to the top level, so a BARE `{{business_name}}`
   * is action-backed rather than undefined. The last entry wins at call time,
   * because the flattening is written in the same order.
   */
  byDeclaredField: Map<string, HookSource[]>;
  /** True when at least one pre-call action runs, which is what makes the
   *  platform's own names exist at all. */
  hasPreCallHooks: boolean;
}

/**
 * Every `{{placeholder}}` in a string, in order, de-duplicated. Returns the
 * inner names — `{{lead.first_name}}` yields `lead.first_name`.
 */
export function extractPlaceholders(text: string): string[] {
  if (!text) return [];

  const out: string[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(PLACEHOLDER_REGEX)) {
    const name = match[1]!;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }

  return out;
}

/**
 * Build the registry from the agent's declared variables and its lifecycle
 * actions.
 *
 * `hooks` may be `undefined` while the read is in flight; the result then has
 * no action sources, which degrades to "dotted paths unknown" rather than
 * throwing. **Callers must gate the pills on load state**, or every valid
 * action reference flashes as a typo on page load.
 */
export function buildRegistry(params: {
  variables: readonly string[];
  hooks: readonly LifecycleHook[] | undefined;
}): VariableRegistry {
  const enabled = (params.hooks ?? [])
    // `enabled: null` means the backend did not say. The Variables tab already
    // reads that as enabled; disagreeing here would have one surface call a
    // variable action-backed while the other calls it undefined.
    .filter((h) => h.stage === 'pre_call' && h.enabled !== false)
    .slice()
    .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));

  // Keyed off action EXISTENCE, not off expose-as: the platform adds its own
  // names whenever any pre-call action runs. Filtering on expose-as first would
  // wrongly report "no actions" for an agent whose only action exposes nothing,
  // and then flag its `{{pre_call_degraded}}` as undefined.
  const hasPreCallHooks = enabled.length > 0;

  const sources: HookSource[] = enabled
    .filter((h) => h.expose_as)
    .map((h, index) => {
      const exposeAs = h.expose_as as string;

      // `supplies` arrives as the declared columns UNION the expose-as name —
      // the backend folds them together. Subtracting it back out is what keeps
      // `{{lead}}` (the whole result, as JSON) distinct from `{{business_name}}`
      // (one flattened column), which render differently and resolve
      // differently.
      const declaredFields = new Set((h.supplies ?? []).filter((name) => name !== exposeAs));

      return {
        id: h.id ?? `hook-${index}`,
        name: h.name ?? 'Pre-call action',
        exposeAs,
        // The rank among exposing actions, never the raw `position`: positions
        // are sparse, so a modulo over them would collide two actions onto one
        // colour. Sorting first is what makes this stable across reloads.
        color: HOOK_COLOR_SLOTS[index % HOOK_COLOR_SLOTS.length]!,
        declaredFields,
        // Absent means the backend has not shipped the field yet — this app
        // deploys ahead of it. Absent must degrade to "cannot confirm", the
        // one direction that neither hides a typo behind a confident pill nor
        // paints every working reference red.
        declaresFields: h.declares_fields === true,
      };
    });

  const byExposeAs = new Map<string, HookSource>();
  for (const source of sources) {
    // Two actions sharing an expose-as means the later one overwrites the
    // earlier at call time. Mirror that, so the editor shows the colour of the
    // action whose value actually wins.
    byExposeAs.set(source.exposeAs, source);
  }

  // Built from `sources`, not from `byExposeAs.values()`, so an action shadowed
  // on its expose-as is still indexed as a producer of its own columns.
  const byDeclaredField = new Map<string, HookSource[]>();
  for (const source of sources) {
    for (const field of source.declaredFields) {
      const list = byDeclaredField.get(field);
      if (list) list.push(source);
      else byDeclaredField.set(field, [source]);
    }
  }

  return {
    manual: new Set(params.variables),
    // Only the actions that can actually colour a pill, so a legend cannot
    // advertise a colour that never appears.
    hooks: [...byExposeAs.values()],
    byExposeAs,
    byDeclaredField,
    hasPreCallHooks,
  };
}

/** Classify one placeholder against the registry. */
export function resolvePlaceholder(registry: VariableRegistry, name: string): Resolution {
  const dot = name.indexOf('.');

  if (dot === -1) return resolveBare(registry, name);

  const root = name.slice(0, dot);
  const rest = name.slice(dot + 1);

  // The namespaced mirror of every action's output.
  if (root === BUILTIN_ROOT) {
    if (!registry.hasPreCallHooks) {
      return { kind: 'unknown', sourceLabel: 'No pre-call actions — renders empty' };
    }

    const nested = rest.indexOf('.');
    const nestedRoot = nested === -1 ? rest : rest.slice(0, nested);
    const viaHook = registry.byExposeAs.get(nestedRoot);

    if (!viaHook) {
      return { kind: 'unknown', sourceLabel: `No pre-call action exposes “${nestedRoot}”` };
    }

    const field = nested === -1 ? '' : rest.slice(nested + 1);
    const kind = nested === -1 ? 'hook-unverified' : resolveField(viaHook, field);

    return {
      kind,
      // Settled before the label: a red "renders empty" pill whose tooltip
      // credits a source is telling the reader it resolves.
      hook: kind === 'unknown' ? undefined : viaHook,
      sourceLabel:
        kind === 'unknown'
          ? `${viaHook.name} does not produce “${field}” — renders empty`
          : `${viaHook.name} (via pre_call)`,
    };
  }

  const hook = registry.byExposeAs.get(root);
  if (!hook) return { kind: 'unknown', sourceLabel: `No pre-call action exposes “${root}”` };

  const kind = resolveField(hook, rest);

  return {
    kind,
    hook: kind === 'unknown' ? undefined : hook,
    sourceLabel:
      kind === 'hook'
        ? `From ${hook.name}`
        : kind === 'unknown'
          ? `${hook.name} does not produce “${rest}” — renders empty`
          : `From ${hook.name} — field not declared, cannot confirm`,
  };
}

/**
 * A flat name, resolved in **call-time precedence order**.
 *
 * Every branch below is ordered by which source actually wins when the
 * platform assembles the scope, not by which is most likely. Naming a source
 * that loses is the whole failure this module exists to prevent.
 */
function resolveBare(registry: VariableRegistry, name: string): Resolution {
  // A bare `{{lead}}` where `lead` is an expose-as renders the whole result as
  // JSON. It resolves, so it is not an error, but it is rarely what anyone
  // means — surface the action and let the tooltip say so.
  const whole = registry.byExposeAs.get(name);
  if (whole) {
    return {
      kind: 'hook-unverified',
      hook: whole,
      sourceLabel: registry.manual.has(name)
        ? `Whole result from ${whole.name} — shadows your per-call variable of the same name`
        : `Whole result from ${whole.name} (renders as JSON)`,
    };
  }

  // Platform keys are written last, so they beat a column of the same name.
  if (registry.hasPreCallHooks && (BUILTIN_NAMES.has(name) || name === BUILTIN_ROOT)) {
    return {
      kind: 'builtin',
      sourceLabel: name === BUILTIN_ROOT ? 'Built-in — all action output as JSON' : 'Built-in',
    };
  }

  // A bare name an action declares IS action-backed: the platform flattens
  // declared columns to the top level, so it resolves without the dotted
  // prefix. Checked before `manual` because that is the call-time precedence.
  const producers = registry.byDeclaredField.get(name);
  if (producers && producers.length > 0) {
    const winner = producers[producers.length - 1]!;

    return {
      kind: 'hook',
      hook: winner,
      sourceLabel: registry.manual.has(name)
        ? `${winner.name} — overrides your per-call variable of the same name`
        : winner.name,
    };
  }

  // Call-time fields rank BELOW a declared column: they are written first and
  // a flattened column overwrites them.
  if (registry.hasPreCallHooks && CALL_TIME_NAMES.has(name)) {
    return {
      kind: 'builtin',
      // A per-call variable overrides this, but only on the calls where a value
      // is actually passed. Neither pill is true on its own, so the label
      // carries the condition rather than the ranking silently picking a side.
      sourceLabel: registry.manual.has(name)
        ? 'Built-in from this call — your per-call value overrides it when passed'
        : 'Built-in from this call',
    };
  }

  if (registry.manual.has(name)) return { kind: 'manual', sourceLabel: 'Per-call value' };

  return { kind: 'unknown', sourceLabel: 'Not defined — renders empty' };
}

/**
 * Classify a path INTO an action's output.
 *
 * A source that enumerates its fields is authoritative in both directions: it
 * returns exactly the fields its configuration names, so one that is absent is
 * a genuine typo that renders empty — `unknown`, not `unverified`. Reporting
 * it as unverified is what hides real typos, which is why the two states are
 * separate at all.
 *
 * Deeper segments are never confirmable even on an enumerating source: the
 * declared fields are flat, so anything nested came from somewhere unseen.
 */
function resolveField(hook: HookSource, path: string): 'hook' | 'hook-unverified' | 'unknown' {
  if (!hook.declaresFields) return 'hook-unverified';

  const split = path.indexOf('.');
  const head = split === -1 ? path : path.slice(0, split);

  if (!hook.declaredFields.has(head)) return 'unknown';

  return split === -1 ? 'hook' : 'hook-unverified';
}

/**
 * Placeholders across the given texts worth declaring on the agent:
 * unresolvable AND flat AND a legal variable name.
 *
 * **The list is deliberately narrow, and every exclusion is a trap.** A name an
 * action already produces must never be declared as a per-call variable:
 * declaring it converts a visible "renders empty" warning into a confident
 * per-call pill that nothing ever fills, which is precisely the failure that
 * makes a broken agent look configured. The platform's own names are excluded
 * for the same reason in reverse — declaring one buys nothing, because the
 * moment an action exists the platform overwrites it.
 *
 * Dotted names are excluded by construction: the platform rejects them as
 * variable names, so offering one produces a failed save.
 */
export function findAddablePlaceholders(
  texts: readonly string[],
  registry: VariableRegistry,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  for (const text of texts) {
    for (const name of extractPlaceholders(text)) {
      if (seen.has(name)) continue;
      seen.add(name);

      if (name.includes('.')) continue;
      if (!VARIABLE_NAME_PATTERN.test(name)) continue;
      if (BUILTIN_NAMES.has(name) || name === BUILTIN_ROOT) continue;
      if (CALL_TIME_NAMES.has(name)) continue;
      // Kept explicit as well as covered by the resolution below, so the intent
      // survives a future reordering of that function's branches.
      if (registry.byDeclaredField.has(name)) continue;
      if (resolvePlaceholder(registry, name).kind !== 'unknown') continue;

      out.push(name);
    }
  }

  return out;
}

// ── Presentation ──────────────────────────────────────────────────────────
//
// Colour is delivered as inline CSS rather than as utility classes, for two
// reasons that both bite. Tailwind only emits a class it can see as a complete
// literal, so a palette indexed by slot would compile to nothing; and the
// editor applies these through a node decoration, which APPENDS its class to
// the element's existing one rather than replacing it — so a coloured base
// class would not be overridden, it would tie at equal specificity and be
// settled by stylesheet order, silently killing most of the palette.

/** The chart palette, reused: every slot is already contrast-checked, and this
 *  surface adds no token of its own. */
export function hookColorVar(color: HookColor): string {
  return `var(--chart-${color})`;
}

/**
 * The pill's colours for a resolved placeholder.
 *
 * **Colour reinforces, it never carries.** The text stays `--text` on every
 * action pill whatever its slot, because the chart palette is checked for
 * fills rather than for type — an orange that reads at 3.5:1 is a swatch, not
 * a word. What the pill actually means is in its tooltip and in the legend, so
 * a reader who cannot separate two hues loses nothing. The one exception is
 * the undefined pill, which uses `--danger` as text at 4.8:1 and is also
 * dashed, so it is distinguishable without colour at all.
 */
export function pillCss(res: Resolution | null): string {
  const tint = (token: string, pct: number) =>
    `color-mix(in srgb, ${token} ${pct}%, var(--bg))`;

  // Nothing resolvable yet — no agent row, or the actions read still in
  // flight. Deliberately colourless: painting "undefined" red before we know
  // what exists would flag every valid action reference on page load.
  if (!res) {
    return `border-color:var(--border-strong);background:var(--surface);color:var(--text)`;
  }

  switch (res.kind) {
    case 'hook':
    case 'hook-unverified': {
      const token = hookColorVar(res.hook!.color);
      // Unverified keeps its action's hue so the source stays readable, and is
      // dashed to mark "exists, unconfirmed" — a state distinct from a
      // confirmed field without inventing a colour that means nothing.
      const style = res.kind === 'hook-unverified' ? 'dashed' : 'solid';

      return `border-color:${token};border-style:${style};background:${tint(token, 12)};color:var(--text)`;
    }
    case 'manual':
      return `border-color:var(--warning);background:${tint('var(--warning)', 12)};color:var(--text)`;
    case 'builtin':
      return `border-color:var(--border-strong);background:var(--surface);color:var(--text-muted)`;
    case 'unknown':
      return `border-color:var(--danger);border-style:dashed;background:${tint('var(--danger)', 8)};color:var(--danger)`;
  }
}
