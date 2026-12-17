import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { VariableMentionEditor } from '@/components/agents/variable-mention-editor';
import { buildRegistry } from '@/lib/variables/registry';

/**
 * What the editor SENDS, asserted through the serializer.
 *
 * `variable-mention-editor.test.tsx` reads rendered markup, which is the half
 * of this control that is allowed to change. `getText()` is the half that is
 * not: it is the wire format, and every agent's prompt goes through it. It had
 * no test at all, so a change to `renderText`, to `stringToDoc`'s line
 * splitting, or to `blockSeparator` left the whole suite green while quietly
 * rewriting what every save posts.
 *
 * Reading the DOM cannot stand in for this. The pill renders as a `<span>`
 * carrying `data-label`; whether it serializes back to `{{name}}`, to `@name`,
 * or to nothing at all is invisible from the markup.
 */

// The editor instance `useEditor` otherwise keeps to itself. The mock
// delegates in full — it captures a reference and changes no behaviour.
const captured = vi.hoisted(() => ({ editor: null as { getText: (o: object) => string } | null }));

vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/react')>();

  return {
    ...actual,
    useEditor: (...args: Parameters<typeof actual.useEditor>) => {
      const editor = actual.useEditor(...args);
      if (editor) captured.editor = editor as unknown as typeof captured.editor;
      return editor;
    },
  };
});

afterEach(() => {
  cleanup();
  captured.editor = null;
});

interface TestEditor {
  getText: (o: object) => string;
  state: { doc: { content: { size: number } } };
  commands: {
    insertContentAt: (pos: number, text: string) => boolean;
    deleteRange: (r: { from: number; to: number }) => boolean;
  };
}

function mount(value: string, limit?: number) {
  const onChange = vi.fn<(next: string) => void>();

  render(
    <VariableMentionEditor
      id="prompt"
      label="System prompt"
      value={value}
      onChange={onChange}
      variables={['callee_name']}
      registry={buildRegistry({ variables: ['callee_name'], hooks: [] })}
      limit={limit}
    />,
  );

  const editor = captured.editor as TestEditor | null;
  if (!editor) throw new Error('editor did not mount');

  return { editor, onChange };
}

/**
 * What the page would actually post, taken from the `onChange` the editor
 * emits rather than from the editor's own serializer.
 *
 * Reading `editor.getText()` directly would test the library, not this
 * component: `onUpdate` is where the separator is chosen, and a version of it
 * that dropped `blockSeparator` — collapsing every newline in every prompt —
 * passed a test written that way.
 *
 * A no-op edit provokes the emission: append a character, then delete it. The
 * document ends where it started, so whatever `onChange` last received is the
 * round trip of the original input.
 */
function emitted(value: string, limit?: number): string {
  const { editor, onChange } = mount(value, limit);
  // A DOCUMENT position, not a text offset — a pill is one node however long
  // it serializes, and a blank line is a node boundary rather than a
  // character. The two only coincide for plain single-line text.
  const end = editor.state.doc.content.size - 1;

  editor.commands.insertContentAt(end, 'x');
  editor.commands.deleteRange({ from: end, to: end + 1 });

  const calls = onChange.mock.calls;
  if (calls.length === 0) throw new Error('editor emitted nothing');

  return calls[calls.length - 1]![0];
}

const wireText = (value: string, limit?: number) => emitted(value, limit);

describe('text → pills → text', () => {
  const survives = [
    ['a placeholder', 'Hi {{callee_name}}, calling about your order.'],
    ['adjacent placeholders', '{{a}}{{b}}'],
    ['a placeholder mid-word', 'pre{{callee_name}}post'],
    ['a bare @ in prose', 'email me @ 5pm'],
    ['a leading @', '@here everyone'],
    ['an email address', 'sales@example.com'],
    ['a name starting with a digit', '{{9lives}}'],
    ['empty braces', '{{}}'],
    ['single braces', '{name}'],
    ['an unclosed placeholder', '{{name'],
    ['an illegal name', '{{a-b}}'],
    ['a newline', 'line one\nline two'],
    ['a blank line', 'para one\n\npara two'],
    ['leading and trailing space', '  padded  '],
    ['markdown-ish prose', '- not a list\n# not a heading\n> not a quote'],
    ['html-ish prose', '**not bold** and <b>not html</b>'],
    ['non-ASCII', 'emoji 👋 and नमस्ते and 日本語'],
  ] as const;

  it.each(survives)('leaves %s byte-for-byte identical', (_label, input) => {
    expect(wireText(input)).toBe(input);
  });

  /**
   * The one documented deviation. `PLACEHOLDER_REGEX` tolerates whitespace
   * inside the braces because the platform does, but the pill keeps only the
   * captured name and `renderText` re-emits it unpadded — so an author who
   * wrote `{{ name }}` for readability gets it normalised. Harmless to the
   * platform, which resolves both forms alike, and pinned here so that
   * "the wire format is unchanged" is a claim with a known exception rather
   * than one nobody had measured.
   */
  it('normalises padding inside the braces', () => {
    expect(wireText('Hi {{ callee_name }}')).toBe('Hi {{callee_name}}');
  });
});

/**
 * The ceiling, held where display, counter and saved value cannot drift apart.
 *
 * The guard used to sit in `onUpdate`, where refusing the change suppressed
 * only the notification: the document had already taken the text, so the field
 * showed 600 characters over a `0 / 500` counter, the form stayed clean, Save
 * stayed disabled, and the next external `value` change called `setContent`
 * and threw the text away without a word.
 */
describe('the length limit', () => {
  it('refuses an insertion that would cross the ceiling', () => {
    const { editor } = mount('12345', 10);

    editor.commands.insertContentAt(6, 'way past the ceiling');

    // The document itself never took it — which is what makes the counter,
    // the form's dirty flag and the saved value agree.
    expect(editor.getText({ blockSeparator: '\n' })).toBe('12345');
  });

  it('allows an insertion that fits', () => {
    const { editor } = mount('12345', 10);

    editor.commands.insertContentAt(6, '678');

    expect(editor.getText({ blockSeparator: '\n' })).toBe('12345678');
  });

  /**
   * An agent whose stored greeting is already over the ceiling — authored on
   * the platform, or saved before a limit moved — must still be editable down.
   * A flat length test would freeze it with no way out.
   */
  it('still allows a deletion that leaves the field over the ceiling', () => {
    // 20 characters against a ceiling of 5. Deleting four of them lands on 16
    // — still far over, so only the "shrinking is always allowed" escape can
    // let it through. A flat `after <= limit` freezes the field with no way
    // back, which is the state an agent authored on the platform arrives in.
    const { editor } = mount('way past the ceiling', 5);

    editor.commands.deleteRange({ from: 1, to: 5 });

    expect(editor.getText({ blockSeparator: '\n' })).toBe('past the ceiling');
  });

  it('measures the wire text, so a pill costs what it will serialize to', () => {
    // `{{callee_name}}` is 15 characters on the wire and ONE node in the
    // document. Measuring `doc.content.size` instead would score this field at
    // roughly 3 and wave the insertion through — to be refused upstream by the
    // platform, against a limit this control exists to hold.
    const { editor } = mount('{{callee_name}}', 15);

    expect(editor.getText({ blockSeparator: '\n' })).toBe('{{callee_name}}');

    editor.commands.insertContentAt(1, 'x');

    expect(editor.getText({ blockSeparator: '\n' })).toBe('{{callee_name}}');
  });
});
