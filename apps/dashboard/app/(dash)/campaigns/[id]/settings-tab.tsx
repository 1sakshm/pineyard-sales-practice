'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useUnsavedGuard } from '@/lib/unsaved';
import { Button, Input, Textarea } from '@/components/ui/primitives';
import { Field, MonoChip, NotSet, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { PendingNotice } from '@/components/agents/tab-state';
import { AgentCell } from '@/components/campaigns/agent-cell';
import { AgentPicker } from '@/components/campaigns/agent-picker';
import {
  CampaignTypePicker,
  campaignTypeLabel,
  isInboundFacing,
} from '@/components/campaigns/campaign-type-picker';
import { NumberListPicker } from '@/components/campaigns/number-list-picker';
import { FollowUpPolicyCard } from '@/components/campaigns/follow-up-policy-card';
import { DialingWindow } from '@/components/campaigns/dialing-window';
import { RetryPolicyDetail } from '@/components/campaigns/retry-policy-detail';
import {
  RetryPolicyEditor,
  type RetryPolicyValue,
} from '@/components/campaigns/retry-policy-editor';
import { LeadBucketsCard } from '@/components/campaigns/lead-buckets-card';
import { InsightsSettingsPanel } from '@/components/campaign-insights/insights-settings-panel';
import { RetryShareCard } from '@/components/campaigns/retry-share-card';
import { VariableMapEditor } from '@/components/campaigns/variable-map-editor';
import { DEFAULT_COUNTRIES } from '@/lib/campaigns/countries';
import { dialsCalls, isInboundOnly } from '@/lib/campaigns/inbound';
import {
  rowsFromVariableMap,
  variableMapIssues,
  variableMapPayload,
  type VariableMapRow,
} from '@/lib/campaigns/variable-map';
import {
  buildMidCampaignUpdatePayload,
  buildUpdateCampaignPayload,
  followUpLoweringWarning,
  retryLoweringWarning,
} from '@/lib/campaigns/payload';
import {
  hasCustomCadence,
  resizeCustomDelays,
  retryCostSentence,
  retryCostTone,
  validateRetryPolicy,
  type RetryIssue,
} from '@/lib/campaigns/retry-policy';
import {
  DEFAULT_DIALS_PER_DAY,
  DEFAULT_FOLLOW_UPS,
  DEFAULT_FOLLOW_UP_HOURS,
  MAX_DIALS_PER_DAY,
  MAX_FOLLOW_UPS,
  MAX_FOLLOW_UP_HOURS,
  MIN_DIALS_PER_DAY,
  MIN_FOLLOW_UPS,
  MIN_FOLLOW_UP_HOURS,
  goalPolicyLine,
  hoursPhrase,
} from '@/lib/campaigns/goal';
import { daysFromStored, seedTimezone, windowError, windowSummary } from '@/lib/dialing-window';
import type {
  Agent,
  AgentDetail,
  Campaign,
  CampaignStatus,
  CampaignType,
  PhoneNumber,
} from '@/lib/types';

/**
 * A campaign's configuration, in the shape its status allows.
 *
 * **Three shapes, not one form with disabled fields.** What may be edited
 * changes completely once a campaign has dialed anybody: the API accepts the
 * whole configuration on a draft, the retry and goal fields while the
 * campaign is PAUSED or CREDIT_EXHAUSTED, and nothing at all while it is
 * running, stopped or finished. `STOPPED` is deliberately not among them: it
 * is its own user-visible status and it is terminal, so copy that says
 * "stopped" here would promise an edit the API refuses. A
 * single form greying out the difference would offer controls that cannot
 * save, and the refusal would arrive as a 400 naming fields the operator never
 * touched.
 *
 * **The form is keyed `id:status`.** Leaving DRAFT is something the *poll* on
 * this page can do while somebody is typing — a scheduled start fires, or a
 * colleague presses Start — and a form that kept its state across that
 * transition would hold edits nothing will ever accept, with a Save button
 * that 400s. Remounting discards them, which is the honest outcome: they were
 * unsaveable from the moment the campaign started.
 *
 * MEMBERs get the read-only rendering of whichever shape applies plus one
 * sentence, with **no controls at all** — the rule the agents and phone-number
 * surfaces set: a greyed-out control promises a capability that is coming, and
 * this one is not.
 */

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 50;

/**
 * The statuses whose pacing settings the API still accepts.
 *
 * RUNNING is one of them. Everything this shape edits — the retry policy, how
 * many calls run at once, which numbers they go out from — is re-read by the
 * dispatcher on its next pass, so a change describes the calls that have not
 * been placed and contradicts none that have. A campaign an operator has to
 * stop in order to give it another line is a campaign they stop.
 */
const MID_CAMPAIGN_STATUSES: CampaignStatus[] = ['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'];

type Shape = 'draft' | 'mid-campaign' | 'locked';

function shapeFor(status: CampaignStatus): Shape {
  if (status === 'DRAFT') return 'draft';

  return MID_CAMPAIGN_STATUSES.includes(status) ? 'mid-campaign' : 'locked';
}

const LOCK_STRIP_LOCKED = 'Campaign settings are locked after the campaign starts.';

/** What the read-only shape says for a lane setting an older backend build
 *  did not send. */
const NOT_SENT = 'Not sent by this build';

/**
 * The mid-campaign strip for a campaign that only answers.
 *
 * `LOCK_STRIP_MID` promises the pace stays editable, and on this shape that is
 * now false in both halves: an inbound campaign places no calls to pace, and
 * its numbers are held by the DID claim it took at start — the API refuses a
 * change with `CAMPAIGN_INBOUND_NUMBERS_LOCKED`.
 */
const LOCK_STRIP_INBOUND_LIVE =
  'A campaign that answers calls holds its agent and its numbers from the moment it starts. ' +
  'Stop it to change either, then start it again.';

const LOCK_STRIP_MID =
  'Most campaign settings are locked once the campaign starts. The pace and the number of calls ' +
  'per contact only affect calls that have not been placed yet, so they stay editable — a change ' +
  'takes effect on the next call this campaign places.';

/** A whole number in range, or the fallback for a box holding nothing readable.
 *  Never NaN: an unreadable box must not become a payload field. */
function wholeInRange(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;

  return Math.max(min, Math.min(parsed, max));
}

/** Whether a box holds something the API would refuse — the create page's
 *  rule, applied here for the same reason: clamping decides what gets SENT
 *  once the form has decided to submit, and deciding whether to submit at all
 *  is a separate question. A form that showed "must be between 0 and 10"
 *  beside a box and saved 10 anyway would be lying in one of the two places. */
function outOfRange(raw: string, min: number, max: number): boolean {
  const parsed = Number.parseInt(raw, 10);

  return raw.trim() === '' || !Number.isInteger(parsed) || parsed < min || parsed > max;
}

/**
 * A server refusal, pointed at the control it is about.
 *
 * The backend's validation messages name their own field, which is what makes
 * this possible without a second copy of the rules. A refusal that names no
 * field stays in the banner rather than being attached to a guess — a message
 * under the wrong control is worse than a message above the form.
 */
const RETRY_FIELDS = ['retryDelaysMinutes', 'cooldownMinutes', 'retryCount'] as const;

function serverRetryIssues(err: unknown): RetryIssue[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];

  const field = RETRY_FIELDS.find((name) => err.message.includes(name));

  return field ? [{ field, message: err.message }] : [];
}

export function SettingsTab({
  campaign,
  workspaceId,
  canEdit,
  onSaved,
  onRegisterSave,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit: boolean;
  /** Re-reads the campaign, so the page's own header and the form's baseline
   *  cannot disagree about what was just saved. */
  onSaved: () => void;
  /**
   * Hands the page a way to commit this form before it starts the campaign.
   *
   * Start lives in the header, a sibling of this tab, and pressing it flips the
   * status — which remounts this form on its `id:status` key and takes
   * everything typed with it. That is honest when a colleague or a schedule
   * causes the transition, and wrong when the reader themselves pressed Start,
   * because their edit was saveable a moment earlier. It cost one operator a
   * campaign's whole goal setup, discovered only after the list had been
   * dialled: the fields the form was holding were never sent, and the campaign
   * ran on the defaults it had been created with.
   *
   * Only the draft shape registers. The mid-campaign shape has no Start beside
   * it, and the locked shape has no form.
   */
  onRegisterSave?: (save: (() => Promise<boolean>) | null) => void;
}) {
  const shape = shapeFor(campaign.status);

  /**
   * The lead-bucket card, on every shape and OUTSIDE the form.
   *
   * Outside because a form inside a form is not valid HTML and its own Save
   * would submit the wrong one; on every shape because these two fields are
   * the only ones the API accepts in every status. Membership is computed at
   * read time from what each call extracted, so choosing a key re-reads the
   * campaign's history rather than changing what any call did — and the moment
   * an operator knows which answer mattered is usually after the calls.
   *
   * Keyed like the forms, so a status change mid-edit does not leave a card
   * holding a baseline the page has moved past.
   */
  const buckets = (
    <LeadBucketsCard
      key={`${campaign.id}:buckets`}
      campaign={campaign}
      workspaceId={workspaceId}
      canEdit={canEdit}
      onSaved={onSaved}
    />
  );

  /**
   * The retry share, on the one shape whose form cannot carry it — the locked
   * one, which has no form at all — and OUTSIDE the form for the reason the
   * bucket card is. The API accepts it in every status: it re-paces the next
   * claim and contradicts no call already placed. Both forms carry it in
   * their own Pace panel, beside the two knobs it divides, so the draft and
   * mid-campaign shapes do not draw this card beside them.
   */
  const share =
    shape !== 'locked' ? null : (
      <RetryShareCard
        key={`${campaign.id}:share`}
        campaign={campaign}
        workspaceId={workspaceId}
        onSaved={onSaved}
      />
    );

  /**
   * The Insights panel, last on every shape and OUTSIDE the form, for the
   * lead-bucket card's reason: it saves on its own and the API accepts it in
   * every status, because it changes how calls already made are read and
   * nothing about what the dialer does.
   */
  const insights = (
    <InsightsSettingsPanel
      key={`${campaign.id}:insights`}
      campaign={campaign}
      workspaceId={workspaceId}
      canEdit={canEdit}
      onSaved={onSaved}
    />
  );

  /**
   * Where lead intake went. It was a section here until it got a tab of its
   * own; the line stays so an admin who last found it at the foot of Settings
   * is not left looking. Only where the tab exists: never for a member (this
   * shape is admin-only below) and never on a campaign that only answers.
   */
  const intake = isInboundOnly(campaign) ? null : (
    <p className="text-[13px] text-[var(--text-muted)]">
      The secret URL, payload format and delivery log are now on the{' '}
      <Link
        href={`/campaigns/${campaign.id}?tab=intake`}
        className="text-[var(--accent)] underline-offset-2 hover:underline"
      >
        Lead intake tab
      </Link>
      .
    </p>
  );

  if (!canEdit) {
    return (
      <div className="max-w-[760px] space-y-5">
        <p className="text-[13px] text-[var(--text-muted)]">
          Only workspace admins can change these settings.
        </p>
        <ReadOnlyConfig campaign={campaign} explainLocks={shape === 'locked'} />
        {buckets}
        {insights}
      </div>
    );
  }

  if (shape === 'locked') {
    return (
      <div className="max-w-[760px] space-y-5">
        <LockStrip>{LOCK_STRIP_LOCKED}</LockStrip>
        <ReadOnlyConfig campaign={campaign} explainLocks />
        {share}
        {buckets}
        {intake}
        {insights}
      </div>
    );
  }

  /**
   * A live campaign that only answers has nothing on this shape left to edit.
   *
   * Every field the mid-campaign form carries is a dialing field — the retry
   * ladder, the two pace knobs, the retries' share, the follow-up lane — and
   * they govern dials this campaign never places. The one exception was the
   * number rotation, and the API now refuses that too while an inbound
   * campaign is live, because the DID claim was taken once at start and
   * nothing re-claims on a save.
   *
   * So it renders no form at all. Showing one and letting every save 400 is
   * worse than showing none: the operator would learn the rule by being
   * refused, one field at a time.
   *
   * The lead buckets stay — they are accepted in every status, and an inbound
   * call counts toward them like any other.
   */
  if (shape === 'mid-campaign' && isInboundOnly(campaign)) {
    return (
      <div className="max-w-[760px] space-y-5">
        <LockStrip>{LOCK_STRIP_INBOUND_LIVE}</LockStrip>
        <ReadOnlyConfig campaign={campaign} explainLocks />
        {buckets}
        {insights}
      </div>
    );
  }

  // Keyed here rather than by the caller: the key belongs to the state it
  // protects, and a caller that forgot it would fail silently.
  return (
    <div className="max-w-[760px] space-y-5">
      {shape === 'draft' ? (
        <DraftSettingsForm
          key={`${campaign.id}:${campaign.status}`}
          campaign={campaign}
          workspaceId={workspaceId}
          onSaved={onSaved}
          onRegisterSave={onRegisterSave}
        />
      ) : (
        <MidCampaignSettingsForm
          key={`${campaign.id}:${campaign.status}`}
          campaign={campaign}
          workspaceId={workspaceId}
          onSaved={onSaved}
        />
      )}
      {buckets}
      {intake}
      {insights}
    </div>
  );
}

/* ------------------------------------------------------------------ draft */

function DraftSettingsForm({
  campaign,
  workspaceId,
  onSaved,
  onRegisterSave,
}: {
  campaign: Campaign;
  workspaceId: string;
  onSaved: () => void;
  onRegisterSave?: (save: (() => Promise<boolean>) | null) => void;
}) {
  const api = useApi();

  const [form, setForm] = useState({
    name: campaign.name,
    // `?? 'OUTBOUND'` per the deploy-skew rule: an older backend omits `type`,
    // and a draft with no direction is outbound, which is what it always was.
    type: campaign.type ?? ('OUTBOUND' as CampaignType),
    description: campaign.description ?? '',
    agentId: campaign.agentId ?? '',
    phoneNumberIds:
      campaign.phoneNumberIds.length > 0
        ? campaign.phoneNumberIds
        : campaign.phoneNumberId
          ? [campaign.phoneNumberId]
          : [],
    fromTime: campaign.fromTime ?? '',
    toTime: campaign.toTime ?? '',
    timezone: campaign.timezone ?? '',
    dialDays: daysFromStored(campaign.dialDays),
    defaultCountry: campaign.defaultCountry ?? 'IN',
    concurrencyLimit: String(campaign.concurrencyLimit),
    retryConcurrency: String(campaign.retryConcurrency),
    retrySharePercent: String(campaign.retrySharePercent),
    // The follow-up lane. Held as strings like every other number box: one
    // being retyped is empty for a keystroke, and a state typed `number` has
    // to invent a value for that moment.
    // `?? default` on each: an older backend sends none of the three, and
    // "undefined" typed into a number box is a save that silently fails.
    maxGoalFollowUps: String(campaign.maxGoalFollowUps ?? DEFAULT_FOLLOW_UPS),
    followUpDelayHours: String(campaign.followUpDelayHours ?? DEFAULT_FOLLOW_UP_HOURS),
    maxDialsPerDay: String(campaign.maxDialsPerDay ?? DEFAULT_DIALS_PER_DAY),
  });

  const [retry, setRetry] = useState<RetryPolicyValue>({
    retryCount: campaign.retryCount,
    cooldownMinutes: campaign.cooldownMinutes,
    // Read from the stored ladder rather than remembered separately: a
    // campaign saved with per-retry gaps opens on the ladder that is in force,
    // not on a flat control that would overwrite it on the next save.
    customCadence: hasCustomCadence(campaign),
    retryDelaysMinutes: campaign.retryDelaysMinutes,
  });


  const [mapRows, setMapRows] = useState<VariableMapRow[]>(() =>
    rowsFromVariableMap(campaign.variableMap),
  );

  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [agentsError, setAgentsError] = useState<string | null>(null);

  /**
   * The variable names the chosen agent's prompt refers to.
   *
   * `null` until they are known, and `null` is also where a failure lands: the
   * mapping editor falls back to free text, which is a working control rather
   * than an empty select. A campaign's settings must not become uneditable
   * because one request failed — the rule the agent and number fields hold.
   */
  const [declared, setDeclared] = useState<string[] | null>(null);

  const [numbers, setNumbers] = useState<PhoneNumber[] | null>(null);
  const [numbersLoading, setNumbersLoading] = useState(true);
  const [numbersError, setNumbersError] = useState<string | null>(null);

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<RetryIssue[]>([]);

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded. Switching workspaces does not navigate, so a mount
  // flag alone does not cover the retry handlers.
  const activeRef = useRef(workspaceId);
  activeRef.current = workspaceId;
  const isCurrent = useCallback(() => activeRef.current === workspaceId, [workspaceId]);

  /**
   * `guard` is required rather than defaulted, for the reason the agents page
   * records: a default of `() => true` opts the retry button — the one path a
   * reader takes when a request has already failed — out of the check
   * entirely, and a stale response paints another workspace's agents here.
   */
  const loadAgents = useCallback(
    async (guard: () => boolean) => {
      setAgentsLoading(true);
      setAgentsError(null);
      try {
        const data = await api<Agent[]>(`/api/workspaces/${workspaceId}/agents`);
        if (guard()) setAgents(data);
      } catch (err) {
        // Reported inside the field and nowhere else: a campaign's retry
        // settings must not become uneditable because one request failed.
        if (guard()) setAgentsError(userMessage(err, 'Could not load agents.'));
      } finally {
        if (guard()) setAgentsLoading(false);
      }
    },
    [api, workspaceId],
  );

  const loadNumbers = useCallback(
    async (guard: () => boolean) => {
      setNumbersLoading(true);
      setNumbersError(null);
      try {
        const data = await api<PhoneNumber[]>(
          // `inbound_agent` lets the picker grey out a number another agent
          // already answers, which an inbound start would be refused on.
          `/api/workspaces/${workspaceId}/phone-numbers?include=inbound_agent`,
        );
        if (guard()) setNumbers(data);
      } catch (err) {
        if (guard()) setNumbersError(userMessage(err, 'Could not load phone numbers.'));
      } finally {
        if (guard()) setNumbersLoading(false);
      }
    },
    [api, workspaceId],
  );

  useEffect(() => {
    let active = true;
    const guard = () => active && isCurrent();
    void loadAgents(guard);
    void loadNumbers(guard);

    return () => {
      active = false;
    };
  }, [loadAgents, loadNumbers, isCurrent]);

  /**
   * Keyed on the agent CURRENTLY CHOSEN in the form, not the saved one: an
   * operator switching agent and then mapping a column is describing one
   * campaign, and offering the old agent's variables would name things the new
   * prompt never reads.
   *
   * Silent on failure. The list is an aid, and the editor's free-text half
   * covers every case it cannot.
   */
  useEffect(() => {
    if (!form.agentId) {
      setDeclared(null);

      return;
    }

    let active = true;
    const guard = () => active && isCurrent();
    const agentId = form.agentId;

    void (async () => {
      try {
        const detail = await api<AgentDetail>(`/api/workspaces/${workspaceId}/agents/${agentId}`);
        if (guard()) setDeclared(Array.isArray(detail.variables) ? detail.variables : null);
      } catch {
        if (guard()) setDeclared(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId, form.agentId, isCurrent]);

  /**
   * Where a campaign with no timezone opens: the workspace's own most recent
   * choice, else Asia/Kolkata.
   *
   * Only when the campaign has none — a stored zone is never overridden. This
   * is a **form default, not a write**, persisted on save like any field left
   * alone. A failure is silent: the operator did not ask for this request, and
   * the field ends up with a sensible value either way.
   */
  useEffect(() => {
    if (campaign.timezone) return;

    let active = true;
    const guard = () => active && isCurrent();

    void (async () => {
      try {
        const data = await api<{ campaigns: Campaign[] }>(
          `/api/workspaces/${workspaceId}/campaigns?include=none`,
        );
        if (guard()) {
          setForm((f) => (f.timezone ? f : { ...f, timezone: seedTimezone(data.campaigns) }));
        }
      } catch {
        if (guard()) setForm((f) => (f.timezone ? f : { ...f, timezone: seedTimezone(null) }));
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId, campaign.timezone, isCurrent]);

  const concurrencyLimit = wholeInRange(form.concurrencyLimit, MIN_CONCURRENCY, MAX_CONCURRENCY, 1);

  /** At one line the reservation control is off screen, so it collapses to
   *  none rather than clamping to one — clamping would reserve the campaign's
   *  only slot for retries, a setting nobody chose and nobody can see to undo. */
  const retryConcurrency =
    concurrencyLimit <= 1 ? 0 : wholeInRange(form.retryConcurrency, 0, concurrencyLimit, 0);

  /**
   * Kept whatever the reservation is, including none.
   *
   * The share bounds what callbacks and resumes may take of **every** pool the
   * dispatcher divides, and a campaign that reserves nothing still divides one
   * — its whole pass. Collapsing this to 0 when `retryConcurrency` is 0 would
   * silently discard the setting on exactly the campaigns it matters most to,
   * since 0 is the reservation's own default.
   */
  const retrySharePercent = wholeInRange(form.retrySharePercent, 0, 100, 0);

  /**
   * The follow-up lane's three, clamped to the API's own bounds. The clamp
   * only ever decides what is SENT: a box that is empty or out of range is
   * refused by `followUpError` below, so the fallback here is never what a
   * cleared box saves as — reading an empty box as "no follow-ups" would have
   * turned the lane off, and sweeping every waiting follow-up, on a keystroke.
   */
  const maxGoalFollowUps = wholeInRange(
    form.maxGoalFollowUps,
    MIN_FOLLOW_UPS,
    MAX_FOLLOW_UPS,
    0,
  );
  const followUpDelayHours = wholeInRange(
    form.followUpDelayHours,
    MIN_FOLLOW_UP_HOURS,
    MAX_FOLLOW_UP_HOURS,
    24,
  );
  const maxDialsPerDay = wholeInRange(
    form.maxDialsPerDay,
    MIN_DIALS_PER_DAY,
    MAX_DIALS_PER_DAY,
    2,
  );

  /** Refused rather than clamped, the rule every other control here follows
   *  and the create page already applies to these three. */
  const followUpError =
    outOfRange(form.maxGoalFollowUps, MIN_FOLLOW_UPS, MAX_FOLLOW_UPS) ||
    outOfRange(form.followUpDelayHours, MIN_FOLLOW_UP_HOURS, MAX_FOLLOW_UP_HOURS) ||
    outOfRange(form.maxDialsPerDay, MIN_DIALS_PER_DAY, MAX_DIALS_PER_DAY);

  /**
   * A flat cadence sends an empty ladder. Rows left over from a look at the
   * custom mode would otherwise govern attempts nobody can see.
   *
   * Memoised because the payload below is: rebuilt every render, this array is
   * a new identity each time and the payload's own memo would never hold.
   */
  const retryDelaysMinutes = useMemo(
    () =>
      retry.customCadence
        ? resizeCustomDelays(retry.retryDelaysMinutes, retry.retryCount, retry.cooldownMinutes)
        : [],
    [retry.customCadence, retry.retryDelaysMinutes, retry.retryCount, retry.cooldownMinutes],
  );

  const mapIssues = variableMapIssues(mapRows);
  const nameError = form.name.trim() ? null : 'Give the campaign a name.';

  // The inbound-facing type needs an agent that can answer — named with the fix
  // rather than the agent silently hidden. The backend enforces the same rule
  // (422); this catches it before the save.
  const selectedAgent = (agents ?? []).find((a) => a.id === form.agentId) ?? null;
  const typeAgentError =
    isInboundFacing(form.type) && !form.agentId
      // No agent at all: the backend refuses an inbound-facing draft without
      // one (422), where an outbound draft may be saved agentless and refused
      // only at start. Said here, before the save.
      ? 'Choose an agent with Inbound on for this campaign to answer with.'
      : isInboundFacing(form.type) && selectedAgent && !(selectedAgent.inbound_enabled ?? false)
        ? `${selectedAgent.name} can’t answer calls yet. Turn Inbound on for this agent before it can run an inbound campaign.`
        : null;

  const numberError =
    form.phoneNumberIds.length > 0
      ? null
      : isInboundFacing(form.type)
        ? 'Choose at least one number for this campaign to answer on.'
        : 'Choose at least one number to dial from.';
  const dialingWindowError = windowError(form);
  const retryIssues = validateRetryPolicy({
    retryCount: retry.retryCount,
    cooldownMinutes: retry.cooldownMinutes,
    retryDelaysMinutes,
  });

  /**
   * Whether this form should offer dialing at all.
   *
   * `form.type`, never `campaign.type` — the picker is on this very form, so a
   * panel reading the saved value would keep drawing a retry ladder under a
   * control that now says INBOUND, and the payload built on the next render
   * would still carry a schedule governing nothing.
   */
  const dials = dialsCalls(form.type);

  /**
   * The validation follows the controls off the screen.
   *
   * With the dialing panels hidden their values are whatever the form loaded
   * with, so a rule that still read them would refuse a save over a box the
   * operator cannot see. Name, the type/agent pairing, the numbers and the
   * variable map all stay: an inbound campaign has every one of those.
   */
  const blocking =
    nameError !== null ||
    typeAgentError !== null ||
    numberError !== null ||
    Object.keys(mapIssues).length > 0 ||
    (dials && (followUpError || dialingWindowError !== null || retryIssues.length > 0));

  const show = (message: string | null) => (submitted ? message : null);

  /**
   * Commits the form and says whether it landed.
   *
   * Separate from the submit handler because Start calls it too, and a caller
   * that is about to navigate has to know whether the save actually happened:
   * a refused save that still let the start through would be the original bug
   * with an extra round trip.
   */
  /**
   * The body this form would send, built once and read twice: by the save, and
   * by the dirty check below.
   *
   * Built rather than diffed field by field, because the builder is already
   * the one canonical statement of what this form means — a second comparison
   * listing the same fields would be a second place to forget one, and the
   * field it forgot would be the one that saves without arming Save.
   */
  const payload = useMemo(
    () =>
      buildUpdateCampaignPayload({
        name: form.name,
        type: form.type,
        description: form.description,
        agentId: form.agentId,
        phoneNumberIds: form.phoneNumberIds,
        fromTime: form.fromTime,
        toTime: form.toTime,
        timezone: form.timezone,
        dialDays: form.dialDays,
        defaultCountry: form.defaultCountry,
        concurrencyLimit,
        retryConcurrency,
        retrySharePercent,
        retryCount: retry.retryCount,
        cooldownMinutes: retry.cooldownMinutes,
        retryDelaysMinutes,
        maxGoalFollowUps,
        followUpDelayHours,
        maxDialsPerDay,
        // `goalEnabled`, `maxTotalDials` and `immediateCallbackMinutes` are
        // deliberately absent: all three are inert columns the API accepts
        // for an older build's sake, and a form that kept sending them would
        // keep teaching whoever reads this that a campaign has a ceiling and
        // a resume gap of its own.
        variableMap: variableMapPayload(mapRows),
      }),
    [
      form,
      concurrencyLimit,
      retryConcurrency,
      retrySharePercent,
      retry.retryCount,
      retry.cooldownMinutes,
      retryDelaysMinutes,
      maxGoalFollowUps,
      followUpDelayHours,
      maxDialsPerDay,
      mapRows,
    ],
  );

  const dirty = useIsDirty(payload);

  /**
   * The tabs on this page are a ternary, not a set of panes rendered together
   * — switching one UNMOUNTS this form and everything typed into it. So the
   * guard is told that a tab change discards here, unlike the agent surface
   * where the page stays mounted and asking would be the prompt that cries
   * wolf.
   *
   * Not while saving: the request is already on its way, and a prompt over a
   * form that is in the middle of persisting asks about work that is not
   * actually at risk.
   */
  useUnsavedGuard(dirty.is && !saving, { discardsOnTabChange: true });

  const persist = async (): Promise<boolean> => {
    setSubmitted(true);
    setServerIssues([]);

    if (blocking) {
      setNotice(null);
      return false;
    }

    setSaving(true);
    setNotice(null);
    try {
      await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: payload,
      });
      dirty.commit();
      onSaved();
      setSubmitted(false);
      setNotice({ tone: 'success', text: 'Saved.' });

      return true;
    } catch (err) {
      setServerIssues(serverRetryIssues(err));
      setNotice({
        tone: 'error',
        // `userMessage`, never `err.message`: an UPSTREAM_ERROR can quote an
        // upstream response verbatim, and those carry partner credentials.
        text: userMessage(err, 'Could not save those settings.'),
      });

      return false;
    } finally {
      setSaving(false);
    }
  };

  /**
   * A ref rather than the function itself in the dependency list: `persist`
   * closes over this render's validation state and is a new function every
   * render, so registering it directly would re-register on every keystroke.
   * The page holds one stable callback that always reaches the current one.
   */
  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    if (!onRegisterSave) return;

    onRegisterSave(() => persistRef.current());

    return () => onRegisterSave(null);
  }, [onRegisterSave]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void persist();
      }}
      className="max-w-[760px]"
    >
      <div className="flex flex-col gap-5">
        <Panel>
          <PanelHeader
            title="Basics"
            meta={
              dials
                ? 'Who calls, from which numbers, and how many at once.'
                : 'Who answers, and on which numbers.'
            }
          />
          <PanelBody>
            <Field label="Name" htmlFor="settings-name" error={show(nameError)}>
              <Input
                id="settings-name"
                value={form.name}
                maxLength={120}
                onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
              />
            </Field>

            <Field
              label="Description"
              htmlFor="settings-description"
              hint="Optional. What this run is for, so the next operator knows."
            >
              <Textarea
                id="settings-description"
                rows={2}
                value={form.description}
                onChange={(event) => setForm((f) => ({ ...f, description: event.target.value }))}
              />
            </Field>

            {/* A fieldset, not a Field: the radiogroup has no single element
                for a `for` attribute to name — the numbers picker's shape. */}
            <fieldset className="py-2.5">
              <legend className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                Type
              </legend>
              <CampaignTypePicker
                value={form.type}
                onChange={(type) => setForm((f) => ({ ...f, type }))}
              />
              <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
                What this campaign does with calls. It cannot be changed once the campaign starts.
              </p>
            </fieldset>

            <Field
              label="Agent"
              htmlFor="settings-agent"
              error={show(typeAgentError)}
              hint="A campaign needs an agent before it can start."
            >
              <AgentPicker
                id="settings-agent"
                agents={agents}
                loading={agentsLoading}
                error={agentsError}
                value={form.agentId}
                assigned={campaign.agent ?? null}
                disabled={false}
                onChange={(agentId) => setForm((f) => ({ ...f, agentId }))}
                onRetry={() => void loadAgents(isCurrent)}
              />
            </Field>

            {/* A fieldset rather than a label: the control is a list of rows
                and an add-select, so there is no single element for `for`. */}
            <fieldset className="py-2.5">
              <legend className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                {form.type === 'INBOUND'
                  ? 'Numbers to answer on'
                  : form.type === 'BOTH'
                    ? 'Numbers to dial from and answer on'
                    : 'Numbers to dial from'}
              </legend>
              <NumberListPicker
                value={form.phoneNumberIds}
                onChange={(phoneNumberIds) => setForm((f) => ({ ...f, phoneNumberIds }))}
                numbers={numbers}
                loading={numbersLoading}
                error={numbersError}
                disabled={false}
                invalid={show(numberError) !== null}
                onRetry={() => void loadNumbers(isCurrent)}
                inbound={isInboundFacing(form.type) ? { agentId: form.agentId || null } : null}
              />
              {show(numberError) ? (
                <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                  {numberError}
                </p>
              ) : null}
            </fieldset>

            {/* The pace controls describe DIALING. A campaign that only answers
                places none, so its lines are not a thing to divide. */}
            {dials ? (
              <>
            <Field
              label="Calls at once"
              htmlFor="settings-concurrency"
              hint="Between 1 and 10. Your telephony provider’s own channel limit still applies, and it may be lower."
            >
              <input
                id="settings-concurrency"
                type="number"
                min={MIN_CONCURRENCY}
                max={MAX_CONCURRENCY}
                step={1}
                value={form.concurrencyLimit}
                onChange={(event) =>
                  setForm((f) => ({ ...f, concurrencyLimit: event.target.value }))
                }
                className={numberClass}
              />
            </Field>

            {/* Only once there is more than one line to divide. At one line a
                reservation is either nothing or the whole campaign. */}
            {concurrencyLimit > 1 ? (
              <>
                <Field
                  label="Slots reserved for retries"
                  htmlFor="settings-retry-concurrency"
                  hint={`Out of the ${concurrencyLimit} simultaneous calls, keep this many for contacts that have already been called, so a backlog of them and a fresh import cannot starve each other. When one side has nothing to dial, the other borrows its slots. 0 keeps a single shared pool.`}
                >
                  <input
                    id="settings-retry-concurrency"
                    type="number"
                    min={0}
                    max={concurrencyLimit}
                    step={1}
                    value={form.retryConcurrency}
                    onChange={(event) =>
                      setForm((f) => ({ ...f, retryConcurrency: event.target.value }))
                    }
                    className={numberClass}
                  />
                </Field>
              </>
            ) : null}

            {/* Shown whatever the reservation is, and at one line too. A campaign
                that reserves nothing still divides its pass between the two, and 0
                is the reservation's own default — so gating this on it would hide
                the setting from most campaigns. And the value is sent at any
                limit, so hidden at one line it would be a setting nothing on the
                page admits to. */}
            <Field
              label="Retries’ share, percent"
              htmlFor="settings-retry-share"
              hint={`Of the slots that go to contacts already called${retryConcurrency > 0 ? ` — at least ${retryConcurrency} of them` : ''}, the share held for plain retries; the rest goes to callbacks someone asked for. A floor, not a ceiling — whichever side runs out of contacts first, the other takes the slack in the same pass. 0 sets no floor: callbacks go first, and retries take what is left.`}
            >
              <input
                id="settings-retry-share"
                type="number"
                min={0}
                max={100}
                step={1}
                value={form.retrySharePercent}
                onChange={(event) =>
                  setForm((f) => ({ ...f, retrySharePercent: event.target.value }))
                }
                className={numberClass}
              />
            </Field>
              </>
            ) : null}
          </PanelBody>
        </Panel>

        {/* Everything from here to the variable map describes dialing: when to
            call, how many times, and how often to go back. A campaign that only
            answers places none of those calls. */}
        {dials ? (
          <>
        <Panel>
          <PanelHeader title="Dialing window" meta="The hours this campaign may call in." />
          <PanelBody>
            <DialingWindow
              bare
              value={{
                fromTime: form.fromTime,
                toTime: form.toTime,
                timezone: form.timezone,
                dialDays: form.dialDays,
              }}
              onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
              disabled={false}
              error={show(dialingWindowError)}
            />

            <Field
              label="Default country"
              htmlFor="settings-country"
              hint="An uploaded number with no country code is read as this country, so a plain 10-digit Indian mobile number works as-is. A number that already carries its own code always keeps it."
            >
              <select
                id="settings-country"
                value={form.defaultCountry}
                onChange={(event) => setForm((f) => ({ ...f, defaultCountry: event.target.value }))}
                className={countryClass}
              >
                {DEFAULT_COUNTRIES.map(({ code, label }) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </PanelBody>
        </Panel>

        <RetryPolicyEditor
          value={retry}
          onChange={(patch) => setRetry((current) => ({ ...current, ...patch }))}
          disabled={false}
          dialWindow={{
            fromTime: form.fromTime || null,
            toTime: form.toTime || null,
            timezone: form.timezone || null,
            dialDays: form.dialDays,
          }}
          totalContacts={campaign.totalContacts ?? 0}
          issues={serverIssues}
          showErrors={submitted}
        />

        {/* The follow-up lane, under the panel that sets the retry one — the
            same order the create page puts them in. */}
        <FollowUpPolicyCard
          value={{
            maxGoalFollowUps: form.maxGoalFollowUps,
            followUpDelayHours: form.followUpDelayHours,
            maxDialsPerDay: form.maxDialsPerDay,
          }}
          onChange={(next) => setForm((current) => ({ ...current, ...next }))}
          idPrefix="draft-"
          retryCount={retry.retryCount}
          showErrors={submitted}
        />
          </>
        ) : null}

        {/* KEPT for an inbound campaign. The variable map is how a known
            caller's fields reach the bot on an inbound ANSWER —
            `buildInboundVariables` reads it — so it is not a dialing setting
            however much it looks like one from the CSV importer's side. */}
        <Panel>
          <PanelHeader
            title="Contact fields the agent receives"
            meta="Each uploaded column, and the variable it fills on the call."
          />
          <PanelBody>
            <VariableMapEditor
              rows={mapRows}
              onChange={setMapRows}
              declared={declared}
              disabled={false}
              // Only after a submit, like every other field on this form: an
              // editor that reddens a row the moment a heading is half typed
              // is shouting at somebody who is still typing it.
              issues={submitted ? mapIssues : {}}
            />
            <p className="max-w-[68ch] text-[12.5px] text-[var(--text-faint)]">
              Uploading a CSV from the Contacts tab fills this in for you. Columns are matched
              lower-cased, exactly as they were stored.
            </p>
          </PanelBody>
        </Panel>
      </div>

      {/*
          Every answer this form gives, in the one place the reader is looking
          when it answers.

          The success notice used to render at the TOP of the form while Save
          sat at the bottom of it, so pressing Save scrolled the confirmation
          off screen — and the blocking message below was already down here,
          which left one form answering in two places. A save that appears to
          do nothing is the failure this fixes.
      */}
      <div className="mt-5 flex flex-col items-start gap-1.5">
        <div className="flex items-center gap-3">
          {/*
              Disabled when there is nothing to save AND nothing to fix.

              Clean is not the whole question: a campaign can LOAD invalid — no
              number rotation, a half-filled variable mapping — and a button
              greyed on cleanliness alone would leave the operator with no way
              to ask why the campaign will not start, on the one screen that
              can tell them. So the refusal path stays reachable.
          */}
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            disabled={!dirty.is && !blocking}
          >
            Save settings
          </Button>
          {/* Said rather than left to be inferred from a greyed button: a
              disabled control with no reason beside it reads as a fault. */}
          {!dirty.is && !blocking && !saving ? (
            <span className="text-[12.5px] text-[var(--text-faint)]">No changes to save.</span>
          ) : null}
          {/* The form stays open while it saves — the baseline moves to what
              was SENT, so an edit typed meanwhile stays dirty — but the wait
              is said: a save can re-bind the campaign's numbers upstream. */}
          {saving ? <PendingNotice>Saving the settings.</PendingNotice> : null}
        </div>

        <Notice notice={notice} />

        {submitted && blocking ? (
          <span role="alert" className="text-[13px] text-[var(--danger)]">
            Fix the highlighted fields first.
          </span>
        ) : null}

        {/* The one thing this button does NOT save. The lead-bucket card is
            mounted outside this form — a form inside a form is invalid HTML —
            and saves on its own, which nothing on screen said until now. */}
        <span className="text-[12.5px] text-[var(--text-faint)]">
          Lead buckets save separately, from their own card.
        </span>
      </div>
    </form>
  );
}

/**
 * Whether this form holds anything a save would actually change.
 *
 * Compared over the SERIALIZED PAYLOAD rather than field by field: the payload
 * builder is the one canonical statement of what a form means, so a comparison
 * that listed the fields again would be a second place to forget one — and the
 * field it forgot would be the one that saves without ever arming Save.
 *
 * The baseline is captured on the first render and moved forward by `commit()`
 * after a save lands. It is not re-derived from the refreshed campaign: the
 * form is keyed on the campaign id, so a save does not remount it, and a
 * baseline rebuilt from the server's echo would call the form clean even where
 * the server normalised a value the reader is still looking at.
 */
function useIsDirty(payload: Record<string, unknown>): { is: boolean; commit: () => void } {
  const serialized = JSON.stringify(payload);
  const baseline = useRef<string | null>(null);

  if (baseline.current === null) baseline.current = serialized;

  const [, bump] = useState(0);

  return {
    is: baseline.current !== serialized,
    commit: () => {
      baseline.current = serialized;
      // The baseline lives in a ref so it cannot itself trigger a render;
      // moving it has to, or Save stays armed over a form that just saved.
      bump((n) => n + 1);
    },
  };
}

/* ----------------------------------------------------------- mid-campaign */

function MidCampaignSettingsForm({
  campaign,
  workspaceId,
  onSaved,
}: {
  campaign: Campaign;
  workspaceId: string;
  onSaved: () => void;
}) {
  const api = useApi();

  const [retry, setRetry] = useState<RetryPolicyValue>({
    retryCount: campaign.retryCount,
    cooldownMinutes: campaign.cooldownMinutes,
    customCadence: hasCustomCadence(campaign),
    retryDelaysMinutes: campaign.retryDelaysMinutes,
  });

  /**
   * The pacing knobs, held as strings the way the draft form holds them: a
   * number box being retyped is empty for a keystroke, and a state typed
   * `number` has to invent a value for that moment.
   */
  const [pace, setPace] = useState({
    concurrencyLimit: String(campaign.concurrencyLimit),
    retryConcurrency: String(campaign.retryConcurrency),
    retrySharePercent: String(campaign.retrySharePercent),
    // The follow-up lane, editable mid-campaign for the reason the pacing
    // knobs are: the dispatcher re-reads all three on its next pass.
    // `?? default` on each: an older backend sends none of the three, and
    // "undefined" typed into a number box is a save that silently fails.
    maxGoalFollowUps: String(campaign.maxGoalFollowUps ?? DEFAULT_FOLLOW_UPS),
    followUpDelayHours: String(campaign.followUpDelayHours ?? DEFAULT_FOLLOW_UP_HOURS),
    maxDialsPerDay: String(campaign.maxDialsPerDay ?? DEFAULT_DIALS_PER_DAY),
  });

  const [phoneNumberIds, setPhoneNumberIds] = useState<string[]>(campaign.phoneNumberIds);

  const [numbers, setNumbers] = useState<PhoneNumber[] | null>(null);
  const [numbersLoading, setNumbersLoading] = useState(true);
  const [numbersError, setNumbersError] = useState<string | null>(null);

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<RetryIssue[]>([]);

  // The workspace-currency guard the draft shape already carries, for the same
  // reason: switching workspaces does not navigate, so a mount flag alone does
  // not cover the retry handler.
  const activeRef = useRef(workspaceId);
  activeRef.current = workspaceId;
  const isCurrent = useCallback(() => activeRef.current === workspaceId, [workspaceId]);

  const loadNumbers = useCallback(
    async (guard: () => boolean) => {
      setNumbersLoading(true);
      setNumbersError(null);
      try {
        const data = await api<PhoneNumber[]>(
          // `inbound_agent` lets the picker grey out a number another agent
          // already answers, which an inbound start would be refused on.
          `/api/workspaces/${workspaceId}/phone-numbers?include=inbound_agent`,
        );
        if (guard()) setNumbers(data);
      } catch (err) {
        // Reported inside the field and nowhere else: a campaign's retry
        // settings must not become uneditable because one request failed.
        if (guard()) setNumbersError(userMessage(err, 'Could not load phone numbers.'));
      } finally {
        if (guard()) setNumbersLoading(false);
      }
    },
    [api, workspaceId],
  );

  useEffect(() => {
    let active = true;
    void loadNumbers(() => active && isCurrent());

    return () => {
      active = false;
    };
  }, [loadNumbers, isCurrent]);

  const concurrencyLimit = wholeInRange(pace.concurrencyLimit, MIN_CONCURRENCY, MAX_CONCURRENCY, 1);

  /** At one line the reservation control is off screen, so it collapses to
   *  none rather than clamping to one — clamping would reserve the campaign's
   *  only slot for retries, a setting nobody chose and nobody can see to undo. */
  const retryConcurrency =
    concurrencyLimit <= 1 ? 0 : wholeInRange(pace.retryConcurrency, 0, concurrencyLimit, 0);

  /** Never collapsed with the reservation, for the draft form's reason: with
   *  nothing reserved the share still divides the pass, and 0 is the
   *  reservation's own default. */
  const retrySharePercent = wholeInRange(pace.retrySharePercent, 0, 100, 0);

  // The same three, clamped the same way and against the same bounds.
  const maxGoalFollowUps = wholeInRange(pace.maxGoalFollowUps, MIN_FOLLOW_UPS, MAX_FOLLOW_UPS, 0);
  const followUpDelayHours = wholeInRange(
    pace.followUpDelayHours,
    MIN_FOLLOW_UP_HOURS,
    MAX_FOLLOW_UP_HOURS,
    24,
  );
  const maxDialsPerDay = wholeInRange(
    pace.maxDialsPerDay,
    MIN_DIALS_PER_DAY,
    MAX_DIALS_PER_DAY,
    2,
  );

  /** Refused rather than clamped, as on the draft form: an empty budget box
   *  read as 0 would sweep every contact waiting on a follow-up. */
  const followUpError =
    outOfRange(pace.maxGoalFollowUps, MIN_FOLLOW_UPS, MAX_FOLLOW_UPS) ||
    outOfRange(pace.followUpDelayHours, MIN_FOLLOW_UP_HOURS, MAX_FOLLOW_UP_HOURS) ||
    outOfRange(pace.maxDialsPerDay, MIN_DIALS_PER_DAY, MAX_DIALS_PER_DAY);

  /**
   * The client-side half of `CAMPAIGN_NEEDS_PHONE_NUMBER`.
   *
   * Left to the API this is a 409 after a save; caught here it is a sentence
   * beside the control that caused it. It has to be caught here for a second
   * reason too: the payload builder OMITS an empty rotation, so the request
   * would drop the field and report success over a change that did not happen.
   */
  const numberError =
    phoneNumberIds.length > 0 ? null : 'Keep at least one number to dial from.';

  const show = (message: string | null) => (submitted ? message : null);

  /** Memoised for the draft shape's reason: the payload below is, and a new
   *  array identity each render would stop that memo ever holding. */
  const retryDelaysMinutes = useMemo(
    () =>
      retry.customCadence
        ? resizeCustomDelays(retry.retryDelaysMinutes, retry.retryCount, retry.cooldownMinutes)
        : [],
    [retry.customCadence, retry.retryDelaysMinutes, retry.retryCount, retry.cooldownMinutes],
  );

  const issues = validateRetryPolicy({
    retryCount: retry.retryCount,
    cooldownMinutes: retry.cooldownMinutes,
    retryDelaysMinutes,
  });

  const blocking = followUpError || issues.length > 0 || numberError !== null;

  /** Said before the click, because the sweep runs server-side the moment the
   *  save lands — this is a consequence of pressing Save, not of anything the
   *  dialer decides later. */
  const lowering = retryLoweringWarning(campaign.retryCount, retry.retryCount);
  /** The follow-up budget's own sweep, with its own sentence: it keys on
   *  `followUpCount`, so a warning about attempts would name the wrong
   *  population. */
  // A stored value the backend did not send cannot be lowered from.
  const loweringFollowUps = followUpLoweringWarning(
    campaign.maxGoalFollowUps ?? maxGoalFollowUps,
    maxGoalFollowUps,
  );

  /** The one body this form sends, read by the save and by the dirty check —
   *  the draft shape's rule, for the draft shape's reason. */
  const payload = useMemo(
    () =>
      buildMidCampaignUpdatePayload({
        retryCount: retry.retryCount,
        cooldownMinutes: retry.cooldownMinutes,
        retryDelaysMinutes,
        concurrencyLimit,
        retryConcurrency,
        retrySharePercent,
        phoneNumberIds,
        maxGoalFollowUps,
        followUpDelayHours,
        maxDialsPerDay,
        // Still nothing from the three retired columns: `goalEnabled`,
        // `maxTotalDials` and `immediateCallbackMinutes` are not this form's
        // to keep writing.
      }),
    [
      retry.retryCount,
      retry.cooldownMinutes,
      retryDelaysMinutes,
      concurrencyLimit,
      retryConcurrency,
      retrySharePercent,
      phoneNumberIds,
      maxGoalFollowUps,
      followUpDelayHours,
      maxDialsPerDay,
    ],
  );

  const dirty = useIsDirty(payload);

  /**
   * The tabs on this page are a ternary, not a set of panes rendered together
   * — switching one UNMOUNTS this form and everything typed into it. So the
   * guard is told that a tab change discards here, unlike the agent surface
   * where the page stays mounted and asking would be the prompt that cries
   * wolf.
   *
   * Not while saving: the request is already on its way, and a prompt over a
   * form that is in the middle of persisting asks about work that is not
   * actually at risk.
   */
  useUnsavedGuard(dirty.is && !saving, { discardsOnTabChange: true });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerIssues([]);

    if (blocking) {
      setNotice(null);
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: payload,
      });
      dirty.commit();
      onSaved();
      setSubmitted(false);
      setNotice({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setServerIssues(serverRetryIssues(err));
      setNotice({ tone: 'error', text: userMessage(err, 'Could not save those settings.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} className="max-w-[760px]">
      <LockStrip>{LOCK_STRIP_MID}</LockStrip>

      <div className="mt-5 flex flex-col gap-5">
        <LockedConfigCard campaign={campaign} explainLocks={false} showNumbers={false} />

        {/* The pacing settings a started campaign still accepts. All are
            re-read by the dispatcher on its next pass, so each describes the
            calls that have not been placed rather than contradicting one that
            has. */}
        <Panel>
          <PanelHeader title="Pace" meta="How fast this campaign dials, and from which numbers." />
          <PanelBody>
            {/* A fieldset rather than a label: the control is a list of rows
                and an add-select, so there is no single element for `for`. */}
            <fieldset className="py-2.5">
              <legend className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                Numbers to dial from
              </legend>
              <NumberListPicker
                value={phoneNumberIds}
                onChange={setPhoneNumberIds}
                numbers={numbers}
                loading={numbersLoading}
                error={numbersError}
                disabled={false}
                invalid={show(numberError) !== null}
                onRetry={() => void loadNumbers(isCurrent)}
                inbound={
                  campaign.type === 'INBOUND' || campaign.type === 'BOTH'
                    ? { agentId: campaign.agentId ?? null }
                    : null
                }
              />
              {show(numberError) ? (
                <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                  {numberError}
                </p>
              ) : null}
            </fieldset>

            <Field
              label="Calls at once"
              htmlFor="mid-concurrency"
              hint={`Between ${MIN_CONCURRENCY} and ${MAX_CONCURRENCY}. Your account’s own allotment still applies and may be lower. A change takes effect on the next call this campaign places.`}
            >
              <input
                id="mid-concurrency"
                type="number"
                min={MIN_CONCURRENCY}
                max={MAX_CONCURRENCY}
                step={1}
                value={pace.concurrencyLimit}
                onChange={(event) =>
                  setPace((p) => ({ ...p, concurrencyLimit: event.target.value }))
                }
                className={numberClass}
              />
            </Field>

            {/* Only once there is more than one line to divide. At one line a
                reservation is either nothing or the whole campaign. */}
            {concurrencyLimit > 1 ? (
              <Field
                label="Slots reserved for retries"
                htmlFor="mid-retry-concurrency"
                hint={`Out of the ${concurrencyLimit} simultaneous calls, keep this many for contacts being retried, so a backlog of retries and fresh contacts cannot starve each other. When one side has nothing to dial, the other borrows its slots. 0 keeps a single shared pool.`}
              >
                <input
                  id="mid-retry-concurrency"
                  type="number"
                  min={0}
                  max={concurrencyLimit}
                  step={1}
                  value={pace.retryConcurrency}
                  onChange={(event) =>
                    setPace((p) => ({ ...p, retryConcurrency: event.target.value }))
                  }
                  className={numberClass}
                />
              </Field>
            ) : null}

            {/* Shown whatever the reservation is, and at one line too, for the
                draft form's reason: a campaign that reserves nothing still
                divides its pass between the two, and the value is sent at any
                limit. Same Save as the two knobs above — the API takes it in
                every status, and the campaign it exists for is the one running
                right now and dialing a herd of callbacks while retries wait. */}
            <Field
              label="Retries’ share, percent"
              htmlFor="mid-retry-share"
              hint={`Of the slots that go to contacts already called${retryConcurrency > 0 ? ` — at least ${retryConcurrency} of them` : ''}, the share held for plain retries; the rest goes to callbacks someone asked for. A floor, not a ceiling — whichever side runs out of contacts first, the other takes the slack in the same pass. 0 sets no floor: callbacks go first, and retries take what is left.`}
            >
              <input
                id="mid-retry-share"
                type="number"
                min={0}
                max={100}
                step={1}
                value={pace.retrySharePercent}
                onChange={(event) =>
                  setPace((p) => ({ ...p, retrySharePercent: event.target.value }))
                }
                className={numberClass}
              />
            </Field>
          </PanelBody>
        </Panel>

        <RetryPolicyEditor
          value={retry}
          onChange={(patch) => setRetry((current) => ({ ...current, ...patch }))}
          disabled={false}
          dialWindow={{
            fromTime: campaign.fromTime,
            toTime: campaign.toTime,
            timezone: campaign.timezone,
            dialDays: campaign.dialDays,
          }}
          totalContacts={campaign.totalContacts ?? 0}
          issues={serverIssues}
          showErrors={submitted}
        />

        {/* The follow-up lane, under the panel that sets the other one: the
            two are one decision read top to bottom, and the card carries the
            sentence describing both. */}
        <FollowUpPolicyCard
          value={{
            maxGoalFollowUps: pace.maxGoalFollowUps,
            followUpDelayHours: pace.followUpDelayHours,
            maxDialsPerDay: pace.maxDialsPerDay,
          }}
          onChange={(next) => setPace((current) => ({ ...current, ...next }))}
          idPrefix="mid-"
          retryCount={retry.retryCount}
          showErrors={submitted}
        />

        {loweringFollowUps ? (
          <p
            role="status"
            className="max-w-[80ch] rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px]"
          >
            {loweringFollowUps}
          </p>
        ) : null}

        {lowering ? (
          <p
            role="status"
            className="max-w-[80ch] rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px]"
          >
            {lowering}
          </p>
        ) : null}

        <VariableMapCard campaign={campaign} draft={false} />
      </div>

      {/*
          Every answer this form gives, in the one place the reader is looking
          when it answers.

          The success notice used to render at the TOP of the form while Save
          sat at the bottom of it, so pressing Save scrolled the confirmation
          off screen — and the blocking message below was already down here,
          which left one form answering in two places. A save that appears to
          do nothing is the failure this fixes.
      */}
      <div className="mt-5 flex flex-col items-start gap-1.5">
        <div className="flex items-center gap-3">
          {/*
              Disabled when there is nothing to save AND nothing to fix.

              Clean is not the whole question: a campaign can LOAD invalid — no
              number rotation, a half-filled variable mapping — and a button
              greyed on cleanliness alone would leave the operator with no way
              to ask why the campaign will not start, on the one screen that
              can tell them. So the refusal path stays reachable.
          */}
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            disabled={!dirty.is && !blocking}
          >
            Save settings
          </Button>
          {/* Said rather than left to be inferred from a greyed button: a
              disabled control with no reason beside it reads as a fault. */}
          {!dirty.is && !blocking && !saving ? (
            <span className="text-[12.5px] text-[var(--text-faint)]">No changes to save.</span>
          ) : null}
          {/* The form stays open while it saves — the baseline moves to what
              was SENT, so an edit typed meanwhile stays dirty — but the wait
              is said: a save can re-bind the campaign's numbers upstream. */}
          {saving ? <PendingNotice>Saving the settings.</PendingNotice> : null}
        </div>

        <Notice notice={notice} />

        {submitted && issues.length > 0 ? (
          <span role="alert" className="text-[13px] text-[var(--danger)]">
            Fix the highlighted fields first.
          </span>
        ) : null}

        {/* The one thing this button does NOT save. The lead-bucket card is
            mounted outside this form — a form inside a form is invalid HTML —
            and saves on its own, which nothing on screen said until now. */}
        <span className="text-[12.5px] text-[var(--text-faint)]">
          Lead buckets save separately, from their own card.
        </span>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------- read-only */

function ReadOnlyConfig({
  campaign,
  explainLocks,
}: {
  campaign: Campaign;
  explainLocks: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <LockedConfigCard campaign={campaign} explainLocks={explainLocks} />

      {/* `campaign.type` here, not a form value — these surfaces carry no
          picker. The whole panel goes rather than the values inside it: an
          inbound campaign has no retry ladder and no follow-up budget, so a
          row reading "Not picked back up" would be answering a question
          nobody asked of this campaign. */}
      {dialsCalls(campaign.type) ? (
      <Panel>
        <PanelHeader title="Calls per contact" />
        <PanelBody>
          <Row label="Retries" lock={explainLocks ? RETRY_LOCK_NOTE : null}>
            <RetryPolicyDetail policy={campaign} />
            {/* The cost sentence, with its own prominence: the ceiling on a
                campaign with a known roster is a concrete number of calls to
                a real person, and it is drawn as loudly here as on the form
                that set it. */}
            <p className={`mt-2.5 ${COST_CLASS[retryCostTone(campaign.retryCount)]}`}>
              {retryCostSentence(campaign.retryCount, campaign.totalContacts ?? 0)}
            </p>
          </Row>

          {/* One row, not two. This was "Campaign goal" beside "Retries" and
              they described two budgets; there is one now, set by the retry
              count above, so the follow-ups are read as what they are — part
              of the same policy rather than a second one to reconcile. */}
          {/* The follow-up lane, read-only. It is a row of its own again
              because it is a budget of its own again: a contact who ANSWERED
              is chased on `maxGoalFollowUps` and `followUpDelayHours`, and
              the retries above are forfeited the moment somebody picks up.
              Stating both under one heading, as this did while there was one
              budget, would read as one number governing both. */}
          <Row label="Follow-ups" lock={explainLocks ? RETRY_LOCK_NOTE : null}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
              {/* "Not sent" is a fact about the backend build, not about the
                  campaign, and it is said as such rather than as a number. */}
              <dt className="text-[var(--text-muted)]">After a partial conversation</dt>
              <dd className="tabular-nums">
                {campaign.maxGoalFollowUps == null
                  ? NOT_SENT
                  : campaign.maxGoalFollowUps === 0
                    ? 'Not picked back up'
                    : `${campaign.maxGoalFollowUps} more ${campaign.maxGoalFollowUps === 1 ? 'call' : 'calls'}`}
              </dd>
              <dt className="text-[var(--text-muted)]">Wait before a follow-up</dt>
              <dd className="tabular-nums">
                {campaign.followUpDelayHours == null ? NOT_SENT : hoursPhrase(campaign.followUpDelayHours)}
              </dd>
              <dt className="text-[var(--text-muted)]">Max calls per contact per day</dt>
              <dd className="tabular-nums">{campaign.maxDialsPerDay ?? NOT_SENT}</dd>
            </dl>
            {/* The agent's own prompt is named because it is the only place
                the objective lives, and a reader of this row has no other way
                to find that out. */}
            <p className="mt-2.5 max-w-[68ch] text-[13px]">
              What counts as complete is written in the agent&rsquo;s own prompt.
            </p>
            <p className="mt-1.5 max-w-[68ch] text-[13px] text-[var(--text-muted)]">
              {goalPolicyLine(campaign)}
            </p>
          </Row>
        </PanelBody>
      </Panel>
      ) : null}

      {/* Kept for every type: the map is how a known caller's fields reach the
          bot on an inbound answer, not a dialing setting. */}
      <VariableMapCard campaign={campaign} draft={campaign.status === 'DRAFT'} />
    </div>
  );
}

const AGENT_LOCK_NOTE = 'Switching mid-run would change what people hear from the next call onward.';
const TYPE_LOCK_NOTE =
  'What a campaign does with calls is fixed once it starts. Create a new campaign to change it.';
const NUMBER_LOCK_NOTE = 'The number shown on the recipient’s phone.';
const RETRY_LOCK_NOTE =
  'The number of calls per contact is editable again once the campaign is paused, and applies only to calls that have not been placed. Lowering it settles contacts it has already put out of reach.';

/**
 * What the campaign is configured with, as facts rather than fields.
 *
 * The lock notes are attached to the two rows an operator actually tries to
 * change mid-run, and they say **why** rather than that the row is disabled.
 * A greyed control with no explanation reads as a bug, and a tooltip is
 * unreadable on a touchscreen.
 */
function LockedConfigCard({
  campaign,
  explainLocks,
  /**
   * Whether the numbers are a fact here.
   *
   * False on the shape that edits them: the picker below states the same
   * thing, and a fact stated twice on one screen is one that will eventually
   * be stated two different ways — here, a row still calling the rotation
   * locked beside a control that changes it.
   */
  showNumbers = true,
}: {
  campaign: Campaign;
  explainLocks: boolean;
  showNumbers?: boolean;
}) {
  const dids = campaign.phoneNumbers ?? null;
  const type = campaign.type ?? 'OUTBOUND';

  return (
    <Panel>
      <PanelHeader title="Configuration" />
      <PanelBody>
        <Row label="Name">
          <p className="text-[13px]">{campaign.name}</p>
        </Row>

        <Row label="Type" lock={explainLocks ? TYPE_LOCK_NOTE : null}>
          <p className="text-[13px]">{campaignTypeLabel(type)}</p>
        </Row>

        <Row label="Description">
          <p className="text-[13px]">{campaign.description || <NotSet />}</p>
        </Row>

        <Row label="Agent" lock={explainLocks ? AGENT_LOCK_NOTE : null}>
          <p className="text-[13px]">
            <AgentCell campaign={campaign} />
          </p>
        </Row>

        {showNumbers ? (
        <Row
          label={
            type === 'INBOUND'
              ? 'Numbers to answer on'
              : type === 'BOTH'
                ? 'Numbers to dial from and answer on'
                : 'Numbers to dial from'
          }
          lock={explainLocks ? NUMBER_LOCK_NOTE : null}
        >
          {dids && dids.length > 0 ? (
            <ol className="flex flex-wrap gap-1.5">
              {dids.map((number) => (
                <li key={number.id}>
                  <MonoChip>{number.did}</MonoChip>
                </li>
              ))}
            </ol>
          ) : campaign.phoneNumberIds.length > 0 ? (
            // Configured, but this workspace cannot see them any more. Named
            // rather than drawn as "not set", which would hide why a campaign
            // that used to ring is refusing to start.
            <p className="text-[13px] text-[var(--danger)]">
              {campaign.phoneNumberIds.length} number
              {campaign.phoneNumberIds.length === 1 ? '' : 's'} this workspace no longer holds.
            </p>
          ) : (
            <p className="text-[13px]">
              <NotSet />
            </p>
          )}
        </Row>
        ) : null}

        {/* Both describe DIALING, and the rule the `NOT_SENT` path already
            holds applies: hide the whole ROW, never the value inside it. A
            "Dialing window" row reading "Any time" on a campaign that never
            dials is a fact about nothing, and a reader would take it for one
            about something. */}
        {dialsCalls(type) ? (
          <>
        <Row label="Dialing window">
          <p className="text-[13px]">
            {windowSummary({
              fromTime: campaign.fromTime ?? '',
              toTime: campaign.toTime ?? '',
              timezone: campaign.timezone ?? '',
              dialDays: daysFromStored(campaign.dialDays),
            })}
          </p>
        </Row>

        <Row label="Pace">
          <p className="text-[13px]">
            Up to <span className="tabular-nums">{campaign.concurrencyLimit}</span> call
            {campaign.concurrencyLimit === 1 ? '' : 's'} at once.
          </p>
          {campaign.retryConcurrency > 0 ? (
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              {campaign.retryConcurrency} of those slot
              {campaign.retryConcurrency === 1 ? ' is' : 's are'} reserved for contacts already
              called.
            </p>
          ) : null}
          {/* Its own sentence, because it is true whether or not slots are
              reserved: a campaign that reserves none still divides its pass
              between the two sides. */}
          {campaign.retrySharePercent > 0 ? (
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              {campaign.retrySharePercent}% of the slots that go to contacts already called are
              held for retries and the rest for callbacks — whichever runs out first,
              the other takes the slack.
            </p>
          ) : null}
        </Row>
          </>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

/**
 * The CSV columns this campaign hands its agent, and what it calls them.
 *
 * Empty is a sentence rather than an empty list: a campaign with no map is the
 * ordinary case, and a blank card reads as a rendering fault. The hint about
 * the uploader appears on a draft only — on a campaign that has left DRAFT the
 * map is additive-only, so pointing at the uploader as the way to change it
 * would be pointing at something that cannot change what is already there.
 */
function VariableMapCard({ campaign, draft }: { campaign: Campaign; draft: boolean }) {
  const entries = Object.entries(campaign.variableMap ?? {});

  return (
    <Panel>
      <PanelHeader title="Contact fields the agent receives" />
      <PanelBody>
        {entries.length > 0 ? (
          <ul className="flex flex-col gap-1 py-1.5 text-[12.5px]">
            {entries.map(([column, variable]) => (
              <li key={column} className="flex items-center gap-1.5">
                <MonoChip>{column}</MonoChip>
                <span aria-hidden className="text-[var(--text-faint)]">
                  →
                </span>
                <span className="sr-only">maps to</span>
                <MonoChip>{variable}</MonoChip>
              </li>
            ))}
          </ul>
        ) : (
          <p className="max-w-[68ch] py-1.5 text-[13px] text-[var(--text-muted)]">
            No contact fields are passed to the agent. Calls carry the name and number only.
          </p>
        )}

        {draft ? (
          <p className="max-w-[68ch] text-[12.5px] text-[var(--text-faint)]">
            Uploading a CSV from the Contacts tab fills this in for you.
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

/* ---------------------------------------------------------------- pieces */

function LockStrip({ children }: { children: string }) {
  return (
    <p className="flex max-w-[80ch] items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
      <Lock size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** A locked row's badge. The word is the signal; the icon is decoration, so a
 *  reader who cannot see the tint still reads the state. */
function LockPill() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
      <Lock size={10} aria-hidden />
      Locked
    </span>
  );
}

function Row({
  label,
  lock,
  children,
}: {
  label: string;
  /** Why this row cannot be changed. Absent on a row that is simply being
   *  displayed — a lock pill on a draft would claim a rule that is not there. */
  lock?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-[var(--border)] py-2.5 last:border-0">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-[12px] font-medium text-[var(--text-muted)]">{label}</span>
        {lock ? <LockPill /> : null}
      </div>
      {children}
      {lock ? <p className="mt-1 text-[12px] text-[var(--text-faint)]">{lock}</p> : null}
    </div>
  );
}

function Notice({ notice }: { notice: { tone: 'error' | 'success'; text: string } | null }) {
  if (!notice) return null;

  return (
    <div
      role="status"
      className={`mb-5 max-w-[80ch] rounded-[var(--radius)] border px-3.5 py-2.5 text-[13px] ${
        notice.tone === 'error'
          ? 'border-[var(--danger)] text-[var(--danger)]'
          : 'border-[var(--success)] text-[var(--success)]'
      }`}
    >
      {notice.text}
    </div>
  );
}

/** Prominence by tone, on the surface's own scale — the retry editor's own
 *  table, so the read-only card and the form draw one sentence one way. */
const COST_CLASS: Record<string, string> = {
  faint: 'max-w-[68ch] text-[12.5px] text-[var(--text-faint)]',
  neutral: 'max-w-[68ch] text-[12.5px] font-medium text-[var(--text)]',
  warning:
    'max-w-[68ch] rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-[var(--text)]',
};

const numberClass =
  'h-9 w-24 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] tabular-nums focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';

const countryClass =
  'h-9 w-full max-w-[320px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';
