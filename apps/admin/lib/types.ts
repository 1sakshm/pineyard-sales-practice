/** The shapes the backend's staff routes return. Credit values are decimal
 *  strings — the backend never sends a float for money. */

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface AccountRow {
  id: string;
  clerk_user_id: string;
  email: string;
  name: string | null;
  image_url: string | null;
  credits: string;
  workspace_count: number;
  membership_count: number;
  /**
   * Owner-equivalent in every workspace on the platform, without being a
   * member of any of them. Set only from this console; every write made
   * through it is listed under `/super-admin-activity`.
   *
   * Optional for the same reason as `super_admin_granted_at`: an older backend
   * does not send it, and this console ships ahead of the backend routinely.
   * Undefined is "this API cannot say", which is not `false` — rendering it as
   * `false` would put a confident sentence about platform-wide permissions on
   * the page over an answer nobody gave.
   */
  is_super_admin?: boolean;
  created_at: string;
}

/**
 * One write a super admin made inside a workspace they are not a member of,
 * or one grant / revoke of the flag itself (`method` `GRANT` | `REVOKE`, no
 * workspace). Reads are never recorded.
 */
export interface SuperAdminActionRow {
  id: string;
  method: string;
  path: string;
  status: number;
  created_at: string;
  /**
   * WHO ACTED. Null on a grant or revoke: the staff console authenticates
   * with one shared token, so the request names nobody, and putting the
   * account that RECEIVED the flag here reported the grant as something its
   * beneficiary had done.
   */
  account: { id: string; email: string; name: string | null } | null;
  /** WHO IT WAS DONE TO. Only a grant or revoke has one. */
  subject_account?: { id: string; email: string; name: string | null } | null;
  workspace: { id: string; name: string; slug: string } | null;
}

export interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  owner: { id: string; email: string; name: string | null } | null;
  member_count: number;
  agent_count: number;
  campaign_count: number;
  created_at: string;
  /**
   * When its owner deleted it, or `null` while it is live.
   *
   * Staff see this; customers never do. A deleted workspace keeps its rows so
   * the ledger's `Restrict` foreign keys stay valid, and recovery is a hand
   * edit against the database — so this console is the only surface the fact is
   * visible on at all, and a listing that dropped those rows would make a
   * deleted workspace indistinguishable from one that never existed.
   */
  deleted_at: string | null;
  /**
   * Sales Practice on this workspace, or `null` when it was never set up.
   * Optional: an API older than the practice column omits the key entirely,
   * and that is "not reported", never "off".
   */
  practice?: WorkspaceRowPractice | null;
}

export interface LedgerRow {
  id: string;
  amount: string;
  type: string;
  reference: string | null;
  note: string | null;
  created_at: string;
  account?: { id: string; email: string; name: string | null };
  /**
   * The call this row charges for, or `null` when the row is not a call at
   * all. `billed_secs` and `billing_increment_secs` are null on a charge
   * settled before billing increments existed — that is "not recorded", never
   * zero and never "the same as the duration".
   */
  call: {
    duration_secs: number | null;
    billed_secs: number | null;
    billing_increment_secs: number | null;
  } | null;
}

export interface MembershipRow {
  id: string;
  role: 'ADMIN' | 'MEMBER';
  joined_at: string;
  is_owner: boolean;
  workspace: { id: string; name: string; slug: string };
}

export interface MemberRow {
  id: string;
  role: 'ADMIN' | 'MEMBER';
  joined_at: string;
  account: { id: string; email: string; name: string | null };
}

export interface AgentRow {
  id: string;
  name: string;
  agent_type: string | null;
  status: string | null;
  voice: string | null;
  language: string | null;
  document_count: number | null;
  last_synced_at: string | null;
  external_id: string;
  workspace: { id: string; name: string; slug: string } | null;
}

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  created_at: string;
}

export interface AccountDetail extends AccountRow {
  /**
   * When the flag was last granted — the newest GRANT audit row. Null when
   * the flag is off, and null when it is on but was set outside the console
   * (no audit row to read a date from), so "enabled with no date" is a real
   * state and renders as nothing rather than as a guess. Optional because an
   * older backend does not send it.
   */
  super_admin_granted_at?: string | null;
  owned_workspaces: WorkspaceRow[];
  memberships: MembershipRow[];
  recent_transactions: LedgerRow[];
}

export interface WorkspaceDetail extends WorkspaceRow {
  members: MemberRow[];
  agents: AgentRow[];
  campaigns: CampaignRow[];
}

/*
 * Sales Practice — the staff side of the contract in the backend's
 * `docs/2026-11-24-sales-practice-v2.md` §6 and §10.3.
 *
 * Staff JSON is snake_case except the two payloads that always answered
 * camelCase (the lead rows and the settings PATCH body).
 */

/**
 * OFF: nobody sees it. SETUP: leads build and test personas, agents cannot
 * start calls and their invites are held. LIVE: everything.
 */
export type PracticeStatus = 'OFF' | 'SETUP' | 'LIVE';

/** Where an invitation stands. `EXISTING_USER` means the address already had
 *  an Pineyard sign-in, so it was sent a sign-in link rather than an invite. */
export type PracticeInviteStatus =
  | 'QUEUED'
  | 'HELD'
  | 'SENT'
  | 'EXISTING_USER'
  | 'FAILED'
  | 'NOT_SENT';

/** Platform-wide practice state: the kill switch, the start throttle and the
 *  concurrency ceiling every workspace shares. */
export interface PracticePlatform {
  kill_switch_on: boolean;
  starts_per_minute: number;
  starts_last_minute: number;
  max_concurrent: number;
  live_total: number;
  /** Σ liveCallCap over LIVE workspaces — compared with `max_concurrent` it is
   *  how far the workspace caps overcommit the platform ceiling. */
  live_call_cap_total: number;
  workspaces: { live: number; setup: number };
}

/**
 * One workspace's Sales Practice product, from
 * `GET|PATCH /api/admin/workspaces/:id/practice`.
 *
 * The limits are always numbers: the API answers its defaults for a workspace
 * whose settings were never saved. `call_cap_secs` and `max_call_cap_secs` are
 * seconds; the console edits them in minutes.
 *
 * Everything the v2 contract added is typed as it will arrive, but this
 * console deploys ahead of the backend routinely, so the section reads each of
 * those through `practiceView()` (lib/practice.ts) rather than trusting it is
 * present: an older API sends only `enabled` and the first nine fields.
 */
export interface WorkspacePractice {
  status: PracticeStatus;
  /** Deprecated mirror of status !== 'OFF'. */
  enabled: boolean;
  live_call_cap: number;
  /** The platform's ceiling on `live_call_cap` (`PRACTICE_MAX_LIVE_CALL_CAP`).
   *  Optional: an API from before it was served omits it, and the console then
   *  checks against the backend's default of 50. */
  max_live_call_cap?: number;
  daily_limit: number;
  call_cap_secs: number;
  max_call_cap_secs: number;
  default_pass_score: number;
  seat_limit: number | null;
  weekly_goal_calls: number | null;
  retention_days: number | null;
  leads: number;
  agents: number;
  seats_used: number;
  published_personas: number;
  calls: number;
  live_calls: number;
  agents_at_limit_today: number;
  readiness: {
    active_lead: boolean;
    lead_signed_in: boolean;
    published_personas: number;
    credits: { balance: string | null; sufficient: boolean };
  };
  platform: PracticePlatform;
  /** Present on PATCH answers only. */
  warnings?: string[];
}

/** `POST /api/admin/practice/rescore-backfill`: one budgeted pass of the
 *  scoring-rules re-score. `remaining` > 0 means press again. */
export interface PracticeBackfillResult {
  rescored: number;
  skipped: number;
  remaining: number;
}

/** `POST /api/admin/workspaces/:id/practice/agents/:agentId/erase` (S21). */
export interface PracticeAgentErased {
  erased: true;
  sessions: number;
}

/** The settings PATCH body (camelCase, as that route always took it). */
export interface PracticeSettingsPatch {
  status?: PracticeStatus;
  liveCallCap?: number;
  dailyLimit?: number;
  callCapSecs?: number;
  maxCallCapSecs?: number;
  defaultPassScore?: number;
  seatLimit?: number | null;
  retentionDays?: number | null;
}

/**
 * A sales lead, from `GET /api/admin/workspaces/:id/practice/leads`. This
 * route answers camelCase, so the fields are kept as the API names them.
 *
 * `signedIn` is whether the email has been matched to a dashboard account
 * since it was (re-)added — `linkedAt` is when. `agents` counts non-removed
 * agents, and is null where the API did not count them (the create and delete
 * answers). `removedAt` set means the lead was removed; the row stays.
 */
export interface PracticeLead {
  id: string;
  email: string;
  name: string | null;
  signedIn: boolean;
  linkedAt: string | null;
  lastSeenAt: string | null;
  inviteStatus: PracticeInviteStatus | null;
  invitedAt: string | null;
  createdBy: string;
  createdAt: string;
  removedAt: string | null;
  /** Non-removed agents; null where the API did not count. */
  agents: number | null;
  calls30d: number | null;
  activeAgents7d: number | null;
}

/** `POST .../practice/leads` answers the lead, its invite state and — when a
 *  removed lead was re-added — how many of their agents came back with them.
 *  `invited` is the v1 answer, kept for an API that predates `inviteStatus`. */
export interface PracticeLeadCreated extends PracticeLead {
  restoredAgents?: number;
  invited?: boolean;
}

export type PracticeLeadRejectReason = 'INVALID_EMAIL' | 'DUPLICATE' | 'ALREADY_ADDED';

export interface PracticeLeadBulkResult {
  created: PracticeLead[];
  restored: PracticeLead[];
  rejected: Array<{ email: string; reason: PracticeLeadRejectReason }>;
}

/** `POST .../practice/agents` (staff, contract §5.3/§6): agents added to one
 *  lead's team. Invites are queued, or held while the workspace is in Setup. */
export interface PracticeAgentsAdded {
  added: Array<{ id: string; email: string; name: string | null; inviteStatus: PracticeInviteStatus }>;
  restored: Array<{ id: string; email: string; name: string | null; inviteStatus: PracticeInviteStatus }>;
  rejected: Array<{
    email: string;
    reason: 'INVALID_EMAIL' | 'DUPLICATE' | 'ALREADY_ADDED' | 'NOT_AVAILABLE';
    inviteStatus?: PracticeInviteStatus;
  }>;
  seats?: { used: number; limit: number | null };
}

export interface PracticeBilling {
  windows: Record<'d1' | 'd7' | 'd30', { calls: number; minutes: number; credits: string }>;
  owner_balance: string | null;
  paused_reason: 'OUT_OF_CREDITS' | 'STAFF_OFF' | 'SETUP' | 'KILL_SWITCH' | null;
}

export interface PracticeHealth {
  failed_starts_24h: number;
  refused_starts_24h: number;
  dropped_24h: number;
  unscored: number;
  median_secs_to_score_7d: number | null;
}

export interface PracticeLiveCall {
  id: string;
  agent: { email: string; name: string | null } | null;
  is_lead_test: boolean;
  persona_name: string;
  started_at: string;
  elapsed_secs: number;
  call_cap_secs: number | null;
}

export interface PracticeAuditRow {
  id: string;
  actor_type: 'STAFF' | 'SUPER_ADMIN' | 'LEAD' | 'AGENT' | 'SYSTEM';
  actor_label: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface PracticeAuditPage {
  items: PracticeAuditRow[];
  next_cursor: string | null;
}

export interface PracticePersonaSummary {
  id: string;
  name: string;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  pass_score: number;
  published: boolean;
  calls_30d: number;
}

/** Added to each /workspaces list row. */
export interface WorkspaceRowPractice {
  status: PracticeStatus;
  leads: number;
  agents: number;
}

export interface Overview {
  accounts: number;
  workspaces: number;
  agents: { total: number; assigned: number; unassigned: number };
  campaigns: Record<string, number>;
  credits_outstanding: string;
}

/**
 * A DID as the staff routes will return it.
 *
 * Written against the contract of the phone-numbers slice, which is not on the
 * backend's main branch yet. Nothing in this app invents an endpoint: the page
 * calls `/api/admin/phone-numbers` and says so plainly when that route is not
 * there.
 */
export interface PhoneNumberRow {
  id: string;
  did: string;
  country_code: string | null;
  number_type: string | null;
  status: string;
  monthly_price_credits: string;
  rented_at: string | null;
  next_renewal_at: string | null;
  past_due_since: string | null;
  external_id: string;
  provider: string | null;
  provider_status: string | null;
  provider_expires_at: string | null;
  last_synced_at: string | null;
  price_is_default: boolean;
  rented_price_credits: string | null;
  workspace: { id: string; name: string; slug: string } | null;
  /**
   * Reserved for internal use: no workspace can rent it, only staff can assign
   * it. Optional because this console deploys ahead of the backend — an
   * `undefined` is "this API cannot say", and the page offers no reserve
   * control rather than guessing `false`.
   */
  reserved?: boolean;
  reserved_at?: string | null;
}

/**
 * A tier in the catalogue, as staff see it.
 *
 * Wider than the customer's view on purpose: this console exists to see *why*
 * a rate is what it is, so it carries the list price, the default flag and how
 * many accounts hold the tier. The customer's plan card gets one resolved rate
 * and nothing else.
 */
export interface TierRow {
  id: string;
  slug: string;
  name: string;
  status: 'ACTIVE' | 'REMOVED';
  /** `null` means unpriced, which is how a tier arrives from sync. Unpriced is
   *  not free: a tier with no resolvable rate cannot be used at all. */
  default_price_credits_per_min: string | null;
  /** Seconds a call's duration is rounded UP to before it is priced. `null`
   *  means per-second billing, which is the increment of one — there is no
   *  "off", and it is rendered in words rather than left blank. */
  billing_increment_secs: number | null;
  is_default: boolean;
  account_count: number;
  last_synced_at: string | null;
}

/** One account's assignment: its own price, the list price, and which wins. */
export interface AccountTierRow {
  tier_id: string;
  slug: string;
  name: string;
  status: 'ACTIVE' | 'REMOVED';
  /** This account's own rate. `null` means the list price applies. */
  price_credits_per_min: string | null;
  default_price_credits_per_min: string | null;
  /** `null` when neither is set — the tier cannot be priced, so it cannot be
   *  used. Never rendered as zero. */
  rate_credits_per_min: string | null;
  /** This account's own increment. `null` means the tier's applies. */
  billing_increment_secs: number | null;
  default_billing_increment_secs: number | null;
  /** What this account is actually billed in. Unlike the rate above this is
   *  never null: the chain bottoms out at one second. */
  increment_secs: number;
}

export interface AccountTiers {
  tiers: AccountTierRow[];
  /**
   * The tier an account with no assignments falls back to, or `null` when none
   * is set. Named rather than left to be inferred: an empty `tiers` means this
   * account is on the default, and a console that could not say which tier
   * that is would leave the operator to guess.
   */
  default_tier: {
    id: string;
    slug: string;
    name: string;
    rate_credits_per_min: string | null;
    billing_increment_secs: number | null;
  } | null;
}

/**
 * What `POST /api/admin/agents/sync` reports. Sync owns configuration and
 * staff own assignment — a refresh never moves an agent between workspaces.
 */
export interface AgentSyncResult {
  synced: number;
  /** Agents the platform stopped listing, marked removed here — never deleted. */
  removed: number;
  /** Agents whose refresh failed. Non-zero means the result is partial. */
  failed?: number;
  /** The listing was unusable, so nothing was marked removed. */
  truncated?: boolean;
}

/**
 * What `POST /api/admin/phone-numbers/sync` reports. Sync owns provider facts;
 * renting and staff own tenancy and billing — a refresh un-rents nothing.
 */
export interface DidSyncResult {
  imported: number;
  updated: number;
  skipped: number;
  conflicts: number;
  failed: number;
  /** The page walk stopped at its backstop, so the mirror is knowingly partial. */
  truncated: boolean;
  /** Rented DIDs the provider no longer lists — billed here, gone there. */
  unseenAssigned: string[];
  /**
   * Rented numbers the carrier reports released, taken back from their
   * workspace by this sync (billing stops). Optional, like the two below: this
   * console deploys ahead of the backend, and an older API does not send them.
   */
  releasedUpstream?: number;
  /** Pool numbers marked released upstream that the carrier lists as live again. */
  restoredUpstream?: number;
  /** Upstream releases stopped at the backend's per-sync cap — the rest wait
   *  for the next sync, and somebody should check why so many were released. */
  haltedOnUpstreamReleaseCap?: boolean;
}

/** Why a number left a workspace — the reason on its closed rental. */
export type PhoneNumberReleaseReason =
  | 'RELEASED_BY_WORKSPACE'
  | 'NONPAYMENT'
  | 'RELEASED_UPSTREAM'
  | 'STAFF';

/**
 * A row of `GET /api/admin/phone-numbers/released`: a closed rental, or a pool
 * number the carrier released that nobody was renting. The second kind has no
 * workspace and no rental date, and `released_at` is when sync saw it.
 */
export interface ReleasedPhoneNumberRow {
  id: string;
  phone_number_id: string;
  did: string;
  number_type: string | null;
  workspace: { id: string; name: string; slug: string } | null;
  rented_at: string | null;
  released_at: string;
  /** Typed as a string as well: a reason this console has not been taught
   *  still renders, as itself. */
  reason: PhoneNumberReleaseReason | (string & {});
}

export interface TierSyncResult {
  synced: number;
  skipped: number;
  removed: number;
  /** The listing was unusable, so nothing was retired and the mirror is
   *  knowingly unreconciled. */
  truncated: boolean;
}

/** A pooled resource mapped to one workspace. */
export interface ResourceRow {
  kind: 'DOCUMENT' | 'DICTIONARY' | 'FUNCTION' | 'CONNECTION';
  external_id: string;
  name: string | null;
  workspace: { id: string; name: string; slug: string };
  created_at: string;
}

/**
 * The platform's call capacity, and how Pineyard has divided it.
 *
 * `pool` is read live from the voice platform and is allowed to be **null** —
 * an allotment is Pineyard's commercial decision and does not need the supplier to
 * answer, so staff can still see and change allotments when it is unreachable.
 * Null, never 0: zero would read as "the platform has no capacity".
 */
export interface ConcurrencyOverview {
  pool: {
    /** `null` means the partner account is uncapped, not that it has none. */
    limit: number | null;
    active: number;
    remaining: number | null;
  } | null;
  /** What an account with no allotment of its own falls back to. */
  default_concurrency: number;
  /** The sum of every account's resolved allotment. */
  allotted: number;
  /** How far allotments exceed the pool; null when there is no pool to compare
   *  against. Never a negative number dressed up as headroom. */
  overcommitted: number | null;
  headroom: number | null;
  accounts: ConcurrencyAccountRow[];
}

export interface ConcurrencyAccountRow {
  id: string;
  email: string;
  name: string | null;
  /** `null` means staff have not set one; **0** means staff stopped this
   *  account. The two must never render the same way. */
  concurrency_limit: number | null;
  resolved_concurrency: number;
  in_flight: number;
}

/** The supplier wallet — what Pineyard holds with the voice platform. Rupees as
 *  numbers here: the platform reports whole rupees and there is no ledger
 *  arithmetic on this console for it. */
export interface Wallet {
  balance_inr: number;
  low: boolean;
  threshold_inr: number;
}

export interface TopupConfig {
  presets: number[];
  min: number;
  max: number;
  gst_rate_bps: number;
}

export interface TopupQuote {
  base: number;
  gst: number;
  total: number;
}

export type TopupStatus =
  | 'CREATED'
  | 'ATTEMPTED'
  | 'FAILED'
  | 'CREDITED'
  | 'EXPIRED'
  | 'MISMATCH';

export const TERMINAL_TOPUP_STATUSES: ReadonlyArray<TopupStatus> = [
  'CREDITED',
  'EXPIRED',
  'MISMATCH',
];

/**
 * The statuses that record money having moved, and so cannot be removed from
 * the listing. Deliberately not the terminal set: `EXPIRED` is terminal and is
 * exactly the dead row somebody wants to clear, while `MISMATCH` is not
 * credited and is the one row it would be worst to lose — a payment for an
 * amount that did not match the link, and the only record of the discrepancy
 * to reconcile.
 *
 * The backend refuses these itself, on a status it re-reads from the platform
 * rather than the one stored; this is what decides whether a control is
 * offered at all.
 */
export const PAID_TOPUP_STATUSES: ReadonlyArray<TopupStatus> = ['CREDITED', 'MISMATCH'];

export interface TopupRow {
  payment_order_id: string;
  short_url: string;
  amount_rupees: number;
  gst_rupees: number;
  total_rupees: number;
  status: TopupStatus;
  expires_at: string;
  credited_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * What `POST /api/admin/customers/onboard` reports.
 *
 * `created` and `clerk_user_created` are separate facts and both are worth
 * saying: an existing customer gaining a second workspace, and a person who
 * has just been given an identity they have never signed in with, need
 * different things said to them next.
 */
export interface OnboardResult {
  account: {
    id: string;
    email: string;
    created: boolean;
    clerk_user_created: boolean;
  };
  workspace: { id: string; name: string; slug: string };
  assigned: {
    agents: number;
    phone_numbers: number;
    tier: string | null;
    credits: string;
  };
  /**
   * What the optional Sales Practice fieldset produced. Absent when none was
   * asked for — and also from an API older than the fieldset, which ignores
   * the request, so the receipt says it was not reported rather than done.
   */
  practice?: {
    status: PracticeStatus;
    leads: number;
  } | null;
}

/**
 * What a transfer would do, and — from the commit — what it did.
 *
 * One shape for both, because the backend derives both from one function: a
 * preview that could describe something other than what the write performs is
 * the only failure mode an operation with no undo really has.
 */
export interface TransferPlan {
  source: { id: string; email: string };
  destination: { id: string; email: string };
  workspaces: Array<{ id: string; name: string; slug: string }>;
  counts: {
    workspaces: number;
    agents: number;
    phone_numbers: number;
    campaigns: number;
    contacts: number;
    members: number;
  };
  /** Display credits, as a decimal string. */
  credits: string;
  tiers_moving: string[];
  /** Tiers the destination already holds. These stay on the source rather than
   *  overwriting a rate it already agreed to — named here so an operator is
   *  not left to discover later that an entitlement did not move. */
  tiers_staying: string[];
}

/**
 * What moving one campaign to another workspace would do, and — from the
 * commit — what it did.
 *
 * One shape for both, as `TransferPlan` above: the backend's commit re-derives
 * this inside its own transaction, so a preview that described something other
 * than what the write performs is the failure mode an operation with no undo
 * really has.
 */
export interface CampaignTransferPlan {
  campaign: { id: string; name: string; status: string };
  source: { id: string; name: string };
  target: { id: string; name: string };
  counts: {
    /** Every contact on the campaign, and the figure the commit's drift check
     *  is made against. Passed back to `moveCampaign` exactly as read. */
    contacts: number;
    /** Already in the target, matched on phone. **Their rows are reused
     *  untouched** — the target's own record of a person is not the source's to
     *  overwrite, and a silent merge would be unreviewable afterwards. */
    contactsExisting: number;
    contactsCreated: number;
    doNotCall: number;
    /** Call history that stays with the source, where the calls were dialled
     *  and billed. One of the two facts the dialog must make unmissable. */
    attemptsStaying: number;
  };
  /** Neither travels: an agent and a DID belong to a workspace, so the campaign
   *  arrives with nothing to dial with. The other unmissable fact. */
  detaching: { agentName: string | null; phoneNumbers: string[] };
}
