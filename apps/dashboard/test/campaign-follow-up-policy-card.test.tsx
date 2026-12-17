import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FollowUpPolicyCard } from '@/components/campaigns/follow-up-policy-card';

/**
 * The Follow-ups card: the three settings that decide what happens to somebody
 * who has ANSWERED, and the one sentence stating the whole policy.
 *
 * The card exists because those settings are not the retry panel's. A contact
 * who picked up and a number that never did are chased on different budgets
 * and different clocks, so drawing the follow-up numbers under the retry box —
 * where they lived as a footnote until 2026-09-09 — attributed both lanes to
 * `retryCount`.
 */
const value = { maxGoalFollowUps: '2', followUpDelayHours: '24', maxDialsPerDay: '2' };

function mount(over: Partial<typeof value> = {}, props: Record<string, unknown> = {}) {
  const onChange = vi.fn();
  render(
    <FollowUpPolicyCard
      value={{ ...value, ...over }}
      onChange={onChange}
      idPrefix="new-"
      retryCount={2}
      {...props}
    />,
  );

  return onChange;
}

afterEach(cleanup);

describe('FollowUpPolicyCard', () => {
  it('draws the three settings', () => {
    mount();

    expect(screen.getByLabelText(/Follow-ups after a partial conversation/i)).toHaveProperty('value', '2');
    expect(screen.getByLabelText(/Wait before a follow-up/i)).toHaveProperty('value', '24');
    expect(screen.getByLabelText(/Max calls per contact per day/i)).toHaveProperty('value', '2');
  });

  /** Raw strings out, not numbers: a box being retyped is empty for a
   *  keystroke, and the form clamps on save rather than on every keypress. */
  it('reports what was typed, unparsed', () => {
    const onChange = mount();

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '' },
    });

    expect(onChange).toHaveBeenCalledWith({ ...value, maxGoalFollowUps: '' });
  });

  it('moves each box independently', () => {
    const onChange = mount();

    fireEvent.change(screen.getByLabelText(/Wait before a follow-up/i), {
      target: { value: '48' },
    });

    expect(onChange).toHaveBeenCalledWith({ ...value, followUpDelayHours: '48' });
  });

  /**
   * The policy sentence, live off the boxes. It is the whole reason the card
   * carries `retryCount` it does not edit: the sentence describes BOTH lanes,
   * and one drawn from three of the four numbers would state the follow-up
   * half beside a retry half it had guessed at.
   */
  it('states the whole policy, both lanes and the cap', () => {
    mount({ maxGoalFollowUps: '3', followUpDelayHours: '6', maxDialsPerDay: '1' });

    const line = screen.getByText(/A contact who never answers/).textContent ?? '';
    expect(line).toContain('called up to 3 times in total: the first call plus 2 more');
    expect(line).toContain('they may get up to 3 more calls, 6 hours apart');
    expect(line).toContain('No contact is called more than once a day');
  });

  /** Zero is a real setting and the sentence says so, rather than going quiet
   *  and leaving the operator to read silence as some unstated number. */
  it('says when zero follow-ups means no second call', () => {
    mount({ maxGoalFollowUps: '0' });

    // The policy sentence, not the field hint beside it — both say it, which
    // is the point: the hint explains the box, the sentence states the policy.
    expect(
      screen.getByText(/A contact who never answers/).textContent,
    ).toContain('Once somebody answers, an unfinished conversation is not picked back up.');
  });

  /**
   * The three-minute resume is switched off in the engine and the card must
   * not promise it. It was the middle clause of this sentence until
   * 2026-09-09, describing a lane that had been off for a day.
   */
  it('never promises a dropped call is picked back up in three minutes', () => {
    mount();

    expect(screen.queryByText(/3 minutes/)).toBeNull();
  });

  it('shows an out-of-range value as an error once the form has been submitted', () => {
    mount({ maxGoalFollowUps: '16' }, { showErrors: true });

    expect(screen.getByText(/Follow-ups must be between 0 and 15/)).toBeTruthy();
  });

  /** The ceiling is fifteen, so fourteen is a value the card must accept
   *  rather than mark: it shipped at five and was raised for campaigns already
   *  carrying exactly that many follow-ups. */
  it('accepts a budget inside the raised ceiling', () => {
    mount({ maxGoalFollowUps: '14' }, { showErrors: true });

    expect(screen.queryByText(/Follow-ups must be between/)).toBeNull();
  });

  /** Silent until Save is pressed: an error on a box the operator is still
   *  typing into scolds them for a value they have not finished entering. */
  it('says nothing about a bad value before the form is submitted', () => {
    mount({ maxDialsPerDay: '40' });

    expect(screen.queryByText(/Max calls per contact per day must be/)).toBeNull();
  });

  it('disables every box when the form is', () => {
    mount({}, { disabled: true });

    for (const label of [
      /Follow-ups after a partial conversation/i,
      /Wait before a follow-up/i,
      /Max calls per contact per day/i,
    ]) {
      expect(screen.getByLabelText(label)).toHaveProperty('disabled', true);
    }
  });
});
