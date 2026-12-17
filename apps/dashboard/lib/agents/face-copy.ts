import type { InboundFormValues } from '@/components/agents/agent-form';

/**
 * Which fields each form tab owns, for the Copy button on a bi-directional
 * agent.
 *
 * A `BI` agent holds two personas edited through two forms, and the button
 * moves ONE tab's worth of fields from the persona not on screen into the one
 * being edited. So the map has to say exactly what each tab renders — one key
 * too many overwrites a setting on a tab the reader is not looking at, one too
 * few leaves the two personas quietly disagreeing about something the button
 * said it copied.
 *
 * Derived from the tab components' own value types (`PromptValues`,
 * `SettingsValues`, `ExtractionValues`); `test/face-copy.test.ts` pins that
 * the three lists together cover every face field exactly once.
 *
 * `agent_name` and `agent_type` are deliberately absent. The face has neither
 * — its name tracks its parent and the type is the parent's own filing label —
 * so the map is keyed on `InboundFormValues`, the type that lacks them.
 */
export type CopyTab = 'instructions' | 'settings' | 'extraction';

export type FaceField = keyof InboundFormValues;

export const FIELDS_BY_TAB: Record<CopyTab, readonly FaceField[]> = {
  instructions: ['prompt', 'intro_message'],
  settings: [
    'voice_id',
    'enable_recording',
    'user_idle_enabled',
    'max_call_duration_secs',
    'end_call_enabled',
    'end_call_message',
    'end_call_instructions',
    'transfer_enabled',
    'transfer_number',
    'transfer_message',
    'transfer_instructions',
    'transfer_destinations',
    'voicemail_detection_enabled',
    'screener_handling_enabled',
    'voicemail_message',
  ],
  extraction: ['extraction_enabled', 'extraction_config'],
};

function isCopyTab(tab: string): tab is CopyTab {
  return tab in FIELDS_BY_TAB;
}

/**
 * The fields of `tab`, read out of `from`.
 *
 * `from` may be either persona's form values: the outbound form carries two
 * keys more than the face, and they are never in the result because no tab
 * lists them. A `null` — a switch the source persona never set — is carried
 * through as a value rather than skipped, so the target reads "Not set" too.
 *
 * A tab outside the three returns an empty object, which is what a caller
 * that applies it key by key needs: nothing to apply, nothing dirtied.
 */
export function copyTabValues(
  from: InboundFormValues,
  tab: string,
): Partial<InboundFormValues> {
  if (!isCopyTab(tab)) return {};

  const copied: Partial<InboundFormValues> = {};
  for (const key of FIELDS_BY_TAB[tab]) {
    // The loop is over the tab's own list, so `key` is exactly a face field
    // and the source value has that key's type. The cast only tells the
    // compiler what the loop already guarantees.
    (copied as Record<FaceField, unknown>)[key] = from[key];
  }
  return copied;
}

/**
 * `copyTabValues`, applied key by key through a form's own `set`.
 *
 * Written against `set` rather than `reset` on purpose. The forms on the agent
 * page compute dirtiness against a baseline and mark a key as the reader's the
 * moment `set` touches it, so this is what turns the tab dirty and what lets a
 * save that lands mid-edit keep these values. `reset` would adopt them as the
 * baseline instead — a copy that left Save reading "Saved" with nothing to
 * write.
 *
 * Returns how many fields were set, so a caller can tell "copied nothing" from
 * "copied the tab".
 */
export function applyTabValues<T extends InboundFormValues>(
  from: InboundFormValues,
  tab: string,
  /** The target form's own `set`. Generic over the target's shape because
   *  the outbound form carries two keys more than the face and its `set` is
   *  typed over all of them; every key this function passes is a face field,
   *  which both shapes hold with the same type. */
  set: <K extends keyof T>(key: K, value: T[K]) => void,
): number {
  const copied = copyTabValues(from, tab);
  const keys = Object.keys(copied) as FaceField[];
  for (const key of keys) {
    // `copied` holds only keys from the tab's list, each carrying its own
    // field's type; the loop erases that per-key link and the cast restores
    // it for the compiler.
    (set as (key: FaceField, value: InboundFormValues[FaceField]) => void)(
      key,
      copied[key] as InboundFormValues[FaceField],
    );
  }
  return keys.length;
}
