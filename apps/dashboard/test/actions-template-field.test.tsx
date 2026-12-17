import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TemplateField } from '@/components/agents/actions/template-field';
import { scopeMentionItems, templateScope } from '@/lib/actions/scope';

/**
 * The field every templated value on an action form is typed into.
 *
 * It is the prompt editor's control, given a different vocabulary: `{{` opens
 * a list of what this stage can actually name, choosing one inserts a pill,
 * and `{{path}}` already in the field is parsed into the same pills. The wire
 * format is plain text with `{{path}}` intact, so nothing the form posts knows
 * the control exists.
 *
 * Not a second editor. The one difference that mattered — its suggestion list
 * and its pill colours were hardcoded to the prompt's registry — is now two
 * optional props, and every existing caller renders exactly as before.
 */

const scope = templateScope({
  stage: 'post_call',
  variables: ['contact_name'],
  preCallHooks: [],
  extractionKeys: ['callback_at'],
});

/** Every pill currently rendered; the mention node carries the captured path
 *  on `data-label`, which is also what it serializes back out. */
const pills = () => Array.from(document.querySelectorAll('span[data-label]'));

function mount(value: string) {
  const onChange = vi.fn();
  render(
    <TemplateField id="start" label="Starts" value={value} onChange={onChange} scope={scope} />,
  );
  return { onChange };
}

afterEach(cleanup);

describe('what the popover offers', () => {
  it('groups the paths the way the scope does', () => {
    const items = scopeMentionItems('', scope);
    const groups = [...new Set(items.map((item) => item.group))];

    expect(groups).toContain('Extraction');
    expect(groups).toContain('Call');
    expect(items.some((item) => item.name === 'extraction.callback_at')).toBe(true);
  });

  it('carries a group’s condition into its heading, rather than dropping it', () => {
    const items = scopeMentionItems('', scope);
    const context = items.find((item) => item.name === 'pineyard_campaign_id');

    // "Outbound campaign calls only" is the whole difference between a name
    // that works and one that silently renders empty on an inbound call. A
    // list that drops it offers four names with a condition nobody sees.
    expect(context?.group).toMatch(/outbound campaign calls only/i);
  });

  it('filters on any part of a path, not only its start', () => {
    // The dotted paths share prefixes — every extracted value begins
    // `extraction.` — so a prefix-only match makes the reader type eleven
    // characters before the list narrows at all.
    const items = scopeMentionItems('callback', scope);

    expect(items.map((item) => item.name)).toContain('extraction.callback_at');
  });

  it('answers an unmatched query with nothing rather than with everything', () => {
    expect(scopeMentionItems('zzzz', scope)).toEqual([]);
  });
});

describe('a path already in the field', () => {
  it('renders as a pill rather than as text', () => {
    mount('Callback for {{contact_name}}');

    expect(pills().map((pill) => pill.getAttribute('data-label'))).toEqual(['contact_name']);
  });

  it('comes back out as the same text it went in as', () => {
    // The wire format is the half of this control that must not change: every
    // action's input goes through it, and a pill that serialized to anything
    // else would rewrite what the form posts with nothing on screen to show.
    const { onChange } = mount('Hi {{contact_name}}');

    expect(onChange).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('{{contact_name}}');
  });
});

describe('a path that is not in scope', () => {
  it('is marked, so a silent misspelling is not the reader’s only warning', () => {
    mount('{{extraction.calback_at}}');

    const [pill] = pills();
    // Amber rather than the prompt editor's red: this scope mirrors the
    // platform's contract and the platform seeds it, so a name this build has
    // not heard of is more often a release we are behind than a typo. Amber
    // says "check this"; red would say "this is broken" about a name that may
    // well work.
    expect(pill?.getAttribute('style')).toContain('--warning');
    expect(pill?.getAttribute('title')).toMatch(/not (in|one of)/i);
  });

  it('leaves a path that is in scope unmarked', () => {
    mount('{{extraction.callback_at}}');

    const [pill] = pills();
    expect(pill?.getAttribute('style')).not.toContain('--warning');
  });

  it('marks nothing at all while the scope is still unknown', () => {
    // The actions read is in flight, so nothing can be resolved. Painting
    // every path amber on load is the flash that teaches a reader to ignore
    // the colour.
    render(
      <TemplateField
        id="late"
        label="Starts"
        value="{{extraction.callback_at}}"
        onChange={vi.fn()}
        scope={null}
      />,
    );

    const pill = document.querySelectorAll('span[data-label]')[0];
    expect(pill?.getAttribute('style')).not.toContain('--warning');
  });
});
