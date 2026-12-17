import { describe, expect, it } from 'vitest';
import { afterCallView } from '@/components/after-call-card';
import { STATUS_LABEL } from '@/components/my-calls';
import { filterPersonas, SEARCH_THRESHOLD } from '@/components/persona-picker';
import { FLAG_REASONS } from '@/components/rep-flag';
import type { CallResult } from '@/components/use-practice-call';
import { cantHearYou, clamp01, levelFrom, NO_INPUT_AFTER_MS } from '@/lib/audio-level';
import { agoLabel, capLabel, dueLabel, firstName, formatClock, formatDuration, initials, spokenDuration } from '@/lib/format';
import * as messages from '@/lib/messages';
import { dailyLimitMessage, flagErrorMessage, startErrorMessage, todayCounter } from '@/lib/messages';
import { audioConstraints, micProblemOf } from '@/lib/microphone';
import { START_BUSY } from '@/lib/start-with-retry';
import type { Persona, RepCallResult } from '@/lib/types';

const SCORE_WORDS = /score|pass|fail|feedback|transcript|criteri|%/i;

function result(overrides: Partial<CallResult> = {}): CallResult {
  return {
    sessionId: 's1',
    connected: true,
    answered: true,
    reason: 'REP',
    elapsedSecs: 120,
    minScoredSecs: 60,
    dropped: false,
    ...overrides,
  };
}

function server(overrides: Partial<RepCallResult> = {}): RepCallResult {
  return {
    id: 's1',
    personaId: 'p1',
    personaName: 'Manoj',
    difficulty: 'HARD',
    startedAt: '2026-11-24T10:00:00.000Z',
    durationSecs: 120,
    status: 'COMPLETED',
    countsTowardProgress: true,
    tooShortReason: null,
    minScoredSecs: 60,
    flagged: false,
    flagWindowOpen: true,
    ...overrides,
  };
}

describe('afterCallView', () => {
  it('uses what the app saw until the server has settled', () => {
    expect(afterCallView(result(), null)).toBe('saved');
    expect(afterCallView(result({ elapsedSecs: 30 }), null)).toBe('too-short');
    expect(afterCallView(result({ answered: false }), null)).toBe('not-connected');
    // A pending server answer does not override a call the app knows never connected.
    expect(afterCallView(result({ answered: false }), server({ status: 'PROCESSING', durationSecs: null }))).toBe(
      'not-connected',
    );
  });

  it('follows the server once it has decided', () => {
    expect(afterCallView(result({ elapsedSecs: 30 }), server())).toBe('saved');
    expect(afterCallView(result(), server({ status: 'TOO_SHORT', tooShortReason: 'UNDER_MIN_DURATION' }))).toBe(
      'too-short',
    );
    expect(afterCallView(result(), server({ status: 'TOO_SHORT', tooShortReason: 'AGENT_SILENT' }))).toBe('silent');
    expect(afterCallView(result(), server({ status: 'NOT_CONNECTED' }))).toBe('not-connected');
  });
});

describe('no-input watchdog', () => {
  const base = { now: 100_000, lastHeardAt: 100_000 - NO_INPUT_AFTER_MS, muted: false, meterReady: true };
  it('says "we can\'t hear you" after the quiet window', () => {
    expect(cantHearYou(base)).toBe(true);
    expect(cantHearYou({ ...base, lastHeardAt: base.now - NO_INPUT_AFTER_MS + 1 })).toBe(false);
  });
  it('stays quiet when muted on purpose, without a meter, or before anything was heard', () => {
    expect(cantHearYou({ ...base, muted: true })).toBe(false);
    expect(cantHearYou({ ...base, meterReady: false })).toBe(false);
    expect(cantHearYou({ ...base, lastHeardAt: null })).toBe(false);
  });
  it('keeps levels inside 0..1 and silence at zero', () => {
    expect(levelFrom(new Uint8Array(64).fill(128))).toBe(0);
    expect(levelFrom(new Uint8Array(64).fill(255))).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });
});

describe('copy', () => {
  it('says when the daily limit lifts, in local time', () => {
    const now = new Date(2026, 10, 24, 20, 0);
    const tonight = new Date(2026, 10, 24, 23, 30).toISOString();
    const tomorrow = new Date(2026, 10, 25, 5, 30).toISOString();
    expect(dailyLimitMessage(tonight, now)).toMatch(/^You've reached today's limit\. You can practise again at /);
    expect(dailyLimitMessage(tomorrow, now)).toMatch(/You can practise again tomorrow at /);
    expect(dailyLimitMessage(null)).toBe("You've reached today's limit. Come back tomorrow.");
    expect(dailyLimitMessage('not a date')).toMatch(/Come back tomorrow/);
  });

  it('counts up, positively', () => {
    expect(todayCounter(3, 50)).toBe('3 practice calls today · 47 left');
    expect(todayCounter(1, 1)).toBe('1 practice call today · 0 left');
  });

  it('never passes the server sentence through, and names our own busy state', () => {
    expect(startErrorMessage('SOMETHING_NEW')).toBe('The conversation could not be started. Try again.');
    expect(startErrorMessage(START_BUSY)).toMatch(/Wait a minute/);
    expect(startErrorMessage('PRACTICE_PLATFORM_BUSY')).toMatch(/lines are busy/);
    expect(startErrorMessage('PRACTICE_DAILY_LIMIT', { resetsAt: null })).toMatch(/today's limit/);
    expect(startErrorMessage('PRACTICE_PERSONA_NOT_READY')).toBe("This customer isn't ready yet. Pick another one.");
    expect(flagErrorMessage('PRACTICE_FLAG_WINDOW_CLOSED')).toMatch(/a day after/);
  });

  it('says nothing about scores and never names the supplier (rules 1 and 2)', () => {
    const sentences = [
      ...(Object.values(messages) as unknown[]).filter((v): v is string => typeof v === 'string'),
      ...Object.values(STATUS_LABEL),
      ...FLAG_REASONS.map((r) => r.label),
      startErrorMessage('INSUFFICIENT_CREDITS'),
      startErrorMessage('PRACTICE_PERSONA_NOT_READY'),
      startErrorMessage(START_BUSY),
    ];
    for (const s of sentences) {
      expect(s).not.toMatch(SCORE_WORDS);
      expect(s).not.toMatch(/vocobase/i);
    }
  });
});

describe('format', () => {
  it('formats both clocks and a spoken version', () => {
    expect(formatClock(192)).toBe('03:12');
    expect(formatDuration(408)).toBe('6:48');
    expect(formatDuration(3_725)).toBe('1:02:05');
    expect(spokenDuration(61)).toBe('1 minute 1 second');
    expect(spokenDuration(0)).toBe('0 seconds');
  });

  it('labels the cap, due dates and open calls', () => {
    expect(capLabel(600)).toBe('Up to 10 minutes');
    expect(capLabel(30)).toBe('Up to 1 minute');
    const now = new Date(2026, 10, 24, 9, 0);
    expect(dueLabel(null, false, now)).toBeNull();
    expect(dueLabel(null, true, now)).toBe('overdue');
    expect(dueLabel(new Date(2026, 10, 24, 18).toISOString(), false, now)).toBe('due today');
    expect(dueLabel(new Date(2026, 10, 25, 18).toISOString(), false, now)).toBe('due tomorrow');
    expect(agoLabel(new Date(Date.now() - 3 * 60_000).toISOString())).toBe('3 min ago');
  });

  it('greets by first name, falling back to the email', () => {
    expect(firstName('Priya Sharma', 'p@x.com')).toBe('Priya');
    expect(firstName(null, 'asha.rao@x.com')).toBe('asha.rao');
    expect(initials('Priya Sharma', 'p@x.com')).toBe('PS');
    expect(initials(null, 'asha@x.com')).toBe('A');
  });
});

describe('picker', () => {
  const p = (id: string, name: string, scenario: string): Persona => ({
    id,
    name,
    difficulty: 'EASY',
    label: `${name} (Easy)`,
    brief: { roleCompany: '', scenario, goal: '', opener: 'REP' },
    callCapSecs: 600,
    practisedCount: 0,
    lastPractisedAt: null,
  });
  const list = [p('persona_secret_1', 'Manoj', 'Unhappy with the supplier'), p('persona_secret_2', 'Priya', 'Cold call')];

  it('searches the label and the situation, never the id', () => {
    expect(filterPersonas(list, 'manoj').map((x) => x.name)).toEqual(['Manoj']);
    expect(filterPersonas(list, 'cold').map((x) => x.name)).toEqual(['Priya']);
    expect(filterPersonas(list, 'secret')).toEqual([]);
    expect(filterPersonas(list, '  ')).toHaveLength(2);
    expect(SEARCH_THRESHOLD).toBe(8);
  });
});

describe('microphone', () => {
  it('asks for the chosen device, or any microphone', () => {
    expect(audioConstraints(null)).toEqual({ audio: true });
    expect(audioConstraints('mic-2')).toEqual({ audio: { deviceId: { exact: 'mic-2' } } });
  });
  it('names the problem', () => {
    expect(micProblemOf({ name: 'NotAllowedError' })).toBe('blocked');
    expect(micProblemOf({ name: 'NotFoundError' })).toBe('missing');
    expect(micProblemOf({ name: 'NotReadableError' })).toBe('busy');
  });
});
