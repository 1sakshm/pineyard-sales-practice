import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { VariableMentionEditor } from '@/components/agents/variable-mention-editor';
import { buildRegistry } from '@/lib/variables/registry';
import type { LifecycleHook } from '@/lib/types';

/**
 * The editor itself, which the page tests mock away.
 *
 * The claims worth pinning are the ones a rich-text control can silently
 * break: that what goes in comes back out as the same wire format, and that a
 * placeholder is rendered as what it will actually resolve to rather than as
 * whatever colour looks tidy.
 */

const sheet: LifecycleHook = {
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
};

function mount(value: string, over: { variables?: string[]; hooks?: LifecycleHook[] } = {}) {
  const onChange = vi.fn();
  const registry = buildRegistry({
    variables: over.variables ?? [],
    hooks: over.hooks ?? [],
  });

  render(
    <VariableMentionEditor
      id="prompt"
      label="System prompt"
      value={value}
      onChange={onChange}
      variables={over.variables ?? []}
      registry={registry}
    />,
  );

  return { onChange };
}

/** Every placeholder pill currently rendered. The mention node carries the
 *  captured name on `data-label`, which is also what it serializes back out. */
const pills = () => Array.from(document.querySelectorAll('span[data-label]'));

afterEach(cleanup);

describe('parsing what is already there', () => {
  it('renders a placeholder as a pill rather than as text', () => {
    mount('Hi {{callee_name}}', { variables: ['callee_name'] });

    expect(pills().map((p) => p.textContent)).toEqual(['{{callee_name}}']);
  });

  /**
   * A dotted path resolves at call time, so leaving it as plain text would
   * mark a working reference as ordinary prose.
   */
  it('renders a dotted path as a pill too', () => {
    mount('Hi {{lead.business_name}}', { hooks: [sheet] });

    expect(pills().map((p) => p.textContent)).toEqual(['{{lead.business_name}}']);
  });

  /** It is plain text at call time, so it is plain text here. */
  it('leaves something that is not a legal placeholder as text', () => {
    mount('Hi {{9lives}} and {{with space}}');

    expect(pills()).toHaveLength(0);
  });

  it('keeps the text around a placeholder', () => {
    mount('Hi {{name}}, welcome', { variables: ['name'] });

    expect(screen.getByLabelText('System prompt').textContent).toBe('Hi {{name}}, welcome');
  });
});

describe('what each pill claims', () => {
  it('credits the action that supplies a flattened column', () => {
    mount('Hi {{business_name}}', { hooks: [sheet] });

    expect(pills()[0]!.getAttribute('title')).toContain('Leads sheet');
  });

  it('says a per-call variable is filled per call', () => {
    mount('Hi {{callee_name}}', { variables: ['callee_name'] });

    expect(pills()[0]!.getAttribute('title')).toContain('Per-call value');
  });

  /**
   * The whole point of the colouring: a placeholder nothing fills has to say
   * so while the prompt is being written, not after a call has gone out with
   * a blank in the middle of a sentence.
   */
  it('marks a placeholder nothing supplies as rendering empty', () => {
    mount('Hi {{faq_parking}}');

    const pill = pills()[0]!;

    expect(pill.getAttribute('title')).toContain('renders empty');
    // Dashed as well as coloured, so the warning survives without colour.
    expect(pill.getAttribute('style')).toContain('dashed');
  });

  it('does not claim anything while the actions are unread', () => {
    render(
      <VariableMentionEditor
        id="p2"
        label="Neutral"
        value="Hi {{faq_parking}}"
        onChange={vi.fn()}
        variables={[]}
        registry={null}
      />,
    );

    const pill = document.querySelectorAll('span[data-label]')[0]!;

    expect(pill.getAttribute('title')).toBe('{{faq_parking}}');
    expect(pill.getAttribute('style')).not.toContain('dashed');
  });
});
