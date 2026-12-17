import { describe, expect, it } from 'vitest';
import {
  deriveContactState,
  formatRelativeToNow,
  isSettledContactState,
} from '@/lib/campaigns/contact-state';
import type { CampaignContactStatus, ContactArmKind } from '@/lib/types';

/**
 * What a row says is going to happen next.
 *
 * This is the sentence an operator plans their morning around, so every claim
 * here is one somebody acts on. Two failures matter most: reading a stale
 * `callbackAt` as a promise puts a call in the future that nobody is going to
 * place, and reading a promised callback as an automatic retry tells the
 * operator the campaign will get to it on its own when the lead was given a
 * time.
 */

const NOW = new Date('2026-08-28T10:00:00.000Z');

function at(offsetMinutes: number): string {
  return new Date(NOW.getTime() + offsetMinutes * 60_000).toISOString();
}

function contact(over: {
  status?: CampaignContactStatus;
  attempts?: number;
  callbackAt?: string | null;
  nextEligibleAt?: string | null;
  followUpCount?: number;
  armKind?: ContactArmKind;
} = {}) {
  return {
    status: 'PENDING' as CampaignContactStatus,
    attempts: 0,
    callbackAt: null,
    nextEligibleAt: null,
    ...over,
  };
}

describe('callbacks are checked before retries', () => {
  it('reads an armed future callback as the promise, not as a retry', () => {
    // The two share `nextEligibleAt`, and a retried contact who then booked a
    // callback satisfies both readings. The promise wins: somebody was given a
    // time, and "Retry scheduled" does not say that.
    const state = deriveContactState(
      contact({ attempts: 2, callbackAt: at(90), nextEligibleAt: at(90) }),
      NOW,
    );

    expect(state.kind).toBe('callback-scheduled');
    expect(state.label).toBe('Callback scheduled');
    expect(state.detail).toBe('Due in about 2 hours');
  });

  it('marks an armed callback whose time has passed as overdue', () => {
    const state = deriveContactState(
      contact({ attempts: 1, callbackAt: at(-12), nextEligibleAt: at(-12) }),
      NOW,
    );

    expect(state.kind).toBe('callback-overdue');
    expect(state.label).toBe('Callback overdue');
    expect(state.tone).toBe('danger');
    expect(state.detail).toBe('12 minutes late');
  });
});

/**
 * A resume, which is the one thing on this surface that must never be called a
 * callback.
 *
 * The engine picks the moment — minutes after a call cut out — and the agent
 * is told to write `null` for a requested time, so there is no hour anybody
 * was given. Announced as "the lead asked to be called at this time", it sends
 * an operator into the next call apologising for a promise nobody made.
 */
describe('a dropped conversation being resumed', () => {
  it('says who chose the time, and never says callback', () => {
    const state = deriveContactState(
      contact({ attempts: 1, followUpCount: 1, armKind: 'RESUME', nextEligibleAt: at(4) }),
      NOW,
    );

    expect(state.kind).toBe('resume-scheduled');
    expect(state.label).toBe('Resuming a dropped call');
    expect(state.label).not.toMatch(/callback/i);
    expect(state.detail).toBe('Eligible in 4 minutes');
  });

  it('reads an instant already passed as due, not as late', () => {
    // Nothing was promised, so nothing is overdue. The sweep runs on an
    // interval and this is eligibility, not a ringing telephone.
    const state = deriveContactState(
      contact({ attempts: 1, followUpCount: 1, armKind: 'RESUME', nextEligibleAt: at(-9) }),
      NOW,
    );

    expect(state.kind).toBe('resume-due');
    expect(state.label).toBe('Resume due');
    expect(state.detail).toBe('Eligible now');
  });

  it('outranks a stale callbackAt that happens to match', () => {
    // A contact called back once keeps that timestamp for ever, so a resume
    // armed afterwards can land on the pair by coincidence. `armKind` is the
    // authoritative answer and is read before the guess.
    const state = deriveContactState(
      contact({
        attempts: 1,
        armKind: 'RESUME',
        callbackAt: at(4),
        nextEligibleAt: at(4),
      }),
      NOW,
    );

    expect(state.kind).toBe('resume-scheduled');
  });

  it('says nothing of the kind once the contact has settled', () => {
    // `armKind` is meaningful while a contact is waiting; a settled row keeps
    // whatever it last carried.
    for (const status of ['COMPLETED', 'FAILED', 'SKIPPED'] as CampaignContactStatus[]) {
      const state = deriveContactState(
        contact({ status, armKind: 'RESUME', nextEligibleAt: at(4) }),
        NOW,
      );

      expect(state.kind).not.toBe('resume-scheduled');
      expect(state.kind).not.toBe('resume-due');
    }
  });
});

describe('the armed predicate', () => {
  it('needs both instants, equal', () => {
    const armed = deriveContactState(
      contact({ callbackAt: at(30), nextEligibleAt: at(30) }),
      NOW,
    );

    expect(armed.kind).toBe('callback-scheduled');
  });

  it('ignores a callback that does not match the next eligible instant', () => {
    // Stale history: this contact was called back once and has since gone back
    // on the ordinary retry ladder. A bare `callbackAt` would relabel every
    // later retry as a promise nobody made.
    const state = deriveContactState(
      contact({ attempts: 1, callbackAt: at(-600), nextEligibleAt: at(40) }),
      NOW,
    );

    expect(state.kind).toBe('cooling-down');
  });

  it('ignores a callback with no next-eligible instant at all', () => {
    const state = deriveContactState(contact({ callbackAt: at(30), nextEligibleAt: null }), NOW);

    expect(state.kind).toBe('waiting');
  });

  it('ignores a next-eligible instant with no callback', () => {
    const state = deriveContactState(
      contact({ attempts: 1, callbackAt: null, nextEligibleAt: at(30) }),
      NOW,
    );

    expect(state.kind).toBe('cooling-down');
  });

  it('compares instants by value, not by string', () => {
    // Two spellings of one moment. Compared as text these are different and
    // the promise disappears.
    const state = deriveContactState(
      contact({ callbackAt: '2026-08-28T11:00:00.000Z', nextEligibleAt: '2026-08-28T16:30:00+05:30' }),
      NOW,
    );

    expect(state.kind).toBe('callback-scheduled');
  });

  it('takes armKind over the instants wherever the backend sends one', () => {
    // The pair was always an inference. Where the arm is reported it is the
    // answer, so a FOLLOW_UP whose instants coincide is not relabelled a
    // promise, and a CALLBACK is one whether or not they do.
    expect(
      deriveContactState(
        contact({ attempts: 1, armKind: 'FOLLOW_UP', followUpCount: 1, callbackAt: at(30), nextEligibleAt: at(30) }),
        NOW,
      ).kind,
    ).toBe('follow-up-scheduled');

    expect(
      deriveContactState(
        contact({ armKind: 'CALLBACK', callbackAt: at(30), nextEligibleAt: at(30) }),
        NOW,
      ).kind,
    ).toBe('callback-scheduled');
  });

  it('falls back to the instants for a backend that sends no armKind', () => {
    expect(
      deriveContactState(contact({ callbackAt: at(30), nextEligibleAt: at(30) }), NOW).kind,
    ).toBe('callback-scheduled');
  });

  it('stops reading callbackAt once the contact is no longer waiting', () => {
    // A settled contact keeps the timestamps that got it there. Read as live,
    // a completed call would keep advertising a callback that has happened.
    for (const status of ['COMPLETED', 'FAILED', 'QUEUED'] as CampaignContactStatus[]) {
      const state = deriveContactState(
        contact({ status, callbackAt: at(60), nextEligibleAt: at(60) }),
        NOW,
      );

      expect(state.kind).not.toBe('callback-scheduled');
      expect(state.kind).not.toBe('callback-overdue');
    }
  });
});

describe('retries and waiting', () => {
  it('says a retry is scheduled while the cooldown runs', () => {
    const state = deriveContactState(contact({ attempts: 1, nextEligibleAt: at(25) }), NOW);

    expect(state).toMatchObject({
      kind: 'cooling-down',
      label: 'Retry scheduled',
      tone: 'warning',
      detail: 'Eligible in 25 minutes',
    });
  });

  it('says a retry is due once the cooldown has passed', () => {
    const state = deriveContactState(contact({ attempts: 1, nextEligibleAt: at(-5) }), NOW);

    expect(state).toMatchObject({
      kind: 'retry-due',
      label: 'Retry due',
      tone: 'warning',
      detail: 'Eligible now',
    });
  });

  it('treats a retried contact with no eligible instant as due', () => {
    expect(deriveContactState(contact({ attempts: 2, nextEligibleAt: null }), NOW).kind).toBe(
      'retry-due',
    );
  });

  it('waits, with no detail, for a contact that has never been dialed', () => {
    const state = deriveContactState(contact(), NOW);

    expect(state).toMatchObject({ kind: 'waiting', label: 'Waiting', tone: 'neutral' });
    expect(state.detail).toBeNull();
  });

  it('says when an undialed contact becomes eligible, if the dialer said', () => {
    const state = deriveContactState(contact({ nextEligibleAt: at(180) }), NOW);

    expect(state).toMatchObject({ kind: 'waiting', detail: 'Eligible in about 3 hours' });
  });
});

describe('settled contacts', () => {
  it('reports a live call as a call, not as a queue position', () => {
    expect(deriveContactState(contact({ status: 'QUEUED', attempts: 1 }), NOW)).toMatchObject({
      kind: 'dialing',
      label: 'On a call',
      tone: 'accent',
    });
    expect(deriveContactState(contact({ status: 'CALLING' }), NOW).kind).toBe('dialing');
  });

  it('reports a completed contact without claiming what was said', () => {
    const state = deriveContactState(contact({ status: 'COMPLETED', attempts: 1 }), NOW);

    expect(state).toMatchObject({ kind: 'completed', label: 'Completed', tone: 'success' });
    // The outcome badge beside it says how the call landed. Asserting it here
    // would be a second copy of that claim, free to disagree.
    expect(state.detail).toBeNull();
  });

  it('says how many retries a failed contact used, singular and plural', () => {
    expect(deriveContactState(contact({ status: 'FAILED', attempts: 1 }), NOW).detail).toBe(
      'After 1 retry',
    );
    expect(deriveContactState(contact({ status: 'FAILED', attempts: 3 }), NOW).detail).toBe(
      'After 3 retries',
    );
  });

  it('says a failed contact will not be retried when none were used', () => {
    // A permanent outcome — blocked, or a carrier failure — settles on the
    // first call whatever the budget allows. "After 0 retries" would read as a
    // budget that ran out.
    const state = deriveContactState(contact({ status: 'FAILED', attempts: 0 }), NOW);

    expect(state).toMatchObject({ kind: 'failed', label: 'Failed', tone: 'danger' });
    expect(state.detail).toBe('Will not retry');
  });

  it('says why a skipped contact was never called', () => {
    const state = deriveContactState(contact({ status: 'SKIPPED' }), NOW);

    expect(state).toMatchObject({ kind: 'skipped', label: 'Skipped', tone: 'neutral' });
    expect(state.detail).toBe('Campaign stopped before this contact was dialed');
  });

  it('calls an excluded contact removed', () => {
    // Removed is something a person did; skipped is something the campaign
    // did. The two never share a word.
    expect(deriveContactState(contact({ status: 'EXCLUDED' }), NOW)).toMatchObject({
      kind: 'excluded',
      label: 'Removed',
      detail: null,
    });
  });

  it('falls back to waiting for a status it does not know', () => {
    const state = deriveContactState(
      contact({ status: 'SOMETHING_NEW' as CampaignContactStatus }),
      NOW,
    );

    expect(state.kind).toBe('waiting');
  });
});

describe('formatRelativeToNow', () => {
  it('is coarse, and never counts seconds', () => {
    expect(formatRelativeToNow(at(0.5), NOW)).toBe('in under a minute');
    expect(formatRelativeToNow(at(12), NOW)).toBe('in 12 minutes');
    expect(formatRelativeToNow(at(1), NOW)).toBe('in 1 minute');
    expect(formatRelativeToNow(at(240), NOW)).toBe('in about 4 hours');
    expect(formatRelativeToNow(at(60), NOW)).toBe('in about 1 hour');
    expect(formatRelativeToNow(at(60 * 48), NOW)).toBe('in about 2 days');
  });

  it('rolls up rather than printing 60 minutes or 24 hours', () => {
    expect(formatRelativeToNow(at(59.7), NOW)).toBe('in about 1 hour');
    expect(formatRelativeToNow(at(60 * 23.9), NOW)).toBe('in about 1 day');
  });

  it('never shows a negative number', () => {
    // "in -14 minutes" is what a bare subtraction renders, and it is the one
    // phrasing that makes a reader distrust the whole column.
    expect(formatRelativeToNow(at(-14), NOW)).toBe('now');
    expect(formatRelativeToNow(at(-14), NOW, { past: 'late' })).toBe('14 minutes late');
    expect(formatRelativeToNow(at(-14), NOW, { past: 'ago' })).toBe('14 minutes ago');
  });

  it('has a phrase for the moment itself in each mode', () => {
    expect(formatRelativeToNow(at(-0.2), NOW)).toBe('now');
    expect(formatRelativeToNow(at(-0.2), NOW, { past: 'late' })).toBe('due now');
    expect(formatRelativeToNow(at(-0.2), NOW, { past: 'ago' })).toBe('just now');
  });

  it('keeps the coarse units in the past too', () => {
    expect(formatRelativeToNow(at(-240), NOW, { past: 'late' })).toBe('about 4 hours late');
    expect(formatRelativeToNow(at(-60 * 72), NOW, { past: 'ago' })).toBe('about 3 days ago');
  });

  it('says nothing at all about a timestamp it cannot read', () => {
    // An unreadable instant is not "now". Returning a phrase would put a
    // fabricated time on a row the platform told us nothing about.
    expect(formatRelativeToNow('not a date', NOW)).toBeNull();
  });
});

/**
 * A contact waiting for a follow-up is not waiting for a retry.
 *
 * The goal re-arm writes `status: 'PENDING'`, a fresh `nextEligibleAt` and
 * `followUpCount + 1`, and deliberately moves neither `attempts` nor
 * `callbackAt`. Read on `attempts` alone that is indistinguishable from a
 * cooldown — so every surface said "Retry scheduled", and an operator who
 * lowered `retryCount` to stop the redials changed nothing, because it was
 * never a retry.
 *
 * The gate is the backend's own (`dialer.ts`): a callback claim first, then
 * `followUpCount > 0`, then the ordinary ladder.
 */
describe('follow-ups after a partly collected goal', () => {
  it('names a follow-up rather than a retry while it waits', () => {
    const state = deriveContactState(
      contact({ attempts: 1, followUpCount: 1, nextEligibleAt: at(60 * 24) }),
      NOW,
    );

    expect(state.kind).toBe('follow-up-scheduled');
    expect(state.label).toBe('Follow-up scheduled');
    expect(state.detail).toBe('Eligible in about 1 day');
  });

  it('names a follow-up that is due, not a retry that is due', () => {
    const state = deriveContactState(
      contact({ attempts: 2, followUpCount: 2, nextEligibleAt: at(-5) }),
      NOW,
    );

    expect(state.kind).toBe('follow-up-due');
    expect(state.label).toBe('Follow-up due');
    expect(state.detail).toBe('Eligible now');
  });

  it('reads a follow-up on a contact no retry ever touched', () => {
    // The ordinary shape: answered on the first call, gave part of the goal,
    // and was re-armed. `attempts` is still 0, so the old rule read this as a
    // contact nobody had dialled.
    const state = deriveContactState(
      contact({ attempts: 0, followUpCount: 1, nextEligibleAt: at(90) }),
      NOW,
    );

    expect(state.kind).toBe('follow-up-scheduled');
  });

  it('still lets a booked callback win', () => {
    // The precedence the surface already keeps: somebody was given a time,
    // and that outranks anything the engine decided on its own.
    const state = deriveContactState(
      contact({ attempts: 1, followUpCount: 1, callbackAt: at(45), nextEligibleAt: at(45) }),
      NOW,
    );

    expect(state.kind).toBe('callback-scheduled');
  });

  it('says nothing about follow-ups on a settled contact', () => {
    // A settled contact keeps the counter that got it there. Read as live it
    // would advertise a call that is never coming.
    for (const status of ['COMPLETED', 'FAILED', 'EXCLUDED'] as CampaignContactStatus[]) {
      const state = deriveContactState(
        contact({ status, attempts: 1, followUpCount: 2, nextEligibleAt: at(60) }),
        NOW,
      );

      expect(state.kind).not.toBe('follow-up-scheduled');
      expect(state.kind).not.toBe('follow-up-due');
    }
  });

  it('is a plain retry again on a row from a backend that sends no counter', () => {
    // Absent is not zero anywhere else on this surface, but here it has to
    // read as "no follow-up": claiming one from a field the API never sent
    // would relabel every cooldown in the product.
    const state = deriveContactState(contact({ attempts: 1, nextEligibleAt: at(25) }), NOW);

    expect(state.kind).toBe('cooling-down');
  });
});

describe('isSettledContactState', () => {
  /** The four statuses no further call is coming for. Read off the derived
   *  kind rather than the raw status, so every surface agrees with the row
   *  label about which contacts are finished with. */
  it('is true for every status that is finished with', () => {
    for (const status of ['COMPLETED', 'FAILED', 'SKIPPED', 'EXCLUDED'] as CampaignContactStatus[]) {
      expect(isSettledContactState(deriveContactState(contact({ status }), NOW))).toBe(true);
    }
  });

  it('is false for every state a call may still come from', () => {
    for (const state of [
      deriveContactState(contact(), NOW),
      deriveContactState(contact({ status: 'QUEUED' }), NOW),
      deriveContactState(contact({ status: 'CALLING' }), NOW),
      deriveContactState(contact({ attempts: 1, nextEligibleAt: at(25) }), NOW),
      deriveContactState(contact({ attempts: 1, nextEligibleAt: at(-5) }), NOW),
      deriveContactState(contact({ followUpCount: 1, nextEligibleAt: at(60) }), NOW),
      deriveContactState(contact({ callbackAt: at(30), nextEligibleAt: at(30) }), NOW),
      deriveContactState(contact({ callbackAt: at(-30), nextEligibleAt: at(-30) }), NOW),
    ]) {
      expect(isSettledContactState(state)).toBe(false);
    }
  });
});
