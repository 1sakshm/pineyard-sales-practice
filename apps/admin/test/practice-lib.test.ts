import { describe, expect, it } from 'vitest';
import { date } from '@/lib/format';
import {
  addedLeadMessage,
  auditActionLabel,
  auditDetails,
  backfillMessage,
  checkLeadEntries,
  checkSettingsPatch,
  DEFAULT_MAX_LIVE_CALL_CAP,
  settingError,
  isPracticeSettingKey,
  leadAccess,
  parseLeadLines,
  practiceView,
  readinessItems,
  sortLeads,
} from '@/lib/practice';
import type { PracticeLead } from '@/lib/types';

/**
 * The Sales Practice rules shared by the server actions and the forms. The
 * first block is S29: a server action is a POST endpoint of its own, and the
 * old `LIMITS[key]` lookup let `constructor`, `toString` and `__proto__`
 * through as limits with no bounds at all.
 */

describe('checkSettingsPatch (S29)', () => {
  it('refuses inherited Object keys as settings', () => {
    for (const key of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(isPracticeSettingKey(key)).toBe(false);
      expect(checkSettingsPatch({ [key]: 5 })).toEqual({
        ok: false,
        message: 'That is not a Sales Practice setting.',
      });
    }
  });

  it('refuses a __proto__ own key, which a computed key makes real', () => {
    const body = JSON.parse('{"__proto__": 5}');
    expect(Object.hasOwn(body, '__proto__')).toBe(true);
    expect(checkSettingsPatch(body).ok).toBe(false);
  });

  it('refuses unknown keys, including status, which has its own action', () => {
    expect(checkSettingsPatch({ enabled: true }).ok).toBe(false);
    expect(checkSettingsPatch({ status: 'LIVE' }).ok).toBe(false);
  });

  it('refuses a value that is not a whole number', () => {
    for (const value of ['40', 2.5, Number.NaN, Infinity, true, {}, []]) {
      expect(checkSettingsPatch({ liveCallCap: value }).ok).toBe(false);
    }
  });

  it('refuses null on a setting that has no "no limit"', () => {
    expect(checkSettingsPatch({ dailyLimit: null }).ok).toBe(false);
  });

  it('takes null as "no limit" where that exists', () => {
    expect(checkSettingsPatch({ seatLimit: null, retentionDays: null })).toEqual({
      ok: true,
      patch: { seatLimit: null, retentionDays: null },
    });
  });

  it('holds each bound', () => {
    expect(checkSettingsPatch({ liveCallCap: 0 }).ok).toBe(false);
    expect(checkSettingsPatch({ liveCallCap: 201 }).ok).toBe(false);
    expect(checkSettingsPatch({ dailyLimit: 501 }).ok).toBe(false);
    expect(checkSettingsPatch({ defaultPassScore: 101 }).ok).toBe(false);
    expect(checkSettingsPatch({ seatLimit: 0 }).ok).toBe(false);
    expect(checkSettingsPatch({ retentionDays: 29 }).ok).toBe(false);
    expect(checkSettingsPatch({ defaultPassScore: 0 }).ok).toBe(true);
  });

  it('requires the call caps in whole minutes, since that is what the form shows', () => {
    expect(checkSettingsPatch({ callCapSecs: 630 }).ok).toBe(false);
    expect(checkSettingsPatch({ callCapSecs: 60 }).ok).toBe(false);
    expect(checkSettingsPatch({ maxCallCapSecs: 3660 }).ok).toBe(false);
    expect(checkSettingsPatch({ callCapSecs: 900 })).toEqual({ ok: true, patch: { callCapSecs: 900 } });
  });

  it('refuses a cap above the ceiling sent beside it', () => {
    expect(checkSettingsPatch({ callCapSecs: 1200, maxCallCapSecs: 600 }).ok).toBe(false);
  });

  it('refuses a non-object and an empty patch', () => {
    for (const input of [null, undefined, 'liveCallCap', 5, []]) {
      expect(checkSettingsPatch(input).ok).toBe(false);
    }
    expect(checkSettingsPatch({})).toEqual({ ok: false, message: 'Nothing was changed.' });
  });
});

describe('practiceView', () => {
  it('derives the status from `enabled` for an API that predates it, and says so', () => {
    const view = practiceView({ enabled: true, live_call_cap: 20, daily_limit: 50 });
    expect(view.status).toBe('LIVE');
    expect(view.statusReported).toBe(false);
    // Not reported is not zero.
    expect(view.seatsUsed).toBeNull();
    expect(view.seatLimit).toBeUndefined();
    expect(view.readiness).toBeNull();
    expect(readinessItems(view)).toBeNull();
  });

  it('reads the status when the API sends one', () => {
    const view = practiceView({ status: 'SETUP', enabled: true });
    expect(view.status).toBe('SETUP');
    expect(view.statusReported).toBe(true);
  });

  it('reads the live-call ceiling, falling back to the backend default of 50, never 200', () => {
    expect(practiceView({ max_live_call_cap: 80 }).maxLiveCallCap).toBe(80);
    expect(practiceView({}).maxLiveCallCap).toBe(DEFAULT_MAX_LIVE_CALL_CAP);
    expect(DEFAULT_MAX_LIVE_CALL_CAP).toBe(50);
    // Junk is not a ceiling.
    expect(practiceView({ max_live_call_cap: 0 }).maxLiveCallCap).toBe(50);
    expect(practiceView({ max_live_call_cap: 2.5 }).maxLiveCallCap).toBe(50);
  });
});

describe('the live-call ceiling', () => {
  it('checks the cap against the platform ceiling when one is given', () => {
    expect(settingError('liveCallCap', 51, { maxLiveCallCap: 50 })).toBe(
      "The live-call cap must be a whole number from 1 to 50, the platform's ceiling.",
    );
    expect(settingError('liveCallCap', 50, { maxLiveCallCap: 50 })).toBeNull();
    expect(settingError('liveCallCap', 120, { maxLiveCallCap: 150 })).toBeNull();
    expect(checkSettingsPatch({ liveCallCap: 60 }, { maxLiveCallCap: 50 }).ok).toBe(false);
  });

  it('keeps the outer bound when no ceiling is given (the server action)', () => {
    expect(settingError('liveCallCap', 120)).toBeNull();
    expect(settingError('liveCallCap', 201)).not.toBeNull();
    // A nonsense ceiling does not loosen or break the rule.
    expect(settingError('liveCallCap', 120, { maxLiveCallCap: 0 })).toBeNull();
  });
});

describe('backfillMessage', () => {
  it('says what is left and that it needs another run', () => {
    expect(backfillMessage({ rescored: 1, skipped: 0, remaining: 5 }, 'workspace')).toBe(
      '1 call re-scored. 5 calls still on the old rules. Run it again to continue.',
    );
    expect(backfillMessage({ rescored: 12, skipped: 0, remaining: 0 }, 'platform')).toBe(
      '12 calls re-scored. No calls across the platform are left on the old rules.',
    );
  });
});

describe('readinessItems', () => {
  it('names every gap in words', () => {
    const items = readinessItems(
      practiceView({
        status: 'SETUP',
        readiness: {
          active_lead: true,
          lead_signed_in: false,
          published_personas: 0,
          credits: { balance: '12.5', sufficient: false },
        },
      }),
    )!;
    expect(items.map((item) => [item.key, item.ok])).toEqual([
      ['lead', true],
      ['signed-in', false],
      ['personas', false],
      ['credits', false],
    ]);
    expect(items[3].detail).toMatch(/12\.5 credits/);
  });
});

describe('parseLeadLines', () => {
  it('reads email, "Name, email", "email, Name" and "Name <email>"', () => {
    const { entries, invalid } = parseLeadLines(
      [
        'raj@acme.test',
        'Priya Shah, priya@acme.test',
        'sam@acme.test; Sam Rao',
        '"Ana Diaz" <ana@acme.test>',
        '',
        'not an address',
      ].join('\n'),
    );
    expect(entries).toEqual([
      { email: 'raj@acme.test' },
      { email: 'priya@acme.test', name: 'Priya Shah' },
      { email: 'sam@acme.test', name: 'Sam Rao' },
      { email: 'ana@acme.test', name: 'Ana Diaz' },
    ]);
    expect(invalid).toEqual(['not an address']);
  });

  it('folds a repeated address into the first, whatever its case', () => {
    expect(parseLeadLines('a@x.test\nA@X.test, Again').entries).toEqual([{ email: 'a@x.test' }]);
  });
});

describe('checkLeadEntries', () => {
  it('refuses an empty list, a non-list, a bad email and an oversized one', () => {
    expect(checkLeadEntries([]).ok).toBe(false);
    expect(checkLeadEntries('a@x.test').ok).toBe(false);
    expect(checkLeadEntries([{ email: 'nope' }]).ok).toBe(false);
    expect(checkLeadEntries([{ email: 42 }]).ok).toBe(false);
    expect(checkLeadEntries(Array.from({ length: 101 }, (_, i) => ({ email: `a${i}@x.test` }))).ok).toBe(
      false,
    );
  });

  it('keeps names and drops blank ones', () => {
    expect(checkLeadEntries([{ email: ' a@x.test ', name: ' A ' }, { email: 'b@x.test', name: '' }])).toEqual({
      ok: true,
      entries: [{ email: 'a@x.test', name: 'A' }, { email: 'b@x.test' }],
    });
  });
});

describe('addedLeadMessage', () => {
  it('reports EXISTING_USER as a sign-in link, not as "Invite not sent"', () => {
    const message = addedLeadMessage({ email: 'a@x.test', inviteStatus: 'EXISTING_USER' });
    expect(message).toMatch(/already have an Pineyard sign-in/);
    expect(message).not.toMatch(/not sent/);
  });

  it('says a held invite waits for the workspace to leave Off', () => {
    expect(addedLeadMessage({ email: 'a@x.test', inviteStatus: 'HELD' })).toMatch(/leaves Off/);
  });

  it('says how many agents came back with a restored lead', () => {
    expect(addedLeadMessage({ email: 'a@x.test', inviteStatus: 'QUEUED', restoredAgents: 4 })).toMatch(
      /Restored with 4 agents\./,
    );
  });

  it('still reads the v1 `invited` flag', () => {
    expect(addedLeadMessage({ email: 'a@x.test', invited: true })).toMatch(/Invite sent\./);
    expect(addedLeadMessage({ email: 'a@x.test', invited: false })).toMatch(/Invite not sent/);
  });
});

const lead = (over: Partial<PracticeLead>): PracticeLead => ({
  id: 'l',
  email: 'a@x.test',
  name: null,
  signedIn: false,
  linkedAt: null,
  lastSeenAt: null,
  inviteStatus: null,
  invitedAt: null,
  createdBy: 'Pineyard staff console',
  createdAt: '2026-11-20T10:00:00.000Z',
  removedAt: null,
  agents: 0,
  calls30d: 0,
  activeAgents7d: 0,
  ...over,
});

describe('leads', () => {
  it('puts active leads first whatever order the API sent (B12)', () => {
    const sorted = sortLeads([
      lead({ id: '1', email: 'a@x.test', removedAt: '2026-11-21T00:00:00.000Z' }),
      lead({ id: '2', email: 'z@x.test' }),
      lead({ id: '3', email: 'b@x.test' }),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['3', '2', '1']);
  });

  it('shows an unsigned lead as invited until they sign in', () => {
    expect(leadAccess(lead({ inviteStatus: 'SENT' })).label).toBe('Invited');
    expect(leadAccess(lead({ inviteStatus: 'EXISTING_USER' })).label).toBe('Invited');
    expect(leadAccess(lead({ signedIn: true, inviteStatus: 'SENT' })).label).toBe('Signed in');
  });
});

describe('audit', () => {
  it('labels known actions and renders an unknown one as itself', () => {
    expect(auditActionLabel('STATUS_CHANGED')).toBe('Status changed');
    expect(auditActionLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });

  it('reads before/after pairs as a change', () => {
    expect(
      auditDetails({ liveCallCap: { before: 20, after: 10 }, email: 'a@x.test', moved: null }),
    ).toEqual(['liveCallCap: 20 → 10', 'email: a@x.test', 'moved: none']);
  });
});

describe('date (B23)', () => {
  it('spells an instant identically on every runtime: 24-hour, UTC, fixed month names', () => {
    expect(date('2026-09-10T20:30:00.000Z')).toBe('Sep 10, 2026, 20:30');
    expect(date('2026-01-02T03:04:00.000Z')).toBe('Jan 02, 2026, 03:04');
  });
});
