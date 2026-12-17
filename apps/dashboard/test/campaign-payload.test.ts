import { describe, expect, it } from 'vitest';
import {
  buildMidCampaignUpdatePayload,
  buildUpdateCampaignPayload,
  retryLoweringWarning,
  type DraftSettingsDraft,
} from '@/lib/campaigns/payload';

/**
 * The two payloads a campaign settings save may send.
 *
 * They are two builders and not one builder with a flag, because the key sets
 * are the whole difference: a draft save sends the configuration, and a save
 * on a stopped campaign sends exactly the eight fields the backend will accept
 * — every other key it recognises is refused with `CAMPAIGN_CONFIG_LOCKED`,
 * naming fields the operator did not knowingly touch.
 *
 * Both key sets are pinned, and the pin catches the drop as well as the
 * addition. Both builders name every key they send, so a field the settings
 * form spreads into the argument and the builder does not name is discarded in
 * silence — `immediateCallbackMinutes` was, on both paths, which left the knob
 * settable only at creation. A key that quietly joins one of these payloads is
 * either a 400 on every mid-campaign save or a field being written that
 * nothing on screen was editing, and neither shows up as a failing render.
 */

function draft(over: Partial<DraftSettingsDraft> = {}): DraftSettingsDraft {
  return {
    name: 'Q3 outreach',
    type: 'OUTBOUND',
    description: 'Diwali list',
    agentId: 'agent_1',
    phoneNumberIds: ['pn_1', 'pn_2'],
    fromTime: '09:00',
    toTime: '21:00',
    timezone: 'Asia/Kolkata',
  dialDays: [0, 1, 2, 3, 4, 5, 6],
    defaultCountry: 'IN',
    concurrencyLimit: 3,
    retryConcurrency: 1,
    retrySharePercent: 40,
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [15, 60],
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: { city: 'lead_city' },
    ...over,
  };
}

describe('buildUpdateCampaignPayload', () => {
  it('sends exactly the keys the draft form edits', () => {
    expect(Object.keys(buildUpdateCampaignPayload(draft())).sort()).toEqual(
      [
        'agentId',
        'type',
          'concurrencyLimit',
        'cooldownMinutes',
        'defaultCountry',
      'dialDays',
        'fromTime',
        'name',
        'phoneNumberIds',
        'retryConcurrency',
        'retrySharePercent',
        'retryCount',
        'retryDelaysMinutes',
        'timezone',
        'toTime',
        'variableMap',
        'maxGoalFollowUps',
        'followUpDelayHours',
        'maxDialsPerDay',
        // `description` is present with a null value rather than omitted.
        'description',
      ].sort(),
    );
  });

  /**
   * The three fields that are still inert, and the exhaustive key list above
   * is what enforces their absence. They are columns the API still accepts for
   * an older build's sake; sending them would write values nothing reads, and
   * would keep implying the campaign has a ceiling and a resume gap of its
   * own. `goal`, the prose column they replaced, has been absent longer.
   *
   * `maxGoalFollowUps` and `followUpDelayHours` are NOT on this list any more:
   * they are live settings the form owns since 2026-09-09, and the key list
   * above requires them.
   */
  it('sends no retired goal field, and never the prose column', () => {
    const payload = buildUpdateCampaignPayload(draft()) as Record<string, unknown>;

    for (const key of ['goal', 'goalEnabled', 'maxTotalDials', 'immediateCallbackMinutes']) {
      expect(key in payload).toBe(false);
    }
  });

  /** The follow-up settings the form now owns, sent explicitly on every save:
   *  omitted, a stored budget stays in force and paces follow-ups nobody on
   *  the form can see — the argument the ladder is sent under. */
  it('sends the follow-up budget, its wait and the daily cap', () => {
    expect(buildUpdateCampaignPayload(draft({ maxGoalFollowUps: 3, followUpDelayHours: 48, maxDialsPerDay: 1 })))
      .toMatchObject({ maxGoalFollowUps: 3, followUpDelayHours: 48, maxDialsPerDay: 1 });
  });

  /**
   * `null`, and not `{}`. `null` clears the mapping and returns the campaign
   * to the agent's own declared variables; `{}` is a mapping that maps
   * nothing, which the dispatcher reads as "send no variables at all" — so an
   * operator who deleted their rows would silently stop the agent receiving
   * anything.
   */
  /** The direction is DRAFT-only, so the draft builder carries it — and the
   *  mid-campaign builder must not (asserted exhaustively above), or the API
   *  refuses the save with CAMPAIGN_CONFIG_LOCKED. */
  it('sends the campaign type', () => {
    expect(buildUpdateCampaignPayload(draft({ type: 'BOTH' })).type).toBe('BOTH');
  });

  it('sends an emptied variable map as null', () => {
    expect(buildUpdateCampaignPayload(draft({ variableMap: null })).variableMap).toBeNull();
  });

  it('copies the variable map rather than pointing at the editor’s object', () => {
    const map = { city: 'lead_city' };
    const payload = buildUpdateCampaignPayload(draft({ variableMap: map }));

    map.city = 'changed_after_the_send';
    expect(payload.variableMap).toEqual({ city: 'lead_city' });
  });

  it('trims the name and sends a cleared description as null, never ""', () => {
    const payload = buildUpdateCampaignPayload(draft({ name: '  Q3  ', description: '   ' }));

    expect(payload.name).toBe('Q3');
    // "" is not a value the API accepts, and an empty note is not a note.
    expect(payload.description).toBeNull();
  });

  it('sends an emptied optional field as null rather than an empty string', () => {
    const payload = buildUpdateCampaignPayload(
      draft({ agentId: '', timezone: '', fromTime: '', toTime: '', defaultCountry: '' }),
    );

    expect(payload.agentId).toBeNull();
    expect(payload.timezone).toBeNull();
    expect(payload.fromTime).toBeNull();
    expect(payload.toTime).toBeNull();
    expect(payload.defaultCountry).toBeNull();
  });

  it('omits the rotation when it is empty rather than clearing the campaign’s numbers', () => {
    // An empty list is what a failed numbers load looks like, and the form
    // refuses to submit one deliberately. Sending `[]` would erase a working
    // campaign's caller ids on a request nobody meant to make.
    expect('phoneNumberIds' in buildUpdateCampaignPayload(draft({ phoneNumberIds: [] }))).toBe(
      false,
    );
  });

  it('sends a flat cadence as an empty ladder, never an omitted key', () => {
    // Omitted, a stored ladder stays in force and governs retries nobody can
    // see on the form that just saved.
    expect(buildUpdateCampaignPayload(draft({ retryDelaysMinutes: [] })).retryDelaysMinutes).toEqual(
      [],
    );
  });
});

describe('buildMidCampaignUpdatePayload', () => {
  /**
   * Exactly ten fields, exhaustively. It was eight, then three, then six, then
   * seven — the two pacing knobs and the rotation joined because the
   * dispatcher re-reads each on its next pass, then the retries' share — and
   * the last three are the follow-up lane's, live again since 2026-09-09 and
   * mid-campaign editable for the same reason as everything else here.
   * Exhaustive rather than a spot check because the gate refuses fields that
   * CHANGE: a key that rides along and happens to match today is a 400 on the
   * day it stops matching.
   */
  it('sends exactly the ten fields a live campaign accepts', () => {
    const payload = buildMidCampaignUpdatePayload({
      retryCount: 3,
      cooldownMinutes: 45,
      retryDelaysMinutes: [10],
      concurrencyLimit: 6,
      retryConcurrency: 2,
      retrySharePercent: 35,
      maxGoalFollowUps: 1,
      followUpDelayHours: 48,
      maxDialsPerDay: 3,
      phoneNumberIds: ['pn_1', 'pn_2'],
    });

    expect(Object.keys(payload).sort()).toEqual([
      'concurrencyLimit',
      'cooldownMinutes',
      'followUpDelayHours',
      'maxDialsPerDay',
      'maxGoalFollowUps',
      'phoneNumberIds',
      'retryConcurrency',
      'retryCount',
      'retryDelaysMinutes',
      'retrySharePercent',
    ]);
    expect(payload).toEqual({
      retryCount: 3,
      cooldownMinutes: 45,
      retryDelaysMinutes: [10],
      concurrencyLimit: 6,
      retryConcurrency: 2,
      retrySharePercent: 35,
      maxGoalFollowUps: 1,
      followUpDelayHours: 48,
      maxDialsPerDay: 3,
      phoneNumberIds: ['pn_1', 'pn_2'],
    });
  });

  /**
   * An empty rotation is OMITTED, exactly as the draft builder omits it and
   * for the same reason: `[]` and "the numbers could not be loaded" are the
   * same value on a form, and the API refuses an empty list on a live campaign
   * with `CAMPAIGN_NEEDS_PHONE_NUMBER`. A failed number load must not turn an
   * unrelated retry edit into a refusal.
   */
  it('omits an empty rotation rather than asking the API to dial from nothing', () => {
    const payload = buildMidCampaignUpdatePayload({
      retryCount: 3,
      cooldownMinutes: 45,
      retryDelaysMinutes: [10],
      concurrencyLimit: 6,
      retryConcurrency: 2,
      retrySharePercent: 0,
      maxGoalFollowUps: 0,
      followUpDelayHours: 24,
      maxDialsPerDay: 2,
      phoneNumberIds: [],
    });

    expect('phoneNumberIds' in payload).toBe(false);
  });

  /** The rotation is copied, for the ladder's reason: the picker holds the
   *  live array, and a payload still pointing at it describes whatever was
   *  reordered after the send. */
  it('carries the rotation as its own array', () => {
    const rotation = ['pn_1'];
    const payload = buildMidCampaignUpdatePayload({
      retryCount: 2,
      cooldownMinutes: 30,
      retryDelaysMinutes: [],
      concurrencyLimit: 2,
      retryConcurrency: 0,
      retrySharePercent: 0,
      maxGoalFollowUps: 0,
      followUpDelayHours: 24,
      maxDialsPerDay: 2,
      phoneNumberIds: rotation,
    });

    rotation.push('pn_2');

    expect(payload.phoneNumberIds).toEqual(['pn_1']);
  });

  it('carries the ladder as its own array, so a later edit cannot mutate what was sent', () => {
    const ladder = [10, 20];
    const payload = buildMidCampaignUpdatePayload({
      retryCount: 2,
      cooldownMinutes: 30,
      retryDelaysMinutes: ladder,
      concurrencyLimit: 2,
      retryConcurrency: 0,
      retrySharePercent: 0,
      maxGoalFollowUps: 0,
      followUpDelayHours: 24,
      maxDialsPerDay: 2,
      phoneNumberIds: ['pn_1'],
    });

    ladder.push(30);
    expect(payload.retryDelaysMinutes).toEqual([10, 20]);
  });
});

describe('retryLoweringWarning', () => {
  it('warns whenever the draft count is below the saved one', () => {
    const warning = retryLoweringWarning(5, 2);

    expect(warning).toContain('waiting on an attempt above 2');
    expect(warning).toContain('marked skipped');
    // The exception matters most: an operator who reads this as "everything
    // waiting is cancelled" will not lower a budget they should lower.
    expect(warning).toContain('callback');
  });

  it('says nothing when the count is unchanged or raised', () => {
    expect(retryLoweringWarning(2, 2)).toBeNull();
    expect(retryLoweringWarning(2, 4)).toBeNull();
  });
});

/**
 * A campaign that never dials sends nothing about dialing.
 *
 * The branch lives INSIDE the builder rather than at the call site, because
 * the builder is the one canonical statement of what this form means and
 * `useIsDirty` compares its serialized output. A form that hid a panel while
 * the builder went on sending the field would leave a payload key that never
 * changes but is always present — harmless today, and exactly the kind of
 * thing a later default change turns into a Save armed on load.
 */
describe('buildUpdateCampaignPayload on an INBOUND draft', () => {
  const DIALING = [
    'fromTime',
    'toTime',
    'timezone',
    'dialDays',
    'defaultCountry',
    'concurrencyLimit',
    'retryConcurrency',
    'retrySharePercent',
    'retryCount',
    'cooldownMinutes',
    'retryDelaysMinutes',
    'maxGoalFollowUps',
    'followUpDelayHours',
    'maxDialsPerDay',
  ];

  it('drops every dialing field', () => {
    const payload = buildUpdateCampaignPayload(draft({ type: 'INBOUND' }));

    for (const key of DIALING) expect(payload).not.toHaveProperty(key);
  });

  it('keeps what the campaign IS', () => {
    const payload = buildUpdateCampaignPayload(draft({ type: 'INBOUND' }));

    expect(payload).toMatchObject({
      name: 'Q3 outreach',
      type: 'INBOUND',
      description: 'Diwali list',
      agentId: 'agent_1',
      phoneNumberIds: ['pn_1', 'pn_2'],
      // The variable map is NOT a dialing setting: it is how a known caller's
      // fields reach the bot on an inbound answer, which `buildInboundVariables`
      // reads.
      variableMap: { city: 'lead_city' },
    });
  });

  it('keeps every dialing field for BOTH, which still dials', () => {
    const payload = buildUpdateCampaignPayload(draft({ type: 'BOTH' }));

    for (const key of DIALING) expect(payload).toHaveProperty(key);
  });
});
