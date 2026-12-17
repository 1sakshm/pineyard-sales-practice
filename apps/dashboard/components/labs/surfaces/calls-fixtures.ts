import type {
  Agent,
  CallDetail,
  CallSummary,
  CallsPage,
  Campaign,
  WorkspaceAnalytics,
} from '@/lib/types';
import { SAMPLE_DURATION, syntheticAlignment } from '@/components/labs/voice-fixtures';

/**
 * Fixtures for the calls, call-detail and analytics surface labs. Static and
 * backend-free: every composition under components/labs/surfaces/{calls,call,
 * analytics}.tsx renders from these. Dates sit in late August 2026 so the
 * relative "when" column reads as days, not minutes.
 */

// ---- pickers -----------------------------------------------------------------

/** Five agents: under the ~8-option line, so the agent filter stays a native select. */
export const LAB_AGENTS: Agent[] = [
  { id: 'agt_priya', name: 'Priya — Renewals', agent_type: 'outbound', status: 'active', voice: 'Priya', language: 'hi-IN', document_count: 3, last_synced_at: '2026-08-30T08:00:00.000Z' },
  { id: 'agt_arjun', name: 'Arjun — Collections', agent_type: 'outbound', status: 'active', voice: 'Arjun', language: 'hi-IN', document_count: 1, last_synced_at: '2026-08-30T08:00:00.000Z' },
  { id: 'agt_meera', name: 'Meera — Support', agent_type: 'inbound', status: 'active', voice: 'Meera', language: 'en-IN', document_count: 6, last_synced_at: '2026-08-29T08:00:00.000Z' },
  { id: 'agt_kabir', name: 'Kabir — Appointments', agent_type: 'outbound', status: 'inactive', voice: 'Kabir', language: 'en-IN', document_count: 0, last_synced_at: null },
  { id: 'agt_anaya', name: 'Anaya — Survey', agent_type: 'outbound', status: 'draft', voice: 'Anaya', language: 'mr-IN', document_count: 0, last_synced_at: null },
];

const CAMPAIGN_NAMES = [
  'August renewals',
  'September renewals',
  'Overdue invoices — Q3',
  'Dental recall — Andheri',
  'Dental recall — Bandra',
  'Loan pre-approval wave 1',
  'Loan pre-approval wave 2',
  'NPS survey — August',
  'Policy lapse reminders',
  'Warranty upsell',
  'Webinar follow-up',
  'Winback — churned 2025',
];

/**
 * Twelve campaigns: over the ~8-option line, so the campaign filter becomes a
 * ComboBox in the proposal. The filter bar reads only `id` and `name`; the
 * rest of `Campaign` is a dial configuration the lab has no use for.
 */
export const LAB_CAMPAIGNS: Campaign[] = CAMPAIGN_NAMES.map(
  (name, i) => ({ id: `cmp_${i + 1}`, name }) as unknown as Campaign,
);

// ---- calls list --------------------------------------------------------------

const agent = (id: string) => {
  const found = LAB_AGENTS.find((a) => a.id === id)!;
  return { id: found.id, name: found.name };
};
const campaign = (i: number) => ({ id: LAB_CAMPAIGNS[i]!.id, name: LAB_CAMPAIGNS[i]!.name });

/** Eight calls: mixed outcomes and lengths, one still in progress (row 1). */
export const LAB_CALLS: CallSummary[] = [
  {
    id: 'call_live',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919876501234',
    status: 'in_progress',
    disposition: null,
    answeredBy: 'human',
    durationSeconds: null,
    startedAt: '2026-09-02T09:58:10.000Z',
    endedAt: null,
    agent: agent('agt_priya'),
    campaign: campaign(1),
  },
  {
    id: 'call_01',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919876543210',
    status: 'completed',
    disposition: 'interested',
    answeredBy: 'human',
    durationSeconds: 254,
    startedAt: '2026-09-01T11:20:00.000Z',
    endedAt: '2026-09-01T11:24:14.000Z',
    agent: agent('agt_priya'),
    campaign: campaign(0),
  },
  {
    id: 'call_02',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919812345678',
    status: 'completed',
    disposition: 'voicemail',
    answeredBy: 'machine',
    durationSeconds: 31,
    startedAt: '2026-09-01T10:05:00.000Z',
    endedAt: '2026-09-01T10:05:31.000Z',
    agent: agent('agt_arjun'),
    campaign: campaign(2),
  },
  {
    id: 'call_03',
    direction: 'inbound',
    fromNumber: '+919700011122',
    toNumber: '+912261234500',
    status: 'completed',
    disposition: 'callback',
    answeredBy: 'human',
    durationSeconds: 612,
    startedAt: '2026-08-31T15:42:00.000Z',
    endedAt: '2026-08-31T15:52:12.000Z',
    agent: agent('agt_meera'),
    campaign: null,
  },
  {
    id: 'call_04',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919833344455',
    status: 'no_answer',
    disposition: 'no_answer',
    answeredBy: null,
    durationSeconds: null,
    startedAt: '2026-08-31T09:15:00.000Z',
    endedAt: '2026-08-31T09:15:40.000Z',
    agent: agent('agt_kabir'),
    campaign: campaign(3),
  },
  {
    id: 'call_05',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919855566677',
    status: 'failed',
    disposition: 'failed',
    answeredBy: null,
    durationSeconds: null,
    startedAt: '2026-08-30T13:00:00.000Z',
    endedAt: '2026-08-30T13:00:02.000Z',
    agent: agent('agt_arjun'),
    campaign: campaign(2),
  },
  {
    id: 'call_06',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919866677788',
    status: 'completed',
    disposition: 'not_interested',
    answeredBy: 'human',
    durationSeconds: 88,
    startedAt: '2026-08-29T16:30:00.000Z',
    endedAt: '2026-08-29T16:31:28.000Z',
    agent: agent('agt_priya'),
    campaign: campaign(0),
  },
  {
    id: 'call_07',
    direction: 'outbound',
    fromNumber: '+912261234500',
    toNumber: '+919877788899',
    status: 'busy',
    disposition: 'busy',
    answeredBy: null,
    durationSeconds: null,
    startedAt: '2026-08-28T08:45:00.000Z',
    endedAt: '2026-08-28T08:45:12.000Z',
    agent: agent('agt_anaya'),
    campaign: campaign(7),
  },
];

/** Page one of more. No total: the backend deliberately does not measure the set. */
export const LAB_CALLS_PAGE: CallsPage = {
  items: LAB_CALLS,
  page: 1,
  limit: 25,
  hasMore: true,
  truncated: false,
  scanned: 8,
};

// ---- call detail -------------------------------------------------------------

/** The agent's opening turn, timed across the 3 s sample clip for the Transcript Viewer. */
export const LAB_CALL_TURNS = [
  {
    role: 'bot',
    content: 'Hi, this is Priya from Pineyard. Is now a good time to talk about your renewal?',
    timestamp: '2026-09-01T11:20:04.000Z',
  },
  { role: 'user', content: 'Sure, I have a couple of minutes.', timestamp: '2026-09-01T11:20:11.000Z' },
  {
    role: 'bot',
    content:
      'Great. Your plan renews on the 14th and the price stays the same. I can also move you to annual billing, which saves about two months a year.',
    timestamp: '2026-09-01T11:20:15.000Z',
  },
  { role: 'user', content: 'Annual sounds fine. Send me the details.', timestamp: '2026-09-01T11:20:31.000Z' },
  {
    role: 'bot',
    content: 'Done — the summary is on its way to your email. Thanks for your time, and have a good day.',
    timestamp: '2026-09-01T11:20:36.000Z',
  },
];

export const LAB_CALL_ALIGNMENT = syntheticAlignment(LAB_CALL_TURNS[0]!.content, SAMPLE_DURATION);

export const LAB_CALL_DETAIL: CallDetail = {
  ...LAB_CALLS[1]!,
  billing: { creditsCharged: '4.25', billedSeconds: 300, shortfall: false },
  timeline: [
    { kind: 'dialed', at: '2026-09-01T11:20:00.000Z', detail: null },
    { kind: 'answered', at: '2026-09-01T11:20:03.000Z', detail: 'human' },
    { kind: 'ended', at: '2026-09-01T11:24:14.000Z', detail: 'NORMAL_CLEARING' },
    { kind: 'resolved', at: '2026-09-01T11:24:20.000Z', detail: 'interested' },
    { kind: 'charged', at: '2026-09-01T11:24:21.000Z', detail: null },
  ],
  timelineSource: 'attempt',
  hangupCause: 'NORMAL_CLEARING',
  hangupSource: 'callee',
  billDurationSeconds: 300,
  transcript: { kind: 'turns', turns: LAB_CALL_TURNS },
  variables: { customer_name: 'Rohan Mehta', plan: 'Pro', renews_on: '2026-09-14' },
  extraction: { interested: true, billing_preference: 'annual', callback_at: null },
  recordingAvailable: true,
  processingComplete: true,
};

/** The same call a minute after it ended: nothing post-call has landed yet. */
export const LAB_CALL_PENDING: CallDetail = {
  ...LAB_CALL_DETAIL,
  id: 'call_pending',
  disposition: null,
  billing: null,
  timeline: LAB_CALL_DETAIL.timeline.slice(0, 3),
  transcript: { kind: 'unavailable', reason: null },
  extraction: null,
  recordingAvailable: false,
  processingComplete: false,
};

// ---- analytics ---------------------------------------------------------------

/** Thirty UTC days ending 31 Aug 2026, a weekday rhythm with a quiet weekend. */
function series(seed: number, days: number, endDay: number) {
  const out: WorkspaceAnalytics['series'] = [];
  for (let i = 0; i < days; i++) {
    const day = endDay - (days - 1) + i;
    const date = new Date(Date.UTC(2026, 7, day)); // August; earlier days roll into July
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    const base = weekend ? 14 : 48 + ((seed * (i + 3)) % 23);
    const calls = base + ((i * 7 + seed) % 9);
    const connected = Math.round(calls * (0.38 + ((i + seed) % 5) * 0.03));
    out.push({ date: date.toISOString().slice(0, 10), calls, connected });
  }
  return out;
}

function totalsOf(points: WorkspaceAnalytics['series']) {
  const calls = points.reduce((s, p) => s + p.calls, 0);
  const connected = points.reduce((s, p) => s + p.connected, 0);
  return { calls, connected };
}

const CURRENT_SERIES = series(5, 30, 31);
const CURRENT = totalsOf(CURRENT_SERIES);

export const LAB_ANALYTICS: WorkspaceAnalytics = {
  scope: 'workspace',
  range: { from: '2026-08-02T00:00:00.000Z', to: '2026-08-31T23:59:59.999Z' },
  bucket: 'day',
  timezone: 'UTC',
  metered: true,
  totals: {
    calls: CURRENT.calls,
    connected: CURRENT.connected,
    answerRate: CURRENT.connected / CURRENT.calls,
    unresolved: 11,
    totalDurationSecs: CURRENT.connected * 96,
    avgDurationSecs: 96,
    creditsSpent: '2140.50',
  },
  sources: { campaignCalls: CURRENT.calls - 212, otherCalls: 212 },
  series: CURRENT_SERIES,
  outcomes: [
    { outcome: 'answered', count: Math.round(CURRENT.connected * 0.71) },
    { outcome: 'voicemail', count: CURRENT.connected - Math.round(CURRENT.connected * 0.71) },
    { outcome: 'no_answer', count: Math.round((CURRENT.calls - CURRENT.connected) * 0.62) },
    { outcome: 'busy', count: Math.round((CURRENT.calls - CURRENT.connected) * 0.18) },
    { outcome: 'failed', count: Math.round((CURRENT.calls - CURRENT.connected) * 0.13) },
    { outcome: 'abandoned', count: 11 },
    { outcome: 'other', count: 0 },
  ],
  dispositions: [
    { disposition: 'interested', count: 214 },
    { disposition: 'not_interested', count: 301 },
    { disposition: 'callback', count: 66 },
    { disposition: 'voicemail', count: 180 },
  ],
  campaigns: [
    { id: 'cmp_1', name: 'August renewals', calls: 612, connected: 281, answerRate: 0.46, creditsSpent: '981.25' },
    { id: 'cmp_3', name: 'Overdue invoices — Q3', calls: 388, connected: 142, answerRate: 0.37, creditsSpent: '602.00' },
    { id: 'cmp_4', name: 'Dental recall — Andheri', calls: 205, connected: 119, answerRate: 0.58, creditsSpent: '344.75' },
    { id: 'cmp_8', name: 'NPS survey — August', calls: 96, connected: 40, answerRate: 0.42, creditsSpent: '61.50' },
  ],
  coverage: { from: '2026-07-01T00:00:00.000Z', lastRunAt: '2026-08-31T23:50:00.000Z', truncated: false },
  firstCallAt: '2026-03-12T09:00:00.000Z',
};

const PRIOR_SERIES = series(3, 30, 1);
const PRIOR = totalsOf(PRIOR_SERIES);

/** The thirty days before, for the delta pills. */
export const LAB_ANALYTICS_PRIOR: WorkspaceAnalytics = {
  ...LAB_ANALYTICS,
  range: { from: '2026-07-03T00:00:00.000Z', to: '2026-08-01T23:59:59.999Z' },
  totals: {
    calls: PRIOR.calls,
    connected: PRIOR.connected,
    answerRate: PRIOR.connected / PRIOR.calls,
    unresolved: 8,
    totalDurationSecs: PRIOR.connected * 101,
    avgDurationSecs: 101,
    creditsSpent: '1890.00',
  },
  series: PRIOR_SERIES,
};
