'use client';

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Context,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import {
  PathParamsContext,
  PathnameContext,
  SearchParamsContext,
} from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { API_BASE } from '@/lib/api';
import { WorkspaceProvider, useWorkspace } from '@/components/workspace-provider';
import { Sidebar } from '@/components/shell/sidebar';
import { NotificationBell } from '@/components/shell/notification-bell';
import type {
  Agent,
  AgentDetail,
  AvailablePhoneNumber,
  CallAttempt,
  CallAttemptPage,
  Campaign,
  CampaignAnalytics,
  CampaignBuckets,
  CampaignContact,
  CampaignContactPage,
  CampaignStats,
  LedgerRow,
  Me,
  MemberList,
  NotificationPage,
  PhoneNumber,
  TransactionPage,
  Workspace,
  WorkspaceBilling,
  WorkspacePlan,
  WorkspaceRole,
} from '@/lib/types';

/**
 * Fixtures and plumbing for the operational-surface labs
 * (`/labs/surfaces/{campaigns,campaign,billing,members,numbers}`).
 *
 * The labs render the REAL pages and tabs, so three things the real pages
 * need are faked here and nowhere else:
 *
 * 1. **`fetch`.** `useApi()` calls the global `fetch` against `API_BASE`; the
 *    lab swaps it for a fixture router while a lab page is mounted and puts
 *    it back on unmount. Nothing reaches the backend: an unknown `/api` path
 *    answers a NOT_FOUND envelope rather than falling through.
 * 2. **The workspace context.** `WorkspaceProvider` does not export its
 *    context, so `LabWorkspaceProvider` borrows it — see the note there.
 * 3. **The router.** Each frame owns its own `next/navigation` contexts, so
 *    `?tab=` and `?page=` are per frame and a `router.push` inside a frame
 *    updates that frame rather than leaving the lab.
 *
 * Dev only. Nothing here is imported outside `components/labs/surfaces`.
 */

/* ------------------------------------------------------------------------ */
/* Workspaces and the account                                               */
/* ------------------------------------------------------------------------ */

/** Six campaigns: the list as a small workspace sees it. */
export const WS_ID = 'ws_lab';
/** Twenty-eight campaigns: enough to turn the list's pager on. */
export const WS_PAGED_ID = 'ws_lab_paged';

const T0 = '2026-08-01T09:00:00.000Z';

function workspace(id: string, role: WorkspaceRole): Workspace {
  return {
    id,
    name: id === WS_PAGED_ID ? 'Bright Loans' : 'Acme Dental',
    slug: id === WS_PAGED_ID ? 'bright-loans' : 'acme-dental',
    color: id === WS_PAGED_ID ? '#f59e0b' : '#4f46e5',
    role,
    isOwner: false,
    createdAt: T0,
  };
}

export const ME: Me = {
  account: {
    id: 'acc_me',
    email: 'dev@vocobase.com',
    name: 'Dev Operator',
    imageUrl: null,
    credits: '1240',
    createdAt: T0,
  },
  workspaces: [workspace(WS_ID, 'ADMIN'), workspace(WS_PAGED_ID, 'ADMIN')],
  pendingInvites: [],
};

/* ------------------------------------------------------------------------ */
/* Campaigns                                                                */
/* ------------------------------------------------------------------------ */

export const AGENTS: Agent[] = [
  { id: 'agent_ana', name: 'Ana', agent_type: 'Outbound', status: 'ready', voice: 'aria', language: 'en', document_count: 2, last_synced_at: T0 },
  { id: 'agent_bishop', name: 'Bishop', agent_type: 'Collections', status: 'ready', voice: 'dax', language: 'en', document_count: 0, last_synced_at: T0 },
  { id: 'agent_cleo', name: 'Cleo', agent_type: 'Appointment setter', status: 'draft', voice: 'echo', language: 'hi', document_count: 1, last_synced_at: null },
];

export const AGENT_DETAIL: AgentDetail = {
  ...AGENTS[0],
  variables: ['name', 'company', 'due_amount'],
  config: null,
};

function campaign(over: Partial<Campaign> & { id: string; name: string; status: Campaign['status'] }): Campaign {
  return {
    agentId: 'agent_ana',
    agent: { id: 'agent_ana', name: 'Ana', status: 'ready' },
    phoneNumberId: 'did_1',
    phoneNumber: { id: 'did_1', did: '+14155550100' },
    phoneNumberIds: ['did_1'],
    phoneNumbers: [{ id: 'did_1', did: '+14155550100' }],
    description: null,
    fromTime: '09:00',
    toTime: '18:00',
    timezone: 'Asia/Kolkata',
    defaultCountry: 'IN',
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 3,
    retryConcurrency: 1,
    retrySharePercent: 0,
    callbackEnabled: true,
    // `goalEnabled` is an inert column the API still returns, and it answers
    // `true` on every campaign whatever the column holds.
    goalEnabled: true,
    // The follow-up lane, live since 2026-09-09: two more calls after the
    // first conversation, a day apart, and no more than two a day of any kind.
    maxGoalFollowUps: 2,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: { name: 'name', company: 'company' },
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 20,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: T0,
    updatedAt: T0,
    contactCount: 20,
    outcomes: {
      dispositions: {},
      inFlight: 0,
      undialed: 20,
      settledUnknown: 0,
      connect: { connected: 0, notConnected: 0, notDialed: 20 },
    },
    ...over,
  };
}

export const CAMPAIGN_RUNNING = campaign({
  id: 'camp_running',
  name: 'September recall',
  status: 'RUNNING',
  description: 'Hygiene recalls due this month.',
  startedAt: '2026-09-02T04:00:00.000Z',
  completedCount: 7,
  failedCount: 2,
  createdAt: '2026-08-28T10:00:00.000Z',
  updatedAt: '2026-09-02T04:00:00.000Z',
  leadBucketKey: 'interest',
  wonBuckets: ['hot'],
  outcomes: {
    dispositions: { completed: 5, voicemail: 3, failed: 1 },
    inFlight: 3,
    undialed: 8,
    settledUnknown: 0,
    connect: { connected: 7, notConnected: 5, notDialed: 8 },
  },
  leadBuckets: {
    key: 'interest',
    buckets: [
      { name: 'hot', count: 3 },
      { name: 'warm', count: 4 },
      { name: 'cold', count: 1 },
    ],
    truncated: false,
    bucketed: 8,
    won: 3,
  },
});

export const CAMPAIGN_DRAFT = campaign({
  id: 'camp_draft',
  name: 'Q4 whitening offer',
  status: 'DRAFT',
  createdAt: '2026-09-01T12:00:00.000Z',
  updatedAt: '2026-09-01T12:00:00.000Z',
  totalContacts: 120,
  contactCount: 120,
  outcomes: {
    dispositions: {},
    inFlight: 0,
    undialed: 120,
    settledUnknown: 0,
    connect: { connected: 0, notConnected: 0, notDialed: 120 },
  },
});

export const CAMPAIGNS: Campaign[] = [
  CAMPAIGN_DRAFT,
  campaign({
    id: 'camp_scheduled',
    name: 'Invisalign open evening',
    status: 'DRAFT',
    scheduledStartAt: '2026-09-05T03:30:00.000Z',
    agentId: 'agent_cleo',
    agent: { id: 'agent_cleo', name: 'Cleo', status: 'draft' },
    createdAt: '2026-08-31T08:00:00.000Z',
    totalContacts: 45,
    contactCount: 45,
    outcomes: {
      dispositions: {},
      inFlight: 0,
      undialed: 45,
      settledUnknown: 0,
      connect: { connected: 0, notConnected: 0, notDialed: 45 },
    },
  }),
  CAMPAIGN_RUNNING,
  campaign({
    id: 'camp_paused',
    name: 'Overdue balances',
    status: 'PAUSED',
    agentId: 'agent_bishop',
    agent: { id: 'agent_bishop', name: 'Bishop', status: 'ready' },
    startedAt: '2026-08-25T04:00:00.000Z',
    pausedAt: '2026-08-27T11:00:00.000Z',
    createdAt: '2026-08-24T10:00:00.000Z',
    totalContacts: 60,
    contactCount: 60,
    completedCount: 22,
    failedCount: 6,
    outcomes: {
      dispositions: { completed: 14, voicemail: 8, no_answer: 4, failed: 2 },
      inFlight: 0,
      undialed: 32,
      settledUnknown: 0,
      connect: { connected: 14, notConnected: 14, notDialed: 32 },
    },
  }),
  campaign({
    id: 'camp_completed',
    name: 'August recall',
    status: 'COMPLETED',
    startedAt: '2026-08-01T04:00:00.000Z',
    completedAt: '2026-08-09T15:00:00.000Z',
    createdAt: '2026-07-30T10:00:00.000Z',
    totalContacts: 80,
    contactCount: 80,
    completedCount: 71,
    failedCount: 9,
    outcomes: {
      dispositions: { completed: 48, voicemail: 17, no_answer: 6, failed: 9 },
      inFlight: 0,
      undialed: 0,
      settledUnknown: 0,
      connect: { connected: 48, notConnected: 32, notDialed: 0 },
    },
  }),
  campaign({
    id: 'camp_credit',
    name: 'Implant consult follow-up',
    status: 'CREDIT_EXHAUSTED',
    startedAt: '2026-08-20T04:00:00.000Z',
    pausedAt: '2026-08-21T09:12:00.000Z',
    createdAt: '2026-08-19T10:00:00.000Z',
    totalContacts: 30,
    contactCount: 30,
    completedCount: 4,
    outcomes: {
      dispositions: { completed: 3, voicemail: 1 },
      inFlight: 0,
      undialed: 26,
      settledUnknown: 0,
      connect: { connected: 3, notConnected: 1, notDialed: 26 },
    },
  }),
];

/** The six above plus 22 completed fillers: 28 rows, two pages of 25. */
export const CAMPAIGNS_PAGED: Campaign[] = [
  ...CAMPAIGNS,
  ...Array.from({ length: 22 }, (_, i) =>
    campaign({
      id: `camp_fill_${i + 1}`,
      name: `Weekly recall ${22 - i}`,
      status: 'COMPLETED',
      startedAt: '2026-06-01T04:00:00.000Z',
      completedAt: '2026-06-02T15:00:00.000Z',
      createdAt: `2026-0${i < 9 ? '6' : '5'}-${String(28 - i).padStart(2, '0')}T10:00:00.000Z`,
      totalContacts: 15,
      contactCount: 15,
      completedCount: 15,
      outcomes: {
        dispositions: { completed: 11, voicemail: 4 },
        inFlight: 0,
        undialed: 0,
        settledUnknown: 0,
        connect: { connected: 11, notConnected: 4, notDialed: 0 },
      },
    }),
  ),
];

export const STATS_RUNNING: CampaignStats = {
  total: 20,
  byStatus: { PENDING: 8, QUEUED: 2, CALLING: 1, COMPLETED: 7, FAILED: 2, SKIPPED: 0, EXCLUDED: 0 },
  dispositions: { completed: 5, voicemail: 3, failed: 1 },
  settledUnknown: 0,
  callbacksPending: 1,
  avgDuration: 74,
  totalCredits: '18.25',
  leadBuckets: CAMPAIGN_RUNNING.leadBuckets,
  goal: {
    achieved: { achieved: 4, notAchieved: 2, pending: 1 },
  },
  dialer: {
    enabled: true,
    inFlight: 3,
    campaignConcurrency: 3,
    accountInFlight: 3,
    accountConcurrency: 10,
    spendCredits: '18.25',
    window: { state: 'open' },
  },
};

export const STATS_DRAFT: CampaignStats = {
  total: 120,
  byStatus: { PENDING: 120, QUEUED: 0, CALLING: 0, COMPLETED: 0, FAILED: 0, SKIPPED: 0, EXCLUDED: 0 },
  dispositions: {},
  settledUnknown: 0,
  callbacksPending: 0,
  avgDuration: null,
  totalCredits: '0',
  goal: null,
  dialer: {
    enabled: true,
    inFlight: 0,
    campaignConcurrency: 3,
    accountInFlight: 0,
    accountConcurrency: 10,
    spendCredits: '0',
    window: { state: 'open' },
  },
};

function contact(over: Partial<CampaignContact> & { id: string; phone: string; name: string }): CampaignContact {
  return {
    status: 'PENDING',
    attempts: 0,
    lastAttemptAt: null,
    nextEligibleAt: null,
    callbackAt: null,
    callbackCount: 0,
    callbackPending: false,
    disposition: null,
    answeredBy: null,
    lastSessionId: null,
    createdAt: T0,
    contactId: `ct_${over.id}`,
    email: null,
    tags: ['recall'],
    metadata: { company: 'Acme Dental' },
    ...over,
  };
}

const IN_1H = new Date(Date.now() + 3_600_000).toISOString();
const IN_4M = new Date(Date.now() + 240_000).toISOString();
const AGO_2H = new Date(Date.now() - 7_200_000).toISOString();
const AGO_1D = new Date(Date.now() - 86_400_000).toISOString();

export const CONTACTS: CampaignContact[] = [
  contact({ id: 'c1', phone: '+919876543210', name: 'Asha Rao', status: 'COMPLETED', attempts: 1, lastAttemptAt: AGO_2H, disposition: 'completed', answeredBy: 'human', goalAchieved: true, lastSessionId: 'sess_1' }),
  contact({ id: 'c2', phone: '+919876543211', name: 'Ben Iyer', status: 'COMPLETED', attempts: 2, lastAttemptAt: AGO_2H, disposition: 'completed', answeredBy: 'human', goalAchieved: false, followUpCount: 1, goal: { memory: 'Prefers mornings.', lastCallNote: 'Asked to be called back next week.', goalMissing: 'A slot was not booked.' } }),
  contact({ id: 'c3', phone: '+919876543212', name: 'Chitra Nair', status: 'CALLING', attempts: 1, lastAttemptAt: new Date().toISOString() }),
  contact({ id: 'c4', phone: '+919876543213', name: 'Dev Kapoor', status: 'QUEUED', attempts: 0 }),
  contact({ id: 'c5', phone: '+919876543214', name: 'Esha Menon', status: 'PENDING', attempts: 1, lastAttemptAt: AGO_2H, nextEligibleAt: IN_1H, disposition: 'no_answer' }),
  contact({ id: 'c6', phone: '+919876543215', name: 'Farhan Ali', status: 'PENDING', attempts: 1, lastAttemptAt: AGO_1D, callbackAt: IN_1H, callbackPending: true, callbackCount: 1, armKind: 'CALLBACK', disposition: 'callback' }),
  /* A resume, carrying the stale `callbackAt` of a promise it was already
     given. It is the row every queue and journey surface has to get right:
     `armKind` says the campaign chose this moment, and the timestamps alone
     would announce it as an hour the lead named. */
  contact({ id: 'c11', phone: '+919876543220', name: 'Kavya Shetty', status: 'PENDING', attempts: 1, lastAttemptAt: AGO_2H, nextEligibleAt: IN_4M, callbackAt: AGO_1D, callbackCount: 1, followUpCount: 1, armKind: 'RESUME', disposition: 'completed' }),
  contact({ id: 'c7', phone: '+919876543216', name: 'Gita Pillai', status: 'FAILED', attempts: 3, lastAttemptAt: AGO_1D, disposition: 'failed' }),
  contact({ id: 'c8', phone: '+919876543217', name: 'Hari Bose', status: 'COMPLETED', attempts: 1, lastAttemptAt: AGO_1D, disposition: 'voicemail', answeredBy: 'machine' }),
  contact({ id: 'c9', phone: '+919876543218', name: 'Ira Das', status: 'SKIPPED', attempts: 0 }),
  contact({ id: 'c10', phone: '+919876543219', name: 'Jai Verma', status: 'EXCLUDED', attempts: 0 }),
];

function contactsPage(url: URL): CampaignContactPage {
  const queue = url.searchParams.get('queue');
  const status = url.searchParams.get('status');
  let rows = CONTACTS;
  // Keyed on `armKind`, the way the server's views are. Read off the
  // timestamps, the resume row lands in the callback group and the lab draws
  // the exact sentence this release exists to stop.
  if (queue === 'retry') rows = CONTACTS.filter((c) => c.nextEligibleAt && c.armKind !== 'CALLBACK' && c.armKind !== 'RESUME');
  else if (queue === 'callback') rows = CONTACTS.filter((c) => c.armKind === 'CALLBACK' && c.callbackAt! > new Date().toISOString());
  else if (queue === 'callback_overdue') rows = [];
  else if (queue === 'resume') rows = CONTACTS.filter((c) => c.armKind === 'RESUME');
  else if (status) rows = CONTACTS.filter((c) => c.status === status);
  return { contacts: rows, total: rows.length };
}

const attempt = (over: Partial<CallAttempt> & { id: string; attempt_no: number; started_at: string }): CallAttempt => ({
  status: 'COMPLETED',
  disposition: 'completed',
  upstream_status: 'completed',
  answered_by: 'human',
  hangup_cause: 'NORMAL_CLEARING',
  answered_at: over.started_at,
  ended_at: over.started_at,
  duration_secs: 74,
  cost_credits: '1.85',
  shortfall: false,
  launch_error: null,
  contact: { phone: '+919876543210', name: 'Asha Rao' },
  ...over,
});

export const ATTEMPTS: CallAttemptPage = {
  items: [
    attempt({ id: 'att_1', attempt_no: 1, started_at: new Date().toISOString(), status: 'IN_PROGRESS', disposition: null, ended_at: null, duration_secs: null, cost_credits: null, contact: { phone: '+919876543212', name: 'Chitra Nair' } }),
    attempt({ id: 'att_2', attempt_no: 1, started_at: AGO_2H }),
    attempt({ id: 'att_3', attempt_no: 2, started_at: AGO_2H, disposition: 'voicemail', answered_by: 'machine', duration_secs: 22, cost_credits: '0.55', contact: { phone: '+919876543217', name: 'Hari Bose' } }),
    attempt({ id: 'att_4', attempt_no: 1, started_at: AGO_1D, status: 'FAILED', disposition: 'failed', answered_by: null, answered_at: null, duration_secs: 0, cost_credits: '0', hangup_cause: 'USER_BUSY', contact: { phone: '+919876543216', name: 'Gita Pillai' } }),
  ],
  page: 1,
  limit: 20,
  total: 4,
};

export const ANALYTICS: CampaignAnalytics = {
  range: { from: '2026-08-28T00:00:00.000Z', to: '2026-09-02T23:59:59.999Z' },
  bucket: 'day',
  timezone: 'Asia/Kolkata',
  metered: true,
  campaign: { id: CAMPAIGN_RUNNING.id, name: CAMPAIGN_RUNNING.name },
  totals: {
    calls: 14,
    connected: 9,
    answerRate: 0.64,
    unresolved: 1,
    totalDurationSecs: 1036,
    avgDurationSecs: 74,
    creditsSpent: '18.25',
  },
  funnel: { contacts: 20, attempted: 12, connected: 9, completed: 7 },
  attemptOutcomes: [
    { attemptNo: 1, connected: 5, notConnected: 15 },
    { attemptNo: 2, connected: 3, notConnected: 9 },
    { attemptNo: 3, connected: 1, notConnected: 2 },
    { attemptNo: 4, connected: 0, notConnected: 1 },
  ],
  series: [
    { date: '2026-08-28', calls: 0, connected: 0 },
    { date: '2026-08-29', calls: 0, connected: 0 },
    { date: '2026-08-30', calls: 0, connected: 0 },
    { date: '2026-08-31', calls: 0, connected: 0 },
    { date: '2026-09-01', calls: 0, connected: 0 },
    { date: '2026-09-02', calls: 14, connected: 9 },
  ],
  outcomes: [
    { outcome: 'answered', count: 6 },
    { outcome: 'voicemail', count: 3 },
    { outcome: 'no_answer', count: 2 },
    { outcome: 'busy', count: 1 },
    { outcome: 'failed', count: 1 },
    { outcome: 'abandoned', count: 0 },
    { outcome: 'other', count: 1 },
  ],
  dispositions: [
    { disposition: 'completed', count: 5 },
    { disposition: 'voicemail', count: 3 },
    { disposition: 'failed', count: 1 },
  ],
  coverage: { from: '2026-08-28T00:00:00.000Z', lastRunAt: '2026-09-02T04:00:00.000Z', truncated: false },
} as CampaignAnalytics;

export const BUCKETS: CampaignBuckets = {
  campaign: { id: CAMPAIGN_RUNNING.id, name: CAMPAIGN_RUNNING.name },
  configured: true,
  key: 'interest',
  wonBuckets: ['hot'],
  buckets: [
    { name: 'hot', count: 3, won: true },
    { name: 'warm', count: 4, won: false },
    { name: 'cold', count: 1, won: false },
  ],
  truncated: false,
  bucketed: 8,
  won: 3,
  unreached: 12,
  contacts: 20,
};

/* ------------------------------------------------------------------------ */
/* Numbers, billing, members                                                */
/* ------------------------------------------------------------------------ */

export const NUMBERS: PhoneNumber[] = [
  { id: 'did_1', did: '+14155550100', country_code: 'US', number_type: 'Local', status: 'ASSIGNED', monthly_price_credits: '500', rented_at: '2026-07-01T00:00:00.000Z', next_renewal_at: '2026-10-01T00:00:00.000Z', past_due_since: null },
  { id: 'did_2', did: '+918035550123', country_code: 'IN', number_type: 'Mobile', status: 'ASSIGNED', monthly_price_credits: '350', rented_at: '2026-08-15T00:00:00.000Z', next_renewal_at: '2026-09-15T00:00:00.000Z', past_due_since: null },
  { id: 'did_3', did: '+442035550199', country_code: 'GB', number_type: 'Local', status: 'PAST_DUE', monthly_price_credits: '420', rented_at: '2026-06-01T00:00:00.000Z', next_renewal_at: '2026-09-01T00:00:00.000Z', past_due_since: '2026-09-01T00:00:00.000Z' },
];

export const AVAILABLE: AvailablePhoneNumber[] = [
  { id: 'pool_1', did: '+14155550177', country_code: 'US', number_type: 'Local', monthly_price_credits: '500', released_for_nonpayment: false },
  { id: 'pool_2', did: '+14155550188', country_code: 'US', number_type: 'Toll-free', monthly_price_credits: '900', released_for_nonpayment: false },
  { id: 'pool_3', did: '+918035550456', country_code: 'IN', number_type: 'Mobile', monthly_price_credits: '350', released_for_nonpayment: true },
  { id: 'pool_4', did: '+61280355501', country_code: 'AU', number_type: null, monthly_price_credits: '2200', released_for_nonpayment: false },
];

export const BILLING: WorkspaceBilling = {
  balance: '1240',
  owner_account_id: 'acc_owner',
  upcoming: {
    window_days: 30,
    renewal_count: 3,
    unscheduled_count: 0,
    total_credits: '1270',
    account_total_credits: '1270',
    covers: false,
    shortfall_credits: '30',
  },
  ledger: [],
  nextCursor: null,
};

export const PLAN: WorkspacePlan = {
  tiers: [
    { slug: 'va-1', name: 'VA 1', status: 'active', rate_credits_per_min: '1.5', billing_increment_secs: 1 },
    { slug: 'va-2', name: 'VA 2', status: 'active', rate_credits_per_min: '2.25', billing_increment_secs: 6 },
  ],
  metered: true,
};

function ledgerRow(i: number): LedgerRow {
  const day = new Date(Date.UTC(2026, 8, 2) - i * 2 * 86_400_000).toISOString();
  const kind = i % 5;
  if (kind === 0) {
    return { id: `tx_${i}`, amount: '2000', type: 'ADJUSTMENT', created_at: day, note: 'Monthly top-up', reference: `INV-2026-${100 + i}`, phone_number: null, call: null };
  }
  if (kind === 1) {
    return { id: `tx_${i}`, amount: '-500', type: 'DID_PURCHASE', created_at: day, note: null, reference: null, phone_number: { id: 'did_1', did: '+14155550100' }, call: null };
  }
  if (kind === 2) {
    return { id: `tx_${i}`, amount: '-350', type: 'DID_RENEWAL', created_at: day, note: null, reference: null, phone_number: { id: 'did_2', did: '+918035550123' }, call: null };
  }
  if (kind === 3) {
    return { id: `tx_${i}`, amount: '-1.85', type: 'ADJUSTMENT', created_at: day, note: 'Call charge', reference: null, phone_number: null, call: { duration_secs: 74, billed_secs: 78, billing_increment_secs: 6 } };
  }
  return { id: `tx_${i}`, amount: '0', type: 'DID_RELEASE', created_at: day, note: null, reference: null, phone_number: { id: 'did_9', did: '+14155550111' }, call: null };
}

/** Thirty rows, so the 25-a-page history has a second page. */
export const LEDGER: LedgerRow[] = Array.from({ length: 30 }, (_, i) => ledgerRow(i));

export function transactionsPage(url: URL): TransactionPage {
  const type = url.searchParams.get('type');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
  const limit = 25;
  const rows = LEDGER.filter(
    (row) =>
      (!type || row.type === type) &&
      (!from || row.created_at.slice(0, 10) >= from) &&
      (!to || row.created_at.slice(0, 10) <= to),
  );
  return { items: rows.slice((page - 1) * limit, page * limit), page, limit, total: rows.length };
}

export const MEMBERS: MemberList = {
  members: [
    { id: 'mem_owner', role: 'ADMIN', isOwner: true, createdAt: T0, account: { id: 'acc_owner', email: 'priya@acmedental.example', name: 'Priya Shah', imageUrl: null } },
    { id: 'mem_me', role: 'ADMIN', isOwner: false, createdAt: T0, account: { id: 'acc_me', email: 'dev@vocobase.com', name: 'Dev Operator', imageUrl: null } },
    { id: 'mem_3', role: 'MEMBER', isOwner: false, createdAt: T0, account: { id: 'acc_3', email: 'rohan@acmedental.example', name: 'Rohan Mehta', imageUrl: null } },
    { id: 'mem_4', role: 'MEMBER', isOwner: false, createdAt: T0, account: { id: 'acc_4', email: 'front-desk@acmedental.example', name: null, imageUrl: null } },
  ],
  pendingInvites: [
    { id: 'inv_1', email: 'hygienist@acmedental.example', role: 'MEMBER', status: 'PENDING', createdAt: T0 },
  ],
};

export const NOTIFICATIONS: NotificationPage = {
  notifications: [
    { id: 'n_1', type: 'CAMPAIGN_COMPLETED', title: 'August recall finished', body: '71 of 80 contacts reached.', href: '/campaigns/camp_completed', createdAt: AGO_1D, read: false, readAt: null },
    { id: 'n_2', type: 'CREDIT_EXHAUSTED', title: 'Implant consult follow-up stopped', body: 'The owner’s balance ran out.', href: '/settings/billing', createdAt: AGO_1D, read: false, readAt: null },
  ],
  nextCursor: null,
};

/* ------------------------------------------------------------------------ */
/* The fetch router                                                         */
/* ------------------------------------------------------------------------ */

export interface LabRequest {
  method: string;
  path: string;
}

/** Every request the lab intercepted, oldest first. Tests read it to prove a
 *  button sent nothing; the page never clears it. */
export const labRequests: LabRequest[] = [];

type Handler = (url: URL, params: Record<string, string>) => unknown;

/** `:name` segments bind; `*` matches the rest of the path. */
function route(pattern: string, handler: Handler): [RegExp, string[], Handler] {
  const names: string[] = [];
  const source = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        names.push(segment.slice(1));
        return '([^/]+)';
      }
      if (segment === '*') return '.*';
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return [new RegExp(`^${source}$`), names, handler];
}

function campaignsFor(ws: string): Campaign[] {
  return ws === WS_PAGED_ID ? CAMPAIGNS_PAGED : CAMPAIGNS;
}

const ROUTES = [
  route('/api/me', () => ME),
  route('/api/workspaces/:ws/notifications/unread-count', () => ({ count: 2 })),
  route('/api/workspaces/:ws/notifications', () => NOTIFICATIONS),
  route('/api/workspaces/:ws/campaigns', (url, { ws }) => {
    const status = url.searchParams.get('status');
    const all = campaignsFor(ws);
    return { campaigns: status ? all.filter((c) => c.status === status) : all };
  }),
  route('/api/workspaces/:ws/campaigns/:id', (_url, { ws, id }) => campaignsFor(ws).find((c) => c.id === id) ?? null),
  route('/api/workspaces/:ws/campaigns/:id/stats', (_url, { id }) => (id === CAMPAIGN_DRAFT.id ? STATS_DRAFT : STATS_RUNNING)),
  route('/api/workspaces/:ws/campaigns/:id/attempts', (_url, { id }) =>
    id === CAMPAIGN_DRAFT.id ? { items: [], page: 1, limit: 20, total: 0 } : ATTEMPTS,
  ),
  route('/api/workspaces/:ws/campaigns/:id/contacts', (url) => contactsPage(url)),
  route('/api/workspaces/:ws/campaigns/:id/analytics', () => ANALYTICS),
  route('/api/workspaces/:ws/campaigns/:id/buckets', () => BUCKETS),
  route('/api/workspaces/:ws/agents', () => AGENTS),
  route('/api/workspaces/:ws/agents/:id', (_url, { id }) => ({ ...AGENT_DETAIL, ...AGENTS.find((a) => a.id === id) })),
  route('/api/workspaces/:ws/phone-numbers', () => NUMBERS),
  route('/api/workspaces/:ws/phone-numbers/available', () => AVAILABLE),
  route('/api/workspaces/:ws/billing', () => BILLING),
  route('/api/workspaces/:ws/billing/plan', () => PLAN),
  route('/api/workspaces/:ws/billing/transactions', (url) => transactionsPage(url)),
  route('/api/workspaces/:ws/members', () => MEMBERS),
  route('/api/workspaces/:ws/contacts', () => ({ contacts: [], total: 0 })),
  route('/api/workspaces/:ws/contacts/tags', () => ({ tags: ['recall', 'vip'] })),
];

function envelope(status: number, body: unknown) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function resolve(method: string, url: URL): Response {
  const path = url.pathname;
  if (method !== 'GET') {
    // Mutations answer an empty success so a page's "reload after the write"
    // path still runs; the buttons that would spend or start anything are
    // swallowed by the frame before they get here (see `LabFrame`).
    return envelope(200, { success: true, data: {} });
  }
  for (const [pattern, names, handler] of ROUTES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    names.forEach((name, i) => {
      params[name] = decodeURIComponent(match[i + 1]);
    });
    const data = handler(url, params);
    if (data === null) {
      return envelope(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not in the lab fixtures.' } });
    }
    return envelope(200, { success: true, data });
  }
  return envelope(404, {
    success: false,
    error: { code: 'NOT_FOUND', message: `No lab fixture for ${path}.` },
  });
}

let installed = 0;
let original: typeof fetch | null = null;

/**
 * Swap `fetch` for the fixture router. Ref-counted, so several lab pages on
 * one route (or React strict mode's double mount) share one install and the
 * real `fetch` comes back only when the last one unmounts.
 */
export function installLabFetch(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (installed === 0) {
    original = window.fetch;
    const real = original;
    window.fetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (raw.startsWith(API_BASE)) {
        const url = new URL(raw);
        labRequests.push({ method, path: `${url.pathname}${url.search}` });
        // A beat of latency, so the pages' loading states are visible and
        // effects that read "current" after an await behave as in production.
        await new Promise((r) => setTimeout(r, 40));
        return resolve(method, url);
      }
      return real(input, init);
    };
  }
  installed += 1;
  return () => {
    installed -= 1;
    if (installed === 0 && original) {
      window.fetch = original;
      original = null;
    }
  };
}

/** Mount-scoped `installLabFetch`. Call it once at the top of a lab page. */
export function useLabFetch(): void {
  useEffect(() => installLabFetch(), []);
}

/* ------------------------------------------------------------------------ */
/* The workspace context                                                    */
/* ------------------------------------------------------------------------ */

type WorkspaceValue = ReturnType<typeof useWorkspace>;

/**
 * Provide `useWorkspace()` with a fixture, without editing the provider.
 *
 * `WorkspaceProvider` keeps its context private, and a lab page must not
 * change a file the dashboard ships. So the real provider is *called* as a
 * hook — its hooks run as ours, unconditionally and in the same order every
 * render — and the element it returns is a `<Context.Provider>` whose `type`
 * is the context. That context is then re-rendered with the lab's value. The
 * real provider's own effects still run (and read `/api/me` from the fixture
 * router when signed in); nothing they do reaches the tree, because the value
 * rendered is ours.
 *
 * React 19 makes a context its own provider (`Context.Provider === Context`);
 * the `_context` fallback covers a Provider object should that change back.
 */
export function LabWorkspaceProvider({
  role,
  workspaceId = WS_ID,
  children,
}: {
  role: WorkspaceRole;
  workspaceId?: string;
  children?: ReactNode;
}) {
  const element = WorkspaceProvider({ children: null }) as ReactElement<{ value: unknown }>;
  const type = element.type as unknown as Context<WorkspaceValue> & { _context?: Context<WorkspaceValue> };
  const Ctx = type._context ?? type;

  const value = useMemo<WorkspaceValue>(() => {
    const workspaces = ME.workspaces.map((w) => (w.id === workspaceId ? { ...w, role } : w));
    return {
      loading: false,
      error: null,
      me: { ...ME, workspaces },
      workspaces,
      activeWorkspace: workspaces.find((w) => w.id === workspaceId) ?? null,
      isVisiting: false,
      switching: null,
      switchWorkspace: () => {},
      refresh: async () => {},
    };
  }, [role, workspaceId]);

  return createElement(Ctx.Provider, { value }, children);
}

/* ------------------------------------------------------------------------ */
/* Frames                                                                   */
/* ------------------------------------------------------------------------ */

/** Buttons the lab swallows before React sees the click. Labels, trimmed. */
export const INERT_LABELS = new Set([
  // Campaign lifecycle.
  'Start',
  'Start now',
  'Pause',
  'Resume',
  'Stop campaign',
  'Schedule start',
  'Mark complete',
  'Delete draft',
  'Delete campaign',
  'Stop and delete',
  'Create the copy',
  'Cancel schedule',
  // Phone numbers.
  'Rent number',
  'Release number',
  // Members.
  'Send invite',
  'Revoke',
  'Remove',
]);

const FRAME_LABEL = 'text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]';
const FRAME_BOX = 'rounded-[var(--radius-lg)] border border-[var(--border)] overflow-hidden';

export interface LabFrameProps {
  label: string;
  role?: WorkspaceRole;
  workspaceId?: string;
  /** The pathname the framed page believes it is on; the sidebar highlights it. */
  pathname: string;
  /** Initial query string, without the `?`. Per frame, so tabs and pages differ. */
  search?: string;
  /** `useParams()` inside the frame. */
  params?: Record<string, string>;
  /** Called with the label of a swallowed button, e.g. to raise a toast. */
  onInert?: (label: string, button: HTMLButtonElement) => void;
  /** Lab chrome under the frame, e.g. a "preview the refusal toast" button. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * One framed composition: the sidebar shell plus a page, under a label.
 *
 * Owns the `next/navigation` contexts for everything inside it, so the real
 * page's `?tab=`, `?page=` and `router.replace` work per frame. A navigation
 * to another pathname is held and reported under the frame rather than
 * followed — the lab is a wall of frames, not an app.
 */
export function LabFrame({
  label,
  role = 'ADMIN',
  workspaceId = WS_ID,
  pathname,
  search = '',
  params = {},
  onInert,
  footer,
  children,
}: LabFrameProps) {
  const [query, setQuery] = useState(search);
  const [held, setHeld] = useState<string | null>(null);
  const [swallowed, setSwallowed] = useState<string | null>(null);

  /**
   * Client only. During SSR the app-page runtime reads `usePathname` and
   * `useSearchParams` from its *vendored* context instances, not from the
   * `shared-runtime` modules provided here, so the server would paint every
   * frame with the lab's own URL and hydration would fail on `aria-current`
   * and on locale-formatted dates. Nothing in a lab needs to be server-rendered.
   */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const navigate = useCallback(
    (href: string) => {
      const url = new URL(href, 'http://lab.invalid');
      if (url.pathname === pathname) {
        setQuery(url.search.replace(/^\?/, ''));
        setHeld(null);
      } else {
        setHeld(`${url.pathname}${url.search}`);
      }
    },
    [pathname],
  );

  const router = useMemo(
    () => ({
      push: navigate,
      replace: navigate,
      back: () => {},
      forward: () => {},
      refresh: () => {},
      prefetch: () => {},
      hmrRefresh: () => {},
    }),
    [navigate],
  );

  const searchParams = useMemo(() => new URLSearchParams(query), [query]);

  const onClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const button = target.closest('button');
      if (!button) return;
      const text = (button.textContent ?? '').trim();
      if (!INERT_LABELS.has(text)) return;
      event.preventDefault();
      event.stopPropagation();
      setSwallowed(text);
      onInert?.(text, button);
    },
    [onInert],
  );

  const shell = createElement(
    'div',
    { className: 'flex min-h-[420px] bg-[var(--bg)]' },
    createElement(Sidebar),
    createElement(
      'div',
      { className: 'flex min-w-0 flex-1 flex-col' },
      createElement(
        'div',
        {
          className:
            'flex h-11 shrink-0 items-center justify-end border-b border-[var(--border)] px-8',
        },
        createElement(NotificationBell),
      ),
      createElement('main', { className: 'min-w-0 flex-1' }, children),
    ),
  );

  const provided = createElement(
    AppRouterContext.Provider,
    { value: router },
    createElement(
      PathnameContext.Provider,
      { value: pathname },
      createElement(
        SearchParamsContext.Provider,
        { value: searchParams },
        createElement(
          PathParamsContext.Provider,
          { value: params },
          createElement(LabWorkspaceProvider, { role, workspaceId }, shell),
        ),
      ),
    ),
  );

  return createElement(
    'section',
    { className: 'mb-10', 'data-lab-frame': label },
    createElement('p', { className: `${FRAME_LABEL} mb-2` }, label),
    createElement(
      'div',
      { className: `${FRAME_BOX} max-w-[1100px]`, onClickCapture },
      mounted
        ? provided
        : createElement(
            'div',
            { className: 'min-h-[420px] bg-[var(--bg)] px-8 py-7 text-[13px] text-[var(--text-faint)]' },
            'Mounting…',
          ),
    ),
    swallowed || held || footer
      ? createElement(
          'div',
          { className: 'mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-faint)]' },
          swallowed
            ? createElement(
                'span',
                { 'data-testid': 'lab-swallowed' },
                `Inert in the lab: “${swallowed}” — the click was swallowed and no request was sent.`,
              )
            : null,
          held
            ? createElement('span', { 'data-testid': 'lab-held' }, `Navigation held: ${held}`)
            : null,
          footer,
        )
      : null,
  );
}

/**
 * The decision list under a Proposed composition.
 * `<dl>` with three terms: what is used, what changes, what stays.
 */
export function DecisionList({
  used,
  changes,
  stays,
}: {
  used: ReactNode[];
  changes: ReactNode[];
  stays: ReactNode[];
}) {
  const group = (term: string, items: ReactNode[]) =>
    createElement(
      'div',
      { key: term },
      createElement('dt', { className: 'mb-1 font-medium text-[var(--text)]' }, term),
      ...items.map((item, i) =>
        createElement(
          'dd',
          { key: i, className: 'mb-1 pl-3 text-[var(--text-muted)] before:mr-1.5 before:content-["–"]' },
          item,
        ),
      ),
    );

  return createElement(
    'dl',
    {
      className:
        'mb-12 grid max-w-[1100px] gap-5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4 text-[13px] md:grid-cols-3',
      'data-lab-decisions': true,
    },
    group('Components used', used),
    group('What changes', changes),
    group('What stays', stays),
  );
}

/** Page header shared by the five labs. */
export function LabHeader({ title, note }: { title: string; note: string }) {
  return createElement(
    'header',
    { className: 'mb-8 max-w-[1100px]' },
    createElement('h1', { className: 'text-[16px] font-semibold' }, title),
    createElement('p', { className: 'text-[13px] text-[var(--text-muted)]' }, note),
  );
}

/** A group heading between the Current and Proposed halves. */
export function LabGroup({ title, note }: { title: string; note?: string }) {
  return createElement(
    'div',
    { className: 'mb-4 mt-2 max-w-[1100px] border-t border-[var(--border)] pt-6' },
    createElement('h2', { className: 'text-[13.5px] font-semibold' }, title),
    note ? createElement('p', { className: 'text-[13px] text-[var(--text-muted)]' }, note) : null,
  );
}
