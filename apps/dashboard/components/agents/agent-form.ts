'use client';

import { readBoolean, readNumber, readString } from '@/lib/config-read';
import type {
  AgentDetail,
  ExtractionConfig,
  TransferDestination,
  UpdateAgentInput,
} from '@/lib/types';

/**
 * The editable shape of an agent, read out of the detail response.
 *
 * **One form covers every tab.** Instructions and Settings edit different
 * fields of the same object, so they share a single dirty form and a single
 * Save in the header. The alternative — a form per tab — would let two tabs be
 * dirty at once and force the reader to save twice for what they experienced
 * as one edit.
 *
 * Every value is read through the config readers, so a field the platform has
 * never set arrives as `null` and renders "Not set" rather than as a default
 * this file invented. `null` is preserved rather than coerced: an unset switch
 * is not the same claim as a switch that is off.
 */

export interface AgentFormValues {
  agent_name: string;
  agent_type: AgentType;
  voice_id: string | null;
  prompt: string;
  intro_message: string;

  enable_recording: boolean | null;
  user_idle_enabled: boolean | null;
  extraction_enabled: boolean | null;
  max_call_duration_secs: number | null;

  voicemail_detection_enabled: boolean | null;
  screener_handling_enabled: boolean | null;
  voicemail_message: string;

  end_call_enabled: boolean | null;
  end_call_message: string;
  end_call_instructions: string;

  transfer_enabled: boolean | null;
  transfer_number: string;
  transfer_message: string;
  transfer_instructions: string;

  /**
   * The destination catalogue and the extraction config, held as **serialized
   * JSON**, not as objects.
   *
   * `useDirtyForm` compares arrays one level deep with `Object.is` — correct
   * for the string arrays it was written for, wrong for arrays of objects,
   * where every render would report a change and arm Save with nothing to
   * save. Deepening that comparison would touch every form in the app;
   * serializing at this one boundary keeps it exactly as cheap and exactly as
   * correct. Read them with `readDestinations` / `readExtraction` and write
   * them with `writeDestinations` / `writeExtraction`; nothing else parses.
   */
  transfer_destinations: string;
  extraction_config: string;
}

/** A text field the platform has not set reads as an empty box, which is what
 *  an empty box means. The distinction between "" and null is restored on the
 *  way out, in `toUpdate`. */
function text(config: Record<string, unknown> | null, key: string): string {
  return readString(config, key) ?? '';
}

/**
 * The face's editable shape: everything an agent carries except the three
 * fields the face has no say over.
 *
 * `agent_name` is stripped by the backend before the write — the face's name
 * tracks its parent — and `agent_type` is the parent's own filing label.
 *
 * `extraction_config` IS here, unlike the first cut of this type. Extraction is
 * per-persona on a `BI` agent, so the face carries its own, and the backend's
 * mirror is switched off in that mode rather than fighting this editor.
 */
export type InboundFormValues = Omit<AgentFormValues, 'agent_name' | 'agent_type'>;

/**
 * The half of an agent that lives in its configuration snapshot.
 *
 * Shared by both sides: the backend projects the agent and its face through
 * the same allow-list, so one reader serves both and the two cannot come to
 * read the same stored value differently.
 */
function configFormValues(config: Record<string, unknown> | null): InboundFormValues {
  return {
    voice_id: readString(config, 'voice_id'),
    prompt: text(config, 'prompt'),
    intro_message: text(config, 'intro_message'),

    enable_recording: readBoolean(config, 'enable_recording'),
    user_idle_enabled: readBoolean(config, 'user_idle_enabled'),
    extraction_enabled: readBoolean(config, 'extraction_enabled'),
    max_call_duration_secs: readNumber(config, 'max_call_duration_secs'),

    voicemail_detection_enabled: readBoolean(config, 'voicemail_detection_enabled'),
    screener_handling_enabled: readBoolean(config, 'screener_handling_enabled'),
    voicemail_message: text(config, 'voicemail_message'),

    end_call_enabled: readBoolean(config, 'end_call_enabled'),
    end_call_message: text(config, 'end_call_message'),
    end_call_instructions: text(config, 'end_call_instructions'),

    transfer_enabled: readBoolean(config, 'transfer_enabled'),
    transfer_number: text(config, 'transfer_number'),
    transfer_message: text(config, 'transfer_message'),
    transfer_instructions: text(config, 'transfer_instructions'),

    transfer_destinations: writeDestinations(asDestinations(config?.transfer_destinations)),
    extraction_config: writeExtraction(asExtraction(config?.extraction_config)),
  };
}

export function toFormValues(agent: AgentDetail): AgentFormValues {
  const config = agent.config;

  return {
    agent_name: agent.name,
    agent_type: asAgentType(agent.agent_type),
    ...configFormValues(config),
    // The mirror stores a resolved voice *name* for display; the id the update
    // payload needs lives in the config snapshot.
    // The config snapshot carries no voice_id on the live platform; the agent
    // row does. Read the snapshot first for older mirrors, then the row. The
    // face has no mirror row of its own, which is why only this side falls
    // back and `configFormValues` reads the snapshot alone.
    voice_id: readString(config, 'voice_id') ?? agent.voice_id ?? null,
  };
}

/**
 * The face, read out of an `?include=inbound` response.
 *
 * `null` — no face has ever been enabled — reads as empty values rather than
 * throwing, so the tab can render its switch with nothing behind it.
 */
export function toInboundFormValues(
  config: Record<string, unknown> | null,
): InboundFormValues {
  return configFormValues(config);
}

/**
 * The one field the platform refuses to store empty on a config write.
 *
 * `prompt` is validated as a non-empty string when present, so an emptied box
 * is a refused save waiting to happen rather than a way to clear the field —
 * said here, before Save is pressed, as the outbound side says it.
 */
export function missingRequiredInbound(
  values: Pick<InboundFormValues, 'prompt'>,
): string | null {
  return values.prompt.trim() ? null : 'Instructions cannot be empty.';
}

/**
 * The catalogue the form is holding.
 *
 * An unreadable value reads as an empty catalogue rather than throwing. This
 * runs while rendering an agent, and a page that cannot show an agent because
 * one field of its snapshot is malformed is worse than one that shows the
 * catalogue as empty and lets the reader rebuild it.
 */
export function readDestinations(values: Pick<AgentFormValues, 'transfer_destinations'>): TransferDestination[] {
  return asDestinations(parse(values.transfer_destinations));
}

export function writeDestinations(destinations: TransferDestination[]): string {
  return JSON.stringify(destinations);
}

export function readExtraction(
  values: Pick<AgentFormValues, 'extraction_config'>,
): ExtractionConfig | null {
  return asExtraction(parse(values.extraction_config));
}

/**
 * The extraction key names a serialized config declares.
 *
 * Used to say, on the Extraction tab of a `BI` agent, which keys the two
 * personas disagree on. Extraction is per-persona in that mode and the
 * backend's mirror is off, so the drift design §11 warns about is real again —
 * a campaign's goal can stop matching on exactly the inbound calls it counts.
 * Naming the difference is what keeps that visible rather than silent.
 */
export function extractionKeyNames(serialized: string): string[] {
  const config = asExtraction(parse(serialized));
  if (!config) return [];

  return config.keys
    .map((key) => (typeof key?.name === 'string' ? key.name : null))
    .filter((name): name is string => name !== null);
}

export function writeExtraction(config: ExtractionConfig | null): string {
  return JSON.stringify(config);
}

function parse(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

/** Narrowed rather than cast: the snapshot is upstream's, and a shape the UI
 *  did not expect must render as "nothing configured", never crash a page. */
function asDestinations(value: unknown): TransferDestination[] {
  if (!Array.isArray(value)) return [];

  return value.filter(
    (entry): entry is TransferDestination =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as TransferDestination).key === 'string',
  );
}

function asExtraction(value: unknown): ExtractionConfig | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;

  const config = value as Partial<ExtractionConfig>;
  if (typeof config.prompt !== 'string') return null;

  return {
    prompt: config.prompt,
    keys: Array.isArray(config.keys) ? config.keys : [],
    ...(typeof config.includeToolLogs === 'boolean'
      ? { includeToolLogs: config.includeToolLogs }
      : {}),
    inlineEnabled: config.inlineEnabled !== false,
  };
}

/**
 * The platform's own enum, narrowed on the way in.
 *
 * `readString` can return anything the config holds. Widening it to `string`
 * and casting at the end of `toUpdate` meant a value the platform rejects
 * type-checked all the way to the request; narrowing here makes an unexpected
 * value read as "not configured", which is what an unusable one means.
 */
export type AgentType = 'inbound' | 'outbound' | null;

const AGENT_TYPES = ['inbound', 'outbound'] as const;

function asAgentType(value: string | null): AgentType {
  return AGENT_TYPES.includes(value as (typeof AGENT_TYPES)[number]) ? (value as AgentType) : null;
}

/**
 * The fields the platform refuses to store empty.
 *
 * Checked before the request rather than after it: `patch` carries the cleared
 * value as `""`, so emptying the Name box left Save armed and answered with a
 * validation error from upstream. A control that cannot succeed should say so
 * instead of being pressed.
 */
export function missingRequired(values: AgentFormValues): string | null {
  if (!values.agent_name.trim()) return 'Name cannot be empty.';
  if (!values.prompt.trim()) return 'Instructions cannot be empty.';
  return null;
}

/** Emptied text means "clear it", which the platform spells `null`. Sending
 *  `""` would store an empty greeting the agent then speaks. */
function orNull(value: string): string | null {
  return value.trim() ? value : null;
}

/**
 * Turns the changed keys into the platform's payload.
 *
 * Only keys present in `patch` are emitted, so a save carries exactly what was
 * edited. A key whose value is still `null` — never configured, never touched
 * — cannot appear here, because it would not be in the patch.
 */
export function toUpdate(patch: Partial<AgentFormValues>): UpdateAgentInput {
  const body: UpdateAgentInput = {};


  if ('agent_name' in patch) body.agent_name = patch.agent_name;
  if ('prompt' in patch) body.prompt = patch.prompt;
  if ('max_call_duration_secs' in patch) body.max_call_duration_secs = patch.max_call_duration_secs;

  /**
   * The two structured fields, parsed back out of the form's serialized copy.
   *
   * An emptied catalogue sends `[]`, never `null` and never omission. `null`
   * and `[]` are different values upstream, and omitting the key would make
   * emptying the catalogue silently do nothing — the reader deletes every
   * destination, presses Save, and the agent keeps routing by them.
   */
  if ('transfer_destinations' in patch) {
    body.transfer_destinations = asDestinations(parse(patch.transfer_destinations ?? '[]'));
  }
  if ('extraction_config' in patch) {
    body.extraction_config = asExtraction(parse(patch.extraction_config ?? 'null'));
  }

  // `null` here means "the platform never told us", not "set it to nothing".
  // These three have no null form upstream, so an unknown value is left out of
  // the payload rather than sent as one — which would either be rejected or,
  // worse, accepted as a clear.
  if (patch.agent_type != null) body.agent_type = patch.agent_type;
  if (patch.voice_id != null) body.voice_id = patch.voice_id;

  for (const key of [
    'enable_recording',
    'user_idle_enabled',
    'extraction_enabled',
    'voicemail_detection_enabled',
    'screener_handling_enabled',
    'end_call_enabled',
    'transfer_enabled',
  ] as const) {
    const value = patch[key];
    if (value != null) body[key] = value;
  }

  for (const key of [
    'intro_message',
    'voicemail_message',
    'end_call_message',
    'end_call_instructions',
    'transfer_number',
    'transfer_message',
    'transfer_instructions',
  ] as const) {
    if (key in patch) body[key] = orNull(patch[key] ?? '');
  }

  return body;
}
