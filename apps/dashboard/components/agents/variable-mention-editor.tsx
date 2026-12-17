'use client';

import { Fragment, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorContent, Extension, ReactRenderer, useEditor } from '@tiptap/react';
import { getText, getTextSerializersFromSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { UndoRedo } from '@tiptap/extensions';
import { Mention } from '@tiptap/extension-mention';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { JSONContent } from '@tiptap/react';
import type { Instance } from 'tippy.js';
import tippy from 'tippy.js';
import 'tippy.js/dist/tippy.css';
import { buildMentionItems, type MentionItem } from '@/lib/variables/mention-items';
import {
  PLACEHOLDER_REGEX,
  hookColorVar,
  pillCss,
  resolvePlaceholder,
  type VariableRegistry,
} from '@/lib/variables/registry';

/**
 * The prompt and greeting fields, with `{{variable}}` as a first-class thing
 * rather than as text somebody has to type exactly right.
 *
 * **Two vocabularies, one control.** The prompt's is the agent's per-call
 * variables and its pre-call actions, resolved through
 * `lib/variables/registry`. An action's input field names a different scope
 * (`lib/actions/scope`), opens on `{{` rather than `@`, and colours an
 * unrecognised path differently — but everything underneath is the same: the
 * parse of existing `{{name}}` text, the serialization back out, the caret
 * handling, the length limit, the popup's keyboard. Those were the hard parts
 * and a second editor would be a second, worse copy of all of them.
 *
 * The three things that differed are optional props — `items`, `pill` and
 * `trigger` — each defaulting to today's behaviour, so every existing caller
 * renders exactly as it did.
 *
 * - `@` opens a list of what this agent can actually reference
 * - choosing one inserts a pill, coloured by the source that will fill it
 * - `{{name}}` already in the field is parsed into the same pills
 * - what comes back out is plain text with `{{name}}` intact — **the wire
 *   format is unchanged**, so nothing downstream knows this control exists
 *
 * `@` is an authoring affordance and never a value: it is consumed by the
 * insertion and cannot reach the API.
 */

/** Renders `{{name}}` rather than the default `@name`, so the serialized text
 *  is the wire format and not something that has to be translated on save. */
const VariableMention = Mention.extend({
  renderHTML({ node, HTMLAttributes }) {
    return ['span', HTMLAttributes, `{{${node.attrs.label ?? node.attrs.id}}}`];
  },
});

/**
 * How a caller with its own vocabulary paints one pill.
 *
 * Returns the inline style and the tooltip, both settled by the caller — the
 * tooltip is what carries the meaning, so a caller supplying colour without
 * words would be encoding its state in hue alone.
 */
export type PillFor = (name: string) => { css: string; title: string };

/**
 * Enter, refused, for a field whose value is one line.
 *
 * At the default priority deliberately: `Mention` registers at 101, so its
 * suggestion plugin is consulted first and Enter still *chooses* from an open
 * popup. Only an Enter with no popup reaches this, which is the one that would
 * otherwise split the paragraph.
 */
const RefuseNewline = Extension.create({
  name: 'refuseNewline',
  addKeyboardShortcuts() {
    return { Enter: () => true };
  },
});

const variableHighlightKey = new PluginKey('variableHighlight');
const lengthLimitKey = new PluginKey('lengthLimit');

/**
 * Colour each pill by the source that will supply its value.
 *
 * A decoration rather than a class baked into the node, because the registry
 * changes while the editor is mounted — declaring a variable has to recolour
 * an existing pill from "renders empty" to "per-call value". The node itself
 * has not changed, so attribute-based styling would need the document
 * rewritten, which throws away the cursor mid-edit. Decorations recompute on
 * every transaction, so an empty one repaints in place.
 *
 * `getRegistry` reads through a ref, so the plugin — registered once — always
 * sees the current registry without the editor being re-created.
 */
function VariableHighlight(
  getRegistry: () => VariableRegistry | null,
  getPill: () => PillFor | undefined,
) {
  return Extension.create({
    name: 'variableHighlight',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: variableHighlightKey,
          props: {
            decorations(state) {
              const registry = getRegistry();
              const decorations: Decoration[] = [];

              const pill = getPill();

              state.doc.descendants((node, pos) => {
                if (node.type.name !== 'mention') return;

                const name = String(node.attrs.label ?? node.attrs.id ?? '');
                if (!name) return;

                // A caller with its own vocabulary styles its own pills; it
                // owns what its colours mean and must not borrow a kind from
                // the prompt's registry to get at one.
                if (pill) {
                  const own = pill(name);
                  decorations.push(
                    Decoration.node(pos, pos + node.nodeSize, {
                      style: own.css,
                      title: own.title,
                    }),
                  );
                  return;
                }

                // Emitted even with no registry: the base class carries
                // geometry only, so an undecorated pill would render unstyled
                // rather than neutral.
                const res = registry ? resolvePlaceholder(registry, name) : null;

                decorations.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    style: pillCss(res),
                    // The tooltip is what actually carries the meaning —
                    // colour only reinforces it.
                    title: res ? `{{${name}}} — ${res.sourceLabel}` : `{{${name}}}`,
                  }),
                );
              });

              return DecorationSet.create(state.doc, decorations);
            },
          },
        }),
      ];
    },
  });
}

/**
 * The platform's ceiling on the field, refused before the transaction lands.
 *
 * It has to be held **here** rather than in `onUpdate`. Refusing the change
 * there suppresses only the notification — the document has already taken the
 * text, so the field shows one thing while the counter (which reads `value`)
 * shows another, the form stays clean so Save is disabled and the
 * unsaved-work guard stays quiet, and the next external `value` change calls
 * `setContent` and everything the author typed past the limit disappears
 * without a word. The plain `WritingField` this control replaces used a native
 * `maxLength`, where display, counter and form value cannot drift apart. This
 * restores that property rather than approximating it.
 *
 * **Shrinking is always allowed**, whatever the length. An agent whose stored
 * greeting is already over the ceiling — authored on the platform, or saved
 * before a limit moved — must still be editable down to something legal, and a
 * flat length test would freeze it with no way out.
 *
 * The length measured is the serialized wire text, not the document size, so
 * a pill costs exactly the `{{name}}` it will become. Anything else would let
 * a field pass here and be refused upstream.
 */
function LengthLimit(limit: number) {
  return Extension.create({
    name: 'lengthLimit',
    addProseMirrorPlugins() {
      const serializers = getTextSerializersFromSchema(this.editor.schema);
      const measure = (doc: ProseMirrorNode) =>
        getText(doc, { blockSeparator: '\n', textSerializers: serializers }).length;

      return [
        new Plugin({
          key: lengthLimitKey,
          filterTransaction: (tr, state) => {
            if (!tr.docChanged) return true;

            const after = measure(tr.doc);

            return after <= limit || after < measure(state.doc);
          },
        }),
      ];
    },
  });
}

export function VariableMentionEditor({
  id,
  value,
  onChange,
  variables,
  registry = null,
  placeholder,
  rows = 6,
  limit,
  label,
  items,
  pill,
  trigger = '@',
  listLabel = 'Variables',
  emptyMessage = 'No variables match. Keep typing to write one by hand — saving registers any new name.',
  singleLine = false,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  /** The agent's declared per-call variables. */
  variables: string[];
  /**
   * Resolves each placeholder to the source that will fill it, which drives
   * the pill colours. `null` where nothing can be resolved yet — the create
   * page, or the actions read still in flight — and the pills stay neutral
   * rather than claiming anything.
   */
  registry?: VariableRegistry | null;
  placeholder?: string;
  rows?: number;
  limit?: number;
  label: string;
  /**
   * The suggestion list, when the caller's vocabulary is not the prompt's.
   * Absent, the list is built from `variables` and `registry` as before.
   */
  items?: (query: string) => MentionItem[];
  /** Pill colours and tooltips, when the caller's vocabulary is not the
   *  prompt's. Absent, they come from `registry`. */
  pill?: PillFor;
  /** What opens the suggestion popup. `{{` for a field whose whole value is a
   *  template, where `@` would be a second syntax to learn. */
  trigger?: string;
  /** The popup's accessible name. */
  listLabel?: string;
  /** What the popup says when nothing matches. The prompt's sentence — that
   *  saving registers a new name — is false anywhere else. */
  emptyMessage?: string;
  /**
   * Refuse Enter, for a field whose value is one line.
   *
   * A newline in an email subject or a spreadsheet cell is not a shape the
   * platform has; the field would accept it, post it, and the failure would
   * surface as a malformed row rather than as anything the author could see.
   */
  singleLine?: boolean;
}) {
  // Held in refs so the suggestion getter and the decoration plugin — both
  // registered once — always read the current value, without the editor being
  // re-created on every prop change and losing the cursor.
  const variablesRef = useRef(variables);
  variablesRef.current = variables;

  const registryRef = useRef(registry);
  registryRef.current = registry;

  // Same reason as the two above: the suggestion getter and the decoration
  // plugin are registered once, so an override arriving later — a scope that
  // loads after mount — has to be read through a ref or the editor would need
  // re-creating and would lose the caret.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const pillRef = useRef(pill);
  pillRef.current = pill;

  const editor = useEditor({
    // This app server-renders; without it the first paint throws.
    immediatelyRender: false,
    extensions: [
      /**
       * The four pieces a prompt field needs, rather than the starter kit.
       *
       * A prompt is text, not a document: no headings, lists, quotes, code or
       * rules, so a paste cannot introduce markup the platform never asked
       * for. Configuring those off the kit gives the same behaviour and still
       * ships every one of them — naming what is wanted keeps roughly 40 kB
       * of editor features out of the two pages that mount this.
       */
      Document,
      Paragraph,
      Text,
      UndoRedo,
      VariableHighlight(
        () => registryRef.current,
        () => pillRef.current,
      ),
      // Only when there is one. An unlimited field must not pay for a
      // whole-document measure on every transaction.
      ...(limit != null ? [LengthLimit(limit)] : []),
      ...(singleLine ? [RefuseNewline] : []),
      VariableMention.configure({
        HTMLAttributes: {
          // GEOMETRY ONLY. Every colour arrives as inline style from the
          // decoration above — see the note on `pillCss`.
          class:
            'inline-flex items-center rounded-[4px] border px-1 py-px align-middle font-mono text-[12.5px]',
        },
        // So `getText()` emits the wire format rather than `@name`.
        renderText: ({ node }) => `{{${node.attrs.label ?? node.attrs.id}}}`,
        suggestion: {
          char: trigger,
          allowSpaces: false,
          items: ({ query }) =>
            itemsRef.current
              ? itemsRef.current(query)
              : buildMentionItems(query, variablesRef.current, registryRef.current),
          render: () => {
            let component: ReactRenderer<MentionListHandle, MentionListProps> | null = null;
            let popup: Instance[] | null = null;

            return {
              onStart: (props) => {
                component = new ReactRenderer(MentionList, {
                  props: { ...props, listLabel, emptyMessage },
                  editor: props.editor,
                });
                if (!props.clientRect) return;

                popup = tippy('body', {
                  getReferenceClientRect: props.clientRect as () => DOMRect,
                  appendTo: () => document.body,
                  content: component.element,
                  showOnCreate: true,
                  interactive: true,
                  trigger: 'manual',
                  placement: 'bottom-start',
                  // `tippy.css`'s default theme is dark. The panel below draws
                  // its own surface, so tippy's is stripped — see `globals.css`.
                  // Without this the box's `color:#fff` is inherited by every
                  // item and the names render white on white.
                  theme: 'bare',
                });
              },
              onUpdate: (props) => {
                component?.updateProps({ ...props, listLabel, emptyMessage });
                if (!props.clientRect) return;
                popup?.[0]?.setProps({
                  getReferenceClientRect: props.clientRect as () => DOMRect,
                });
              },
              onKeyDown: (props) => {
                if (props.event.key === 'Escape') {
                  popup?.[0]?.hide();
                  return true;
                }

                return component?.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                popup?.[0]?.destroy();
                component?.destroy();
                popup = null;
                component = null;
              },
            };
          },
        },
      }),
    ],
    content: stringToDoc(value),
    editorProps: {
      attributes: {
        id,
        'aria-label': label,
        class: 'min-h-[--editor-min-h] px-3 py-2 text-[13.5px] leading-[1.7] focus:outline-none',
      },
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getText({ blockSeparator: '\n' }));
    },
  });

  /**
   * Take an incoming value the parent replaced — a load landing, or a save
   * re-baselining the form.
   *
   * Skipped when the serialization already matches, which is not an
   * optimisation: every keystroke calls `onChange`, so the value prop comes
   * back changed on the next render and re-applying it would reset the cursor
   * to the end of the field on every character typed.
   */
  useEffect(() => {
    if (!editor) return;
    if (editor.getText({ blockSeparator: '\n' }) === value) return;

    editor.commands.setContent(stringToDoc(value), { emitUpdate: false });
  }, [editor, value]);

  /**
   * Repaint when the registry changes — a variable was declared, or the
   * actions read landed. Decorations recompute on any transaction, so an empty
   * one is enough, and unlike `setContent` it keeps the cursor and selection.
   * That matters because the registry changes *while* somebody is typing.
   */
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [editor, registry]);

  const length = value.length;
  const full = limit != null && length >= limit;

  return (
    <div className="relative">
      <div
        className="w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] focus-within:border-[var(--accent)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--accent)]"
        style={{ ['--editor-min-h' as string]: `${rows * 1.7}rem` }}
      >
        <EditorContent editor={editor} />
        {/* Tiptap has no placeholder of its own that survives the mention
            schema; rendered here so an empty field still says what it is for. */}
        {placeholder && length === 0 ? (
          <p className="pointer-events-none absolute top-2 left-3 text-[13.5px] text-[var(--text-faint)]">
            {placeholder}
          </p>
        ) : null}
      </div>

      {limit != null ? (
        // The rule the plain writing field already holds: danger AT the limit,
        // never approaching it. A field that goes red at 80% trains the writer
        // to ignore the colour.
        <span
          aria-live="polite"
          className={`pointer-events-none absolute right-3 bottom-2 text-[12px] tabular-nums ${
            full ? 'font-medium text-[var(--danger)]' : 'text-[var(--text-faint)]'
          }`}
        >
          {length.toLocaleString()} / {limit.toLocaleString()}
        </span>
      ) : null}
    </div>
  );
}

// ── The suggestion popup ──────────────────────────────────────────────────

interface MentionListProps {
  items: MentionItem[];
  command: (attrs: { id: string; label: string }) => void;
  listLabel: string;
  emptyMessage: string;
}

interface MentionListHandle {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

const MentionList = forwardRef<MentionListHandle, MentionListProps>(function MentionList(
  { items, command, listLabel, emptyMessage },
  ref,
) {
  const [selected, setSelected] = useState(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    setSelected(0);
  }, [items]);

  /**
   * The list scrolls rather than truncating, so the highlight has to be kept
   * in view — arrowing past the fold, or wrapping from the first item to the
   * last, otherwise moves it off-screen and the picker looks frozen while
   * Enter inserts something unseen.
   *
   * `items` is a dependency too: after a scroll, retyping resets the index to
   * 0 over 0, so nothing would re-scroll and the highlight would sit above the
   * fold.
   */
  useEffect(() => {
    itemRefs.current[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, items]);

  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    command({ id: item.name, label: item.name });
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;

      if (event.key === 'ArrowUp') {
        setSelected((i) => (i + items.length - 1) % items.length);
        return true;
      }

      if (event.key === 'ArrowDown') {
        setSelected((i) => (i + 1) % items.length);
        return true;
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        choose(selected);
        return true;
      }

      return false;
    },
  }));

  return (
    // Scrolls rather than slicing: one sheet lookup can declare twenty
    // columns, and silently hiding most of what somebody mapped reads as "it
    // is not available".
    <div
      role="listbox"
      aria-label={listLabel}
      className="max-h-64 min-w-[220px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] p-1 text-[var(--text)] shadow-[var(--shadow-menu)]"
    >
      {items.length === 0 ? (
        <p className="px-2 py-1.5 text-[12.5px] text-[var(--text-muted)]">{emptyMessage}</p>
      ) : (
        items.map((item, index) => (
          <Fragment key={`${item.group}:${item.name}`}>
            {/* Headings are presentation only: the keyboard indexes the flat
                list, so arrowing crosses groups without stopping on them. */}
            {index === 0 || items[index - 1]!.group !== item.group ? (
              <p className="px-2 pt-1.5 pb-0.5 text-[10.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                {item.group}
              </p>
            ) : null}

            <button
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="option"
              aria-selected={index === selected}
              onClick={() => choose(index)}
              // The colour is stated, not inherited. `overflow-menu.tsx` names
              // `--text` on every row for the same reason: the base layer
              // resets `button { color: inherit }`, so a row that says nothing
              // takes whatever the nearest ancestor happens to set.
              className={`flex w-full items-center gap-1.5 rounded-[4px] px-2 py-1.5 text-left font-mono text-[12.5px] text-[var(--text)] ${
                index === selected ? 'bg-[var(--surface-hover)]' : 'hover:bg-[var(--surface)]'
              }`}
            >
              {item.swatch ? (
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: hookColorVar(item.swatch) }}
                />
              ) : null}
              <span className="truncate">{`{{${item.name}}}`}</span>
              {/* What the name will hold, for a vocabulary whose paths are not
                  self-explanatory — `ended_at_offset` names nothing on its
                  own. Faint and last, so the list still scans as names. */}
              {item.hint ? (
                <span className="ml-auto shrink-0 truncate pl-3 font-sans text-[11.5px] text-[var(--text-faint)]">
                  {item.hint}
                </span>
              ) : null}
            </button>
          </Fragment>
        ))
      )}
    </div>
  );
});

// ── Text ↔ document ───────────────────────────────────────────────────────

/**
 * Parse plain text with `{{name}}` placeholders into a document: one paragraph
 * per line, each placeholder a pill. Anything that is not a legal placeholder
 * — `{{ with spaces }}`, `{{9lives}}` — is left as plain text, because it is
 * plain text at call time too.
 */
function stringToDoc(text: string): JSONContent {
  if (!text) return { type: 'doc', content: [{ type: 'paragraph' }] };

  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const inlines = lineToInlines(line);

      return inlines.length > 0 ? { type: 'paragraph', content: inlines } : { type: 'paragraph' };
    }),
  };
}

/**
 * Dotted paths are parsed into pills as well as flat names. They resolve at
 * call time, so leaving them as unrecognised plain text would mark a working
 * reference as ordinary prose — and the round trip is safe either way, because
 * the captured path becomes the label and `renderText` emits it back verbatim.
 *
 * The pattern is imported rather than restated so the parser and the scanner
 * cannot drift: a placeholder one accepts and the other does not fails
 * silently.
 */
function lineToInlines(line: string): JSONContent[] {
  const out: JSONContent[] = [];
  let last = 0;

  // `matchAll` takes its own copy of `lastIndex`, so the shared pattern's
  // state is never written back — the invariant noted on its declaration.
  for (const match of line.matchAll(PLACEHOLDER_REGEX)) {
    const start = match.index ?? 0;
    if (start > last) out.push({ type: 'text', text: line.slice(last, start) });

    out.push({ type: 'mention', attrs: { id: match[1], label: match[1] } });
    last = start + match[0].length;
  }

  if (last < line.length) out.push({ type: 'text', text: line.slice(last) });

  return out;
}
