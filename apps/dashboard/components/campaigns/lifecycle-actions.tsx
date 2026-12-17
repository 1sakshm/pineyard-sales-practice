'use client';

import { type ComponentProps, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type DateValue,
  getLocalTimeZone,
  parseDateTime,
  Time,
  toCalendarDate,
  toTime,
  today,
} from '@internationalized/date';
import { Calendar, DateField, DatePicker, Label, TimeField } from '@heroui/react';
import { ApiError, useApi } from '@/lib/api';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { PendingNotice } from '@/components/agents/tab-state';
import { OverflowMenu, type OverflowMenuItem } from '@/components/ui/overflow-menu';
import { DuplicateButton } from '@/components/campaigns/duplicate-button';
import { agentState } from '@/components/campaigns/agent-cell';
import {
  completeDialog,
  deleteDialog,
  pauseDialog,
  formatScheduledStart,
  lifecycleActionsFor,
  lifecycleMessage,
  scheduleDialog,
  scheduleErrorLine,
  scheduleSeed,
  stopDialog,
  validateScheduleAt,
  type LifecycleAction,
} from '@/lib/campaigns/lifecycle';
import type { Campaign } from '@/lib/types';

/**
 * Every way a campaign can be moved from one status to the next.
 *
 * Which of them are offered is `lib/campaigns/lifecycle.ts`'s decision and is
 * tested there. What is decided here is what happens around the click:
 *
 * - **a confirmation says what the label cannot.** "Stop" and "Delete" are two
 *   words for actions that between them skip a queue, end a run and erase a
 *   set of results, and the dialog is the only place those consequences are
 *   ever stated;
 * - **a refusal reloads the campaign.** Every lifecycle 409 means the row we
 *   are painting is out of date, so the buttons on screen are describing a
 *   campaign that no longer exists. Reloading is what makes the second attempt
 *   a different attempt;
 * - **the server's sentence is what is shown.** Each refusal names the one
 *   thing to fix and several carry a count only the backend has;
 * - **the outcome is a toast, not a banner.** A press on Start, Pause or Resume
 *   used to be answered only by the status pill changing, and a refusal by a
 *   red box growing under the buttons. Both now go through the app's toast
 *   region — a live region, so the sentence is still announced. A refusal
 *   that came through a confirmation dialog stays in that dialog, which is
 *   already open and already the place the reader is looking.
 */

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

type Outcome = LifecycleAction | 'cancel-schedule';

/**
 * What is said while each change is in flight.
 *
 * Every one tells the dialer and then re-reads the campaign, which takes
 * seconds; a spinner on one button, with the rest of the cluster still live
 * beside it, read as a control that had not taken. `start` here is the save
 * that runs before the review opens, not the start itself.
 */
const PENDING_NOTICE: Record<Outcome, string> = {
  start: 'Saving the settings before the review.',
  pause: 'Pausing the campaign.',
  resume: 'Resuming the campaign.',
  stop: 'Stopping the campaign.',
  complete: 'Marking the campaign complete.',
  delete: 'Deleting the campaign.',
  schedule: 'Booking the start.',
  'cancel-schedule': 'Cancelling the scheduled start.',
};

/** Said on every held control, so a menu item that will not open says why. */
const HELD_HINT = 'Wait for the current change to finish.';

/** What a success says. The description is the consequence, which the pill
 *  changing never stated. */
function successToast(action: Outcome, campaign: Campaign): [string, string] {
  switch (action) {
    case 'start':
      return campaign.scheduledStartAt
        ? ['Campaign started', 'The booked start was replaced by this one.']
        : ['Campaign started', 'Dialing begins at the next open hour of its window.'];
    case 'pause':
      return ['Campaign paused', 'Calls already in flight finish; nothing new is dialed.'];
    case 'resume':
      return ['Campaign resumed', 'Dialing picks up where it stopped.'];
    case 'stop':
      return ['Campaign stopped', 'The queue was cleared. Contacts not yet reached stay as they are.'];
    case 'complete':
      return ['Marked complete', 'Only the label changed; nothing was dialed.'];
    case 'delete':
      return ['Campaign deleted', 'Its contacts and past call history stay.'];
    case 'schedule':
      return ['Start scheduled', 'The campaign starts on its own at that time.'];
    case 'cancel-schedule':
      return ['Schedule cancelled', 'Nothing starts until you start it.'];
  }
}

/** The title over a refusal. The sentence under it is the server's. */
function refusalTitle(action: Outcome): string {
  switch (action) {
    case 'start':
      return 'Start refused';
    case 'pause':
      return 'Pause refused';
    case 'resume':
      return 'Resume refused';
    case 'cancel-schedule':
      return 'Could not cancel the schedule';
    default:
      return 'That did not work';
  }
}

/** `HH:MM`, as the `datetime-local` control spelled it. */
function hhmm(time: Time): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}

/**
 * The date and the time as the one string the old control produced.
 *
 * `YYYY-MM-DDTHH:MM` with no zone, which `new Date()` reads in the browser's
 * own zone — the same reading the `datetime-local` input got — so the ISO
 * instant sent to the API is byte-identical to what it was. Half a value is
 * no value: the validation names the missing part.
 */
function toStartAt(date: DateValue | null, time: Time | null): string {
  if (!date || !time) return '';
  return `${toCalendarDate(date).toString()}T${hhmm(time)}`;
}

/** Ties a blocked primary button to the sentence that explains it. */
export const BLOCKED_REASON_ID = 'campaign-primary-blocked';

interface LifecycleProps {
  campaign: Campaign;
  workspaceId: string;
  /** Re-read the campaign. Awaited, so a button stops spinning only once the
   *  page it is on is telling the truth again. */
  onChanged: () => Promise<void> | void;
  /** The campaign is gone; there is no page left to reload. */
  onDeleted: () => void;
  /**
   * Commits whatever the Settings tab is holding, before `start` leaves for
   * the review. Resolves false when the form refused, in which case this
   * component does nothing and the form is showing why.
   *
   * Only `start` consults it. Every other action either leaves the draft form
   * mounted or is not offered while it is.
   */
  beforeStart?: () => Promise<boolean>;
}

/**
 * Why `start` or `resume` will be refused, mirroring the backend's own gates
 * so the button explains itself before it is pressed rather than after.
 *
 * Mirrors, and does not outrank. `unknown` — an API that does not send the
 * agent field at all — returns null: we have nothing to say, so we block
 * nothing and let the API refuse on its own terms. Guessing "unavailable"
 * there would disable Start on every campaign in the product for the length of
 * a staggered deploy.
 */
function blockedReason(campaign: Campaign, action: LifecycleAction | undefined): string | null {
  if (action !== 'start' && action !== 'resume') return null;

  switch (agentState(campaign)) {
    case 'unavailable':
      return 'Its agent is no longer available in this workspace. Choose another on the Settings tab.';
    case 'unset':
      return 'This campaign has no agent yet. Choose one on the Settings tab.';
    default:
      break;
  }

  // Only `start` is gated on the roster. A campaign paused near its end can
  // have every remaining contact already in flight, and the API resumes it.
  const contacts = campaign.totalContacts ?? campaign.contactCount;
  if (action === 'start' && contacts === 0) {
    return 'There is nobody to call yet. Add contacts on the Contacts tab first.';
  }

  return null;
}

/** A local failure that is the reader's input rather than the API's answer, so
 *  the dialog reports it as a sentence about the field. */
class InputError extends Error {}

export function LifecycleActions({
  campaign,
  workspaceId,
  onChanged,
  onDeleted,
  beforeStart,
}: LifecycleProps) {
  const api = useApi();
  const router = useRouter();

  const [pending, setPending] = useState<Outcome | null>(null);
  const [dialog, setDialog] = useState<
    'pause' | 'stop' | 'complete' | 'delete' | 'schedule' | null
  >(null);

  // Non-null only for an inbound-facing campaign — pausing one releases the
  // numbers it answers on, which a rival can then claim. OUTBOUND pauses
  // straight through with no dialog.
  const pauseWarning = pauseDialog(campaign);
  const [startDate, setStartDate] = useState<DateValue | null>(null);
  const [startTime, setStartTime] = useState<Time | null>(null);
  const startAt = toStartAt(startDate, startTime);

  const view = lifecycleActionsFor(campaign);
  const blocked = blockedReason(campaign, view.primary?.action);

  /**
   * One route in and out for every mutation.
   *
   * The reload on failure is the load-bearing half: a 409 is the API saying our
   * copy of the campaign is stale, so leaving the old buttons on screen invites
   * the reader to press the same one again for the same refusal.
   *
   * `confirmed` actions came through a dialog. Their refusal is thrown back to
   * it — it stays open and shows the sentence beside the button that was
   * pressed — rather than also raised as a toast, which would say the same
   * thing twice from two places.
   */
  const run = async (action: Outcome, request: () => Promise<void>, confirmed = false) => {
    setPending(action);

    try {
      await request();
      toast.success(...successToast(action, campaign));
      await onChanged();
    } catch (err) {
      // The reader's own input, caught before the request went out. The dialog
      // says so beside the field; a toast would report a refusal the API never
      // made, and reloading would answer a question nobody asked.
      if (err instanceof InputError) throw err;

      if (!confirmed) {
        const message = lifecycleMessage(err, 'That did not work. Try again.');
        const code = err instanceof ApiError ? err.code : null;
        toast.danger(
          refusalTitle(action),
          // The one refusal whose remedy lives on another page. Every other
          // one names something editable on the campaign itself.
          code === 'INSUFFICIENT_CREDITS' ? (
            <>
              {message}{' '}
              <Link href="/settings/billing" className="underline underline-offset-2">
                Go to billing
              </Link>
            </>
          ) : (
            message
          ),
        );
      }
      await onChanged();
      throw err;
    } finally {
      setPending(null);
    }
  };

  const post = (action: LifecycleAction, confirmed = false) =>
    run(
      action,
      () =>
        api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}/${action}`, {
          method: 'POST',
        }),
      confirmed,
    );

  const remove = () =>
    run(
      'delete',
      async () => {
        await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, { method: 'DELETE' });
        onDeleted();
      },
      true,
    );

  const schedule = () =>
    run(
      'schedule',
      async () => {
        const invalid = validateScheduleAt(startAt);
        if (invalid) throw new InputError(invalid);

        await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}/schedule`, {
          method: 'POST',
          body: { startAt: new Date(startAt).toISOString() },
        });
      },
      true,
    );

  const cancelSchedule = () =>
    run('cancel-schedule', () =>
      api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}/schedule`, { method: 'DELETE' }),
    );

  const openDialog = (action: LifecycleAction) => {
    if (action === 'schedule') {
      // The same seed the old control opened on — an hour out, on the minute —
      // split into the two fields that now hold it.
      const seed = parseDateTime(scheduleSeed());
      setStartDate(toCalendarDate(seed));
      setStartTime(toTime(seed));
    }
    setDialog(action as 'pause' | 'stop' | 'complete' | 'delete' | 'schedule');
  };

  /** Menu items, with a `run` bound to each. Separators pass through. */
  const items: OverflowMenuItem[] = view.overflow.map((item) =>
    'separator' in item
      ? { key: 'sep', separator: true as const }
      : {
          key: item.action,
          label: item.label,
          destructive: item.destructive,
          // Held while any change is in flight: a Stop pressed while a Resume
          // is still landing contradicts it, and the two race on the server.
          disabled: pending !== null,
          hint: pending !== null ? HELD_HINT : undefined,
          onSelect: () => openDialog(item.action),
        },
  );

  const failureMessage = (fallback: string) => (err: unknown) =>
    err instanceof InputError ? err.message : lifecycleMessage(err, fallback);

  return (
    <div className="flex shrink-0 flex-col items-end gap-1.5">
      <div className="flex items-center gap-2">
        <DuplicateButton campaign={campaign} workspaceId={workspaceId} />

        {view.primary ? (
          <Button
            variant="primary"
            loading={pending === view.primary.action}
            // Held, not just spinning, while a different change is in flight.
            disabled={pending !== null}
            // aria-disabled, not disabled: a disabled button leaves the tab
            // order, so a screen-reader user navigating by control never
            // reaches Start and never hears why it cannot be used.
            aria-disabled={blocked ? true : undefined}
            aria-describedby={blocked ? BLOCKED_REASON_ID : undefined}
            className={blocked ? 'cursor-not-allowed opacity-55' : ''}
            onClick={() => {
              if (blocked || !view.primary) return;

              /**
               * `start` is the one action this button does not perform. It
               * commits the Settings tab and hands over to the review, whose
               * own button is what actually starts the campaign — so nobody
               * can start one without having seen what it will do, and the
               * edit that was on screen is saved rather than discarded by the
               * remount the transition causes.
               */
              if (view.primary.action === 'start') {
                void (async () => {
                  setPending('start');
                  try {
                    if (beforeStart && !(await beforeStart())) return;

                    router.push(`/campaigns/${campaign.id}/start`);
                  } finally {
                    setPending(null);
                  }
                })();

                return;
              }

              // Pausing an inbound-facing campaign gives its numbers up, so it
              // is confirmed first; every other primary (and an outbound pause)
              // fires straight through.
              if (view.primary.action === 'pause' && pauseWarning) {
                openDialog('pause');
                return;
              }

              void post(view.primary.action).catch(() => {});
            }}
          >
            {view.primary.label}
          </Button>
        ) : null}

        <OverflowMenu label="More campaign actions" items={items} />
      </div>

      {/* The booked start, and the only way to unbook it. A sticker rather
          than a second menu entry: the fact and the action are one thing. */}
      {campaign.scheduledStartAt ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Starts {formatScheduledStart(campaign.scheduledStartAt)}{' '}
          <span aria-hidden>·</span>{' '}
          <button
            type="button"
            onClick={() => void cancelSchedule().catch(() => {})}
            disabled={pending !== null}
            className="underline underline-offset-2 hover:text-[var(--text)] disabled:opacity-60"
          >
            Cancel schedule
          </button>
        </p>
      ) : null}

      {/* Right-aligned with the cluster, and short enough to read there. The
          dialogs say the same inside themselves while one is open. */}
      {pending ? (
        <PendingNotice className="text-[12.5px]">{PENDING_NOTICE[pending]}</PendingNotice>
      ) : null}

      {dialog === 'pause' && pauseWarning ? (
        <Confirm
          copy={pauseWarning}
          onConfirm={() => post('pause', true)}
          pendingNotice={PENDING_NOTICE.pause}
          onClose={() => setDialog(null)}
          messageFor={failureMessage('Could not pause this campaign.')}
        />
      ) : null}

      {dialog === 'stop' ? (
        <Confirm
          copy={stopDialog()}
          onConfirm={() => post('stop', true)}
          pendingNotice={PENDING_NOTICE.stop}
          onClose={() => setDialog(null)}
          messageFor={failureMessage('Could not stop this campaign.')}
        />
      ) : null}

      {dialog === 'complete' ? (
        <Confirm
          copy={completeDialog()}
          onConfirm={() => post('complete', true)}
          pendingNotice={PENDING_NOTICE.complete}
          onClose={() => setDialog(null)}
          messageFor={failureMessage('Could not mark this campaign complete.')}
        />
      ) : null}

      {dialog === 'delete' ? (
        <Confirm
          copy={deleteDialog(campaign.status)}
          onConfirm={remove}
          pendingNotice={PENDING_NOTICE.delete}
          onClose={() => setDialog(null)}
          messageFor={failureMessage('Could not delete this campaign.')}
        />
      ) : null}

      {dialog === 'schedule' ? (
        <Confirm
          copy={scheduleDialog()}
          onConfirm={schedule}
          pendingNotice={PENDING_NOTICE.schedule}
          onClose={() => setDialog(null)}
          messageFor={failureMessage('Could not schedule this campaign.')}
        >
          {/* A date beside a time, where one `datetime-local` used to be:
              that control renders a different widget in every browser, and
              some of them offer seconds the API has no use for. The calendar
              refuses yesterday before the validation has to. */}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <DatePicker
              value={startDate}
              onChange={setStartDate}
              minValue={today(getLocalTimeZone())}
              aria-label="Start on"
            >
              <Label>Start on</Label>
              <DateField.Group>
                <DateField.Input data-testid="schedule-date">{renderSegment}</DateField.Input>
                <DateField.Suffix>
                  <DatePicker.Trigger>
                    <DatePicker.TriggerIndicator />
                  </DatePicker.Trigger>
                </DateField.Suffix>
              </DateField.Group>
              <DatePicker.Popover>
                <Calendar>
                  <Calendar.Header>
                    <Calendar.NavButton slot="previous" />
                    <Calendar.Heading />
                    <Calendar.NavButton slot="next" />
                  </Calendar.Header>
                  <Calendar.Grid>
                    <Calendar.GridHeader>
                      {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                    </Calendar.GridHeader>
                    <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
                  </Calendar.Grid>
                </Calendar>
              </DatePicker.Popover>
            </DatePicker>
            <TimeField
              value={startTime}
              onChange={setStartTime}
              hourCycle={24}
              aria-label="Start time"
              className="flex flex-col gap-1"
            >
              <Label>At</Label>
              <DateField.Group>
                <DateField.Input data-testid="schedule-time">{renderSegment}</DateField.Input>
              </DateField.Group>
            </TimeField>
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">In your own time zone.</p>
        </Confirm>
      ) : null}

    </div>
  );
}

function Confirm({
  copy,
  onConfirm,
  onClose,
  messageFor,
  pendingNotice,
  children,
}: {
  copy: { title: string; body: string; cta: string; tone: 'default' | 'danger' };
  onConfirm: () => Promise<void>;
  onClose: () => void;
  messageFor: (err: unknown) => string;
  pendingNotice: string;
  children?: React.ReactNode;
}) {
  return (
    <ConfirmDialog
      title={copy.title}
      confirmLabel={copy.cta}
      tone={copy.tone}
      onConfirm={onConfirm}
      onClose={onClose}
      messageFor={messageFor}
      pendingNotice={pendingNotice}
    >
      <p>{copy.body}</p>
      {children}
    </ConfirmDialog>
  );
}

/**
 * The sentences the action cluster cannot hold.
 *
 * Below the header rather than beside the buttons, because each is a paragraph
 * and a right-aligned paragraph in a control cluster is unreadable. The
 * read-only note renders for **every** member: it is a fact about the
 * campaign, not an explanation of a control a MEMBER never sees.
 */
export function LifecycleNotes({
  campaign,
  canAct,
}: {
  campaign: Campaign;
  canAct: boolean;
}) {
  const view = lifecycleActionsFor(campaign);
  const blocked = canAct ? blockedReason(campaign, view.primary?.action) : null;

  // Only on a draft with nothing booked. An error about a start nobody is
  // waiting for any more is worse than none.
  const scheduleFailed =
    canAct && campaign.scheduleError && !campaign.scheduledStartAt ? campaign.scheduleError : null;

  if (!view.note && !blocked && !scheduleFailed) return null;

  return (
    <div className="mb-5 space-y-2">
      {scheduleFailed ? (
        <p role="status" className="text-[13px] text-[var(--danger)]">
          {scheduleErrorLine(scheduleFailed)}
        </p>
      ) : null}

      {blocked && view.primary ? (
        <p id={BLOCKED_REASON_ID} className="text-[13px] text-[var(--text-muted)]">
          <span className="font-medium text-[var(--text)]">
            {view.primary.label} is unavailable.
          </span>{' '}
          {blocked}
        </p>
      ) : null}

      {view.note ? (
        <p className="max-w-[70ch] text-[13px] text-[var(--text-muted)]">{view.note}</p>
      ) : null}
    </div>
  );
}
