'use client';

import { useCallback, useMemo } from 'react';
import { VariableMentionEditor } from '@/components/agents/variable-mention-editor';
import { scopeMentionItems, scopePaths, type ScopeGroup } from '@/lib/actions/scope';

/**
 * A field whose value is a template: an email subject, a sheet cell, the time
 * an event starts.
 *
 * The prompt editor's control with a different vocabulary — `{{` opens the
 * list of what this stage can name, choosing one inserts a pill, and a path
 * already typed is parsed into the same pill. **The wire format is unchanged**:
 * what comes out is plain text with `{{path}}` intact, so the form posts
 * exactly what somebody could have typed by hand.
 *
 * Deliberately not a second editor. What differed was the suggestion list and
 * the pill colours; everything under them — the parse, the serialization, the
 * caret handling, the popup's keyboard — was the expensive part, and a copy of
 * it would be a copy that drifts. Those two became optional props on the one
 * editor, defaulting to today's behaviour.
 *
 * `{{` rather than `@`, because in a field whose entire value is a template
 * `@` would be a second syntax to learn for the same act, and an `@` that is
 * consumed by an insertion is surprising in a field that may hold an email
 * address.
 */
export function TemplateField({
  id,
  label,
  value,
  onChange,
  scope,
  placeholder,
  multiline = false,
  limit,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  /**
   * What this stage may name. `null` while the actions read is in flight —
   * nothing is then marked, because painting every path amber on load is the
   * flash that teaches a reader to ignore the colour.
   */
  scope: ScopeGroup[] | null;
  placeholder?: string;
  /** For a body or a description. Everything else is one line, and Enter in
   *  those is refused rather than posted as a newline the platform has no
   *  shape for. */
  multiline?: boolean;
  limit?: number;
}) {
  const items = useCallback(
    (query: string) => (scope ? scopeMentionItems(query, scope) : []),
    [scope],
  );

  // Built once per scope, not once per pill. The decoration plugin recomputes
  // on every transaction — every keystroke — and over every pill in the field,
  // so flattening the groups inside it is a rebuild per character per pill.
  const known = useMemo(() => (scope ? scopePaths(scope) : null), [scope]);

  const pill = useCallback(
    (name: string) => {
      if (!known) return { css: NEUTRAL, title: `{{${name}}}` };

      if (known.has(name)) return { css: NEUTRAL, title: `{{${name}}}` };

      return {
        // Amber, where the prompt editor paints an unresolvable name red.
        // The scopes differ in what an absence means: the prompt's is derived
        // from this agent's own configuration and is complete, so a name
        // outside it renders empty. This one mirrors the PLATFORM's contract,
        // which grows on its own release train — so a name this build has not
        // heard of is as likely a release we are behind as a typo. Amber says
        // "check this"; red would call a working template broken.
        css: `border-color:var(--warning);border-style:dashed;background:color-mix(in srgb, var(--warning) 12%, var(--bg));color:var(--text)`,
        title: `{{${name}}} — not one of the values this stage can use. Check the spelling; it renders empty if it is wrong.`,
      };
    },
    [known],
  );

  return (
    <VariableMentionEditor
      id={id}
      label={label}
      value={value}
      onChange={onChange}
      // The prompt's own inputs, unused here: this field's list and colours
      // come from `items` and `pill`, and the registry path is never reached.
      variables={[]}
      registry={null}
      items={items}
      pill={pill}
      trigger="{{"
      listLabel="Values this action can use"
      emptyMessage="Nothing matches. Type a path by hand if the platform supplies one this list does not."
      singleLine={!multiline}
      rows={multiline ? 5 : 1}
      placeholder={placeholder}
      limit={limit}
    />
  );
}

/** A pill that claims nothing: the geometry comes from the node's own class,
 *  and this only keeps it from rendering unstyled. */
const NEUTRAL = `border-color:var(--border-strong);background:var(--surface);color:var(--text)`;
