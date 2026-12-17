'use client';

import { Panel, PanelBody, PanelHeader, Field } from '@/components/agents/panel';
import {
  followUpPolicyLine,
  MAX_DIALS_PER_DAY,
  MAX_FOLLOW_UP_HOURS,
  MAX_FOLLOW_UPS,
  MIN_DIALS_PER_DAY,
  MIN_FOLLOW_UP_HOURS,
  MIN_FOLLOW_UPS,
} from '@/lib/campaigns/goal';

/**
 * What happens to a contact who ANSWERED.
 *
 * A card of its own rather than a footnote under the retry box, which is where
 * this lived until 2026-09-09. It was a footnote while there was one budget —
 * `retryCount + 1`, spent by retries and follow-ups alike — and the box above
 * it was the only number the policy had. That stopped being true when the two
 * were split: a number nobody has reached is chased on a minutes ladder until
 * the retries run out, while somebody who picked up gets a smaller budget on a
 * much longer clock, and drawing the second under the control for the first
 * attributes both to `retryCount`.
 *
 * The three fields are the whole of that lane plus the cap over both, and the
 * sentence beneath them is the whole policy in words, drawn from all four
 * numbers — which is why `retryCount` is a prop the card reads and never
 * edits: a sentence built from three of the four would state the follow-up
 * half beside a retry half it had guessed at.
 */
export interface FollowUpPolicyValue {
  /** Strings, as the boxes hold them: a number being retyped is empty for a
   *  keystroke, and a value typed `number` has to invent one for that moment.
   *  The form clamps on save, against the same bounds this card renders. */
  maxGoalFollowUps: string;
  followUpDelayHours: string;
  maxDialsPerDay: string;
}

const numberClass =
  'h-9 rounded-[var(--radius)] border bg-[var(--bg)] px-2.5 text-[13.5px] tabular-nums focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60';

/** Silent until the form has been submitted: an error on a box the operator is
 *  still typing into scolds them for a value they have not finished entering.
 *  The server is the authority and refuses out of range by name; this only
 *  saves them the round trip. */
function rangeError(raw: string, min: number, max: number, label: string): string | null {
  const parsed = Number.parseInt(raw, 10);
  if (raw.trim() !== '' && Number.isInteger(parsed) && parsed >= min && parsed <= max) return null;

  return `${label} must be between ${min} and ${max}.`;
}

export function FollowUpPolicyCard({
  value,
  onChange,
  idPrefix,
  retryCount,
  disabled = false,
  showErrors = false,
}: {
  value: FollowUpPolicyValue;
  onChange: (next: FollowUpPolicyValue) => void;
  /** Distinguishes this card's ids from a second instance of it on the same
   *  page — the create form and the settings tab each render one. */
  idPrefix: string;
  /** Read for the policy sentence, never edited here. */
  retryCount: number;
  disabled?: boolean;
  showErrors?: boolean;
}) {
  const show = (error: string | null) => (showErrors ? error : null);
  const set = (patch: Partial<FollowUpPolicyValue>) => onChange({ ...value, ...patch });

  const followUpsError = rangeError(
    value.maxGoalFollowUps,
    MIN_FOLLOW_UPS,
    MAX_FOLLOW_UPS,
    'Follow-ups',
  );
  const hoursError = rangeError(
    value.followUpDelayHours,
    MIN_FOLLOW_UP_HOURS,
    MAX_FOLLOW_UP_HOURS,
    'The wait before a follow-up',
  );
  const perDayError = rangeError(
    value.maxDialsPerDay,
    MIN_DIALS_PER_DAY,
    MAX_DIALS_PER_DAY,
    'Max calls per contact per day',
  );

  // The sentence reads the CLAMPED numbers, so a box mid-edit does not make it
  // say something absurd; a box that is out of range says so in its own error.
  const clamp = (raw: string, min: number, max: number, fallback: number) => {
    const parsed = Number.parseInt(raw, 10);

    return Number.isInteger(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
  };

  return (
    <Panel>
      <PanelHeader title="Follow-ups" />
      <PanelBody>
        <Field
          label="Follow-ups after a partial conversation"
          htmlFor={`${idPrefix}follow-ups`}
          hint={`Between ${MIN_FOLLOW_UPS} and ${MAX_FOLLOW_UPS}. How many more calls somebody gets once they have answered and the conversation was not finished. ${MIN_FOLLOW_UPS} means an unfinished conversation is not picked back up. The retries beside this are for numbers that never answer, and are not spent once somebody has.`}
          error={show(followUpsError)}
        >
          <input
            id={`${idPrefix}follow-ups`}
            type="number"
            min={MIN_FOLLOW_UPS}
            max={MAX_FOLLOW_UPS}
            step={1}
            value={value.maxGoalFollowUps}
            disabled={disabled}
            onChange={(event) => set({ maxGoalFollowUps: event.target.value })}
            className={`w-24 ${numberClass} ${
              show(followUpsError) ? 'border-[var(--danger)]' : 'border-[var(--border-control)]'
            }`}
          />
        </Field>

        <Field
          label="Wait before a follow-up"
          htmlFor={`${idPrefix}follow-up-hours`}
          hint={`Hours, between ${MIN_FOLLOW_UP_HOURS} and ${MAX_FOLLOW_UP_HOURS}. Rolled into this campaign's calling hours, so a follow-up falling outside them waits for the next opening rather than ringing at night.`}
          error={show(hoursError)}
        >
          <input
            id={`${idPrefix}follow-up-hours`}
            type="number"
            min={MIN_FOLLOW_UP_HOURS}
            max={MAX_FOLLOW_UP_HOURS}
            step={1}
            value={value.followUpDelayHours}
            disabled={disabled}
            onChange={(event) => set({ followUpDelayHours: event.target.value })}
            className={`w-24 ${numberClass} ${
              show(hoursError) ? 'border-[var(--danger)]' : 'border-[var(--border-control)]'
            }`}
          />
        </Field>

        <Field
          label="Max calls per contact per day"
          htmlFor={`${idPrefix}per-day`}
          hint={`Between ${MIN_DIALS_PER_DAY} and ${MAX_DIALS_PER_DAY}. Counted over this campaign's own day, whatever the reason for the call — a first call, a retry or a follow-up all count. A callback somebody asked for is not counted and is never held back. A contact at this cap simply waits for tomorrow; nothing about them is closed.`}
          error={show(perDayError)}
        >
          <input
            id={`${idPrefix}per-day`}
            type="number"
            min={MIN_DIALS_PER_DAY}
            max={MAX_DIALS_PER_DAY}
            step={1}
            value={value.maxDialsPerDay}
            disabled={disabled}
            onChange={(event) => set({ maxDialsPerDay: event.target.value })}
            className={`w-24 ${numberClass} ${
              show(perDayError) ? 'border-[var(--danger)]' : 'border-[var(--border-control)]'
            }`}
          />
        </Field>

        {/*
          The policy in words, computed live off the boxes so it moves as the
          operator types rather than describing the campaign they last saved.

          It carried a third clause about a dropped call being picked back up
          after three minutes until 2026-09-09. That lane has been switched off
          in the engine since 2026-09-08, so the sentence was promising a
          behaviour no campaign had.
        */}
        <div className="max-w-[68ch] border-t border-[var(--border)] pt-3.5">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">
            Unfinished conversations
          </p>
          <div className="mt-1.5 flex flex-col gap-1.5 text-[12.5px] text-[var(--text-muted)]">
            <p>
              At the end of every call the agent says whether the conversation was complete. One
              that was not is called again out of the follow-up budget above, and that call opens
              with what the earlier ones learned. Someone who asks not to be called again is not
              dialled again by this campaign.
            </p>
            <p>
              <span className="font-medium text-[var(--text)]">
                What counts as complete is written in the agent&rsquo;s own prompt
              </span>
              , not here.
            </p>
            <p aria-live="polite" className="text-[var(--text-faint)]">
              {followUpPolicyLine(
                retryCount,
                clamp(value.maxGoalFollowUps, MIN_FOLLOW_UPS, MAX_FOLLOW_UPS, 0),
                clamp(value.followUpDelayHours, MIN_FOLLOW_UP_HOURS, MAX_FOLLOW_UP_HOURS, 24),
                clamp(value.maxDialsPerDay, MIN_DIALS_PER_DAY, MAX_DIALS_PER_DAY, 2),
              )}
            </p>
          </div>
        </div>
      </PanelBody>
    </Panel>
  );
}
