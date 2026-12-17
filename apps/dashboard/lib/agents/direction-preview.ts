import type { DirectionPreview, DirectionPreviewSide, HookSummary } from '@/lib/types';

/**
 * Reading the backend's answer to "what would the move to one persona
 * replace?".
 *
 * The same shape arrives three ways: from the preview route, and as `details`
 * on the two 409s that say the preview the reader chose against no longer
 * holds. A value that is not that shape is `null`, never a partial preview — a
 * dialog that rendered half a list would be claiming the other half is empty,
 * which is exactly the silent overwrite this surface exists to prevent.
 */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readHooks(value: unknown): HookSummary[] | null {
  if (!Array.isArray(value)) return null;
  const hooks: HookSummary[] = [];
  for (const entry of value) {
    if (!isObject(entry) || typeof entry.name !== 'string' || typeof entry.stage !== 'string') {
      return null;
    }
    hooks.push({
      stage: entry.stage,
      name: entry.name,
      source: typeof entry.source === 'string' ? entry.source : null,
    });
  }
  return hooks;
}

function readSide(value: unknown): DirectionPreviewSide | null {
  if (!isObject(value)) return null;
  const { fingerprint, replaced, fields, actions } = value;
  if (typeof fingerprint !== 'string' || fingerprint === '') return null;
  if (replaced !== 'inbound' && replaced !== 'outbound') return null;
  if (!Array.isArray(fields) || !isObject(actions)) return null;

  const read: DirectionPreviewSide['fields'] = [];
  for (const entry of fields) {
    if (
      !isObject(entry) ||
      typeof entry.field !== 'string' ||
      typeof entry.label !== 'string' ||
      typeof entry.current !== 'string' ||
      typeof entry.incoming !== 'string'
    ) {
      return null;
    }
    read.push({
      field: entry.field,
      label: entry.label,
      current: entry.current,
      incoming: entry.incoming,
    });
  }

  const removed = readHooks(actions.removed);
  const added = readHooks(actions.added);
  const changed = readHooks(actions.changed);
  if (!removed || !added || !changed) return null;

  return { fingerprint, replaced, fields: read, actions: { removed, added, changed } };
}

export function readPreview(value: unknown): DirectionPreview | null {
  if (!isObject(value) || typeof value.identical !== 'boolean') return null;
  const keepOutbound = readSide(value.keep_outbound);
  const keepInbound = readSide(value.keep_inbound);
  if (!keepOutbound || !keepInbound) return null;
  return { identical: value.identical, keep_outbound: keepOutbound, keep_inbound: keepInbound };
}

/** When an action runs, in the words the call actions panel already uses. */
export function stageLabel(stage: string): string {
  const normalised = stage.toLowerCase().replace(/[-\s]/g, '_');
  if (normalised === 'pre_call') return 'Before the call';
  if (normalised === 'post_call') return 'After the call';
  // A stage this build does not know is shown as sent rather than dropped:
  // the list's whole point is that nothing on it is hidden.
  return stage;
}
