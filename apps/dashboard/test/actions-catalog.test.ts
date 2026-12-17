import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionSources, sourceFor } from '@/lib/actions/catalog';

/**
 * What the add-action modal may offer, and when.
 *
 * One array is the whole catalogue, which is what makes two things cheap: a
 * source can be withheld until the platform release that runs it is out, and
 * a stage can never be offered a source that would 422 on submit.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('what a stage may run', () => {
  it('offers the sheet lookup before a call and never after it', () => {
    const pre = actionSources('pre_call').map((source) => source.id);
    const post = actionSources('post_call').map((source) => source.id);

    expect(pre).toContain('google_sheets:lookup_row');
    // The platform's own stage rule. Offered post-call it would be a form
    // whose every submit is refused, with nothing on screen saying why.
    expect(post).not.toContain('google_sheets:lookup_row');
  });

  it('offers the two appends after a call and never before it', () => {
    const pre = actionSources('pre_call').map((source) => source.id);
    const post = actionSources('post_call').map((source) => source.id);

    expect(post).toContain('google_sheets:append_extraction');
    expect(post).toContain('google_sheets:append_row');
    expect(pre).not.toContain('google_sheets:append_extraction');
    expect(pre).not.toContain('google_sheets:append_row');
  });

  it('offers a function at both stages, because the platform runs it at both', () => {
    expect(actionSources('pre_call').map((s) => s.id)).toContain('function');
    expect(actionSources('post_call').map((s) => s.id)).toContain('function');
  });
});

describe('the sources the platform has not shipped yet', () => {
  it('withholds Calendar and Gmail unless the flag is set', () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '');

    const ids = actionSources('post_call').map((source) => source.id);

    // Until the platform release lands these 422 on create. A card that
    // cannot work is worse than an absent one: it reads as a broken product
    // rather than as a feature that has not arrived.
    expect(ids).not.toContain('google_calendar:create_event');
    expect(ids).not.toContain('gmail:send_email');
  });

  it('offers them once the flag is set', () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '1');

    const ids = actionSources('post_call').map((source) => source.id);

    expect(ids).toContain('google_calendar:create_event');
    expect(ids).toContain('gmail:send_email');
  });

  it('keeps Sheets and functions available whatever the flag says', () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '');

    const ids = actionSources('post_call').map((source) => source.id);

    expect(ids).toContain('google_sheets:append_row');
    expect(ids).toContain('function');
  });
});

describe('looking a source up by what a saved hook carries', () => {
  it('finds it from the slug and fn the read returns', () => {
    expect(sourceFor('google_sheets', 'lookup_row')?.id).toBe('google_sheets:lookup_row');
  });

  it('reads a hook with no tool as the function source', () => {
    expect(sourceFor(null, null)?.id).toBe('function');
    expect(sourceFor(undefined, undefined)?.id).toBe('function');
  });

  it('finds a flag-gated source, so an already-saved one can still be edited', () => {
    vi.stubEnv('NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS', '');

    // The flag governs what may be ADDED. A hook that already exists — staff
    // created it, or the flag was on — must still render and open its form,
    // or turning the flag off makes a live action uneditable and unreadable.
    expect(sourceFor('google_calendar', 'create_event')?.id).toBe(
      'google_calendar:create_event',
    );
  });

  it('answers nothing for a source this build has never heard of', () => {
    expect(sourceFor('hubspot', 'create_deal')).toBeNull();
  });
});

describe('what each source needs before it can run', () => {
  it('marks the Google sources as needing a connection', () => {
    expect(sourceFor('google_sheets', 'lookup_row')?.needsConnection).toBe(true);
    expect(sourceFor('gmail', 'send_email')?.needsConnection).toBe(true);
  });

  it('marks a function as needing none', () => {
    // A function carries its own URL and headers. Asking for a Google account
    // before one could be configured would be a gate on the wrong thing.
    expect(sourceFor(null, null)?.needsConnection).toBe(false);
  });
});

describe('the fields a form draws', () => {
  it('names the sheet lookup’s required fields', () => {
    const fields = sourceFor('google_sheets', 'lookup_row')!.fields;
    const required = fields.filter((field) => field.required).map((field) => field.key);

    expect(required).toContain('spreadsheet_id');
    expect(required).toContain('sheet_name');
    expect(required).toContain('match_column');
  });

  it('defaults the lookup’s match value to the number being dialed', () => {
    const fields = sourceFor('google_sheets', 'lookup_row')!.fields;
    const match = fields.find((field) => field.key === 'match_value');

    // Matching the callee's phone is what a pre-call lookup is for in every
    // case anyone has asked for. A blank here is a form nobody can fill in
    // without knowing the template vocabulary first.
    expect(match?.initial).toBe('{{callee_phone}}');
  });
});
