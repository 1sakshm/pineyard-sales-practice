import { describe, expect, it } from 'vitest';
import {
  readDestinations,
  readExtraction,
  toFormValues,
  toUpdate,
} from '@/components/agents/agent-form';
import type { AgentDetail } from '@/lib/types';

/**
 * The mapping between what the platform stores and what the form holds.
 *
 * Two claims are easy to get wrong and expensive to get wrong: an unset value
 * must not become a default, and an emptied field must clear rather than store
 * an empty string the agent would then speak.
 */

function agent(config: Record<string, unknown> | null): AgentDetail {
  return {
    id: 'a-1',
    name: 'Reception',
    agent_type: 'inbound',
    status: 'active',
    voice: 'Anisha',
    language: 'en',
    document_count: 2,
    last_synced_at: null,
    variables: [],
    config,
  };
}

describe('toFormValues', () => {
  it('keeps an unset switch unset rather than defaulting it to off', () => {
    const values = toFormValues(agent({ prompt: 'Hi' }));

    // `false` here would tell the reader recording is switched off, which is a
    // different claim from "nobody has ever configured it".
    expect(values.enable_recording).toBeNull();
    expect(values.transfer_enabled).toBeNull();
  });

  it('preserves a switch that is genuinely off', () => {
    const values = toFormValues(agent({ enable_recording: false }));

    expect(values.enable_recording).toBe(false);
  });

  it('reads the voice id from the config, not the display name from the row', () => {
    const values = toFormValues(agent({ voice_id: 'voice-uuid-1' }));

    // The row carries a resolved name for display; the update payload needs
    // the id, and confusing the two silently changes the agent's voice.
    expect(values.voice_id).toBe('voice-uuid-1');
  });

  it('falls back to the agent row\'s voice_id when the config snapshot has none', () => {
    const values = toFormValues({ ...agent({}), voice_id: 'row-voice' });
    expect(values.voice_id).toBe('row-voice');
  });

  it('survives an agent with no config snapshot at all', () => {
    const values = toFormValues(agent(null));

    expect(values.prompt).toBe('');
    expect(values.enable_recording).toBeNull();
  });
});

describe('toUpdate', () => {
  it('emits only the keys it was given', () => {
    expect(toUpdate({ prompt: 'new' })).toEqual({ prompt: 'new' });
  });

  it('clears an emptied text field rather than storing an empty string', () => {
    // An empty greeting stored as "" is a line the agent tries to speak.
    expect(toUpdate({ intro_message: '   ' })).toEqual({ intro_message: null });
  });

  it('keeps a text field that has real content', () => {
    expect(toUpdate({ intro_message: 'Hello' })).toEqual({ intro_message: 'Hello' });
  });

  it('passes a false switch through as false, not as absent', () => {
    expect(toUpdate({ enable_recording: false })).toEqual({ enable_recording: false });
  });

  it('emits nothing for an empty patch, which the backend rejects on purpose', () => {
    expect(toUpdate({})).toEqual({});
  });
});

/**
 * The two structured fields.
 *
 * They are held in the form as **serialized JSON strings**, not as objects.
 * `useDirtyForm` compares arrays one level deep with `Object.is`, which is
 * correct for the string arrays it was written for and wrong for arrays of
 * objects — every render would report the catalogue as changed, arming Save
 * with nothing to save. Deepening that comparison would touch every form in
 * the app; serializing at this boundary keeps it exactly as cheap and exactly
 * as correct.
 */
describe('transfer destinations', () => {
  const destination = {
    key: 'sales_desk',
    label: 'Sales desk',
    number: '+919876543210',
    llmDescription: 'Pricing and new business.',
  };

  it('reads a stored catalogue', () => {
    const values = toFormValues(agent({ transfer_destinations: [destination] }));

    expect(readDestinations(values)).toEqual([destination]);
  });

  it('reads an absent catalogue as an empty list', () => {
    expect(readDestinations(toFormValues(agent({})))).toEqual([]);
  });

  it('reads a malformed catalogue as an empty list rather than throwing', () => {
    expect(readDestinations(toFormValues(agent({ transfer_destinations: 'oops' })))).toEqual([]);
  });

  it('is not dirty after a round trip with no edit', () => {
    const config = { transfer_destinations: [destination] };

    // Two separate reads of the same config must produce the same form value,
    // or the page opens already dirty and the unsaved-work guard fires on a
    // reader who has typed nothing.
    expect(toFormValues(agent(config)).transfer_destinations).toBe(
      toFormValues(agent(config)).transfer_destinations,
    );
  });

  it('sends the catalogue when it changed', () => {
    const patch = { transfer_destinations: JSON.stringify([destination]) };

    expect(toUpdate(patch).transfer_destinations).toEqual([destination]);
  });

  /**
   * An emptied catalogue is `[]`, never `null` and never omitted. Omitting it
   * would make emptying the catalogue silently do nothing — the reader deletes
   * every destination, presses Save, and the agent keeps routing by them.
   */
  it('sends an empty array when the catalogue was emptied', () => {
    expect(toUpdate({ transfer_destinations: '[]' })).toEqual({ transfer_destinations: [] });
  });

  it('omits the catalogue entirely when it was not touched', () => {
    expect(toUpdate({ prompt: 'new' })).not.toHaveProperty('transfer_destinations');
  });
});

describe('extraction config', () => {
  const config = {
    prompt: 'Extract the caller intent.',
    keys: [{ name: 'intent', type: 'string' as const }],
    inlineEnabled: true,
  };

  it('reads a stored config', () => {
    expect(readExtraction(toFormValues(agent({ extraction_config: config })))).toEqual(config);
  });

  it('reads an absent config as null', () => {
    expect(readExtraction(toFormValues(agent({})))).toBeNull();
  });

  it('sends the config when it changed', () => {
    expect(toUpdate({ extraction_config: JSON.stringify(config) }).extraction_config).toEqual(
      config,
    );
  });

  it('sends null when the config was cleared', () => {
    expect(toUpdate({ extraction_config: 'null' })).toEqual({ extraction_config: null });
  });

  it('omits the config entirely when it was not touched', () => {
    expect(toUpdate({ prompt: 'new' })).not.toHaveProperty('extraction_config');
  });

  /** A separate question from the config, and never collapsed into it. */
  it('sends extraction_enabled independently', () => {
    expect(toUpdate({ extraction_enabled: true })).toEqual({ extraction_enabled: true });
  });
});

/**
 * Removed from this surface. The backend no longer accepts them either, so a
 * control here would report success and change nothing.
 */
describe('the removed knowledge-base fields', () => {
  it.each(['kb_threshold', 'kb_include_summaries', 'kb_result_format'])(
    'does not read %s out of the config',
    (field) => {
      expect(toFormValues(agent({ [field]: 'high' }))).not.toHaveProperty(field);
    },
  );

  it.each(['kb_threshold', 'kb_include_summaries', 'kb_result_format'])(
    'does not send %s even if a stale patch carries one',
    (field) => {
      expect(toUpdate({ prompt: 'new', [field]: 'high' } as never)).toEqual({ prompt: 'new' });
    },
  );
});
