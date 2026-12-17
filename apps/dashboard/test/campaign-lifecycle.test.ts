import { describe, expect, it } from 'vitest';
import {
  completeDialog,
  deleteDialog,
  pauseDialog,
  formatScheduledStart,
  lifecycleActionsFor,
  lifecycleMessage,
  scheduleErrorLine,
  scheduleSeed,
  stopDialog,
  validateScheduleAt,
  type LifecycleItem,
  type LifecycleMenuItem,
} from '@/lib/campaigns/lifecycle';
import type { Campaign, CampaignStatus, CampaignType } from '@/lib/types';
import { ApiError } from '@/lib/api';

/**
 * Which lifecycle actions a status permits, as data.
 *
 * The map is the whole point: a click the API would answer with a 409 is a
 * click the page must not offer, and the rules that keep that true — one
 * primary, delete everywhere, complete only on a stopped campaign — are
 * invisible in the JSX and only enforceable here.
 */

const ALL_STATUSES: CampaignStatus[] = [
  'DRAFT',
  'SCHEDULED',
  'RUNNING',
  'PAUSED',
  'COMPLETED',
  'STOPPED',
  'CREDIT_EXHAUSTED',
];

function campaign(over: Partial<Parameters<typeof lifecycleActionsFor>[0]> = {}) {
  return { status: 'DRAFT' as CampaignStatus, scheduledStartAt: null, stoppedAt: null, ...over };
}

function actions(items: LifecycleMenuItem[]): string[] {
  return items.filter((item): item is LifecycleItem => !('separator' in item)).map((i) => i.action);
}

describe('pauseDialog', () => {
  const forType = (type: CampaignType, phoneNumbers = [{ id: 'p1', did: '+919000000001' }]) =>
    pauseDialog({ type, phoneNumbers } as unknown as Campaign);

  it('is null for an OUTBOUND campaign — pausing loses nothing', () => {
    expect(forType('OUTBOUND')).toBeNull();
  });

  it('warns and names the DID for an inbound-facing campaign', () => {
    const dialog = forType('INBOUND');
    expect(dialog).not.toBeNull();
    expect(dialog!.body).toContain('+919000000001');
    expect(dialog!.body).toContain('may not be able to resume');
  });

  it('warns for BOTH too, and lists every number it answers on', () => {
    const dialog = forType('BOTH', [
      { id: 'p1', did: '+919000000001' },
      { id: 'p2', did: '+919000000002' },
    ]);
    expect(dialog!.body).toContain('+919000000001');
    expect(dialog!.body).toContain('+919000000002');
  });

  it('falls back to a phrase when no held numbers are known', () => {
    const dialog = pauseDialog({ type: 'INBOUND', phoneNumbers: [] } as unknown as Campaign);
    expect(dialog!.body).toContain('this campaign’s numbers');
  });
});

describe('lifecycleActionsFor', () => {
  it('offers a draft Start, with scheduling and delete behind the menu', () => {
    const view = lifecycleActionsFor(campaign({ status: 'DRAFT' }));

    expect(view.primary).toEqual({ action: 'start', label: 'Start' });
    expect(actions(view.overflow)).toEqual(['schedule', 'delete']);
    expect(view.note).toBeNull();
  });

  it('separates the destructive item from the rest', () => {
    const view = lifecycleActionsFor(campaign({ status: 'DRAFT' }));

    // The fence, not decoration: Schedule and Delete sit one keystroke apart
    // in a menu where one of them cannot be undone.
    expect(view.overflow[1]).toEqual({ separator: true });
  });

  it('reads a legacy SCHEDULED row as the draft it now would be', () => {
    // Nothing writes this status any more, but rows written before the
    // schedule moved into its own column still carry it.
    const view = lifecycleActionsFor(campaign({ status: 'SCHEDULED' }));

    expect(view.primary?.action).toBe('start');
    expect(actions(view.overflow)).toContain('delete');
  });

  it('drops Schedule once a start is booked, and renames the button', () => {
    // The booking is offered back as "Cancel schedule" on the sticker, so a
    // second scheduling entry in the menu would be two controls for one fact.
    const view = lifecycleActionsFor(
      campaign({ status: 'DRAFT', scheduledStartAt: '2026-09-01T10:00:00.000Z' }),
    );

    expect(actions(view.overflow)).toEqual(['delete']);
    // "Start" beside "Starts tomorrow at 10:00" reads as the thing that is
    // already going to happen. "Start now" says what pressing it does.
    expect(view.primary).toEqual({ action: 'start', label: 'Start now' });
  });

  it('offers Pause on a running campaign', () => {
    const view = lifecycleActionsFor(campaign({ status: 'RUNNING' }));

    expect(view.primary).toEqual({ action: 'pause', label: 'Pause' });
    expect(actions(view.overflow)).toEqual(['stop', 'delete']);
  });

  it('offers Resume on a paused campaign and on one that ran out of credits', () => {
    for (const status of ['PAUSED', 'CREDIT_EXHAUSTED'] as CampaignStatus[]) {
      const view = lifecycleActionsFor(campaign({ status }));

      expect(view.primary).toEqual({ action: 'resume', label: 'Resume' });
      expect(actions(view.overflow)).toEqual(['stop', 'delete']);
    }
  });

  it('offers nothing forward on a completed campaign, and says why', () => {
    const view = lifecycleActionsFor(campaign({ status: 'COMPLETED' }));

    expect(view.primary).toBeNull();
    expect(actions(view.overflow)).toEqual(['delete']);
    expect(view.note).toBe(
      'This campaign has finished. Its configuration and results are read-only, but you can ' +
        'still add contacts to re-open it.',
    );
  });

  it('tells a completed campaign that was stopped from one that ran out', () => {
    // Different sentences because they are different facts: one still takes
    // contacts and the other never will again.
    const view = lifecycleActionsFor(
      campaign({ status: 'COMPLETED', stoppedAt: '2026-08-20T09:00:00.000Z' }),
    );

    expect(view.note).toBe(
      'This campaign was stopped and marked complete. Its configuration and results are read-only.',
    );
  });

  it('offers Mark complete only on a stopped campaign', () => {
    const stopped = lifecycleActionsFor(campaign({ status: 'STOPPED' }));

    expect(stopped.primary).toBeNull();
    expect(actions(stopped.overflow)).toEqual(['complete', 'delete']);
    expect(stopped.note).toBe(
      'This campaign was stopped. Its configuration and results are read-only.',
    );

    for (const status of ALL_STATUSES.filter((s) => s !== 'STOPPED')) {
      expect(actions(lifecycleActionsFor(campaign({ status })).overflow)).not.toContain('complete');
    }
  });

  it('never offers two forward actions at once', () => {
    // One primary is the whole shape of the header: two would ask the reader
    // to choose between them with nothing on screen to choose by.
    for (const status of ALL_STATUSES) {
      const view = lifecycleActionsFor(campaign({ status }));
      const forward = actions(view.overflow).filter((action) =>
        ['start', 'pause', 'resume'].includes(action),
      );

      expect(forward).toEqual([]);
    }
  });

  it('offers Delete in every status', () => {
    // Including RUNNING. The API accepts it there, and a campaign that cannot
    // be deleted while it is live is one nobody can clean up after.
    for (const status of ALL_STATUSES) {
      expect(actions(lifecycleActionsFor(campaign({ status })).overflow)).toContain('delete');
    }
  });

  it('offers Schedule only on a draft', () => {
    for (const status of ALL_STATUSES.filter((s) => s !== 'DRAFT' && s !== 'SCHEDULED')) {
      expect(actions(lifecycleActionsFor(campaign({ status })).overflow)).not.toContain('schedule');
    }
  });

  it('still offers Delete for a status this build has never heard of', () => {
    const view = lifecycleActionsFor(campaign({ status: 'ARCHIVED' as CampaignStatus }));

    expect(view.primary).toBeNull();
    expect(actions(view.overflow)).toEqual(['delete']);
  });
});

describe('the confirmation copy', () => {
  it('says what Stop costs, and names the action that does not cost it', () => {
    const dialog = stopDialog();

    expect(dialog.title).toBe('Stop this campaign?');
    expect(dialog.body).toContain('marked skipped');
    expect(dialog.body).toContain('cannot be resumed');
    expect(dialog.body).toContain('keep running to their natural end');
    // The alternative, in the dialog rather than in a help page: this is the
    // moment somebody discovers they wanted Pause.
    expect(dialog.body).toContain('pause instead');
    expect(dialog.cta).toBe('Stop campaign');
    expect(dialog.tone).toBe('danger');
  });

  it('calls deleting a live campaign what it is', () => {
    for (const status of ['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'] as CampaignStatus[]) {
      const dialog = deleteDialog(status);

      // The label carries the stop, because the reader pressing Delete on a
      // running campaign is stopping it whether or not they meant to.
      expect(dialog.cta).toBe('Stop and delete');
      expect(dialog.body).toContain('still live');
      expect(dialog.body).toContain('calls already connected finish normally');
      expect(dialog.body).toContain('This cannot be undone.');
    }
  });

  it('promises a draft keeps its contacts', () => {
    const dialog = deleteDialog('DRAFT');

    expect(dialog.title).toBe('Delete this draft?');
    expect(dialog.cta).toBe('Delete draft');
    expect(dialog.body).toContain('contacts themselves stay');
  });

  it('says a finished campaign loses its results and keeps its call history', () => {
    const dialog = deleteDialog('COMPLETED');

    expect(dialog.cta).toBe('Delete campaign');
    expect(dialog.body).toContain('erases its results');
    expect(dialog.body).toContain('past call history stay');
  });

  it('says Mark complete only relabels, and does not re-open the queue', () => {
    const dialog = completeDialog();

    expect(dialog.cta).toBe('Mark complete');
    expect(dialog.body).toContain('still will not take new contacts afterwards');
    expect(dialog.body).toContain('create a new campaign for further calls');
    // Not destructive: nothing is dialed and nothing is erased.
    expect(dialog.tone).toBe('default');
  });
});

describe('scheduling', () => {
  it('seeds the picker an hour out, on the minute', () => {
    // Seconds in a datetime-local value are a field some browsers render and
    // none of them need here.
    expect(scheduleSeed(new Date('2026-08-28T09:17:42.500Z'))).toBe(
      localValue(new Date('2026-08-28T10:17:00.000Z')),
    );
  });

  it('refuses a time that is not one, and a time that has passed', () => {
    const now = new Date('2026-08-28T09:00:00.000Z');

    expect(validateScheduleAt('', now)).toBe('Choose the date and time to start.');
    expect(validateScheduleAt('not-a-time', now)).toBe('Choose the date and time to start.');
    expect(validateScheduleAt(localValue(new Date('2026-08-28T08:00:00.000Z')), now)).toBe(
      'Choose a time in the future.',
    );
    expect(validateScheduleAt(localValue(new Date('2026-08-28T10:00:00.000Z')), now)).toBeNull();
  });

  it('says a failed schedule failed, and what to do next', () => {
    // A campaign that silently did not run is the failure this line exists to
    // prevent, so the reason is quoted rather than summarised.
    expect(scheduleErrorLine('Assign an agent before starting this campaign.')).toBe(
      'Scheduled start failed: Assign an agent before starting this campaign. Fix the issue, ' +
        'then start or reschedule.',
    );
  });

  it('renders a booked start as a readable instant', () => {
    expect(formatScheduledStart('2026-09-01T10:30:00.000Z')).toContain('2026');
    // Never a raw ISO string, and never blank for one we cannot read.
    expect(formatScheduledStart('nonsense')).toBe('an unreadable time');
  });
});

describe('lifecycleMessage', () => {
  it('quotes the dialer refusal verbatim', () => {
    // Every one of these names the single thing to fix, and it is the backend
    // that knows which gate refused. Rewording here would let the two drift.
    const err = new ApiError(
      'CAMPAIGN_CALLS_IN_FLIGHT',
      '3 calls are still connected on this campaign. Mark it complete once they finish.',
      409,
    );

    expect(lifecycleMessage(err, 'Could not do that.')).toBe(
      '3 calls are still connected on this campaign. Mark it complete once they finish.',
    );
  });

  it('keeps the credits refusal about this campaign, not about renting a number', () => {
    const err = new ApiError(
      'INSUFFICIENT_CREDITS',
      'This workspace does not have enough credits to start calling. Top up to continue.',
      402,
    );

    expect(lifecycleMessage(err, 'Could not start.')).toBe(
      'This workspace does not have enough credits to start calling. Top up to continue.',
    );
  });

  it('quotes the inbound refusals verbatim — they name the number, the rival campaign, or the agent to fix', () => {
    // The pause dialog warns that resume may be refused because a rival took
    // the released numbers; this is that refusal. Rendered as "That did not
    // work" it says nothing the warning did not already say.
    const conflict = new ApiError(
      'CAMPAIGN_INBOUND_DID_CONFLICT',
      '+919000000001 is already answering for the campaign "Support". Stop that campaign or choose a different number.',
      409,
    );
    expect(lifecycleMessage(conflict, 'Could not resume.')).toBe(conflict.message);

    for (const code of [
      'AGENT_INBOUND_NOT_ENABLED',
      'CAMPAIGN_INBOUND_DID_REQUIRED',
      'CAMPAIGN_INBOUND_DID_UNAVAILABLE',
      'CAMPAIGN_DID_NOT_INBOUND_READY',
      'INBOUND_DISABLED',
    ]) {
      const err = new ApiError(code, `The backend's own sentence for ${code}.`, 409);
      expect(lifecycleMessage(err, 'Could not start.')).toBe(err.message);
    }
  });

  it('quotes a number another agent already answers, and an unreadable inventory, verbatim', () => {
    const inUse = new ApiError(
      'CAMPAIGN_INBOUND_DID_IN_USE',
      '+919429397145 already answers inbound calls for the agent "Front Desk". Remove it from that agent first, or choose a different number.',
      409,
    );
    expect(lifecycleMessage(inUse, 'Could not start.')).toBe(inUse.message);

    // A 502, which would otherwise read as the generic platform outage — this
    // one says nothing was changed and to try again, which the reader needs.
    const unverified = new ApiError(
      'CAMPAIGN_INBOUND_DID_UNVERIFIED',
      "This campaign's numbers could not be checked with the voice platform, so it was not started. Nothing was changed; try again in a minute.",
      502,
    );
    expect(lifecycleMessage(unverified, 'Could not resume.')).toBe(unverified.message);
  });

  it('falls back rather than printing a message this surface did not choose', () => {
    // An UPSTREAM_ERROR can quote the partner's own response, which is the one
    // thing the backend redacts out of its logs.
    const err = new ApiError('UPSTREAM_ERROR', 'partner said: token abc123 invalid', 502);

    expect(lifecycleMessage(err, 'Could not start.')).toBe(
      'The voice platform is temporarily unavailable.',
    );
  });
});

/** The value a `datetime-local` input holds for an instant, in this machine's
 *  zone — which is what the control reads and writes. */
function localValue(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  );
}
