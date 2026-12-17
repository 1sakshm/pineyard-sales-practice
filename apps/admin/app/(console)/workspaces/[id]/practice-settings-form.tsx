'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError, Input } from '@/components/ui/primitives';
import {
  minutes,
  plural,
  practiceView,
  settingError,
  type PracticeSettingKey,
  type SettingBounds,
  type PracticeView,
} from '@/lib/practice';
import { savePracticeSettings } from './practice-actions';

/**
 * Every staff-set limit in one form with one Save.
 *
 * It replaced four separate Save buttons, each of which could land while the
 * others did not. A changed field is marked in words as well as by its fill,
 * the patch carries only what changed, and after a save (or anybody's refresh)
 * the untouched fields take the values the API now holds — so a stale box can
 * never silently overwrite a newer value (B18).
 */

interface FieldSpec {
  key: PracticeSettingKey;
  label: string;
  unit?: string;
  hint: string;
  /** `minutes` fields are typed in minutes and sent in seconds. */
  minutes?: boolean;
  /** Blank means `null` — "no limit" or "keep forever" — named in `blank`. */
  blank?: string;
}

const BASE_FIELDS: FieldSpec[] = [
  {
    key: 'liveCallCap',
    label: 'Live-call cap',
    unit: 'calls',
    hint: 'Calls at once across the workspace, lead test calls included. The platform caps it too.',
  },
  {
    key: 'dailyLimit',
    label: 'Daily limit per agent',
    unit: 'calls',
    hint: 'Resets at 00:00 IST. Calls that never connected don’t count.',
  },
  {
    key: 'callCapSecs',
    label: 'Call cap',
    unit: 'minutes',
    minutes: true,
    hint: 'Longest a practice call runs. Leads can lower it, up to the ceiling below.',
  },
  {
    key: 'defaultPassScore',
    label: 'Default pass score',
    unit: 'of 100',
    hint: 'Given to new personas. Existing personas keep theirs.',
  },
];

const MAX_CAP_FIELD: FieldSpec = {
  key: 'maxCallCapSecs',
  label: 'Longest call a lead may allow',
  unit: 'minutes',
  minutes: true,
  hint: 'The ceiling on the call cap. Lowering it below the call cap brings the cap down too.',
};

const SEAT_FIELD: FieldSpec = {
  key: 'seatLimit',
  label: 'Seat limit',
  unit: 'agents',
  hint: 'Most sales agents the workspace can have at once. Removed agents free their seat.',
  blank: 'No limit',
};

const RETENTION_FIELD: FieldSpec = {
  key: 'retentionDays',
  label: 'Keep transcripts for',
  unit: 'days',
  hint: 'After this, transcripts and quotes are deleted; scores stay.',
  blank: 'Keep forever',
};

type Values = Partial<Record<PracticeSettingKey, string>>;

function fieldsFor(view: PracticeView): FieldSpec[] {
  return [
    ...BASE_FIELDS.map((field) =>
      field.key === 'liveCallCap'
        ? {
            ...field,
            hint: `Calls at once across the workspace, lead test calls included. The platform allows at most ${view.maxLiveCallCap}.`,
          }
        : field,
    ),
    ...(view.maxCallCapSecs !== null ? [MAX_CAP_FIELD] : []),
    ...(view.seatLimit !== undefined ? [SEAT_FIELD] : []),
    ...(view.retentionDays !== undefined ? [RETENTION_FIELD] : []),
  ];
}

function valuesOf(view: PracticeView): Values {
  const show = (n: number | null | undefined, inMinutes = false) =>
    n === null || n === undefined ? '' : String(inMinutes ? minutes(n) : n);
  return {
    liveCallCap: show(view.liveCallCap),
    dailyLimit: show(view.dailyLimit),
    callCapSecs: show(view.callCapSecs, true),
    defaultPassScore: show(view.defaultPassScore),
    maxCallCapSecs: show(view.maxCallCapSecs, true),
    seatLimit: show(view.seatLimit),
    retentionDays: show(view.retentionDays),
  };
}

/** What a typed value means in the API's units, or an error sentence. */
function read(
  spec: FieldSpec,
  text: string,
  bounds: SettingBounds,
): { value: number | null } | { error: string } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return spec.blank ? { value: null } : { error: `${spec.label} must be a whole number.` };
  }
  if (!/^\d+$/.test(trimmed)) return { error: `${spec.label} must be a whole number.` };

  const n = Number(trimmed);
  const value = spec.minutes ? n * 60 : n;
  const error = settingError(spec.key, value, bounds);
  return error ? { error } : { value };
}

export function PracticeSettingsForm({
  workspaceId,
  view,
}: {
  workspaceId: string;
  view: PracticeView;
}) {
  const router = useRouter();
  const formId = useId();
  const fields = fieldsFor(view);

  const [base, setBase] = useState<Values>(() => valuesOf(view));
  const [values, setValues] = useState<Values>(() => valuesOf(view));
  const [errors, setErrors] = useState<Partial<Record<PracticeSettingKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string[] | null>(null);

  // A refresh hands new props. Fields the operator has not touched follow
  // them; a field they are editing keeps what they typed (B18).
  const incoming = valuesOf(view);
  const incomingKey = JSON.stringify(incoming);
  const baseRef = useRef(base);
  baseRef.current = base;
  useEffect(() => {
    const next = JSON.parse(incomingKey) as Values;
    const previous = baseRef.current;
    setValues((current) => {
      const merged: Values = { ...current };
      for (const key of Object.keys(next) as PracticeSettingKey[]) {
        if ((current[key] ?? '') === (previous[key] ?? '')) merged[key] = next[key];
      }
      return merged;
    });
    setBase(next);
  }, [incomingKey]);

  const dirtyKeys = fields
    .map((field) => field.key)
    .filter((key) => (values[key] ?? '').trim() !== (base[key] ?? ''));

  function validate(): { patch: Record<string, number | null> } | null {
    const nextErrors: Partial<Record<PracticeSettingKey, string>> = {};
    const patch: Record<string, number | null> = {};

    for (const field of fields) {
      if (!dirtyKeys.includes(field.key)) continue;
      const result = read(field, values[field.key] ?? '', { maxLiveCallCap: view.maxLiveCallCap });
      if ('error' in result) nextErrors[field.key] = result.error;
      else patch[field.key] = result.value;
    }

    // The cap may not exceed its ceiling, whichever of the two changed.
    const cap = patch.callCapSecs ?? view.callCapSecs;
    const ceiling = patch.maxCallCapSecs ?? view.maxCallCapSecs;
    if (
      !nextErrors.callCapSecs &&
      typeof cap === 'number' &&
      typeof ceiling === 'number' &&
      cap > ceiling &&
      'callCapSecs' in patch
    ) {
      nextErrors.callCapSecs = `The call cap can be at most ${minutes(ceiling)} minutes, the ceiling below.`;
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length > 0 ? null : { patch };
  }

  /** Lowerings that bite on people already using it, said before the save. */
  function consequences(patch: Record<string, number | null>): string[] {
    const lines: string[] = [];
    const cap = patch.liveCallCap;
    if (typeof cap === 'number' && cap < view.liveCalls) {
      lines.push(
        `${plural(view.liveCalls, 'call is', 'calls are')} live now and the new cap is ${cap}. Live calls finish; new ones wait until fewer than ${cap} are running.`,
      );
    }
    const seats = patch.seatLimit;
    if (typeof seats === 'number' && view.seatsUsed !== null && seats < view.seatsUsed) {
      lines.push(
        `${plural(view.seatsUsed, 'seat is', 'seats are')} in use and the new limit is ${seats}. Nobody loses access, but no agent can be added until fewer than ${seats} are on the team.`,
      );
    }
    const days = patch.retentionDays;
    if (typeof days === 'number' && (view.retentionDays === null || (view.retentionDays ?? Infinity) > days)) {
      lines.push(
        `Transcripts older than ${days} days are deleted at the next nightly pass. That cannot be undone.`,
      );
    }
    return lines;
  }

  async function save(patch: Record<string, number | null>) {
    setSaving(true);
    setFormError(null);
    try {
      const result = await savePracticeSettings(workspaceId, patch);
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      const answered = valuesOf(practiceView(result.practice));
      setBase(answered);
      setValues(answered);
      setConfirming(null);
      setNote(result.message);
      setWarnings(result.warnings);
      router.refresh();
    } catch {
      setFormError('The request failed before the API answered, so nothing was saved.');
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setNote(null);
    setWarnings([]);
    setFormError(null);
    if (dirtyKeys.length === 0) return;

    const checked = validate();
    if (!checked) return;

    const lines = consequences(checked.patch);
    if (lines.length > 0) setConfirming(lines);
    else void save(checked.patch);
  }

  const passScore = Number(values.defaultPassScore);
  const lowPass = /^\d+$/.test((values.defaultPassScore ?? '').trim()) && passScore < 40;

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`} className="sr-only">
        Sales Practice limits
      </h3>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px] sm:grid-cols-2">
        {fields.map((field) => {
          const id = `${formId}-${field.key}`;
          const hintId = `${id}-hint`;
          const errorId = `${id}-error`;
          const dirty = dirtyKeys.includes(field.key);
          const error = errors[field.key];

          return (
            <div key={field.key} className="min-w-0">
              <label htmlFor={id} className="block text-[12px] text-[var(--text-muted)]">
                {field.label}
                {dirty ? (
                  <span className="ml-1.5 font-medium text-[var(--accent)]">· changed</span>
                ) : null}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <Input
                  id={id}
                  value={values[field.key] ?? ''}
                  onChange={(event) => {
                    const text = event.target.value;
                    setValues((current) => ({ ...current, [field.key]: text }));
                    setErrors((current) => ({ ...current, [field.key]: undefined }));
                    setNote(null);
                  }}
                  inputMode="numeric"
                  placeholder={field.blank}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${hintId} ${errorId}` : hintId}
                  className={`w-[112px] tabular-nums ${dirty ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : ''}`}
                />
                {field.unit ? (
                  <span className="text-[12.5px] text-[var(--text-muted)]">{field.unit}</span>
                ) : null}
              </div>
              <p id={hintId} className="mt-1 text-[12px] text-[var(--text-faint)]">
                {field.hint}
                {field.blank ? ` Leave blank for “${field.blank.toLowerCase()}”.` : ''}
              </p>
              {field.key === 'defaultPassScore' && lowPass && !error ? (
                <p className="mt-1 text-[12px] text-[var(--warning)]">
                  Below 40 most calls pass, so the score stops telling good calls from weak ones.
                </p>
              ) : null}
              {error ? (
                <p id={errorId} role="alert" className="mt-1 text-[12.5px] text-[var(--danger)]">
                  {error}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" loading={saving} disabled={saving || dirtyKeys.length === 0}>
          {dirtyKeys.length > 1 ? `Save ${dirtyKeys.length} changes` : 'Save'}
        </Button>
        {dirtyKeys.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setValues(base);
              setErrors({});
              setFormError(null);
            }}
          >
            Discard
          </Button>
        ) : null}
        <span className="text-[12.5px] text-[var(--text-muted)]" aria-live="polite">
          {dirtyKeys.length === 0 ? 'No unsaved changes.' : `${plural(dirtyKeys.length, 'unsaved change')}.`}
        </span>
      </div>

      {confirming === null ? <FieldError>{formError}</FieldError> : null}
      {note ? (
        <div role="status" className="mt-1.5 text-[12.5px]">
          <p className="text-[var(--success)]">{note}</p>
          {warnings.map((warning) => (
            <p key={warning} className="text-[var(--warning)]">
              {warning}
            </p>
          ))}
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming !== null}
        title="Save these limits"
        consequence="This lowers a limit below what the workspace is using now."
        detail={
          <ul className="space-y-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12.5px]">
            {(confirming ?? []).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        }
        confirmLabel="Save"
        busy={saving}
        error={formError}
        onConfirm={() => {
          const checked = validate();
          if (checked) void save(checked.patch);
        }}
        onCancel={() => {
          setConfirming(null);
          setFormError(null);
        }}
      />
    </form>
  );
}
