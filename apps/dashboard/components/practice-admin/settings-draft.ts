import type { PracticeContext, SettingsInput } from '@/lib/practice/types';

/**
 * The lead Settings form's draft and rules, pure so they are testable without
 * a DOM. The backend (`PATCH /practice/settings`) stays the authority.
 */

export interface SettingsDraft {
  callCapMins: string;
  defaultPassScore: string;
  weeklyGoalCalls: string;
}

export function draftOf(context: PracticeContext): SettingsDraft {
  return {
    callCapMins: String(Math.round(context.settings.callCapSecs / 60)),
    defaultPassScore: String(context.settings.defaultPassScore),
    weeklyGoalCalls: context.settings.weeklyGoalCalls === null ? '' : String(context.settings.weeklyGoalCalls),
  };
}

const whole = (v: string) => /^\d+$/.test(v.trim());

/** Problems by field; empty means the draft can be sent. */
export function settingsErrors(draft: SettingsDraft, maxCallCapSecs: number): Partial<Record<keyof SettingsDraft, string>> {
  const errors: Partial<Record<keyof SettingsDraft, string>> = {};
  const maxMins = Math.floor(maxCallCapSecs / 60);
  if (!whole(draft.callCapMins) || Number(draft.callCapMins) < 2 || Number(draft.callCapMins) > maxMins) {
    errors.callCapMins = `Pick from 2 to ${maxMins} minutes.`;
  }
  if (!whole(draft.defaultPassScore) || Number(draft.defaultPassScore) > 100) {
    errors.defaultPassScore = 'Enter a whole number from 0 to 100.';
  }
  if (draft.weeklyGoalCalls.trim() !== '') {
    const n = Number(draft.weeklyGoalCalls);
    if (!whole(draft.weeklyGoalCalls) || n < 1 || n > 100) errors.weeklyGoalCalls = 'Enter 1 to 100, or leave it blank for no goal.';
  }
  return errors;
}

/** Only the fields that changed. */
export function settingsPatch(before: SettingsDraft, after: SettingsDraft): SettingsInput {
  const patch: SettingsInput = {};
  if (after.callCapMins !== before.callCapMins) patch.callCapSecs = Number(after.callCapMins) * 60;
  if (after.defaultPassScore.trim() !== before.defaultPassScore) patch.defaultPassScore = Number(after.defaultPassScore);
  if (after.weeklyGoalCalls.trim() !== before.weeklyGoalCalls) {
    patch.weeklyGoalCalls = after.weeklyGoalCalls.trim() === '' ? null : Number(after.weeklyGoalCalls);
  }
  return patch;
}

