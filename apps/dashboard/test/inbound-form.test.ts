import { describe, expect, it } from 'vitest';
import {
  missingRequiredInbound,
  toFormValues,
  toInboundFormValues,
  toUpdate,
} from '@/components/agents/agent-form';
import type { AgentDetail } from '@/lib/types';

/**
 * The inbound face is a second configuration on one agent, shaped exactly like
 * the first — the backend projects both through the same allow-list — minus
 * the three fields the face has no say over.
 */

describe('reading the face', () => {
  it('reads the face, not the parent', () => {
    const values = toInboundFormValues({
      prompt: 'Answer warmly.',
      intro_message: 'Thanks for calling.',
      voice_id: 'voice-inbound',
      enable_recording: true,
      max_call_duration_secs: 600,
    });

    expect(values.prompt).toBe('Answer warmly.');
    expect(values.intro_message).toBe('Thanks for calling.');
    expect(values.voice_id).toBe('voice-inbound');
    expect(values.enable_recording).toBe(true);
    expect(values.max_call_duration_secs).toBe(600);
  });

  it('keeps a never-configured switch null rather than off', () => {
    // `null` is "the platform has never been told either way", which the
    // switch rows render as Not set. Coercing it to false would invent a fact.
    expect(toInboundFormValues({ prompt: 'x' }).enable_recording).toBeNull();
  });

  it('reads a face that does not exist as empty values, not a crash', () => {
    const values = toInboundFormValues(null);

    expect(values.prompt).toBe('');
    expect(values.voice_id).toBeNull();
    expect(values.transfer_destinations).toBe('[]');
  });

  it('carries no name and no type, and its own extraction', () => {
    const values = toInboundFormValues({ prompt: 'x' });

    // The face's name tracks its parent's and `agent_type` is the parent's
    // filing label, so neither is editable here.
    expect(values).not.toHaveProperty('agent_name');
    expect(values).not.toHaveProperty('agent_type');
    // Extraction IS the face's own: it is per-persona on a BI agent, and the
    // backend's mirror is switched off in that mode rather than fighting it.
    expect(values).toHaveProperty('extraction_config');
  });
});

describe('writing the face', () => {
  it('emits only what was edited', () => {
    const body = toUpdate({ prompt: 'Answer warmly.', intro_message: 'Hi.' });

    expect(body).toEqual({ prompt: 'Answer warmly.', intro_message: 'Hi.' });
  });

  it('refuses an emptied prompt, which the platform rejects with a 400', () => {
    // The config write validates `prompt` as a non-empty string when present,
    // so an emptied box is a refused save waiting to happen rather than a way
    // to clear the field.
    expect(missingRequiredInbound({ prompt: '   ' })).toBe('Instructions cannot be empty.');
    expect(missingRequiredInbound({ prompt: 'Answer warmly.' })).toBeNull();
  });
});

describe('the parent still reads as it did', () => {
  function agent(config: Record<string, unknown> | null): AgentDetail {
    return {
      id: 'a1',
      name: 'Support',
      agent_type: 'outbound',
      status: 'active',
      voice: 'Anisha',
      language: 'en',
      document_count: 0,
      last_synced_at: null,
      voice_id: 'row-voice',
      variables: [],
      config,
    };
  }

  it('falls back to the agent row for a voice the snapshot omits', () => {
    // The live platform sends no voice_id in the config snapshot; the mirror
    // row carries it. The face has no such row, which is why only this side
    // has the fallback.
    expect(toFormValues(agent({ prompt: 'x' })).voice_id).toBe('row-voice');
    expect(toFormValues(agent({ prompt: 'x', voice_id: 'snapshot-voice' })).voice_id).toBe(
      'snapshot-voice',
    );
  });

  it('still carries the three fields the face does not', () => {
    const values = toFormValues(agent({ prompt: 'x' }));

    expect(values.agent_name).toBe('Support');
    expect(values.agent_type).toBe('outbound');
    expect(values.extraction_config).toBe('null');
  });
});
