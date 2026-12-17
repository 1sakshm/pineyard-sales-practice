import { describe, expect, it } from 'vitest';
import type { LifecycleHook } from '@/lib/types';
import { buildRegistry } from '@/lib/variables/registry';
import { BUILTIN_GROUP, PER_CALL_GROUP, buildMentionItems } from '@/lib/variables/mention-items';

/**
 * What the `@` key offers.
 *
 * The list this replaces read only the agent's declared per-call variables, so
 * a field produced by a pre-call action could not be inserted at all — the
 * author had to know the exact name and type it by hand. That is how an agent
 * comes to reference a column that resolves to nothing: the picker offers no
 * way to name it, and the obvious fallback (declaring it as a per-call
 * variable) silences the warning without supplying a value.
 */

const hook = (over: Partial<LifecycleHook> = {}): LifecycleHook => ({
  id: 'h1',
  stage: 'pre_call',
  position: 0,
  name: 'Leads sheet',
  source: 'google_sheets · lookup_row',
  expose_as: 'lead',
  supplies: ['lead', 'business_name', 'city'],
  required: false,
  timeout_ms: null,
  enabled: true,
  declares_fields: true,
  ...over,
});

const items = (query: string, variables: string[], hooks: LifecycleHook[] | undefined) =>
  buildMentionItems(query, variables, hooks === undefined ? null : buildRegistry({ variables, hooks }));

describe('buildMentionItems', () => {
  it('offers action fields — the thing the old list could not do', () => {
    const names = items('', [], [hook()]).map((i) => i.name);

    expect(names).toContain('business_name');
    expect(names).toContain('city');
  });

  /** An already-configured source beats whatever a caller happens to pass. */
  it('ranks action groups above per-call values', () => {
    const groups = items('', ['callee_name'], [hook()]).map((i) => i.group);

    expect(groups.indexOf('From Leads sheet')).toBeLessThan(groups.indexOf(PER_CALL_GROUP));
  });

  it('lists a shadowed name once, under the action that wins', () => {
    const listed = items('', ['business_name'], [hook()]).filter((i) => i.name === 'business_name');

    expect(listed).toHaveLength(1);
    expect(listed[0]!.group).toBe('From Leads sheet');
  });

  it('filters every group by the query', () => {
    const names = items('bus', ['callee_name'], [hook()]).map((i) => i.name);

    expect(names).toEqual(['business_name']);
  });

  it('carries a colour slot for action items only', () => {
    const all = items('', ['callee_name'], [hook()]);

    expect(all.find((i) => i.name === 'business_name')?.swatch).toBeTypeOf('number');
    expect(all.find((i) => i.name === 'callee_name')?.swatch).toBeUndefined();
  });

  it('offers the platform names once a pre-call action exists', () => {
    const names = items('', [], [hook()]).map((i) => i.name);

    expect(names).toContain('agent_name');
    expect(names).toContain('pre_call_degraded');
  });

  /** With no pre-call action these names do not exist, so offering them lies. */
  it('offers no platform names when the agent has no pre-call action', () => {
    const names = items('', [], []).map((i) => i.name);

    expect(names).not.toContain('agent_name');
    expect(names).not.toContain('pre_call_degraded');
  });

  it('lists a platform name shadowed by an action column only under the action', () => {
    const listed = items('', [], [hook({ supplies: ['lead', 'agent_name'] })]).filter(
      (i) => i.name === 'agent_name',
    );

    expect(listed).toHaveLength(1);
    expect(listed[0]!.group).toBe('From Leads sheet');
  });

  it('gives the platform names no colour slot — they are not action output', () => {
    const found = items('', [], [hook()]).find((i) => i.name === 'agent_name');

    expect(found?.group).toBe(BUILTIN_GROUP);
    expect(found?.swatch).toBeUndefined();
  });

  /**
   * The create page has no agent and no actions read yet. Falling back to the
   * declared variables beats an empty list, which reads as "this agent has no
   * variables" rather than "we do not know yet".
   */
  it('falls back to the declared variables when there is no registry', () => {
    const names = items('', ['callee_name'], undefined).map((i) => i.name);

    expect(names).toEqual(['callee_name']);
  });

  /** The dotted form stays typeable; the flattened one is what resolves. */
  it('does not offer dotted forms', () => {
    const names = items('', [], [hook()]).map((i) => i.name);

    expect(names.some((n) => n.includes('.'))).toBe(false);
  });
});
