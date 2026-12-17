'use client';

import { useId } from 'react';
import { Clock, Mic, PhoneIncoming, PhoneOutgoing, Target } from 'lucide-react';
import { Input, Textarea } from '@/components/ui/primitives';
import { DIFFICULTY_LABEL } from '@/lib/practice/format';
import type { Difficulty } from '@/lib/practice/types';
import { DifficultyBadge } from './marks';
import { LIMITS, type BriefDraft, type DraftErrors } from './persona-draft';

/**
 * "What your agents see" (Top-10 #7): the persona brief a sales agent reads
 * before Start in the practice app. Kept apart from the five prompt fields on
 * purpose — those are hidden instructions to the AI customer and may give the
 * game away ("agrees if the agent asks about budget"); the brief is the setup
 * a real rep would have before dialling.
 *
 * The brief is not a score, so agents may see it (product decision 4).
 */

const OPENER_LABEL: Record<BriefDraft['opener'], string> = {
  REP: 'Your agent speaks first',
  CUSTOMER: 'The customer speaks first',
};

function Counter({ id, value, max }: { id: string; value: string; max: number }) {
  return (
    <span id={id} className="text-[11.5px] tabular-nums text-[var(--text-faint)]">
      {value.length}/{max}
    </span>
  );
}

export function BriefEditor({
  brief,
  onChange,
  errors,
  readOnly = false,
}: {
  brief: BriefDraft;
  onChange: (next: BriefDraft) => void;
  errors: DraftErrors;
  readOnly?: boolean;
}) {
  const base = useId();
  const set = (patch: Partial<BriefDraft>) => onChange({ ...brief, ...patch });

  const field = (
    key: 'roleCompany' | 'scenario' | 'goal',
    label: string,
    help: string,
    placeholder: string,
    multiline: boolean,
  ) => {
    const id = `${base}-${key}`;
    const error = errors[`brief.${key}`];
    const describedBy = [`${id}-help`, `${id}-n`, error ? `${id}-e` : null].filter(Boolean).join(' ');
    const common = {
      id,
      'data-field': `brief.${key}`,
      value: brief[key],
      maxLength: LIMITS[key],
      disabled: readOnly,
      placeholder,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': describedBy,
    } as const;
    return (
      <div>
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="text-[12px] font-medium text-[var(--text-muted)]">
            {label}
          </label>
          <Counter id={`${id}-n`} value={brief[key]} max={LIMITS[key]} />
        </div>
        <p id={`${id}-help`} className="mb-1.5 text-[12px] text-[var(--text-faint)]">
          {help}
        </p>
        {multiline ? (
          <Textarea {...common} rows={2} onChange={(event) => set({ [key]: event.target.value } as Partial<BriefDraft>)} />
        ) : (
          <Input {...common} onChange={(event) => set({ [key]: event.target.value } as Partial<BriefDraft>)} />
        )}
        {error ? (
          <p id={`${id}-e`} className="mt-1 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {field('roleCompany', 'Who they are', 'Role and company, as the agent would know them.', 'Operations head, Sharma Logistics (Pune)', false)}
      {field(
        'scenario',
        'Scenario',
        'Why this call is happening, in one line.',
        'Following up a website enquiry about delivery tracking.',
        true,
      )}
      {field('goal', 'Goal for the call', 'What a good call ends with.', 'Book a 30-minute demo this week.', true)}
      <fieldset>
        <legend className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">Who speaks first</legend>
        <div className="flex flex-wrap gap-2">
          {(['REP', 'CUSTOMER'] as const).map((opener) => (
            <label
              key={opener}
              className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius)] border px-3 py-2 text-[13px] ${
                brief.opener === opener ? 'border-[var(--accent)] bg-[var(--surface-hover)]' : 'border-[var(--border-control)]'
              }`}
            >
              <input
                type="radio"
                name={`${base}-opener`}
                value={opener}
                checked={brief.opener === opener}
                disabled={readOnly}
                onChange={() => set({ opener })}
              />
              {OPENER_LABEL[opener]}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/**
 * The card as an agent sees it before Start. A preview only: the practice app
 * draws its own, so this mirrors its content, not its pixels.
 */
export function BriefPreview({
  name,
  difficulty,
  brief,
  capSecs,
}: {
  name: string;
  difficulty: Difficulty;
  brief: BriefDraft;
  capSecs: number | null;
}) {
  const empty = !brief.roleCompany.trim() && !brief.scenario.trim() && !brief.goal.trim();
  const minutes = capSecs ? Math.max(1, Math.round(capSecs / 60)) : null;
  return (
    <figure
      aria-label="Preview of what your agents see"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <figcaption className="mb-2 text-[11px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
        Preview · practice app
      </figcaption>
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-4">
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
          {name.trim() || 'Unnamed persona'}
          <DifficultyBadge difficulty={difficulty} />
        </p>
        {empty ? (
          <p className="mt-2 text-[13px] text-[var(--text-muted)]">
            No brief yet. Agents see only “{name.trim() || 'the name'} ({DIFFICULTY_LABEL[difficulty]})” and have to guess
            what the call is about.
          </p>
        ) : (
          <dl className="mt-2 flex flex-col gap-2 text-[13px]">
            {brief.roleCompany.trim() ? <dd className="text-[var(--text-muted)]">{brief.roleCompany.trim()}</dd> : null}
            {brief.scenario.trim() ? (
              <div>
                <dt className="sr-only">Scenario</dt>
                <dd>{brief.scenario.trim()}</dd>
              </div>
            ) : null}
            {brief.goal.trim() ? (
              <div className="flex items-start gap-1.5">
                <Target size={14} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden />
                <dt className="sr-only">Goal</dt>
                <dd>
                  <span className="font-medium">Goal:</span> {brief.goal.trim()}
                </dd>
              </div>
            ) : null}
          </dl>
        )}
        <ul className="mt-3 flex flex-col gap-1 text-[12.5px] text-[var(--text-muted)]">
          <li className="flex items-center gap-1.5">
            {brief.opener === 'CUSTOMER' ? (
              <PhoneIncoming size={13} aria-hidden />
            ) : (
              <PhoneOutgoing size={13} aria-hidden />
            )}
            {brief.opener === 'CUSTOMER' ? 'The customer speaks first' : 'You speak first'}
          </li>
          {minutes ? (
            <li className="flex items-center gap-1.5">
              <Clock size={13} aria-hidden />
              Up to {minutes} {minutes === 1 ? 'minute' : 'minutes'}
            </li>
          ) : null}
          <li className="flex items-center gap-1.5">
            <Mic size={13} aria-hidden />
            Practice calls are recorded for your manager.
          </li>
        </ul>
      </div>
    </figure>
  );
}
