import { describe, expect, it } from 'vitest';
import { templateScope } from '@/lib/actions/scope';
import type { LifecycleHook } from '@/lib/types';

/**
 * What a `{{path}}` in an action's input may name, by stage.
 *
 * The same failure the prompt editor's registry exists to prevent, one surface
 * over: a template naming something that does not exist is **not an error
 * anywhere**. The platform renders it as an empty string, on every call, with
 * no validation error and no log line. So the picker's job is to offer only
 * what will actually be there — and, just as much, to *withhold* what will
 * not, because an offered name is a promise.
 */

function lookup(overrides: Partial<LifecycleHook> = {}): LifecycleHook {
  return {
    id: 'h1',
    stage: 'pre_call',
    position: 0,
    name: 'Leads sheet',
    source: 'google_sheets · lookup_row',
    expose_as: 'lead',
    supplies: ['lead', 'business_name'],
    required: false,
    timeout_ms: null,
    enabled: true,
    owned: true,
    tool_slug: 'google_sheets',
    tool_fn: 'lookup_row',
    input: {
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Leads',
      columns: [
        { header: 'Business', variable: 'business_name' },
        { header: 'Owner', variable: 'owner_name' },
      ],
    },
    ...overrides,
  };
}

const paths = (groups: ReturnType<typeof templateScope>) =>
  groups.flatMap((group) => group.items.map((item) => item.path));

describe('every stage', () => {
  it('offers the call-time fields', () => {
    const all = paths(templateScope({ stage: 'pre_call', variables: [], preCallHooks: [] }));

    expect(all).toContain('callee_phone');
    expect(all).toContain('session_id');
    expect(all).toContain('agent_name');
  });

  it('offers the agent’s own declared variables', () => {
    const all = paths(
      templateScope({ stage: 'pre_call', variables: ['contact_name'], preCallHooks: [] }),
    );

    expect(all).toContain('contact_name');
  });

  it('lists a variable once, however many times the agent declares it', () => {
    const groups = templateScope({
      stage: 'pre_call',
      variables: ['contact_name', 'contact_name'],
      preCallHooks: [],
    });

    expect(paths(groups).filter((path) => path === 'contact_name')).toHaveLength(1);
  });
});

describe('what earlier pre-call actions supply', () => {
  it('offers the whole result under its expose-as name', () => {
    const all = paths(
      templateScope({ stage: 'pre_call', variables: [], preCallHooks: [lookup()] }),
    );

    expect(all).toContain('pre_call.lead');
  });

  it('offers each column the lookup maps, flattened as the platform writes it', () => {
    const all = paths(
      templateScope({ stage: 'pre_call', variables: [], preCallHooks: [lookup()] }),
    );

    // The platform lifts declared columns to the top level, so the bare name
    // is the working form — the same rule the prompt editor's picker follows.
    expect(all).toContain('business_name');
    expect(all).toContain('owner_name');
  });

  it('offers nothing from an action whose input the workspace cannot read', () => {
    // An unowned row carries no `input`, so its columns are unknown. Guessing
    // them from `supplies` would be offering names that may not be there.
    const all = paths(
      templateScope({
        stage: 'pre_call',
        variables: [],
        preCallHooks: [lookup({ owned: false, input: undefined })],
      }),
    );

    expect(all).not.toContain('business_name');
  });

  it('offers nothing from an action that is switched off', () => {
    // It does not run, so nothing it would supply exists on the call.
    const all = paths(
      templateScope({
        stage: 'pre_call',
        variables: [],
        preCallHooks: [lookup({ enabled: false })],
      }),
    );

    expect(all).not.toContain('business_name');
    expect(all).not.toContain('pre_call.lead');
  });
});

describe('after the call', () => {
  it('offers the extraction keys the agent declares', () => {
    const all = paths(
      templateScope({
        stage: 'post_call',
        variables: [],
        preCallHooks: [],
        extractionKeys: ['callback_at', 'email'],
      }),
    );

    expect(all).toContain('extraction.callback_at');
    expect(all).toContain('extraction.email');
  });

  it('offers what the call produced', () => {
    const all = paths(templateScope({ stage: 'post_call', variables: [], preCallHooks: [] }));

    expect(all).toContain('duration_secs');
    expect(all).toContain('transcript_summary');
    expect(all).toContain('recording_url');
  });

  it('keeps the declared variables and the whole lookup result', () => {
    const all = paths(
      templateScope({ stage: 'post_call', variables: ['contact_name'], preCallHooks: [lookup()] }),
    );

    expect(all).toContain('contact_name');
    expect(all).toContain('pre_call.lead');
  });

  it('offers a lookup’s columns under its result, never as bare names', () => {
    // The platform flattens columns into the PRE-call scope only. A post-call
    // template is rendered from `session.variables` + `pre_call` + extraction
    // (`buildPostCallScope`), so a bare `{{business_name}}` renders empty
    // there. Seen on a real call on 2026-09-25: the email subject read
    // "call summary for " with the name missing.
    const all = paths(
      templateScope({ stage: 'post_call', variables: [], preCallHooks: [lookup()] }),
    );

    expect(all).toContain('pre_call.lead.business_name');
    expect(all).toContain('pre_call.lead.owner_name');
    expect(all).not.toContain('business_name');
    expect(all).not.toContain('owner_name');
  });

  it('offers no columns from a lookup that is not exposed under a name', () => {
    // The platform keeps a result in `pre_call` only under its expose-as
    // name. Without one, nothing of it survives to the post-call scope.
    const all = paths(
      templateScope({
        stage: 'post_call',
        variables: [],
        preCallHooks: [lookup({ expose_as: null })],
      }),
    );

    expect(all).not.toContain('business_name');
    expect(all.some((path) => path.startsWith('pre_call.'))).toBe(false);
  });

  it('drops a declared variable that a pre-call action fills in', () => {
    // `session.variables` holds only what the caller passed. A name a lookup
    // fills in reached the prompt through the pre-call resolved variables,
    // which the post-call scope never reads — so a bare `{{business_name}}`
    // renders empty (or the caller's value) even when the agent declares it.
    const all = paths(
      templateScope({
        stage: 'post_call',
        variables: ['business_name', 'owner_name', 'lead', 'contact_name'],
        preCallHooks: [lookup()],
      }),
    );

    expect(all).not.toContain('business_name');
    expect(all).not.toContain('owner_name');
    expect(all).not.toContain('lead');
    expect(all).toContain('contact_name');
    expect(all).toContain('pre_call.lead.business_name');
  });

  it('keeps a declared variable whose only supplier is switched off', () => {
    // An action that is off fills nothing in, so the caller's value is the
    // only one there is — and `session.variables` does carry that.
    const all = paths(
      templateScope({
        stage: 'post_call',
        variables: ['business_name'],
        preCallHooks: [lookup({ enabled: false })],
      }),
    );

    expect(all).toContain('business_name');
  });

  it('offers only the call fields the post-call scope carries', () => {
    // `from_number`, `to_number` and `call_direction` live in the pre-call
    // resolved variables only; the post-call synthetic fields re-supply the
    // other four.
    const all = paths(templateScope({ stage: 'post_call', variables: [], preCallHooks: [] }));

    expect(all).toContain('caller_phone');
    expect(all).toContain('callee_phone');
    expect(all).toContain('session_id');
    expect(all).toContain('agent_name');
    expect(all).not.toContain('from_number');
    expect(all).not.toContain('to_number');
    expect(all).not.toContain('call_direction');
  });
});

describe('before the call', () => {
  it('offers no extraction, because the call has not happened', () => {
    const all = paths(
      templateScope({
        stage: 'pre_call',
        variables: [],
        preCallHooks: [],
        extractionKeys: ['callback_at'],
      }),
    );

    expect(all).not.toContain('extraction.callback_at');
  });

  it('offers every call field, which the pre-call scope carries in full', () => {
    const all = paths(templateScope({ stage: 'pre_call', variables: [], preCallHooks: [] }));

    expect(all).toContain('from_number');
    expect(all).toContain('to_number');
    expect(all).toContain('call_direction');
  });

  it('offers nothing the call produced, for the same reason', () => {
    const all = paths(templateScope({ stage: 'pre_call', variables: [], preCallHooks: [] }));

    expect(all).not.toContain('transcript_summary');
    expect(all).not.toContain('duration_secs');
  });
});

describe('the campaign context this dialer stamps', () => {
  it('offers the four reserved names at both stages', () => {
    for (const stage of ['pre_call', 'post_call'] as const) {
      const all = paths(templateScope({ stage, variables: [], preCallHooks: [] }));

      expect(all).toContain('pineyard_campaign_id');
      expect(all).toContain('pineyard_campaign_name');
      expect(all).toContain('pineyard_contact_id');
      expect(all).toContain('pineyard_attempt_no');
    }
  });

  it('says they are there only on outbound campaign calls', () => {
    const groups = templateScope({ stage: 'post_call', variables: [], preCallHooks: [] });
    const context = groups.find((group) => group.items.some((i) => i.path === 'pineyard_campaign_id'));

    // Nothing dialed an inbound call, so none of these exist on one. An
    // unqualified offer would have an inbound agent's sheet column write a
    // blank into every row, with nothing on screen to explain it.
    expect(context?.note).toMatch(/outbound campaign calls only/i);
  });
});

describe('the groups themselves', () => {
  it('drops a group with nothing in it rather than heading an empty list', () => {
    const groups = templateScope({ stage: 'pre_call', variables: [], preCallHooks: [] });

    expect(groups.every((group) => group.items.length > 0)).toBe(true);
    expect(groups.map((group) => group.label)).not.toContain('Variables');
  });

  it('ranks the agent’s own values above the platform’s', () => {
    const groups = templateScope({
      stage: 'post_call',
      variables: ['contact_name'],
      preCallHooks: [lookup()],
      extractionKeys: ['email'],
    });
    const at = (label: string) => groups.findIndex((group) => group.label === label);

    // The names somebody configured are the ones they are looking for; the
    // call-time and campaign fields are reference material.
    expect(at('Variables')).toBeLessThan(at('Call'));
    expect(at('Extraction')).toBeLessThan(at('Call'));
  });
});
