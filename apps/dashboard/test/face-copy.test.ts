import { describe, expect, it, vi } from 'vitest';
import { FIELDS_BY_TAB, applyTabValues, copyTabValues } from '@/lib/agents/face-copy';
import type { AgentFormValues } from '@/components/agents/agent-form';

/**
 * The field map behind the Copy button on a bi-directional agent.
 *
 * Pure, so the claim "a tab copies exactly its own fields and nothing else"
 * can be pinned without a DOM. Copying one key too many overwrites a field on
 * a tab the reader is not looking at; copying one too few leaves the two
 * personas quietly disagreeing about a setting the button said it copied.
 */

const OUTBOUND: AgentFormValues = {
  agent_name: 'Pratibha',
  agent_type: 'outbound',
  voice_id: 'voice-out',
  prompt: 'Sell the thing.',
  intro_message: 'Hi there.',
  enable_recording: true,
  user_idle_enabled: false,
  extraction_enabled: true,
  max_call_duration_secs: 600,
  voicemail_detection_enabled: true,
  screener_handling_enabled: null,
  voicemail_message: 'Call us back.',
  end_call_enabled: true,
  end_call_message: 'Bye.',
  end_call_instructions: 'End when done.',
  transfer_enabled: false,
  transfer_number: '+911234567890',
  transfer_message: 'Transferring.',
  transfer_instructions: 'Transfer on request.',
  transfer_destinations: '[{"key":"sales","number":"+91111"}]',
  extraction_config: '{"prompt":"Extract.","keys":[],"inlineEnabled":true}',
};

const INSTRUCTIONS = ['prompt', 'intro_message'];
const SETTINGS = [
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
];
const EXTRACTION = ['extraction_enabled', 'extraction_config'];

describe('FIELDS_BY_TAB', () => {
  it('names exactly the fields each tab renders', () => {
    expect([...FIELDS_BY_TAB.instructions].sort()).toEqual([...INSTRUCTIONS].sort());
    expect([...FIELDS_BY_TAB.settings].sort()).toEqual([...SETTINGS].sort());
    expect([...FIELDS_BY_TAB.extraction].sort()).toEqual([...EXTRACTION].sort());
  });

  it('never names the two fields the face has no say over', () => {
    for (const fields of Object.values(FIELDS_BY_TAB)) {
      expect(fields).not.toContain('agent_name');
      expect(fields).not.toContain('agent_type');
    }
  });

  it('covers every face field once across the three tabs', () => {
    // A field on no tab could never be copied; one on two tabs would be
    // copied by a button whose label names the other tab.
    const all = Object.values(FIELDS_BY_TAB).flat();
    const { agent_name: _n, agent_type: _t, ...face } = OUTBOUND;
    expect([...all].sort()).toEqual(Object.keys(face).sort());
  });
});

describe('copyTabValues', () => {
  it('copies the instructions fields and nothing else', () => {
    expect(copyTabValues(OUTBOUND, 'instructions')).toEqual({
      prompt: 'Sell the thing.',
      intro_message: 'Hi there.',
    });
  });

  it('copies the settings fields and nothing else', () => {
    const copied = copyTabValues(OUTBOUND, 'settings');
    expect(Object.keys(copied).sort()).toEqual([...SETTINGS].sort());
    expect(copied).not.toHaveProperty('prompt');
    expect(copied).not.toHaveProperty('extraction_config');
    expect(copied.voice_id).toBe('voice-out');
    expect(copied.transfer_destinations).toBe(OUTBOUND.transfer_destinations);
  });

  it('copies the extraction fields and nothing else', () => {
    expect(copyTabValues(OUTBOUND, 'extraction')).toEqual({
      extraction_enabled: true,
      extraction_config: OUTBOUND.extraction_config,
    });
  });

  it('carries a null through rather than dropping the key', () => {
    // "Not set" on the source is a value the target should take too;
    // skipping it would leave the target's own setting in place under a
    // button that said it copied the tab.
    expect(copyTabValues(OUTBOUND, 'settings')).toHaveProperty('screener_handling_enabled', null);
  });

  it('never copies agent_name or agent_type', () => {
    for (const tab of ['instructions', 'settings', 'extraction'] as const) {
      const copied = copyTabValues(OUTBOUND, tab);
      expect(copied).not.toHaveProperty('agent_name');
      expect(copied).not.toHaveProperty('agent_type');
    }
  });

  it('returns nothing for a tab outside the three', () => {
    expect(copyTabValues(OUTBOUND, 'variables')).toEqual({});
    expect(copyTabValues(OUTBOUND, 'tools')).toEqual({});
  });
});

describe('applyTabValues', () => {
  it('sets each field of the tab once, with the source value, and reports the count', () => {
    const set = vi.fn();

    expect(applyTabValues(OUTBOUND, 'instructions', set)).toBe(2);

    expect(set).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenCalledWith('prompt', 'Sell the thing.');
    expect(set).toHaveBeenCalledWith('intro_message', 'Hi there.');
  });

  it('sets nothing for a tab outside the three', () => {
    const set = vi.fn();

    expect(applyTabValues(OUTBOUND, 'tools', set)).toBe(0);
    expect(set).not.toHaveBeenCalled();
  });
});
