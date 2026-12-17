import { describe, expect, it } from 'vitest';
import { buildRegistry, MAX_AGENT_VARIABLES } from '@/lib/variables/registry';
import { planDeclaration } from '@/lib/variables/declare';

/**
 * What a save will register, decided once and used twice — the notice shown
 * while writing and the payload sent on save read the same function, so the
 * screen cannot promise something the request does not do.
 */

const noHooks = buildRegistry({ variables: [], hooks: [] });
const withDeclared = (declared: string[]) => buildRegistry({ variables: declared, hooks: [] });

describe('planDeclaration', () => {
  it('registers a placeholder the agent does not declare', () => {
    const plan = planDeclaration(['Hi {{order_id}}'], [], noHooks);

    expect(plan.added).toEqual(['order_id']);
    expect(plan.variables).toEqual(['order_id']);
  });

  it('keeps what the agent already declares, in front', () => {
    const plan = planDeclaration(['Hi {{order_id}}'], ['name'], withDeclared(['name']));

    expect(plan.variables).toEqual(['name', 'order_id']);
    expect(plan.added).toEqual(['order_id']);
  });

  it('adds nothing when the prompt references nothing new', () => {
    const plan = planDeclaration(['Hi {{name}}'], ['name'], withDeclared(['name']));

    expect(plan.added).toEqual([]);
    expect(plan.variables).toEqual(['name']);
  });

  /**
   * The whole reason this runs in the browser rather than on the server: only
   * this side can see the agent's pre-call actions, and a name an action
   * already supplies must not be declared as a per-call variable.
   */
  it('never registers a name a pre-call action supplies', () => {
    const registry = buildRegistry({
      variables: [],
      hooks: [
        {
          id: 'h1',
          stage: 'pre_call',
          position: 0,
          name: 'Leads sheet',
          source: 'google_sheets · lookup_row',
          expose_as: 'lead',
          supplies: ['lead', 'business_name'],
          declares_fields: true,
          required: false,
          timeout_ms: null,
          enabled: true,
        },
      ],
    });

    expect(planDeclaration(['Hi {{business_name}}'], [], registry).added).toEqual([]);
  });

  /**
   * `null` is "the actions are not known yet". Declaring from an unknown
   * registry is exactly how a hook-backed name gets registered as a per-call
   * variable — so the plan does nothing at all and the save carries no
   * `variables` key.
   */
  it('registers nothing while the actions are unknown', () => {
    const plan = planDeclaration(['Hi {{order_id}}'], ['name'], null);

    expect(plan.added).toEqual([]);
    expect(plan.variables).toEqual(['name']);
    expect(plan.unknown).toBe(true);
  });

  describe('the variable ceiling', () => {
    const full = Array.from({ length: MAX_AGENT_VARIABLES }, (_, i) => `v${i}`);

    it('registers nothing and names what it left out', () => {
      const plan = planDeclaration(['Hi {{extra}}'], full, withDeclared(full));

      expect(plan.added).toEqual([]);
      expect(plan.dropped).toEqual(['extra']);
      // Unchanged, so the save sends no variables key at all rather than a
      // list the platform would refuse wholesale.
      expect(plan.variables).toEqual(full);
    });

    it('registers what fits and names the rest', () => {
      const nearly = full.slice(0, MAX_AGENT_VARIABLES - 1);
      const plan = planDeclaration(['{{a}} {{b}}'], nearly, withDeclared(nearly));

      expect(plan.added).toEqual(['a']);
      expect(plan.dropped).toEqual(['b']);
      expect(plan.variables).toHaveLength(MAX_AGENT_VARIABLES);
    });
  });
});
