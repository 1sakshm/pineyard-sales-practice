'use client';

import { useId, useRef, useState } from 'react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import {
  MAX_DELAY_MINUTES,
  MAX_RETRY_COUNT,
  commitRetryCountDraft,
  formatMinutes,
  effectiveRetries,
  resizeCustomDelays,
  resizeCustomDelaysWithMemory,
  retryCostSentence,
  retryCostTone,
  usableCooldown,
  validateRetryPolicy,
  type RetryIssue,
} from '@/lib/campaigns/retry-policy';
import { retrySchedule, type DialWindow } from '@/lib/campaigns/retry-schedule';

/**
 * How often an unanswered call is dialled again, and how far apart.
 *
 * The house template is the dialing window: every rule is a pure function in
 * `lib/campaigns/retry-policy.ts`, the control renders a live sentence that is
 * never blank, and validation waits for a save to be attempted.
 *
 * Three behaviours here look like details and are not.
 *
 * - **A typed count commits on blur or Enter; a stepper click commits at
 *   once.** They are different gestures: a stepper produces one discrete final
 *   value, where typing passes through every prefix of what is being typed.
 *   Committing each prefix meant that selecting "1" and typing "12" committed
 *   the intermediate 1, which truncated eleven hand-typed gaps before the
 *   second digit landed — and then padded them back from the flat gap, so
 *   nothing on screen said anything had been lost.
 * - **Every resize happens in the same state update as the change that caused
 *   it**, never in an effect. An effect leaves one render in which a hidden
 *   trailing row is still part of the value a submit would send.
 * - **The ladder is remembered across a shrink.** Dropping the count to look
 *   at something and putting it back is an ordinary gesture, and a plain
 *   resize would answer it by throwing the operator's gaps away.
 */

export interface RetryPolicyValue {
  /** Retries AFTER the first call, 0..20. */
  retryCount: number;
  /** The gap for any retry the ladder has no row for. Submitted even while
   *  its control is hidden, which is why hiding it restores a usable value. */
  cooldownMinutes: number;
  /** Whether the ladder is in play. Not a server field: flat cadence submits
   *  an empty ladder, so this is the form's own memory of which mode is on. */
  customCadence: boolean;
  retryDelaysMinutes: number[];
}

export function RetryPolicyEditor({
  value,
  onChange,
  disabled,
  dialWindow,
  totalContacts,
  issues,
  showErrors,
}: {
  value: RetryPolicyValue;
  /** Partial, and frequently more than one key: a count change resizes the
   *  ladder in the same update, so a render can never land between them. */
  onChange: (patch: Partial<RetryPolicyValue>) => void;
  disabled: boolean;
  /** The **campaign's** calling hours, not this app's and not the reader's.
   *  Null while there is no window to project against. */
  dialWindow: DialWindow | null;
  /** How many contacts the ceiling is quoted over. 0 on a fresh draft, where
   *  the sentence quotes the per-contact figure instead. */
  totalContacts: number;
  /** Issues the server raised, shown whether or not a save has been tried —
   *  a refusal is a fact about a save that already happened. */
  issues?: RetryIssue[];
  /** Whether the editor's own validation may speak yet. Submit-gated, like
   *  every other form on this surface. */
  showErrors: boolean;
}) {
  const id = useId();

  /**
   * The moment the projected times are measured from, captured once.
   *
   * Read inline, `new Date()` would re-anchor the whole ladder on every
   * keystroke and the list would never sit still long enough to read.
   */
  const [anchor] = useState(() => new Date());

  /**
   * The longest ladder seen this mount. A ref rather than state: it never
   * drives a render, only the next resize.
   */
  const memory = useRef<number[]>(value.retryDelaysMinutes.slice());

  const rows = Array.from(
    { length: Math.max(0, Math.min(value.retryCount, MAX_RETRY_COUNT)) },
    (_, index) => value.retryDelaysMinutes[index] ?? value.cooldownMinutes,
  );

  const policy = {
    retryCount: value.retryCount,
    cooldownMinutes: value.cooldownMinutes,
    // A flat-cadence ladder is neither validated nor sent, so it is not
    // judged either: an old ladder behind a flat toggle must not block a save.
    retryDelaysMinutes: value.customCadence ? value.retryDelaysMinutes : [],
  };

  const found = [...(showErrors ? validateRetryPolicy(policy) : []), ...(issues ?? [])];
  const errorFor = (field: string) => found.find((issue) => issue.field === field)?.message ?? null;

  const schedule = retrySchedule(
    { ...policy, retryDelaysMinutes: value.customCadence ? rows : [] },
    { anchor, window: dialWindow },
  );

  const timezone = dialWindow?.timezone ?? null;
  const someOutside = schedule.some((step) => step.outsideDialWindow);

  const setRetryCount = (next: number) => {
    // At zero the whole cadence block goes, taking the flat control with it,
    // so the gap it leaves behind has to be one the API accepts.
    const cooldownMinutes = next <= 0 ? usableCooldown(value.cooldownMinutes) : value.cooldownMinutes;
    const patch: Partial<RetryPolicyValue> = { retryCount: next, cooldownMinutes };

    if (value.customCadence) {
      const resized = resizeCustomDelaysWithMemory(
        value.retryDelaysMinutes,
        next,
        cooldownMinutes,
        memory.current,
      );
      memory.current = resized.memory;
      patch.retryDelaysMinutes = resized.delays;
    }

    onChange(patch);
  };

  const setCustomCadence = (custom: boolean) => {
    // Turning the ladder on hides the flat control — same rule as above.
    const cooldownMinutes = custom ? usableCooldown(value.cooldownMinutes) : value.cooldownMinutes;
    const patch: Partial<RetryPolicyValue> = { customCadence: custom, cooldownMinutes };

    if (custom) {
      const resized = resizeCustomDelaysWithMemory(
        value.retryDelaysMinutes,
        value.retryCount,
        cooldownMinutes,
        memory.current,
      );
      memory.current = resized.memory;
      patch.retryDelaysMinutes = resized.delays;
    }

    onChange(patch);
  };

  const setDelayAt = (index: number, minutes: number) => {
    // Resized first, plainly: an edit made while the stored array is shorter
    // than the count would otherwise land on a stale-length array and leave
    // holes in the middle of the ladder.
    const next = resizeCustomDelays(value.retryDelaysMinutes, value.retryCount, value.cooldownMinutes);
    next[index] = minutes;
    onChange({ retryDelaysMinutes: next });
  };

  const countError = errorFor('retryCount');
  const cooldownError = errorFor('cooldownMinutes');
  const ladderError = errorFor('retryDelaysMinutes');

  /**
   * The cost sentence speaks for the calls that will actually be placed —
   * which since 2026-09-06 is exactly what the box beside it says, because
   * the campaign goal no longer carries a ceiling of its own to cap it with.
   */
  const effective = effectiveRetries(value.retryCount);
  const tone = retryCostTone(effective);

  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader title="Retry unanswered calls" />
        <PanelBody className="flex flex-col gap-4">
          <p className="max-w-[68ch] text-[12.5px] text-[var(--text-muted)]">
            Re-dial calls that did not reach a conversation, including no answer, busy, voicemail,
            machine answers, and hangups before the caller speaks. Blocked and failed calls are not
            retried.
          </p>

          <div>
            <label
              htmlFor={`${id}-count`}
              className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]"
            >
              Number of retries
            </label>
            <RetryCountInput
              id={`${id}-count`}
              value={value.retryCount}
              onCommit={setRetryCount}
              disabled={disabled}
              invalid={countError !== null}
              describedBy={`${id}-count-hint`}
            />
            {countError ? (
              <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                {countError}
              </p>
            ) : null}
            <p id={`${id}-count-hint`} className="mt-1.5 text-[12px] text-[var(--text-faint)]">
              {value.retryCount > 0
                ? // The "three retries is four calls" correction, stated next
                  // to the control rather than left to be worked out.
                  `Up to ${value.retryCount + 1} call${value.retryCount + 1 === 1 ? '' : 's'} per contact.`
                : 'Retries are off. An unanswered call will settle after its first attempt.'}
            </p>
          </div>

          {value.retryCount > 0 ? (
            <div className="flex flex-col gap-3">
              <div role="group" aria-label="Retry cadence" className="flex flex-wrap gap-1.5">
                <CadenceButton
                  pressed={!value.customCadence}
                  disabled={disabled}
                  onClick={() => setCustomCadence(false)}
                >
                  Same gap every time
                </CadenceButton>
                <CadenceButton
                  pressed={value.customCadence}
                  disabled={disabled}
                  onClick={() => setCustomCadence(true)}
                >
                  Different gap each time
                </CadenceButton>
              </div>

              {value.customCadence ? (
                <div>
                  <ol
                    // Scrolls in place past eight rows rather than running the
                    // card off the page. The right padding is room for a focus
                    // ring, which a flush overflow box clips.
                    className={
                      rows.length > 8
                        ? 'max-h-[320px] overflow-y-auto pr-2'
                        : undefined
                    }
                  >
                    {rows.map((minutes, index) => {
                      const step = schedule[index];
                      const rowError = errorFor(`retryDelaysMinutes.${index}`);

                      return (
                        <li
                          key={index}
                          className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-[var(--border)] py-2 first:border-t-0 first:pt-0"
                        >
                          <span className="w-[92px] shrink-0 text-[13px]">
                            Retry {index + 1} after
                          </span>
                          <DurationInput
                            name={`Retry ${index + 1} gap`}
                            minutes={minutes}
                            onChange={(next) => setDelayAt(index, next)}
                            disabled={disabled}
                            invalid={rowError !== null}
                          />
                          {step ? (
                            <span className="text-[12.5px] tabular-nums text-[var(--text-faint)]">
                              {/* Marked, never moved: shifting the shown time
                                  to the next open hour would claim a precision
                                  the dispatcher does not have. */}
                              {`${step.clock ?? step.label}${
                                step.outsideDialWindow
                                  ? ' — outside calling hours, dials at the next open hour'
                                  : ''
                              }`}
                            </span>
                          ) : null}
                          {rowError ? (
                            <p
                              role="alert"
                              className="w-full text-[12.5px] text-[var(--danger)]"
                            >
                              {rowError}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>

                  {ladderError ? (
                    <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                      {ladderError}
                    </p>
                  ) : null}

                  <p className="mt-2 text-[12px] text-[var(--text-faint)]">
                    Any retry with no row of its own falls back to {formatMinutes(value.cooldownMinutes)}.
                  </p>

                  {timezone ? (
                    <p className="mt-1.5 max-w-[68ch] text-[12px] text-[var(--text-faint)]">
                      Times shown assume the first call goes out now, in {timezone}. Each gap runs
                      from the end of the attempt before it, so the whole schedule moves to whenever
                      the campaign is actually started.
                    </p>
                  ) : null}

                  {someOutside && dialWindow?.fromTime && dialWindow.toTime && timezone ? (
                    <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
                      Calls are only placed between {dialWindow.fromTime} and {dialWindow.toTime} in{' '}
                      {timezone}.
                    </p>
                  ) : null}
                </div>
              ) : (
                <div>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
                    <span>Wait</span>
                    <DurationInput
                      name="Wait between retries"
                      minutes={value.cooldownMinutes}
                      onChange={(next) => onChange({ cooldownMinutes: next })}
                      disabled={disabled}
                      invalid={cooldownError !== null}
                    />
                    <span>before every retry</span>
                  </p>
                  {cooldownError ? (
                    <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                      {cooldownError}
                    </p>
                  ) : null}
                  <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
                    Every gap is measured from the end of the attempt before it.
                  </p>
                </div>
              )}
            </div>
          ) : null}

          {/* In calls, never credits: a credit figure needs an average call
              length that does not exist before a campaign has run. The
              prominence scales with the per-contact figure, because at five
              retries this is reference material and at twenty it is the most
              consequential line on the page. */}
          <p aria-live="polite" className={COST_CLASS[tone]}>
            {retryCostSentence(value.retryCount, totalContacts)}
          </p>

          {/*
            The follow-ups WERE a footnote here, and are a card of their own
            again as of 2026-09-09 — `FollowUpPolicyCard`, rendered directly
            below this panel.

            They were a footnote because the box above was the only number the
            policy had: one budget, spent by retries and follow-ups alike. That
            stopped being true when a contact who has ANSWERED got a budget and
            a clock of its own, and a sentence about two lanes drawn under the
            control for one of them would attribute both to `retryCount`. The
            policy sentence moved to the card that holds all four numbers, so
            there is one place saying what a campaign does.
          */}
        </PanelBody>
      </Panel>

    </div>
  );
}

/** Prominence by tone, on the surface's own scale. Never colour alone — the
 *  sentence says the number whatever the reader can see of the box. */
const COST_CLASS: Record<string, string> = {
  faint: 'max-w-[68ch] text-[12.5px] text-[var(--text-faint)]',
  neutral: 'max-w-[68ch] text-[12.5px] font-medium text-[var(--text)]',
  warning:
    'max-w-[68ch] rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-[var(--text)]',
};

const numberClass =
  'h-9 rounded-[var(--radius)] border bg-[var(--bg)] px-2.5 text-[13.5px] tabular-nums focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60';

function borderFor(invalid: boolean): string {
  return invalid ? 'border-[var(--danger)]' : 'border-[var(--border-control)]';
}

function CadenceButton({
  pressed,
  disabled,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`h-8 rounded-[var(--radius)] border px-2.5 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
        pressed
          ? 'border-[var(--accent)] bg-[var(--surface-hover)] font-medium text-[var(--text)]'
          : 'border-[var(--border-control)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * The 0..20 count.
 *
 * `draft` holds exactly what was typed, including empty, and is committed on
 * blur or Enter. `typing` tells the two gestures apart: a stepper click and an
 * arrow key each produce one discrete final value and commit at once, so the
 * projected times keep tracking.
 */
function RetryCountInput({
  id,
  value,
  onCommit,
  disabled,
  invalid,
  describedBy,
}: {
  id: string;
  value: number;
  onCommit: (next: number) => void;
  disabled: boolean;
  invalid: boolean;
  describedBy: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const typing = useRef(false);

  const commit = (raw: string) => {
    const next = commitRetryCountDraft(raw);
    // null is "commit nothing": a cleared box is on its way to being retyped,
    // not a request for zero retries.
    if (next !== null) onCommit(next);
    setDraft(null);
    typing.current = false;
  };

  return (
    <input
      id={id}
      type="number"
      min={0}
      max={MAX_RETRY_COUNT}
      step={1}
      inputMode="numeric"
      disabled={disabled}
      value={draft ?? String(value)}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit(event.currentTarget.value);
          return;
        }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          typing.current = false;
          return;
        }
        if (event.key === 'Backspace' || event.key === 'Delete' || event.key.length === 1) {
          typing.current = true;
        }
      }}
      onPaste={() => {
        typing.current = true;
      }}
      onChange={(event) => {
        if (typing.current) setDraft(event.target.value);
        else commit(event.target.value);
      }}
      onBlur={(event) => commit(event.target.value)}
      className={`w-24 ${numberClass} ${borderFor(invalid)}`}
    />
  );
}

/**
 * A gap, in minutes.
 *
 * **Minutes only, and no unit control.** A retry gap is the one number on this
 * form an operator tunes against how a list is actually answering, and the
 * selector made every comparison a conversion: "30 minutes" beside "2 hours"
 * beside "1 day" are three numbers you have to normalise before you can tell
 * which ladder is steeper. One unit makes the column readable and the ladder
 * sortable by eye.
 *
 * The stored value was always minutes, so nothing about the wire changes — the
 * selector was a display of it. A gap somebody set in days is simply shown as
 * the minutes it always was; the ceiling is unchanged at a week.
 *
 * The typed text is local state so a half-typed number is not committed as the
 * prefix it currently reads as. It re-seeds from the incoming value during
 * render — not in an effect — and only when that value changed to something
 * the field is not already expressing, which is what a loaded draft or a row
 * padded from the flat gap looks like.
 */
function DurationInput({
  name,
  minutes,
  onChange,
  disabled,
  invalid,
}: {
  /** The accessible name this instance carries. */
  name: string;
  minutes: number;
  onChange: (minutes: number) => void;
  disabled: boolean;
  invalid: boolean;
}) {
  const [amount, setAmount] = useState(String(minutes));
  const [seen, setSeen] = useState(minutes);

  const typed = Number.parseInt(amount, 10);
  const expressed = Number.isNaN(typed) ? 0 : typed;

  if (minutes !== seen) {
    setSeen(minutes);
    if (minutes !== expressed) setAmount(String(minutes));
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <input
        type="number"
        min={0}
        max={MAX_DELAY_MINUTES}
        step={1}
        inputMode="numeric"
        disabled={disabled}
        value={amount}
        aria-label={`${name}, minutes`}
        aria-invalid={invalid ? true : undefined}
        onChange={(event) => {
          setAmount(event.target.value);
          setSeen(minutes);
          const parsed = Number.parseInt(event.target.value, 10);
          onChange(Number.isNaN(parsed) ? 0 : parsed);
        }}
        className={`w-[88px] ${numberClass} ${borderFor(invalid)}`}
      />
      <span className="text-[13.5px] text-[var(--text-muted)]">minutes</span>
    </span>
  );
}
