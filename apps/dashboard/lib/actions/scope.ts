/**
 * What a `{{path}}` inside an action's input may name, at a given stage.
 *
 * This is the picker's whole content, and it exists for the same reason
 * `lib/variables/registry.ts` does, one surface over: **a template naming
 * something that does not exist is not an error anywhere.** The platform
 * renders it as an empty string, on every call, with no validation error and
 * no log line — a calendar event booked at `{{extraction.calback_at}}` is a
 * hook that silently fails forever.
 *
 * So the rule is symmetrical and both halves are load-bearing. Offer what will
 * be there. **Withhold what will not**, because an offered name is a promise:
 * a pre-call form offered `{{extraction.email}}` would be inviting somebody to
 * template a value that does not exist until after the call it precedes.
 *
 * Deliberately separate from `registry.ts`, which answers a different question
 * about a different namespace (a prompt's flat `{{name}}` space, ranked by
 * call-time precedence). Merging them would make each answer the other's
 * question wrongly.
 */

import type { LifecycleHook } from '@/lib/types';
import type { MentionItem } from '@/lib/variables/mention-items';
import { CALL_TIME_NAME_LIST } from '@/lib/variables/registry';
import type { ActionStage } from './stage';

export interface ScopeItem {
  /** Inserted verbatim between `{{` and `}}`. */
  path: string;
  /** What it will hold, for the row under the name. */
  hint?: string;
}

export interface ScopeGroup {
  label: string;
  items: ScopeItem[];
  /** A condition on the whole group, shown under its heading. */
  note?: string;
}

/**
 * What the call produced, available to a post-call template only.
 *
 * Exactly §7 of the design, which restates the platform's contract — not one
 * name more. A name here the platform does not seed gets offered as a
 * confident row and renders empty, which is the failure this module exists to
 * prevent, arriving through the module itself.
 */
const POST_CALL_FIELDS: ScopeItem[] = [
  { path: 'duration_secs', hint: 'How long the call lasted' },
  { path: 'ended_at', hint: 'When it ended' },
  // Seeded by Vocobase `main` only, not yet by its staging build.
  { path: 'ended_at_offset', hint: 'Its time zone offset' },
  { path: 'recording_url', hint: 'A signed link, minted only when a template names it' },
  { path: 'transcript_text', hint: 'The conversation in full' },
  { path: 'transcript_summary', hint: 'The conversation, summarised' },
  { path: 'agent_id', hint: 'The agent that took the call' },
];

/**
 * The call-time names a post-call template can still reach.
 *
 * The full list lives only in the pre-call resolved variables, which the
 * post-call scope never reads. Its synthetic fields re-supply these four;
 * `from_number`, `to_number` and `call_direction` would render empty.
 */
const POST_CALL_CALL_FIELDS: ReadonlySet<string> = new Set([
  'caller_phone',
  'callee_phone',
  'session_id',
  'agent_name',
]);

/**
 * The four names this dialer stamps onto an outbound campaign call, spread
 * after the contact projection so a CSV column cannot shadow them.
 *
 * The `pineyard_` prefix is reserved: declaring such a name as a per-call variable
 * is refused, and the CSV mapper never offers it.
 */
const CAMPAIGN_CONTEXT: ScopeItem[] = [
  { path: 'pineyard_campaign_id', hint: 'The campaign that placed the call' },
  { path: 'pineyard_campaign_name', hint: 'Its name' },
  { path: 'pineyard_contact_id', hint: 'The contact dialed, as this dialer keys it' },
  { path: 'pineyard_attempt_no', hint: 'Which attempt this call was' },
];

export function templateScope(params: {
  stage: ActionStage;
  /** The agent's declared per-call variables. */
  variables: readonly string[];
  /** Every pre-call action on this agent, in any order. */
  preCallHooks: readonly LifecycleHook[];
  /** The agent's extraction key names. Post-call only. */
  extractionKeys?: readonly string[];
}): ScopeGroup[] {
  const post = params.stage === 'post_call';

  // In `position` order, because that is the order the platform runs them and
  // therefore the order the names come into existence. An action cannot name
  // what a later one supplies, and offering it would be the promise again.
  const earlier = [...params.preCallHooks]
    // `enabled: null` means the backend did not say, which the tab already
    // reads as enabled. An action that is off supplies nothing at all.
    .filter((hook) => hook.enabled !== false)
    .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));

  // **After the call, a name an action fills in is not a declared variable.**
  // `session.variables` holds only what the caller passed; the value the prompt
  // got came from the pre-call resolved variables, which the post-call scope
  // never reads. Offered bare, `{{lead_name}}` renders empty even when the
  // agent also declares it. Read from `supplies` as the Variables tab's
  // `suppliedBy` is, plus an owned row's own columns.
  const suppliedByAction = new Set(
    post ? earlier.flatMap((hook) => [...(hook.supplies ?? []), ...columnsOf(hook)]) : [],
  );
  const declared = [...new Set(params.variables)].filter((name) => !suppliedByAction.has(name));

  const fromActions: ScopeItem[] = [];
  const seenAction = new Set<string>();

  for (const hook of earlier) {
    if (hook.expose_as) {
      const path = `pre_call.${hook.expose_as}`;
      if (!seenAction.has(path)) {
        seenAction.add(path);
        fromActions.push({ path, hint: `The whole result of ${hook.name ?? 'an action'}` });
      }
    }

    // **Only from an owned row's own `input`.** An unowned row carries none,
    // and its `supplies` is a summary the backend assembled — reading columns
    // out of that would offer names nothing guarantees are there.
    //
    // **Bare before the call, under `pre_call.` after it.** The platform lifts
    // columns to the top level of the PROMPT's variables only. A post-call
    // template renders against `session.variables` + `pre_call` + extraction
    // (`buildPostCallScope`), where a bare `{{lead_name}}` is empty and only
    // `{{pre_call.lead.lead_name}}` reaches the value — and only when the
    // result was kept under an expose-as name at all.
    //
    // The bare pre-call offer is a known gap, not a promise: a later pre-call
    // action renders against the initial variables + `pre_call` too
    // (`buildPreCallScope`), so it cannot see the flattened columns either.
    for (const column of columnsOf(hook)) {
      const path = post
        ? hook.expose_as
          ? `pre_call.${hook.expose_as}.${column}`
          : null
        : column;
      if (path === null || seenAction.has(path)) continue;
      seenAction.add(path);
      fromActions.push({ path, hint: `From ${hook.name ?? 'an earlier action'}` });
    }
  }

  const groups: ScopeGroup[] = [
    {
      label: 'Variables',
      items: declared.map((name) => ({
        path: name,
        hint: 'Passed in when the call starts',
      })),
    },
    { label: 'From earlier actions', items: fromActions },
    {
      label: 'Extraction',
      items: post
        ? [...new Set(params.extractionKeys ?? [])].map((key) => ({
            path: `extraction.${key}`,
            hint: 'What the call extracted',
          }))
        : [],
    },
    { label: 'After the call', items: post ? POST_CALL_FIELDS : [] },
    {
      label: 'Call',
      items: CALL_TIME_NAME_LIST.filter((name) => !post || POST_CALL_CALL_FIELDS.has(name)).map(
        (name) => ({ path: name }),
      ),
    },
    {
      label: 'Campaign context',
      items: CAMPAIGN_CONTEXT,
      // Nothing dialed an inbound call, so none of these exist on one. An
      // unqualified offer would have an inbound agent write a blank into every
      // row of a sheet, with nothing on screen to explain it.
      note: 'Outbound campaign calls only',
    },
  ];

  // A heading over nothing says a source exists and is empty, which for
  // "Variables" on an agent that declares none is a fact, and for "Extraction"
  // on a pre-call form would be a lie. Neither is worth a row of its own.
  return groups.filter((group) => group.items.length > 0);
}

/**
 * The variable names a lookup's column mapping flattens to the top level.
 *
 * Read off the hook's own `input`, which only an owned row carries — the
 * platform's shape is `columns: [{ header, variable }]`, and the variable is
 * the name a template uses.
 */
function columnsOf(hook: LifecycleHook): string[] {
  if (hook.owned !== true) return [];

  const columns = hook.input?.columns;
  if (!Array.isArray(columns)) return [];

  return columns
    .map((column) =>
      column && typeof column === 'object'
        ? (column as { variable?: unknown }).variable
        : null,
    )
    .filter((name): name is string => typeof name === 'string' && name !== '');
}

/**
 * The scope as the shared editor's suggestion list.
 *
 * Lives beside the scope rather than in the field component, for the reason
 * `buildMentionItems` lives beside the registry: its previous form WAS the
 * bug, and a bug that needs a rich-text editor mounted to reproduce is a bug
 * nobody writes a test for.
 *
 * **Matched anywhere in the path, not only at its start.** Every extracted
 * value begins `extraction.`, so a prefix match would make the reader type
 * eleven characters before the list narrowed at all — and the name they are
 * hunting for is the part after the dot.
 */
export function scopeMentionItems(query: string, groups: readonly ScopeGroup[]): MentionItem[] {
  const q = query.toLowerCase();

  return groups.flatMap((group) =>
    group.items
      .filter((item) => item.path.toLowerCase().includes(q))
      .map((item) => ({
        name: item.path,
        // The condition rides in the heading, because it is the whole
        // difference between a name that works and one that silently renders
        // empty. A list that drops it offers four names with a condition
        // nobody sees.
        group: group.note ? `${group.label} — ${group.note}` : group.label,
        hint: item.hint,
      })),
  );
}

/** Every path the scope offers, flattened — what `inScope` is decided against. */
export function scopePaths(groups: readonly ScopeGroup[]): Set<string> {
  return new Set(groups.flatMap((group) => group.items.map((item) => item.path)));
}
