/**
 * The test values a preview can be run with, and the body that carries them.
 *
 * Pure, for the reason `form.ts` is: the body is the platform's contract, and
 * the shape is the part that is easy to get wrong. Vocobase's `previewHook`
 * (`lifecycleHooks/crud.service.ts`) lifts `extraction` and `pre_call` out of
 * the `variables` it is handed and uses them as those namespaces — so they
 * must arrive as NESTED objects. A flat `"extraction.callback_at"` key is a
 * plain variable no template reads, and the condition on it still skips.
 */

import type { LifecycleHook } from '@/lib/types';
import { PLACEHOLDER_REGEX } from '@/lib/variables/registry';

/**
 * Names a post-call preview fills in itself, after the variables.
 *
 * `buildPostCallScope` spreads its synthetic fields last, so a test value
 * typed for one of these is overwritten before anything renders. A field for
 * it would be a control that does nothing. Pre-call has none.
 */
const POST_CALL_PREVIEW_SYNTHETIC = new Set([
  'agent_name',
  'duration_secs',
  'recording_s3_key',
  'recording_url',
  'transcript_text',
  'transcript_summary',
]);

/**
 * Every path this action reads: its conditions first, then each `{{path}}`
 * in its input, in the order they appear, each once.
 *
 * Conditions first because they are what decides whether the preview runs at
 * all, which is the question somebody usually opened it to answer.
 */
export function previewPaths(hook: Pick<LifecycleHook, 'stage' | 'skip_unless' | 'input'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (hook.stage === 'post_call' && POST_CALL_PREVIEW_SYNTHETIC.has(path.split('.')[0]!)) return;
    out.push(path);
  };

  for (const path of hook.skip_unless ?? []) add(path);
  walk(hook.input, (text) => {
    for (const match of text.matchAll(PLACEHOLDER_REGEX)) add(match[1]!);
  });

  return out;
}

function walk(value: unknown, visit: (text: string) => void): void {
  if (typeof value === 'string') visit(value);
  else if (Array.isArray(value)) value.forEach((entry) => walk(entry, visit));
  else if (value && typeof value === 'object') Object.values(value).forEach((entry) => walk(entry, visit));
}

/**
 * The preview request body for the values typed.
 *
 * **Nothing typed is `{}`, never `{ variables: {} }`.** An absent `variables`
 * is what makes the platform use its own sample values; a present one, even
 * empty, replaces them — and every call-time name then renders empty.
 */
export function previewBody(values: Record<string, string>): { variables?: Record<string, unknown> } {
  const variables: Record<string, unknown> = {};
  let any = false;

  for (const [path, value] of Object.entries(values)) {
    if (value.trim() === '') continue;
    setPath(variables, path.split('.'), value);
    any = true;
  }

  return any ? { variables } : {};
}

function setPath(target: Record<string, unknown>, segments: string[], value: string): void {
  let node = target;
  segments.slice(0, -1).forEach((segment) => {
    const next = node[segment];
    if (!next || typeof next !== 'object') node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  });
  node[segments.at(-1)!] = value;
}
