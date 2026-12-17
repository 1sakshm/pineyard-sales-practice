import { describe, expect, it } from 'vitest';
import { readPreview, stageLabel } from '@/lib/agents/direction-preview';

/**
 * The preview is read three ways — from its route, and as `details` on two
 * refusals — and a dialog that rendered half of one would be claiming the
 * other half is empty. So anything short of the whole shape is `null`.
 */

const side = (overrides: Record<string, unknown> = {}) => ({
  fingerprint: 'fp',
  replaced: 'inbound',
  fields: [{ field: 'prompt', label: 'System prompt', current: 'a', incoming: 'b' }],
  actions: { removed: [{ stage: 'pre_call', name: 'Look up', source: 'sheet' }], added: [], changed: [] },
  ...overrides,
});

const preview = (overrides: Record<string, unknown> = {}) => ({
  identical: false,
  keep_outbound: side(),
  keep_inbound: side({ replaced: 'outbound' }),
  ...overrides,
});

describe('readPreview', () => {
  it('reads the whole shape', () => {
    const read = readPreview(preview());
    expect(read?.keep_outbound.fingerprint).toBe('fp');
    expect(read?.keep_outbound.actions.removed).toEqual([
      { stage: 'pre_call', name: 'Look up', source: 'sheet' },
    ]);
  });

  it.each([
    ['nothing', undefined],
    ['an array', []],
    ['no identical flag', preview({ identical: undefined })],
    ['a side missing', preview({ keep_inbound: undefined })],
    ['a side with no fingerprint', preview({ keep_outbound: side({ fingerprint: undefined }) })],
    ['a side with an empty fingerprint', preview({ keep_outbound: side({ fingerprint: '' }) })],
    ['a side replacing nothing it names', preview({ keep_outbound: side({ replaced: 'both' }) })],
    ['a field with no incoming value', preview({ keep_outbound: side({ fields: [{ field: 'p', label: 'P', current: 'a' }] }) })],
    ['actions missing a list', preview({ keep_outbound: side({ actions: { removed: [], added: [] } }) })],
    ['an action with no name', preview({ keep_outbound: side({ actions: { removed: [{ stage: 'pre_call' }], added: [], changed: [] } }) })],
  ])('refuses %s', (_, value) => {
    expect(readPreview(value)).toBeNull();
  });
});

describe('stageLabel', () => {
  it('names the two stages the way the call actions panel does', () => {
    expect(stageLabel('pre_call')).toBe('Before the call');
    expect(stageLabel('POST_CALL')).toBe('After the call');
  });

  it('shows a stage it does not know as sent', () => {
    expect(stageLabel('mid_call')).toBe('mid_call');
  });
});
