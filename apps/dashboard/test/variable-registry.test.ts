import { describe, expect, it } from 'vitest';
import type { LifecycleHook } from '@/lib/types';
import {
  buildRegistry,
  extractPlaceholders,
  findAddablePlaceholders,
  resolvePlaceholder,
} from '@/lib/variables/registry';

/**
 * What a `{{placeholder}}` will actually resolve to at call time.
 *
 * Pure, and tested without a DOM, for the reason `dialing-window.ts` and
 * `retry-policy.ts` are: inside the editor these rules would only be reachable
 * through a render, which is how a rule acquires a second, different copy.
 *
 * Every case here is a way the editor can name the WRONG source — which is
 * worse than naming none, because a confident pill is what stops somebody
 * looking further.
 */

const hook = (over: Partial<LifecycleHook> = {}): LifecycleHook => ({
  id: 'h1',
  stage: 'pre_call',
  position: 0,
  name: 'Leads sheet',
  source: 'google_sheets · lookup_row',
  expose_as: 'lead',
  supplies: ['lead'],
  required: false,
  timeout_ms: null,
  enabled: true,
  declares_fields: true,
  ...over,
});

const registryOf = (variables: string[], hooks: LifecycleHook[] | undefined) =>
  buildRegistry({ variables, hooks });

describe('which hooks count', () => {
  it('ignores a post-call hook', () => {
    // It runs after the call is over and supplies it nothing.
    const r = registryOf([], [hook({ stage: 'post_call', supplies: ['lead', 'notes'] })]);

    expect(r.hasPreCallHooks).toBe(false);
    expect(resolvePlaceholder(r, 'notes').kind).toBe('unknown');
  });

  it('ignores a hook that is switched off', () => {
    const r = registryOf([], [hook({ enabled: false, supplies: ['lead', 'notes'] })]);

    expect(r.hasPreCallHooks).toBe(false);
  });

  /**
   * `enabled` is nullable on the wire and null means the backend did not say.
   * The Variables tab already reads that as enabled; disagreeing here would
   * have one surface call a variable hook-backed while the other calls it
   * undefined.
   */
  it('treats an unstated enabled as enabled', () => {
    const r = registryOf([], [hook({ enabled: null })]);

    expect(r.hasPreCallHooks).toBe(true);
  });
});

describe('what a hook declares', () => {
  /**
   * The backend folds `expose_as` INTO `supplies`, so the whole-result name
   * and the flattened column names arrive in one list. Subtracting it back out
   * is what keeps `{{lead}}` (the whole object, as JSON) distinct from
   * `{{business_name}}` (one flattened column) — two different renderings.
   */
  it('separates the flattened columns from the whole-result name', () => {
    const r = registryOf([], [hook({ supplies: ['lead', 'business_name', 'city'] })]);

    expect(resolvePlaceholder(r, 'business_name').kind).toBe('hook');
    expect(resolvePlaceholder(r, 'lead').kind).toBe('hook-unverified');
  });

  it('resolves a bare declared column to the hook that produces it', () => {
    const r = registryOf([], [hook({ supplies: ['lead', 'business_name'] })]);
    const res = resolvePlaceholder(r, 'business_name');

    expect(res.kind).toBe('hook');
    expect(res.hook?.name).toBe('Leads sheet');
  });

  /**
   * The backend flattens declared columns to the top level, so on a name
   * collision the hook's value is what the agent actually receives. Reporting
   * "per-call value" here would name the source that loses.
   */
  it('ranks a hook column above a per-call variable of the same name', () => {
    const r = registryOf(['business_name'], [hook({ supplies: ['lead', 'business_name'] })]);
    const res = resolvePlaceholder(r, 'business_name');

    expect(res.kind).toBe('hook');
    expect(res.sourceLabel).toContain('overrides');
  });

  it('names the later hook when two declare the same column', () => {
    const r = registryOf(
      [],
      [
        hook({ id: 'a', name: 'First', position: 0, expose_as: 'a', supplies: ['a', 'shared'] }),
        hook({ id: 'b', name: 'Second', position: 1, expose_as: 'b', supplies: ['b', 'shared'] }),
      ],
    );

    expect(resolvePlaceholder(r, 'shared').hook?.name).toBe('Second');
  });
});

describe('a source that cannot enumerate its fields', () => {
  /**
   * The distinction the backend now carries as `declares_fields`. A sheet
   * lookup returns exactly its configured columns, so a field absent from that
   * list is a genuine typo that renders empty. A CRM or store lookup returns
   * the raw upstream object, so the same absence proves nothing.
   *
   * Collapsing the two is wrong in both directions: into `hook` hides real
   * typos, into `unknown` flags every working reference.
   */
  it('cannot confirm a field, but does not call it a typo', () => {
    const r = registryOf([], [hook({ declares_fields: false, supplies: ['lead'] })]);

    expect(resolvePlaceholder(r, 'lead.first_name').kind).toBe('hook-unverified');
  });

  it('calls an undeclared field on an enumerating source a typo', () => {
    const r = registryOf([], [hook({ declares_fields: true, supplies: ['lead', 'city'] })]);
    const res = resolvePlaceholder(r, 'lead.first_name');

    expect(res.kind).toBe('unknown');
    // No hook is named: a red "renders empty" pill whose tooltip credits a
    // source would be telling the reader it resolves.
    expect(res.hook).toBeUndefined();
  });

  it('confirms a declared field on an enumerating source', () => {
    const r = registryOf([], [hook({ declares_fields: true, supplies: ['lead', 'city'] })]);

    expect(resolvePlaceholder(r, 'lead.city').kind).toBe('hook');
  });

  /**
   * Deploy skew: this app ships ahead of the backend, so the field can be
   * absent. Absent must degrade to "cannot confirm" — the direction that
   * neither hides a typo behind a confident pill nor paints every working
   * reference red.
   */
  it('degrades to unverified when the backend has not shipped the field', () => {
    const bare = { ...hook(), declares_fields: undefined };
    const r = registryOf([], [bare]);

    expect(resolvePlaceholder(r, 'lead.anything').kind).toBe('hook-unverified');
  });
});

describe('names the platform supplies', () => {
  it('reports a call-time field as built-in once a pre-call hook exists', () => {
    const r = registryOf([], [hook()]);

    expect(resolvePlaceholder(r, 'agent_name').kind).toBe('builtin');
  });

  /**
   * These arrive inside the initial variables, which a flattened hook column
   * overwrites — so a sheet mapping a column to `agent_name` wins. A flat list
   * would give it a confident "Built-in" pill while the runtime renders the
   * sheet value: the editor naming the loser.
   */
  it('ranks a call-time field BELOW a hook column of the same name', () => {
    const r = registryOf([], [hook({ supplies: ['lead', 'agent_name'] })]);

    expect(resolvePlaceholder(r, 'agent_name').kind).toBe('hook');
  });

  /** The platform keys are spread last, so they beat a column of the same name. */
  it('ranks pre_call_degraded ABOVE a hook column of the same name', () => {
    const r = registryOf([], [hook({ supplies: ['lead', 'pre_call_degraded'] })]);

    expect(resolvePlaceholder(r, 'pre_call_degraded').kind).toBe('builtin');
  });

  /**
   * The platform adds these keys only when a pre-call hook runs at all.
   * Treating them as always-valid suppresses a genuine "renders empty" warning
   * on an agent that has none.
   */
  it('does not claim a call-time field exists with no pre-call hooks', () => {
    const r = registryOf([], []);

    expect(resolvePlaceholder(r, 'agent_name').kind).toBe('unknown');
  });
});

describe('a plain per-call variable', () => {
  it('resolves when no hook claims the name', () => {
    const r = registryOf(['callee_name'], [hook()]);

    expect(resolvePlaceholder(r, 'callee_name').kind).toBe('manual');
  });

  it('is unknown when nothing declares it', () => {
    const r = registryOf([], [hook()]);
    const res = resolvePlaceholder(r, 'faq_parking');

    expect(res.kind).toBe('unknown');
    expect(res.sourceLabel).toContain('renders empty');
  });
});

describe('hooks still loading', () => {
  /**
   * `undefined` is the in-flight state. The registry degrades to "no hook
   * sources" rather than throwing — and the caller must not render pills off
   * it, or every valid sheet reference flashes red on page load.
   */
  it('builds a registry with no hook sources rather than throwing', () => {
    const r = registryOf(['name'], undefined);

    expect(r.hasPreCallHooks).toBe(false);
    expect(resolvePlaceholder(r, 'name').kind).toBe('manual');
  });
});

describe('extractPlaceholders', () => {
  it('reads bare and dotted names, de-duplicated, in order', () => {
    expect(extractPlaceholders('{{b}} {{lead.first_name}} {{b}} {{ a }}')).toEqual([
      'b',
      'lead.first_name',
      'a',
    ]);
  });

  it('ignores text that is not a legal placeholder', () => {
    expect(extractPlaceholders('{{9lives}} {{with space}} {{}}')).toEqual([]);
  });
});

describe('findAddablePlaceholders', () => {
  /**
   * The trap this whole mechanism exists to avoid. Declaring a hook-backed
   * name as a per-call variable converts a visible "renders empty" warning
   * into a confident per-call pill that nothing ever fills.
   */
  it('never offers a name a hook already produces', () => {
    const r = registryOf([], [hook({ supplies: ['lead', 'business_name'] })]);

    expect(findAddablePlaceholders(['Hi {{business_name}}'], r)).toEqual([]);
  });

  it('offers a genuinely undefined name', () => {
    const r = registryOf([], [hook()]);

    expect(findAddablePlaceholders(['Hi {{faq_parking}}'], r)).toEqual(['faq_parking']);
  });

  /** The backend refuses a dotted name, so offering one produces a failed save. */
  it('never offers a dotted name', () => {
    const r = registryOf([], [hook()]);

    expect(findAddablePlaceholders(['Hi {{lead.first_name}}'], r)).toEqual([]);
  });

  /**
   * Even on an agent with no hooks, where they currently resolve to nothing:
   * declaring one buys nothing, because the moment a hook exists the platform
   * overwrites it with the platform value.
   */
  it('never offers a platform name, hooks or not', () => {
    const r = registryOf([], []);

    expect(findAddablePlaceholders(['{{agent_name}} {{pre_call_degraded}}'], r)).toEqual([]);
  });

  it('offers a name only once across several texts', () => {
    const r = registryOf([], []);

    expect(findAddablePlaceholders(['Hi {{x}}', 'Bye {{x}}'], r)).toEqual(['x']);
  });

  it('does not re-offer something already declared', () => {
    const r = registryOf(['x'], []);

    expect(findAddablePlaceholders(['Hi {{x}}'], r)).toEqual([]);
  });
});
