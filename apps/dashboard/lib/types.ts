export type WorkspaceRole = 'ADMIN' | 'MEMBER';

export interface Account {
  id: string;
  email: string;
  name: string | null;
  imageUrl: string | null;
  credits: string;
  createdAt: string;
  /** Optional: the dashboard deploys ahead of the backend, and absent must read as **not** a super admin. */
  isSuperAdmin?: boolean;
}

/** One row of the super admin picker. */
export interface SuperAdminWorkspace {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  createdAt: string;
  account: { id: string; email: string; name: string | null };
  isMember: boolean;
}

/** A workspace as the signed-in account sees it — role and ownership flattened on. */
export interface Workspace {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  role: WorkspaceRole;
  isOwner: boolean;
  createdAt: string;
}

/**
 * Products beside the voice-agent platform that `/api/me` says this person
 * may open (Sales Practice). Optional on `Me` because the dashboard deploys
 * ahead of the backend; absent reads as none.
 */
export interface MeProducts {
  /** Workspaces where this person is a sales lead. Super admins are not listed; they open any workspace. */
  salesPractice: Array<{
    workspaceId: string;
    name: string;
    slug: string;
    as: 'LEAD' | 'SUPER_ADMIN';
    /** Optional for deploy skew: an older backend does not send it. */
    status?: 'SETUP' | 'LIVE';
  }>;
  /** A sales agent somewhere: they practise in a separate app and never open this dashboard. */
  practiceAgent: boolean;
  /** The sales agents' app (pineyard-agent-simulator). */
  practiceAppUrl: string | null;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED';
  createdAt: string;
  workspace?: { id: string; name: string; slug: string; color: string | null };
}

export interface Me {
  account: Account;
  workspaces: Workspace[];
  pendingInvites: PendingInvite[];
  products?: MeProducts;
}

export interface Member {
  id: string;
  role: WorkspaceRole;
  isOwner: boolean;
  createdAt: string;
  account: { id: string; email: string; name: string | null; imageUrl: string | null };
}

export interface MemberList {
  members: Member[];
  pendingInvites: PendingInvite[];
}

export type CampaignStatus =
  | 'DRAFT'
  /**
   * Written by nothing any more — a scheduled start lives in
   * `scheduledStartAt` so a restart cannot lose it — but rows written before
   * that change still carry it, and `start`/`stop` still accept it.
   */
  | 'SCHEDULED'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'STOPPED'
  /**
   * The owner's balance stopped the dialing, not an operator. Distinct from
   * `PAUSED` because the remedy is on another page and nobody chose this.
   */
  | 'CREDIT_EXHAUSTED';

/**
 * What a campaign does with calls. `OUTBOUND` places them; `INBOUND` answers
 * them; `BOTH` does both. Decides which agents can run it (INBOUND/BOTH need an
 * inbound-enabled agent) and is editable in DRAFT only.
 */
export type CampaignType = 'OUTBOUND' | 'INBOUND' | 'BOTH';

export type CampaignContactStatus =
  | 'PENDING'
  | 'QUEUED'
  | 'CALLING'
  | 'COMPLETED'
  | 'FAILED'
  /**
   * Swept out of the queue by the campaign rather than by a person: the
   * campaign was stopped, or its retry budget was lowered past what this
   * contact had already consumed. `EXCLUDED` keeps its narrower meaning — an
   * operator removed this contact — and the two are never collapsed: one is
   * something the reader did and the other is something that happened to them.
   */
  | 'SKIPPED'
  | 'EXCLUDED';

/**
 * How a contact came onto a campaign: a CSV upload, a pick from the contact
 * library, or pushed by an outside system through the workspace's API.
 */
export type CampaignContactSource = 'CSV' | 'LIBRARY' | 'API';

/** The server-side queue views over a campaign's pending contacts. */
export type ContactQueue = 'callback' | 'callback_overdue' | 'retry' | 'resume';

/**
 * Why a pending contact's clock is set, resolved by the backend.
 *
 * Meaningful only while `status` is `PENDING` — a settled row keeps whatever
 * it last carried — and it is the **authoritative** answer, which the pair of
 * timestamps beside it is not: a contact called back once keeps `callbackAt`
 * for ever, so every reading built on those two instants had to guess.
 *
 * `RESUME` against `CALLBACK` is the distinction that costs something. A
 * callback is a promise: a person named an hour and this is it. A resume is
 * the engine picking a dropped conversation back up minutes later, and by
 * construction nobody named that time — the agent is told to write `null` for
 * it. Nothing an operator reads may describe a `RESUME` row as something the
 * lead asked for.
 */
export type ContactArmKind = 'FRESH' | 'RETRY' | 'FOLLOW_UP' | 'RESUME' | 'CALLBACK';

/**
 * The agent a campaign dials with, as the campaign payload carries it.
 *
 * Three fields, not the full `Agent`: a campaign row shows a name, links to the
 * agent, and renders a status pill, and nothing else on this surface.
 */
export interface CampaignAgent {
  id: string;
  name: string;
  status: string | null;
}

/**
 * The DID a campaign dials from, as the campaign payload carries it.
 *
 * Two fields, not the full `PhoneNumber`: a campaign shows a number. Status,
 * price and renewal date belong to the phone-numbers page, and the picker reads
 * status from that page's own endpoint rather than widening this one.
 */
export interface CampaignPhoneNumber {
  id: string;
  did: string;
}

export interface Campaign {
  id: string;
  name: string;
  /**
   * The Insights panel's settings, and what the backend guessed for the lead
   * columns. Optional: absent from a backend deployed before campaign insights.
   */
  insightConfig?: InsightConfig | null;
  insightFieldGuess?: Partial<Record<LeadFieldName, string | null>> | null;
  insightVariableKeys?: string[] | null;
  /**
   * The folded bucket names the backend counts as disqualified while
   * `insightConfig.disqualifiedBuckets` is unset — its own guess, from the same
   * bucket names the panel lists. Sent even when a choice is stored. Optional:
   * absent from a backend that predates it, and the panel then shows the guess
   * as it always did, in words with no box ticked.
   */
  insightDisqualifiedGuess?: string[] | null;
  /**
   * The assigned agent's id. Null when no agent has been chosen.
   *
   * Set with `agent === null` is a third, real state: the agent still exists
   * but has been unassigned from this workspace, so its name is withheld while
   * the pointer remains. The UI reads that as "Unavailable" — collapsing it
   * into "Not set" would hide why the campaign will not start.
   */
  agentId: string | null;
  /**
   * The summary, or null when `agentId` names nothing this workspace can see.
   *
   * Optional on purpose, and the three cases are distinct:
   *
   * - a summary — assigned
   * - `null` — the pointer resolves to nothing usable: unavailable
   * - **absent** — this dashboard is talking to an API that predates the field
   *
   * Typed non-optional, the third case was indistinguishable from the second,
   * so deploying the dashboard first would have shown every campaign in the
   * product as "Unavailable" and disabled Start on all of them — with no type
   * error to warn of it. Read it with `agentState()`.
   */
  agent?: CampaignAgent | null;
  /**
   * The caller number's id. Null when none has been chosen.
   *
   * Set with `phoneNumber === null` is a third, real state: the number was
   * released or moved to another workspace, so its DID is withheld while the
   * pointer remains. Collapsing that into "Not set" would hide what happened to
   * a campaign's caller id.
   */
  phoneNumberId: string | null;
  /**
   * The summary, or null when `phoneNumberId` names nothing usable.
   *
   * Optional for the same reason `agent` is, and the three cases are the same:
   * a summary means chosen, `null` means the pointer resolves to nothing, and
   * **absent** means this dashboard is talking to an API that predates the
   * field. Typed non-optional, the third would be indistinguishable from the
   * second and every campaign in the product would read as "Unavailable"
   * through a staggered deploy, with no type error to warn of it. Read it with
   * `phoneState()`.
   */
  phoneNumber?: CampaignPhoneNumber | null;
  /**
   * The rotation, in dial order. A campaign written before the rotation
   * existed reports its single `phoneNumberId` here, so this is never empty
   * while a number is configured.
   */
  phoneNumberIds: string[];
  /**
   * The same rotation, narrowed to the numbers this workspace still holds and
   * can still dial from. Shorter than `phoneNumberIds` when one was released:
   * the ids say what is configured, these say what will actually ring.
   */
  phoneNumbers?: CampaignPhoneNumber[];
  /**
   * What the campaign does with calls. Optional per the deploy-skew rule — a
   * dashboard shipped ahead of the backend reads it as OUTBOUND (`?? 'OUTBOUND'`)
   * rather than breaking, since the field is absent until the backend catches
   * up. Editable in DRAFT only.
   */
  type?: CampaignType;
  status: CampaignStatus;
  /** What this run is for, in the operator's own words. */
  description: string | null;
  fromTime: string | null;
  toTime: string | null;
  timezone: string | null;
  /** ISO-3166 alpha-2, used to read uploaded numbers that carry no country code. */
  defaultCountry: string | null;
  /**
   * Retries AFTER the first call — 0..20 — not dials made.
   *
   * Renamed from `maxAttempts` along with its meaning rather than left in
   * place: a `maxAttempts` that had quietly stopped counting attempts is the
   * kind of name every reader who did not follow the change reads wrongly.
   * A contact is called at most `retryCount + 1` times, and never label it
   * "calls made".
   */
  retryCount: number;
  /** The wait before a retry that `retryDelaysMinutes` has no entry for. */
  cooldownMinutes: number;
  /**
   * Per-retry gaps, 1-based by position. Shorter than `retryCount` is normal —
   * the retries that run past the end fall back to `cooldownMinutes`. `0` is
   * legal and means "dial again on the next pass".
   */
  retryDelaysMinutes: number[];
  /**
   * Weekdays this campaign dials on, 0 = Sunday … 6 = Saturday.
   *
   * `[]` means EVERY day, not none — the same reading the API has, and the
   * state every campaign created before the field existed is in. Optional
   * because this dashboard deploys ahead of the backend, and absent has to
   * read as unrestricted: the other direction would draw every campaign in the
   * product as dialing on no day at all.
   */
  dialDays?: number[];
  /** Simultaneous calls this campaign may place, 1..10. */
  concurrencyLimit: number;
  /** Slots out of `concurrencyLimit` held for contacts that are on a retry. */
  retryConcurrency: number;
  /**
   * How those reserved slots divide, 0..100: the share that goes to plain
   * retries, with the remainder to promised callbacks and to conversations
   * being picked up after they dropped mid-call.
   *
   * A **floor, not a cap** — whichever side runs out of contacts, the other
   * takes its slots in the same pass, so an hour with no callbacks due dials
   * retries on all of them whatever this says. `0` is the default and sets no
   * floor at all: retries take whatever callbacks and resumes leave, which is
   * the behaviour every campaign had before the field existed.
   */
  retrySharePercent: number;
  /**
   * Whether this campaign books a callback when a call asks for one.
   *
   * Always `true` on anything this dashboard can produce: no form sets it and
   * no payload sends it, and the backend has backfilled every stored `false`.
   * Kept on the type because the API still emits it and a reader may still
   * hold an older campaign — not because anything here should start branching
   * on it again. Whether a callback actually happens is the extraction's
   * answer, which is why the switch went.
   */
  callbackEnabled: boolean;
  /** `column → agent variable`, as the CSV mapper or the manual editor wrote
   *  it. `null` means no mapping, and the agent's own declared variables
   *  apply — which is not the same as `{}`, a mapping that maps nothing. */
  variableMap: Record<string, string> | null;
  /**
   * The extraction key this campaign sorts its leads by, and which of that
   * key's values count as won.
   *
   * Optional because an older backend sends neither, and absent must not read
   * as "does not bucket" on a campaign that does. Editable in every status:
   * membership is computed at read time from what each call extracted, so
   * choosing a key re-reads history rather than changing what any call did.
   */
  leadBucketKey?: string | null;
  wonBuckets?: string[];
  /**
   * The FOLLOW-UP LANE, live since 2026-09-09 and read all over this app.
   *
   * A contact who has answered is not a number that never picked up, and the
   * two get different treatment: `maxGoalFollowUps` is how many more calls
   * somebody gets once they HAVE answered, `followUpDelayHours` is the wait
   * between them, and `maxDialsPerDay` caps how often any contact is rung in
   * one day of the campaign's own timezone. The retry panel beside them still
   * owns the other lane — the number nobody has reached — and its retries are
   * forfeited the moment somebody picks up.
   *
   * **Optional, like every field the backend added after the dashboard first
   * read it.** Vercel serves this app minutes before Render serves the API
   * that sends these, and the error boundary sits at the `(dash)` route
   * group, so one unguarded read of an absent field blanks every campaign
   * page (dashboard #41, hotfixed in #42). Every read goes through `?? default`
   * — never `=== undefined`, which lets an explicit `null` through — and the
   * read-only surfaces say when a value was not sent rather than inventing
   * one: absent is a fact about the deployment, not about the campaign.
   */
  maxGoalFollowUps?: number;
  followUpDelayHours?: number;
  maxDialsPerDay?: number;
  /**
   * The three goal fields still DEPRECATED as of 2026-09-06, none of them read
   * by this dashboard.
   *
   * The engine reads none of the columns behind them either. What replaced
   * each: the ceiling is `dialBudget` in `lib/campaigns/goal.ts`
   * (`retryCount + maxGoalFollowUps + 1`); the resume gap is a fixed three
   * minutes, and its lane has been switched off since 2026-09-08.
   *
   * **They are kept on this type because the API still sends them**, as
   * EFFECTIVE values rather than as the columns hold them: `goalEnabled` is
   * always `true`, `maxTotalDials` is the derived ceiling, and
   * `immediateCallbackMinutes` is `3`.
   *
   * Nothing in this app should start reading them again. The two lane budgets
   * are the fact, and reading `maxTotalDials` instead would work until the day
   * the backend stops sending it.
   *
   * **What counts as a finished conversation lives in the agent's own
   * prompt**, not on the campaign — and never did reach a dial: the block Pineyard
   * manages in the agent's prompt carries one variable, the note the previous
   * call wrote.
   */
  goalEnabled: boolean;
  maxTotalDials?: number;
  immediateCallbackMinutes?: number;
  /** When the scheduler will start this draft, or null when nothing is booked. */
  scheduledStartAt: string | null;
  /**
   * Why the last scheduled start refused, on a draft whose schedule has been
   * cleared. Travels beside `scheduledStartAt` because a start time with no way
   * to see why it did not fire is a campaign that silently did not run.
   */
  scheduleError: string | null;
  /**
   * The counters, maintained with the status change each one describes.
   *
   * `totalContacts` is deliberately not decremented by the sweeps: a contact
   * that was skipped is still on the list somebody uploaded, and it is what the
   * four `outcomes` numbers partition.
   */
  totalContacts: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  startedAt: string | null;
  pausedAt: string | null;
  /**
   * Why the campaign is not dialing, as a sentence to print: the dialer's own
   * reason for a pause, or who pressed pause or stop. Null while running.
   * Optional because the backend deploys behind this dashboard; absent reads
   * as "not known", never as "no reason".
   */
  haltReason?: string | null;
  /** When the campaign stopped running — for a stopped-then-completed campaign
   *  that is when it stopped, not when it was relabelled. */
  completedAt: string | null;
  /**
   * Set by `stop` and never cleared, including by the relabel to COMPLETED.
   * Top-up and callback booking refuse on this column rather than on the
   * status, because a status-keyed rule is a two-click bypass of itself.
   */
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
  contactCount?: number;
  /**
   * The outcome mix, on the list and the detail route alike.
   *
   * The same aggregate on both, deliberately: the detail page used to rebuild
   * these four from `/stats`, whose disposition counts are not filtered to
   * settled contacts, so a contact cooling down between retries was drawn as
   * an outcome *and* as part of the remainder.
   *
   * Optional because an older backend sends none. Absent renders as "Not
   * available", never as an all-zero bar: a bar of nothing claims the campaign
   * reached nobody, which is a measurement we do not have.
   */
  outcomes?: CampaignOutcomes;
  /**
   * Where this campaign's leads landed, on the list and the detail alike.
   *
   * Optional for the same reason `outcomes` is: an older backend sends none,
   * and absent renders as nothing rather than as a campaign whose leads were
   * all unsorted.
   */
  leadBuckets?: CampaignLeadBuckets;
}

/**
 * The lead-bucket readout, computed by the backend at read time out of what
 * each call extracted — never stamped when a call resolved, so a key chosen
 * after the campaign finished still sorts its whole history.
 */
export interface CampaignLeadBuckets {
  /** The key this was sorted by, echoed. Null when the campaign does not
   *  bucket, in which case the rest is empty. */
  key: string | null;
  /** Descending by count. Capped — see `truncated`. */
  buckets: { name: string; count: number }[];
  /** Whether the list above was capped. The totals are complete either way. */
  truncated: boolean;
  /** Contacts whose latest extracting call answered the key. */
  bucketed: number;
  /** Of those, the ones in a bucket the campaign counts as won. Summed over
   *  every bucket, so the cap cannot distort it. */
  won: number;
}

/**
 * The same roster, partitioned by whether the campaign has ever got hold of
 * each lead — which is the question a row in the list is actually scanned for.
 *
 * Three counts and not two, and `notDialed` is the reason. "Not connected" has
 * to mean *we rang and nobody picked up*; a campaign on its first morning whose
 * whole list read "not connected" would be reporting a thousand refusals that
 * never happened.
 *
 * **Optional, because this service deploys behind Vercel and the dashboard
 * routinely ships first.** Absent means an older backend, and the cell falls
 * back to the disposition bar rather than inventing a split out of a figure it
 * does not have — the rule `CampaignStats.waiting` already follows. See
 * `outcome-cell.tsx`.
 */
export interface CampaignConnect {
  /** At least one call that reached a person. */
  connected: number;
  /** Rung at least once, and never reached. */
  notConnected: number;
  /** No dial has ever gone out. Deliberately **not** `undialed` below, which is
   *  scoped to PENDING and splits on a claim stamp rather than on a call that
   *  actually went out. */
  notDialed: number;
}

/**
 * Four numbers that **partition** a campaign's `totalContacts`, which is what
 * makes them drawable as one bar — plus `connect`, a second partition of the
 * same roster answering a different question.
 *
 * The two are **expected to disagree** and neither is derived from the other.
 * `dispositions` keys on where each contact stands *now*, so a lead that had a
 * conversation and was re-armed for a follow-up counts as `inFlight`;
 * `connect.connected` counts what has happened to a contact at any point, so
 * the same lead counts as connected. The list draws the second and states the
 * first in words.
 *
 * `dispositions` is keyed by whatever the platform said, lowercase and raw.
 * Collapsing those into display tiers is this app's job — the backend
 * deliberately does not, so there is only one copy of that rule.
 */
export interface CampaignOutcomes {
  dispositions: Record<string, number>;
  /** On the phone, or mid-journey between dials. */
  inFlight: number;
  /** Never worked at all. */
  undialed: number;
  /**
   * Settled, with nothing recorded about how.
   *
   * **Not the same field as `CampaignStats.settledUnknown`**, which shares its
   * name and counts the opposite: a dialed contact whose reported outcome is
   * outside the nine. This one is contacts with no disposition at all, which
   * is why the list's bar can call it "Outcome not recorded" and the detail
   * page's panel cannot.
   */
  settledUnknown: number;
  /** Optional through the deploy skew — see `CampaignConnect`. */
  connect?: CampaignConnect;
  /**
   * What an inbound-facing campaign has RECEIVED. Present only on INBOUND and
   * BOTH campaigns, and optional through the deploy skew: an older backend
   * sends the four outbound numbers and nothing else, and the inbound row
   * must then say "not available" rather than "no calls".
   */
  inbound?: CampaignInboundOutcomes;
}

/**
 * Calls received, not contacts dialled. `callers` is distinct numbers, so a
 * stranger who rang three times is one caller; `unknownCalls` is calls with no
 * contact attached at read time, which on an INBOUND campaign shrinks as the
 * settle enrols callers. `lastCallAt` is the end of the latest call, or its
 * arrival while it is still open.
 */
export interface CampaignInboundOutcomes {
  calls: number;
  callers: number;
  unknownCalls: number;
  talkSecs: number;
  lastCallAt: string | null;
}

/** The same figures on `/stats`, plus what the calls cost, in display credits. */
export interface CampaignInboundStats extends CampaignInboundOutcomes {
  credits: string;
  /**
   * How many of `calls` Pineyard charged for at all — the denominator of `credits`,
   * which on a campaign holding imported history is not `calls`.
   *
   * `Dhandha Support Inbound` reads `137 calls · 5h 8m · 25.9 credits`, and
   * every one of those is right: 135 of the calls were billed on the Vocobase
   * platform before Pineyard existed and were imported as history, carrying no
   * ledger row here. Read against 137 the credits figure looks broken, which
   * is what this exists to stop.
   *
   * **Optional, and absent must print no denominator at all** — never a zero.
   * The dashboard ships ahead of the backend, so absent is a fact about the
   * deploy and `0 of 137 calls billed here` would be a claim about the
   * business.
   */
  billedCalls?: number;
}

/** One call an inbound-facing campaign received, as `GET .../inbound-calls` lists it. */
export interface CampaignInboundCall {
  id: string;
  fromNumber: string;
  /** The enrolled caller, or null for a stranger the settle has not enrolled. */
  contact: { id: string; name: string | null } | null;
  arrivedAt: string;
  endedAt: string | null;
  durationSecs: number | null;
  disposition: string | null;
  /** The bot's own verdict off the call note; null when it said nothing readable. */
  callOutcome: 'incomplete' | 'stop' | 'completed' | null;
  /** What this call was charged, in display credits; null when never billed here. */
  costCredits: string | null;
  upstreamCallId: string | null;
}

/**
 * When an inbound-facing campaign's calls arrived, as a grid of fixed buckets.
 *
 * **The grid is UTC and carries no time zone, deliberately.** Every IANA offset
 * is a whole multiple of `bucketMinutes`, so one grid answers both of the
 * Overview's charts — today by hour and the fortnight by day — where a
 * server-side fold into local days would answer the second and not the first.
 * The reader assembles its own out of this with `Intl`, which accepts the
 * `Asia/Calcutta` spelling Chrome in India reports where the database carries
 * only `Asia/Kolkata`. `lib/campaigns/inbound-activity.ts` is that fold.
 *
 * `buckets` covers `days + 1` days, not `days`: assembling `days` whole LOCAL
 * days out of a UTC grid needs up to fourteen hours of slack either side of
 * them, and the extra day is that slack rather than a day to draw.
 */
export interface CampaignInboundActivity {
  /** The window the caller asked for, clamped. `buckets` is a day longer. */
  days: number;
  bucketMinutes: number;
  /** ISO, UTC, aligned to a bucket boundary. `buckets[0]` starts here. */
  since: string;
  until: string;
  /** Calls arriving in each bucket, dense, zeros included. */
  buckets: number[];
  /** The agent's own verdict over this window — the same four groups the
   *  Analytics tab draws as a ring inside its own range. */
  outcomes: InboundOutcomeCount[];
  /**
   * When this campaign first answered anybody, **ever**.
   *
   * Lifetime beside a windowed grid, because "nobody rang this fortnight" and
   * "nobody has ever rung this number" want different sentences on the page
   * and a window of zeroes cannot tell them apart.
   */
  firstCallAt: string | null;
}

export interface CampaignInboundCallPage {
  items: CampaignInboundCall[];
  page: number;
  limit: number;
  total: number;
}

export interface CampaignContact {
  id: string;
  status: CampaignContactStatus;
  /**
   * Retries CONSUMED, not dials made. A callback adds a dial without moving
   * this, so it is never labelled "calls made" — a contact with one booked
   * callback and one first call still reads `0`.
   */
  attempts: number;
  lastAttemptAt: string | null;
  /** When this contact may be dialed again. Also the armed-callback instant. */
  nextEligibleAt: string | null;
  /** When somebody asked to be called back, or null. */
  callbackAt: string | null;
  callbackCount: number;
  /**
   * A promise this contact is still owed, resolved by the backend — and now
   * `armKind === 'CALLBACK'` rather than a reading of the two instants. It
   * narrowed when it moved: an immediate resume used to arm the pair to reach
   * the callback lane, so a dropped call was counted here as a callback
   * somebody had asked for.
   */
  callbackPending: boolean;
  /**
   * Why this contact's clock is set. Optional because an older backend sends
   * none, and absent must leave every surface on what it derived before rather
   * than reading as `FRESH` — which would relabel a promise.
   */
  armKind?: ContactArmKind;
  /** The normalised outcome of the last dial, lowercase. Null before any. */
  disposition: string | null;
  answeredBy: string | null;
  /**
   * Follow-ups consumed after partly collected conversations. A third
   * counter beside `attempts` and `callbackCount` — none of the three is
   * "calls made" on its own. Optional because an older backend sends none.
   */
  followUpCount?: number;
  /**
   * Whether the last conversation was marked complete by the time this contact
   * settled — the agent's own call-outcome word, judged against its own
   * prompt rather than against anything the campaign holds. `null` is two
   * honest states — follow-ups off on the campaign, or not yet settled — and
   * the campaign's own `goalEnabled` tells them apart.
   */
  goalAchieved?: boolean | null;
  /**
   * What Pineyard knows about this contact's goal, on the contacts-page rows
   * alone. `null` on a campaign with no goal, and on a goal contact nobody
   * has dialled yet — both are "there is nothing to show", which is the
   * truth, and neither may be dressed up as progress against a goal.
   *
   * `memory` is the rolling paragraph the agent rewrites after every
   * conversation and `null` until one happens; `lastCallNote` is derived by
   * Pineyard from the outcome of every attempt, silences included, so it is always
   * a sentence; `goalMissing` reads `null` on every contact under the
   * call-note contract — the key that fed it is no longer asked for, and the
   * column is kept so an older campaign's stored lines still render. A block
   * that never shows it is the feature, not a fetch that failed.
   */
  goal?: {
    memory: string | null;
    lastCallNote: string;
    goalMissing: string | null;
  } | null;
  lastSessionId: string | null;
  createdAt: string;
  contactId: string;
  phone: string;
  name: string | null;
  email: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  /**
   * What this person has CALLED IN, on an inbound-facing campaign. Absent on
   * an OUTBOUND campaign and on an older backend; never zeroed by the reader.
   */
  inbound?: { calls: number; talkSecs: number; lastCallAt: string | null };
  /** Optional: an older backend sends none, and absent reads as not-API. */
  source?: CampaignContactSource;
}

/**
 * One offset page of a campaign's contacts.
 *
 * Offset, not a cursor: the backend's cursor was resolved before its `where`,
 * so a cursor id positioned a page inside another campaign's rows, and the
 * queue views sort on instants a row id cannot page.
 */
export interface CampaignContactPage {
  contacts: CampaignContact[];
  total: number;
}

export interface CampaignStats {
  total: number;
  /** Present on inbound-facing campaigns served by a backend that computes it. */
  inbound?: CampaignInboundStats;
  /**
   * Every status, zero-filled. A missing key would render as an absence.
   *
   * Required, and meant literally: the route seeds all seven from
   * `CONTACT_STATUSES` before it reads a row, so a status nothing is in comes
   * back as `0` rather than not at all. Readers index it directly — a `?.` or
   * a `?? 0` here would be defending against a payload the endpoint has never
   * been able to send, and defensive code against an impossible state reads
   * as evidence the state is possible.
   */
  byStatus: Record<CampaignContactStatus, number>;
  /**
   * PENDING, split by whether the contact has ever been dialed. Optional
   * because an older backend sends neither half, and absent is not zero.
   *
   * PENDING is the one status that means two unrelated things, and reading it
   * as one number is what made a working goal campaign look idle: a contact
   * nobody has called yet and a contact cooling down between dials — or owed
   * a callback, or going back for the rest of a goal — sit in the same
   * bucket, and only the second group is evidence the campaign is working.
   *
   * `betweenCalls` is `attempts > 0 OR callbackCount > 0 OR followUpCount > 0`
   * — all three counters, because each one on its own proves a dial happened
   * and no one of them counts every dial. `attempts` is retries CONSUMED, a
   * booked callback moves only `callbackCount`, and a goal follow-up moves
   * only `followUpCount`, so a contact re-armed by any of the three would read
   * as never called if the split were taken off `attempts` alone.
   *
   * The two halves sum to `byStatus.PENDING`. They are a split of it, never a
   * fifth and sixth place a contact can be.
   */
  waiting?: { neverCalled: number; betweenCalls: number };
  /**
   * The nine canonical outcomes, zero-filled, counted over contacts that
   * **reached a call** — so it deliberately does not sum to `byStatus`.
   *
   * No status filter: the route groups every contact on the campaign by its
   * `disposition` and drops the nulls, so a contact re-armed to PENDING after
   * a conversation is counted here. That is what makes this the honest
   * dial-side figure and `campaign.outcomes` the settled-only one.
   *
   * Required, and zero-filled like `byStatus`. Only the *nine* are guaranteed
   * keys, so a lookup outside them still needs `?? 0`.
   */
  dispositions: Record<string, number>;
  /**
   * Dialed, with a disposition **outside the nine** — never one with no
   * disposition at all.
   *
   * The route groups every contact by `disposition`, drops the null group
   * explicitly ("a contact nothing has dialled has no outcome to report,
   * which is a different thing from one whose outcome we do not recognise"),
   * and sums whatever is left over. So this is the same no-status-filter
   * population as `dispositions`, and it is a real reported outcome that this
   * build has no word for.
   *
   * **Not the same field as `CampaignOutcomes.settledUnknown`**, which shares
   * its name and means the opposite: settled contacts whose disposition is
   * null. The campaigns list reads that one and calls it "Outcome not
   * recorded"; this one is rendered as "Another outcome". Do not unify them.
   */
  settledUnknown: number;
  /** Contacts still owed a callback somebody asked for. */
  callbacksPending: number;
  /** Dials placed over the campaign's life — attempt rows, so a first dial and
   *  a callback each count once. Optional: this dashboard deploys ahead of the
   *  API, and absent must read as unmeasured rather than as a campaign that
   *  placed no calls. */
  totalAttempts?: number;
  /**
   * Leads this campaign has had a conversation with, over its life.
   *
   * **Not the reached tier of `dispositions` summed**, and the difference is
   * the point of the field existing. Those groups key on each contact's LAST
   * dial, so the tier falls when a follow-up lands in voicemail; this counts
   * contacts with at least one attempt that reached somebody, which nothing a
   * later dial does can reduce. Expect it to be the larger of the two on any
   * campaign that follows people up — they are answers to different questions
   * and the panel captions say so.
   *
   * The same number as `CampaignLifetime.reached` on the analytics report,
   * from the same backend filter.
   *
   * **Nothing on the Overview reads this any more.** The metric strip drew it
   * as "Reached a person" until the four tiles that strip carries were chosen
   * explicitly, and the Analytics tab's own `lifetime.reached` is the only
   * surface that renders the count now. It stays published and stays typed
   * here — the field is the backend's rather than any one component's, and a
   * type that dropped it would have to re-derive it the next time a surface
   * wants the sentence.
   *
   * Optional for the usual deploy-ordering reason.
   */
  reached?: number;
  /** Over completed contacts; null when none have a duration. */
  avgDuration: number | null;
  /** Display credits, from the ledger. A decimal string, never a number. */
  totalCredits: string;
  /** Optional for the same reason it is on `Campaign`: an older backend sends
   *  none, and absent is not "this campaign sorted nothing". */
  leadBuckets?: CampaignLeadBuckets;
  /**
   * The goal readout. `null` on a campaign with no goal — never a zeroed
   * block, which would draw a tile claiming a goal nobody set was achieved
   * by nobody. Optional because an older backend sends neither.
   */
  goal?: CampaignGoalStats | null;
  /**
   * What the dispatcher is doing right now.
   *
   * **Optional, and typed that way at last.** It was declared required while
   * every reader on the page guarded it anyway — `overview-tab.tsx` gates both
   * the banner and the account figures on truthiness, and the metric strip
   * reads it through `?.` — because an older backend sends no block at all and
   * JSON can carry an explicit `null`. A required declaration made those
   * guards read as superstition and forced the one place that needs a `null`
   * branch to annotate its way around the type. The wire has never agreed with
   * the old declaration; this is the declaration catching up.
   */
  dialer?: CampaignDialerState;
}

/**
 * How the goal is going, over this campaign's **settled** contacts.
 *
 * `achieved` partitions the contacts the queue is finished with — anything
 * that is not PENDING, QUEUED or CALLING. Every one of its three numbers is
 * therefore a settled contact, `pending` included: that one is settled with
 * **no verdict** — excluded, swept, or failed without ever connecting. It is
 * emphatically not "still in play". A contact genuinely still in play is left
 * out of this aggregate altogether and lives only in `byStatus`, so a surface
 * wanting that figure adds PENDING, QUEUED and CALLING there.
 *
 * Counts alone. The goal used to travel with them, back when it was prose the
 * operator had written and the card could name what was being chased; there is
 * no text to carry now, and what counts as a finished conversation is in the
 * agent's prompt rather than on the campaign. There is nothing per-field to
 * distribute either: the verdict is one judgement the agent makes about the
 * whole conversation, not a tally of boxes ticked.
 */
export interface CampaignGoalStats {
  /** All three over settled contacts. `pending` is settled with no verdict —
   *  never a contact the campaign has still to call. */
  achieved: { achieved: number; notAchieved: number; pending: number };
}

/**
 * One contact's whole history on one campaign.
 *
 * `attemptsRecorded: false` means specifically "dialled, and the per-attempt
 * rows are gone" — never "queued, never dialled". An empty timeline must not
 * read as "nothing happened" for somebody who was called.
 */
export interface CampaignContactJourney {
  campaign: {
    id: string;
    name: string;
    retryCount: number;
    cooldownMinutes: number;
    retryDelaysMinutes: number[];
  };
  contact: JourneyContact;
  attemptsRecorded: boolean;
  /** The only way a live dial appears. Not an event — it has not finished. */
  inFlight: {
    attemptNo: number;
    sessionId: string | null;
    fromNumber: string | null;
    startedAt: string;
  } | null;
  /** Oldest first. */
  events: JourneyEvent[];
  /**
   * The goal as it stands for this contact, or `null` on a campaign with no
   * goal — which is how the dialog tells the feature being off from a goal
   * with nothing collected. Optional because an older backend sends neither.
   */
  goal?: JourneyGoal | null;
  /**
   * This campaign's do-not-call entry for this phone, or `null` when there is
   * none. Scoped to the campaign, not the workspace: somebody who asked one
   * campaign to stop calling has not asked every campaign to, and a second
   * campaign may still dial the number. Permanent within that scope — it
   * outlives this contact row — which is why it travels beside the journey
   * rather than as one more status.
   */
  optOut?: { reason: string | null; listedAt: string } | null;
}

export interface JourneyGoal {
  /** `null` until the contact settles; then the agent's verdict on it. */
  achieved: boolean | null;
  /** Follow-ups consumed so far. */
  followUpCount: number;
  /** What the agent has learned across every conversation, as it last
   *  rewrote it. `null` before the first conversation — never `''`, which
   *  would read as an agent that listened and learned nothing. */
  memory: string | null;
  /** Pineyard's own one-line record of how the last attempt went, written for
   *  every attempt including the ones nobody answered. Always present. */
  lastCallNote: string;
  /** The last "still needed" line the agent gave. `null` on everything
   *  recorded under the call-note contract, which no longer asks for one; kept
   *  so an older campaign's stored lines still render. */
  goalMissing: string | null;
}

/**
 * How a dial came to be placed, stamped when it was claimed — one word per
 * `ContactArmKind`, because the arm is what chose the contact out of the
 * queue. `null` on rows from before the stamp existed, and those fall back to
 * saying nothing.
 */
export type AttemptKind = 'fresh' | 'retry' | 'callback' | 'follow_up' | 'resume';

/**
 * What the agent said should happen next, at the end of one conversation.
 *
 * The agent decides; Pineyard's caps, dial window and do-not-call list are applied
 * on top and always win — so a row showing `call_again` past the follow-up
 * budget settled instead, and that is not a contradiction.
 */
export type NextAction = 'done' | 'call_again' | 'call_back_at' | 'stop';

export interface JourneyContact {
  campaignContactId: string;
  contactId: string;
  name: string | null;
  phone: string;
  email: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  status: CampaignContactStatus;
  disposition: string | null;
  answeredBy: string | null;
  /** Retries consumed, not dials made. */
  attempts: number;
  nextEligibleAt: string | null;
  callbackAt: string | null;
  callbackCount: number;
  callbackPending: boolean;
  /** Why this contact's clock is set, when the journey response carries it —
   *  the same field, and the same absent-means-derive-as-before rule, as on
   *  `CampaignContact`. */
  armKind?: ContactArmKind;
  /** Display credits, as a decimal string. */
  creditsUsed: string;
  lastSessionId: string | null;
  lastAttemptAt: string | null;
  addedAt: string;
}

export type JourneyEvent =
  | JourneyAttempt
  | JourneyCooldown
  | JourneyCallbackDue
  | JourneyResumeDue
  | JourneyInboundCall;

export interface JourneyAttempt {
  kind: 'attempt';
  attemptNo: number;
  /** Verbatim upstream text, never an enum — the normalised copy is on the
   *  contact. */
  disposition: string | null;
  answeredBy: string | null;
  fromNumber: string | null;
  startedAt: string;
  resolvedAt: string | null;
  durationSecs: number | null;
  /** What was charged — or, when `shortfall`, what was owed and never taken.
   *  The flag travels beside it so the amount is never read as a bill. */
  costCredits: string | null;
  shortfall: boolean;
  /** The platform's own code and message when IT ended the dial. Never
   *  rendered — `failureReason` is the reading. */
  errorCode?: string | null;
  errorMessage?: string | null;
  /** Why this dial produced nothing, in the backend's words for a customer.
   *  Null when the outcome speaks for itself; absent on an older backend. */
  failureReason?: string | null;
  sessionId: string | null;
  /** The handle the recording route takes — it resolves the call id, not the
   *  session id, so playback must be requested with this. */
  callId: string | null;
  /**
   * Whether this attempt carried audio, not merely whether an upstream id was
   * stamped on it.
   *
   * It used to mean existence only, and that offered "Play recording" on calls
   * that never connected: a refused launch, a blocked number and a carrier
   * failure all record an upstream id against zero seconds. The backend now
   * requires the call to have carried audio, so a `false` here is the honest
   * answer for every one of those rather than a player the reader presses and
   * learns nothing from.
   *
   * `true` is still not a promise. The recording route answers 404 for a call
   * the platform did not keep, and that is "unavailable" — a fact about the
   * recording, never an error to report.
   *
   * **Nothing on this surface renders from it any more.** It gated a Play
   * affordance on the collapsed row, and that affordance is gone: the player
   * lives inside the opened attempt, which has the call's own
   * `recordingAvailable` and does not need a guess. Kept on the type because
   * the journey route still sends it.
   */
  hasRecording: boolean;
  /** How this dial came to be placed. `null` on rows from before the stamp
   *  existed, and the row then claims nothing rather than guessing. */
  attemptKind?: AttemptKind | null;
  /**
   * The agent's verdict on this attempt, and the callback note it took, when
   * either exists. Absent on a non-goal campaign and on an attempt the
   * webhook has not recorded yet; both read as "no goal context", which is
   * the truth.
   */
  goal?: {
    /** `null` for a log entry from before the kind stamp existed, or one
     *  carrying a word outside the vocabulary — the row then claims nothing
     *  about how the dial came to be placed. */
    kind: AttemptKind | null;
    /**
     * What the agent said should happen after this call. `null` is "no
     * verdict" — the extraction was absent, failed, or unreadable — and is
     * never rendered as a guess: Pineyard treats it as a follow-up and the row
     * says so.
     */
    nextAction: NextAction | null;
    /** The agent's reason, in its own words. `null` when it gave none. */
    reason: string | null;
    callbackNote?: string;
  };
}

/**
 * The wait between two dials.
 *
 * Both numbers are reported because they routinely disagree in the honest
 * direction — the sweep runs on an interval, so a served gap is normally a
 * little longer than the one configured.
 *
 * `scheduledMinutes` is **null as soon as this contact has booked a callback**:
 * a callback takes the next attempt number without consuming a retry, so the
 * attempt ordinal and the retry index diverge and any gap printed here would
 * name the wrong rung of the ladder.
 */
export interface JourneyCooldown {
  kind: 'cooldown';
  from: string;
  to: string;
  servedMinutes: number;
  scheduledMinutes: number | null;
}

/** A promise somebody is still owed. Emitted only while it is live, and only
 *  for a contact armed `CALLBACK` — a time a person actually named. */
export interface JourneyCallbackDue {
  kind: 'callback_due';
  at: string;
}

/**
 * A call the campaign ANSWERED, not one it placed.
 *
 * It is not a `JourneyAttempt` and it deliberately carries **no `attemptNo`**.
 * Inbound calls live in `CampaignInboundCall` rather than `CallAttempt`
 * precisely because `attemptNo` is the dial mutual-exclusion token, and a
 * synthetic ordinal here would be a lie that spreads to every reader of the
 * ladder. The timeline row says "Inbound call", never "Attempt N".
 *
 * Its absence from this union is what let the dashboard render one as a failed
 * outbound dial for the whole of #77's life: the union had four members, so
 * `TimelineRow`'s fall-through to `<AttemptRow>` typechecked for an event that
 * has neither an ordinal nor a `startedAt`.
 */
export interface JourneyInboundCall {
  kind: 'inbound_call';
  /** Constant, and carried so the row never has to infer the direction from
   *  the absence of a field. */
  direction: 'inbound';
  /** `arrivedAt` — the moment the phone rang. There is no `startedAt` on an
   *  inbound call and nothing here may fall back to one. */
  at: string;
  /** Null while the call is still open; the length is unknown until settle. */
  endedAt: string | null;
  durationSecs: number | null;
  /** Verbatim upstream text, as on an attempt. */
  disposition: string | null;
  /** The number that called US. Never rendered as "Dialed from". */
  fromNumber: string;
  sessionId: string | null;
  /**
   * `PhoneCall.id`, which is what the call and recording routes resolve —
   * NOT the carrier's `provider_call_id`. Null on the imported history and on
   * everything settled before the column existed, and a null here is why such
   * a row opens nothing rather than a panel that can only spin.
   */
  callId: string | null;
  hasRecording: boolean;
  /** Display credits, as a decimal string. Null for a call never billed by
   *  Pineyard — the imported history was charged on the platform. */
  costCredits: string | null;
}

/**
 * A dropped conversation waiting to be picked back up. Emitted only while it
 * is live, and only for a contact armed `RESUME`.
 *
 * Its own kind rather than a flag on `callback_due`, because the row's whole
 * job is to say who chose the time: this one Pineyard chose, minutes after the
 * call cut out, and the agent was told to write `null` for a requested time.
 */
export interface JourneyResumeDue {
  kind: 'resume_due';
  at: string;
}

/**
 * Putting contacts onto an existing campaign. Exactly one branch — the endpoint
 * refuses a body carrying two, because which one it meant would be a guess.
 */
export type TopupRequest =
  | { contactIds: string[] }
  | { tagFilter: string[] }
  | { selectAll: true; search?: string };

export interface TopupResult {
  added: number;
  /** Already on this campaign. Never re-inserted, and never summed with
   *  `added` — they overlap in the reader's head and not in the data. */
  duplicates: number;
  /** A finished campaign was re-opened to PAUSED, holding just these. */
  reopened: boolean;
  /** Set only when the match was larger than one request may carry, so the
   *  page can say "10,000 of 42,000" rather than silently adding a prefix. */
  totalMatching?: number;
  warning?: string;
}

/** A contact in the workspace's library, which outlives every campaign. */
export interface WorkspaceContact {
  id: string;
  phone: string;
  name: string | null;
  email: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspaceContactPage {
  contacts: WorkspaceContact[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * What the dialer is doing with this campaign right now.
 *
 * Every field here exists to answer one question a reader actually asks —
 * "why is this not calling anybody" — with a fact rather than a shrug.
 */
export interface CampaignDialerState {
  /** False on a deployment where outbound calling is switched off entirely. */
  enabled: boolean;
  inFlight: number;
  campaignConcurrency: number;
  accountInFlight: number;
  accountConcurrency: number;
  /** Display credits, as a decimal string. Never parsed into a float. */
  spendCredits: string;
  window: CampaignWindowState;
}

/**
 * Three states, not two.
 *
 * `closed` is the campaign working exactly as configured and carries when it
 * next opens. `incomplete` is a window that is not a window — one end without
 * the other, or hours with no timezone — which the backend fails closed on.
 * Collapsing them would tell a reader to wait for a campaign that will never
 * start on its own.
 */
export type CampaignWindowState =
  | { state: 'open' }
  | { state: 'closed'; opensAt: string }
  | { state: 'incomplete' };

/** One dial of one contact. */
export interface CallAttempt {
  id: string;
  attempt_no: number;
  status: 'QUEUED' | 'RINGING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'ABANDONED';
  /** Free text from whichever carrier placed the call. Never an enum here. */
  disposition: string | null;
  upstream_status: string | null;
  answered_by: string | null;
  /** The carrier's raw hangup cause. Deprecated by the platform as of
   *  2026-09-15 (slated for removal in its next release); read `end_reason`
   *  first and treat this as a diagnostic that may go null. */
  hangup_cause: string | null;
  /** The platform's own token for how the call ended (`CUSTOMER_HUNG_UP`,
   *  ...). Never rendered — `end_reason` is the reading. Optional for the
   *  deploy skew; absent means an older backend. */
  end_call_reason?: string | null;
  /**
   * How the call ended, as a sentence the backend wrote for a customer to
   * read. Null when the platform did not say. Optional for the deploy skew;
   * absent means an older backend. Reserved for the attempts feed — no
   * attempt-row consumer renders it yet.
   */
  end_reason?: string | null;
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
  duration_secs: number | null;
  /** On a shortfall this is what was OWED, which is why `shortfall` travels
   *  beside it rather than being inferred from the number. */
  cost_credits: string | null;
  shortfall: boolean;
  launch_error: string | null;
  /** The platform's own code and message when IT ended the dial. Never
   *  rendered — `failure_reason` is the reading. */
  error_code?: string | null;
  error_message?: string | null;
  /**
   * Why this dial produced nothing, as a sentence the backend wrote for a
   * customer to read. Null when the outcome speaks for itself. Optional for
   * the deploy skew; absent means an older backend, and the row then says
   * only what it always said.
   */
  failure_reason?: string | null;
  contact: { phone: string; name: string | null } | null;
}

export interface CallAttemptPage {
  items: CallAttempt[];
  page: number;
  limit: number;
  total: number;
}

/**
 * An agent as a workspace sees it.
 *
 * `id` is the platform-side row id; the upstream agent id stays in the
 * backend. Nearly every field is nullable because real agents leave much
 * unconfigured, and the UI must show "Not set" rather than invent a value.
 */
/** How many personas an agent has. `BI` is the one with two. */
export type AgentDirection = 'UNI' | 'BI';

export interface Agent {
  id: string;
  name: string;
  agent_type: string | null;
  /**
   * Whether this agent has an inbound face and can therefore answer calls.
   * Optional per the deploy-skew rule — absent from an older backend, read as
   * `?? false` so an agent is treated as unable to answer until the backend
   * says otherwise, never the other way.
   */
  inbound_enabled?: boolean;
  /**
   * Whether the agent is edited as one persona or two.
   *
   * Pineyard's own column, not the platform's. `inbound_enabled` beside it says
   * whether a face EXISTS upstream; this says how it is written. The two can
   * legitimately disagree — staff can disable a face on the platform directly
   * — so the page reads the mode from here and gates the inbound EDITOR on
   * `inbound_enabled`.
   *
   * **Typed `unknown`, not `AgentDirection`.** For one release the backend
   * still answers `OUTBOUND` / `INBOUND` / `BOTH`, so a field typed as the new
   * pair would be a type that lies about what arrives. Every reader goes
   * through `readDirection` in `lib/agents/direction.ts`, which is what makes
   * the skew a mapping at one boundary instead of a guard at each use.
   */
  direction?: unknown;
  status: string | null;
  /** Resolved voice name when the catalogue had one, else the raw voice id. */
  voice: string | null;
  language: string | null;
  document_count: number | null;
  last_synced_at: string | null;
}

export interface AgentDetail extends Agent {
  /** The catalogue id of the agent's voice; `voice` above is its resolved name.
   *  The config snapshot does not repeat it on the live platform. */
  voice_id?: string | null;
  /** Pre-call variable names the prompt refers to. */
  variables: string[];
  /** Configuration fields the backend allows a workspace to see. */
  config: Record<string, unknown> | null;
  /**
   * The inbound face's configuration, present only on a read that asked for it
   * with `?include=inbound`, and `null` when the face was never enabled.
   *
   * Shaped exactly like `config` — the backend projects both through the same
   * allow-list — plus `voice_id` and `variables`, which sit outside it.
   *
   * `undefined` and `null` are different answers and must not be collapsed:
   * `undefined` means nobody asked, `null` means there is no face. Treating
   * the first as the second would render an empty editor over a real config
   * and overwrite it on save.
   */
  inbound?: Record<string, unknown> | null;
}

/** Outcome of a workspace refresh. `skipped` means a cooldown was in effect. */
export interface AgentSyncResult {
  synced: number;
  failed?: number;
  skipped?: boolean;
}

/**
 * The fields the platform accepts on create.
 *
 * Exactly the platform's own list — nothing here is invented, and a control
 * for a field the API would ignore would report success and change nothing.
 */
export interface CreateAgentInput {
  agent_name: string;
  prompt: string;
  voice_id: string;
  agent_type: 'inbound' | 'outbound';
  intro_message?: string | null;
}

/**
 * One named destination the agent's transfer tool may pick between mid-call.
 *
 * `key` is what the model sees and must be unique across the catalogue;
 * `llmDescription` is what it chooses on, and is required — with nothing but
 * the key to go on, picking the wrong branch is the failure this exists to
 * prevent. `number` is E.164, or a `{{template}}` filled in at call time.
 */
export interface TransferDestination {
  key: string;
  label: string;
  number: string;
  llmDescription: string;
}

/** The platform's cap, restated so the editor can say so before a save fails. */
export const MAX_TRANSFER_DESTINATIONS = 20;

export type ExtractionType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'date'
  | 'datetime';

export const EXTRACTION_TYPES: ExtractionType[] = [
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'date',
  'datetime',
];

/** One field pulled out of a finished call. */
export interface ExtractionKey {
  name: string;
  type: ExtractionType;
  description?: string;
  /** Marks the field as choosable as a campaign's lead bucket. Only a marked
   *  field is offered a pinned answer list, because that is the only place one
   *  is read. */
  analytics?: boolean;
  /**
   * The answers this field is pinned to, in the order the readout shows them.
   * Absent or empty is a real and different choice: the buckets become
   * whatever values actually came back.
   */
  values?: string[];
}

/**
 * Post-call extraction, as the platform stores it.
 *
 * `inlineEnabled` is **not** the same switch as the agent's
 * `extraction_enabled`: that one says the feature is on for this agent at all,
 * this one says the extraction runs at the end of each call.
 */
export interface ExtractionConfig {
  prompt: string;
  keys: ExtractionKey[];
  includeToolLogs?: boolean;
  inlineEnabled: boolean;
}

export const MAX_EXTRACTION_PROMPT_CHARS = 50_000;

/**
 * The analysis prompt every agent gets.
 *
 * The platform requires the **field** and nothing about its contents — the
 * schema is a plain string with a maximum and no minimum, so an empty prompt
 * saves cleanly. That is why a default is needed rather than why one is
 * allowed: the fields below the prompt say what to pull out, so what is left
 * for it to do is name the task, and an agent saved with an empty one hands
 * the extraction model no task line at all. It was a 50,000-character box
 * asking every operator to author the same sentence.
 *
 * There is no editor for it any more. A stored prompt somebody already wrote
 * is kept and sent back untouched: this is the value used when there is none,
 * not a value written over what is there.
 */
export const DEFAULT_EXTRACTION_PROMPT = 'Extract the following variables';
export const MAX_EXTRACTION_KEYS = 50;
export const MAX_EXTRACTION_KEY_DESCRIPTION_CHARS = 2000;
export const MAX_EXTRACTION_KEY_VALUES = 40;
export const MAX_EXTRACTION_KEY_VALUE_CHARS = 100;
export const MAX_DESTINATION_LABEL_CHARS = 100;
export const MAX_DESTINATION_KEY_CHARS = 40;
export const MAX_DESTINATION_DESCRIPTION_CHARS = 500;

/** Reserved by the platform for campaign calls; nobody may newly define it. */
export const RESERVED_EXTRACTION_KEY = 'callback_at';

/**
 * Everything a workspace may change after creation.
 *
 * All optional, and only the changed keys are ever sent: the backend applies a
 * partial update, so two people editing different fields do not overwrite each
 * other. `language`, `status` and `document_count` are absent because the
 * platform does not accept them — `language` follows the voice, the rest are
 * platform-managed.
 */
export interface UpdateAgentInput {
  /**
   * The agent's declared per-call variables.
   *
   * Sent only when a save registers something new. The write replaces the
   * whole list, so carrying it on every save would rewrite the agent's
   * variables with a copy of themselves — and overwrite anything added
   * elsewhere since this page loaded.
   */
  variables?: string[];
  agent_name?: string;
  prompt?: string;
  voice_id?: string;
  agent_type?: 'inbound' | 'outbound';
  intro_message?: string | null;
  spoken_languages?: string[];
  enable_recording?: boolean;
  user_idle_enabled?: boolean;
  extraction_enabled?: boolean;
  max_call_duration_secs?: number | null;
  voicemail_detection_enabled?: boolean;
  screener_handling_enabled?: boolean;
  voicemail_message?: string | null;
  end_call_enabled?: boolean;
  end_call_message?: string | null;
  end_call_instructions?: string | null;
  transfer_enabled?: boolean;
  transfer_number?: string | null;
  /**
   * The named catalogue. `null` clears it; `[]` says it was configured and
   * emptied — different values, and the editor depends on the difference. When
   * it is non-empty the platform prefers it over `transfer_number`.
   */
  transfer_destinations?: TransferDestination[] | null;
  transfer_message?: string | null;
  transfer_instructions?: string | null;
  /** Update only — the platform's create route does not read it. */
  extraction_config?: ExtractionConfig | null;
}

export interface Voice {
  id: string | null;
  name: string | null;
  description: string | null;
  /** The picker groups by this. An agent's own `language` follows the voice
   *  it is given, which is why there is no separate language control. */
  language: string | null;
  gender: string | null;
  /** The platform's voice tier. Shown as a badge; nothing here gates on it. */
  tier: string | null;
}

/*
 * The live sub-resources. The backend rebuilds each row to an allow-listed
 * shape rather than proxying what the voice platform sent, so these interfaces
 * are the whole contract.
 */

/** Sync state as the platform reports it. `null` means the state could not be
 *  read — distinct from "synced", and rendered as such. */
export type DocumentSyncStatus = string | null;

export interface AgentDocument {
  id: string | null;
  name: string | null;
  description: string | null;
  type: string | null;
  status: string | null;
  file_size: number | null;
  mime_type: string | null;
  linked_at: string | null;
  sync_status: DocumentSyncStatus;
  synced_at: string | null;
  sync_error: string | null;
  /** False for a source attached outside this workspace. Shown, not hidden —
   *  hiding it would make the knowledge base look smaller than it is. */
  removable: boolean;
}

export interface AgentFunction {
  id: string | null;
  name: string | null;
  description: string | null;
  method: string | null;
  url: string | null;
  timeout: number | null;
  error_message: string | null;
  enabled: boolean | null;
  /** Names only. A header **value** is write-only: it is sent on create and
   *  update and never returned, so there is nothing to render. */
  header_keys: string[];
  started_messages: string[];
  input_schema: FunctionSchemaField[];
  output_schema: FunctionSchemaField[];
}

export interface FunctionSchemaField {
  name: string | null;
  type: string | null;
  description: string | null;
}

export interface FunctionInput {
  name: string;
  description: string;
  url: string;
  timeout?: number;
  error_message?: string;
  headers?: { key: string; value: string }[];
}

/**
 * Bound integrations. These fields are camelCase while the rest of the agent
 * API is snake_case — that is the upstream shape, recorded here rather than
 * smoothed over, so a reader is not surprised by it later.
 *
 * The list is narrowed to connections this workspace owns before it leaves the
 * backend, so `providerEmail` is only ever this workspace's own.
 */
export interface AgentTool {
  toolSlug: string | null;
  toolName: string | null;
  enabled: boolean | null;
  connectionStatus: string | null;
  providerEmail: string | null;
  /**
   * Whether this workspace owns the connection behind the row. A tool the
   * Pineyard team bound stays on the list — the agent really calls it — but with
   * `owned: false` and its `providerEmail` withheld, and nothing about it can
   * be changed from here. A row with no connection behind it at all — a
   * built-in — is `owned: true`.
   *
   * Optional, never null: the backend always sends a boolean, and the only
   * way it is absent is a deploy where this app is ahead of the backend that
   * added it. Typing it `| null` invited a third case the contract does not
   * have.
   */
  owned?: boolean;
}

/**
 * A pre-call or post-call action configured on the platform.
 *
 * Two shapes behind one interface, told apart by `owned`. A row this
 * workspace configured arrives in full — its source, its input template and
 * its conditions — because it is the workspace's own to read and change. A
 * row Pineyard staff bound keeps the old summary: what runs, when, and which
 * variables it supplies, and nothing about somebody else's configuration.
 */
export interface LifecycleHook {
  id: string | null;
  /** `pre_call` or `post_call`. */
  stage: string | null;
  position: number | null;
  name: string | null;
  /** A label like `google_sheets · lookup_row`, or `function`. */
  source: string | null;
  /** The name this action's result is exposed under. **Deliberately not
   *  rendered**: the backend folds it into `supplies`, so printing it beside
   *  them would state the same fact twice — and two renderings of one fact
   *  eventually disagree. Kept on the type because the payload carries it. */
  expose_as: string | null;
  /** Variable names this action feeds into the call. Carries the expose-as
   *  name folded in alongside the declared fields; subtract `expose_as` to get
   *  the flattened columns on their own. */
  supplies: string[];
  /**
   * Whether this action's configuration enumerates the fields it produces.
   *
   * Optional because this app deploys ahead of the backend. **Absent must read
   * as false**, which the registry treats as "cannot confirm" — the one
   * direction that neither hides a real typo behind a confident pill nor
   * paints every working reference as an error.
   */
  declares_fields?: boolean;
  /** When true, a failure of this action blocks the call. */
  required: boolean | null;
  timeout_ms: number | null;
  enabled: boolean | null;
  /**
   * Whether this workspace configured the action, and so may change it.
   *
   * A row bound by Pineyard staff to a pool connection stays on the list — the
   * agent really runs it — but carries none of the fields below and every
   * write to it 404s `RESOURCE_NOT_FOUND`, exactly as on the tools tab.
   *
   * **Optional, and absent must read as NOT owned.** This app deploys ahead
   * of the backend, so an absent flag is a payload from before ownership
   * existed — when every row was staff configuration. Reading it as owned
   * offers edit affordances whose every use fails.
   */
  owned?: boolean;
  /** Present on owned tool rows. `source` is these two, rendered. */
  tool_slug?: string;
  tool_fn?: string;
  /** Present on owned function rows. */
  function_id?: string;
  /**
   * The action's configuration, as the platform stores it — the sheet it
   * reads, the columns it maps, the email it sends. Withheld on unowned rows
   * because it is then somebody else's configuration; per-source shapes are
   * in `lib/actions/catalog.ts`.
   */
  input?: Record<string, unknown>;
  /**
   * Template paths that must render non-empty for this action to run at all;
   * otherwise it is skipped and logged as `SKIPPED`. Post-call only.
   *
   * This is what lets an agent that books a callback on one call in five stop
   * erroring on the other four.
   */
  skip_unless?: string[];
}

/** One side of an agent: its outbound configuration, or its inbound face. */
export type AgentSide = 'outbound' | 'inbound';

/**
 * One run of one action, as the platform logged it.
 *
 * The only thing on the Variables & actions tab that says whether any of the
 * configuration above it actually WORKS — everything else describes intent.
 *
 * Nothing is stored on this side: the platform keeps a 30-day window and these
 * are read through it, so an empty list is a fact about the window rather than
 * about the agent.
 */
export interface ActionRun {
  id: string | null;
  /** `google_sheets`, `google_calendar`, `gmail` — or null for a function. */
  tool_slug: string | null;
  /** `pre_call_<fn>` or `post_call_<fn>`. The stage prefix is how the panel
   *  groups these; the remainder names the action. */
  fn: string | null;
  /** `OK | UPSTREAM_ERROR | DENIED | RATE_LIMITED | MISSING_REQUIRED_FIELDS |
   *  SKIPPED`. The set grows on the platform's release train, not this one, so
   *  nothing here may assume it is closed. */
  status: string | null;
  /** The upstream's own code, for an operator to quote to support. A number
   *  when it is an HTTP status, a string when the provider names its errors;
   *  the panel prints either as given. */
  upstream_code: number | string | null;
  latency_ms: number | null;
  error: string | null;
  created_at: string | null;
}

/**
 * What a write answers when the agent's inbound face is kept in step with it.
 *
 * `inboundActionsSynced: false` is **neither a success nor a failure**: the
 * agent's own actions changed and the face's did not, and only one of those is
 * what the reader asked for. An ABSENT flag is not a failed sync — an agent
 * with no face, or a backend that does not mirror, sends nothing — and reading
 * it as one would put a warning on every save in the product.
 */
export interface MirroredWrite {
  inboundActionsSynced?: boolean;
  inboundActionsError?: string;
}

/** Which persona a move to one configuration keeps. */
export type KeptPersona = 'outbound' | 'inbound';

/**
 * The answer to `PATCH …/direction`.
 *
 * `kept` is absent from a backend that predates the choice. That backend
 * ignores `keep` and always keeps the outbound persona, so an absent `kept`
 * after asking for the inbound one means the request was not honoured.
 */
export interface DirectionChange extends MirroredWrite {
  direction?: unknown;
  kept?: KeptPersona;
}

/** One action as the direction preview and the persona snapshots name it. */
export interface HookSummary {
  stage: string;
  name: string;
  source?: string | null;
}

/**
 * What ONE choice on the move to one persona would replace.
 *
 * `replaced` names the side that is overwritten. Each field's `current` is what
 * that side holds now and `incoming` is what it will hold; both are display
 * strings the backend has already truncated.
 */
export interface DirectionPreviewSide {
  /** Sent back with the move, so the backend can refuse a move whose
   *  preview is no longer what the agent holds. */
  fingerprint: string;
  replaced: KeptPersona;
  fields: { field: string; label: string; current: string; incoming: string }[];
  actions: { removed: HookSummary[]; added: HookSummary[]; changed: HookSummary[] };
}

/** `GET …/direction/preview?to=UNI`. */
export interface DirectionPreview {
  /** Both sides hold the same configuration, so either choice loses nothing. */
  identical: boolean;
  keep_outbound: DirectionPreviewSide;
  keep_inbound: DirectionPreviewSide;
}

/** One saved copy of a persona, taken before something overwrote it. */
export interface PersonaSnapshot {
  id: string;
  side: 'OUTBOUND' | 'INBOUND';
  /** Why it was taken. An open vocabulary: the backend adds reasons. */
  reason: string;
  created_at: string;
  /** Who did the thing that took it, or null for an automatic save. */
  taken_by: string | null;
  summary: {
    prompt_preview: string | null;
    intro_message: string | null;
    extraction_keys: string[];
    transfer_enabled: boolean | null;
    actions: { stage: string; name: string }[];
  };
}

/**
 * `POST …/persona-snapshots/:id/restore`: the agent detail, plus what the
 * restore did and did not put back.
 *
 * Every flag is optional because a backend that predates it omits it, and an
 * ABSENT flag is read as "nothing went wrong" — only an explicit `false`, or a
 * non-empty `notRestored`, says a part did not come back.
 *
 * - `notRestored` — the labels of fields the voice platform refused.
 * - `actionsRestored` — an OUTBOUND restore's actions.
 * - `inboundConfigSynced` / `inboundConfigError` — the inbound copy of an
 *   OUTBOUND restore onto a `UNI` agent with a live face.
 * - `inboundActionsSynced` / `inboundActionsError` (from `MirroredWrite`) —
 *   that copy's actions, or an INBOUND restore's own actions.
 */
export interface SnapshotRestore extends MirroredWrite {
  restored?: { id: string; side: 'OUTBOUND' | 'INBOUND' };
  notRestored?: string[];
  actionsRestored?: boolean;
  inboundConfigSynced?: boolean;
  inboundConfigError?: string;
}

/** A connection a tool may be bound to. `id` is emitted here alone, because
 *  binding one requires naming it. */
export interface Connection {
  id: string | null;
  toolSlug: string | null;
  toolName: string | null;
  status: string | null;
  providerEmail: string | null;
}

export interface Dictionary {
  id: string | null;
  name: string | null;
  description: string | null;
  term_count: number | null;
  char_count: number | null;
  attached_agent_count: number | null;
  /** Populated on the detail call; an empty list on a library row. */
  terms: string[];
}

/** The platform's combined cap across everything attached to one agent. */
export const DICTIONARY_CHAR_LIMIT = 10_000;
/**
 * A notification as this caller sees it.
 *
 * Named `AppNotification` because `Notification` is a DOM global — shadowing
 * it in a file that may one day touch the Web Notifications API is a trap.
 *
 * `read` is per person, not per workspace, and the backend has already
 * resolved it for the signed-in account. `type` is an open-ended tag; nothing
 * here branches on it, so an unrecognised one still renders.
 */
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  /** In-app path, or null when the event has nowhere useful to go. */
  href: string | null;
  createdAt: string;
  read: boolean;
  readAt: string | null;
}

export interface NotificationPage {
  notifications: AppNotification[];
  /**
   * The next page's cursor, or null at the end of the feed. Unused by the bell,
   * which shows a fixed recent window and never pages — kept because it is part
   * of the endpoint's response and dropping it from the type would hide that a
   * caller *could* walk the feed. Pass it back verbatim; the backend rejects a
   * cursor it did not issue.
   */
  nextCursor: string | null;
}

export interface UnreadCount {
  count: number;
}

/** What a mark-read call actually wrote. A second, idempotent call returns 0. */
export interface MarkedResult {
  marked: number;
}

/**
 * `RELEASED_UPSTREAM`: the carrier gave the number back. Such a number leaves
 * the pool and every workspace; it can appear on a released row, never as a
 * number somebody holds or can rent.
 */
export type PhoneNumberStatus =
  | 'UNASSIGNED'
  | 'ASSIGNED'
  | 'PAST_DUE'
  | 'RELEASED_NONPAYMENT'
  | 'RELEASED_UPSTREAM';

export type CreditTransactionType =
  | 'DID_PURCHASE'
  | 'DID_RENEWAL'
  | 'DID_RELEASE'
  | 'DID_RELEASE_NONPAYMENT'
  | 'ADJUSTMENT';

/** One campaign using a number, and the agent it dials or answers with. */
export interface PhoneNumberUse {
  campaign_id: string;
  campaign_name: string;
  campaign_status: CampaignStatus;
  role: 'outbound' | 'inbound';
  agent_id: string | null;
  agent_name: string | null;
}

/**
 * A phone number this workspace holds.
 *
 * Credit values are decimal strings, never numbers. The backend holds them as
 * BigInt with a 10000x multiplier for 0.01 precision, and parsing one into a
 * JavaScript number would throw that away on the one kind of value where
 * being off by a hundredth is a billing dispute.
 */
export interface PhoneNumber {
  id: string;
  did: string;
  country_code: string | null;
  number_type: string | null;
  status: PhoneNumberStatus;
  /**
   * What THIS workspace pays, captured when the number was rented — not the
   * catalog price, which staff may change and which only ever applies to the
   * next renter.
   */
  monthly_price_credits: string;
  rented_at: string | null;
  next_renewal_at: string | null;
  /**
   * Set while a renewal charge is failing. The number is still held and still
   * rings; it is released only if the grace window runs out.
   */
  past_due_since: string | null;
  /**
   * The agent the voice platform has this number answering INBOUND calls for,
   * sent only when the list is asked for it (`?include=inbound_agent`, which
   * the campaign forms do). An inbound campaign is refused at start on a
   * number another agent answers (`CAMPAIGN_INBOUND_DID_IN_USE`); this is the
   * hint that lets the picker say so first.
   *
   * - absent — not asked for, or the platform could not be read. Unknown,
   *   never "free".
   * - `null` — nothing answers this number inbound.
   * - `agent_id` — the LOCAL agent id when the agent is this workspace's (so a
   *   form can tell its own campaign's agent from another), and `null` with
   *   `name: null` for an agent this workspace may not see.
   */
  inbound_agent?: { agent_id: string | null; name: string | null } | null;
  /** Campaigns using this number (never completed ones). Absent on a backend that predates it. */
  used_by?: PhoneNumberUse[];
}

/**
 * A number in the shared pool. Deliberately narrower than the above: the pool
 * is visible to every workspace, so it says what the number is, what it costs,
 * and why it is free — and nothing about who had it.
 */
export interface AvailablePhoneNumber {
  id: string;
  did: string;
  country_code: string | null;
  number_type: string | null;
  monthly_price_credits: string;
  released_for_nonpayment: boolean;
}

/** Why a tenancy ended. Labelled for customers in `released-tab.tsx`. */
export type PhoneNumberReleaseReason =
  | 'RELEASED_BY_WORKSPACE'
  | 'NONPAYMENT'
  | 'RELEASED_UPSTREAM'
  | 'STAFF';

/**
 * A number this workspace held and gave back — one closed rental, from
 * `GET .../phone-numbers/released`. `id` is the rental's, not the number's: the
 * same number can appear twice if it was rented, released and rented again.
 */
export interface ReleasedPhoneNumber {
  id: string;
  phone_number_id: string;
  did: string;
  number_type: string | null;
  rented_at: string | null;
  released_at: string;
  reason: PhoneNumberReleaseReason;
}

/** `POST .../phone-numbers/rent` — all or nothing, so success lists every number. */
export interface BulkRentResult {
  rented: PhoneNumber[];
  /** Decimal string, what was charged in total. */
  total_credits: string;
}

/** `POST .../phone-numbers/release` — each id is handled on its own. */
export interface BulkReleaseResult {
  released: string[];
  failed: Array<{ id: string; code: string }>;
}

export interface LedgerRow {
  id: string;
  /** Signed decimal string. Negative is a charge; releases are "0". */
  amount: string;
  type: CreditTransactionType;
  created_at: string;
  /**
   * Why the movement happened, written by Pineyard staff on a credit grant. Null on
   * every rental charge, where the number below says more than a sentence
   * would — the backend never synthesises one.
   */
  note: string | null;
  /** An external identifier for the movement: an invoice or payment ref. */
  reference: string | null;
  phone_number: { id: string; did: string } | null;
  /**
   * The call this charge was for, or `null` when the row is not a call — a
   * credit grant and a number rental are not calls, and an object of nulls
   * would read as a call nobody recorded.
   *
   * `billed_secs` is what was actually charged for: the duration rounded up to
   * the account's billing increment. It is `null` on a charge settled before
   * increments were recorded, which is **not** zero and **not** the same as
   * the duration — the surface says the figure was not recorded rather than
   * printing a number nobody stored.
   */
  call: {
    duration_secs: number | null;
    billed_secs: number | null;
    billing_increment_secs: number | null;
  } | null;
}

/**
 * There is deliberately **no `balance_after`** on a row, and adding one to
 * this interface would be inventing it. A running balance can only be
 * reconstructed by summing, and this list is one workspace's movements out of
 * an account-wide balance, filtered again by whatever the reader selected — so
 * a figure derived from it would name a balance the account was never in.
 */

/**
 * What the next 30 days of rentals will cost, and whether the balance covers
 * it.
 *
 * Decided by the backend, not here. It is a money claim, it is the same sum
 * the renewal sweep performs, and the alternative is adding credit strings in
 * a browser.
 */
export interface UpcomingRenewals {
  window_days: number;
  /** Numbers whose renewal falls inside the window. Includes any that are
   *  already past due — their renewal date does not move when a charge is
   *  declined, which is what makes the platform retry it. */
  renewal_count: number;
  /** Held numbers with no renewal date at all. Counted, never folded into the
   *  total: nobody knows when they will next be billed. */
  unscheduled_count: number;
  /** This workspace's share, which is what the table of rows sums to. */
  total_credits: string;
  /**
   * The same window across every workspace the owner account owns, which is
   * what the balance actually has to cover — and what `covers` is judged
   * against. Equal to `total_credits` when the owner has one workspace, which
   * is the common case; show it only when the two differ.
   */
  account_total_credits: string;
  covers: boolean;
  /** Only when `covers` is false. Measured against `account_total_credits`. */
  shortfall_credits: string | null;
}

/** One server-side page of the transaction history. */
export interface TransactionPage {
  items: LedgerRow[];
  page: number;
  limit: number;
  total: number;
}

/**
 * `balance` is the workspace OWNER's, not the signed-in account's. An ADMIN
 * who is not the owner must not be shown their own credits beside a charge
 * that will never touch them.
 */
/**
 * One tier the owner's account holds, and what it costs per minute.
 *
 * There is deliberately **no field saying whether this rate is the list price
 * or one negotiated for this account**. The backend does not send one and this
 * surface must not infer one: it is simply their rate. Adding such a field
 * here is the first step toward a badge that tells a customer they are on a
 * special deal, which raises a question about everybody else's pricing that
 * this page has no business raising.
 */
export interface PlanTier {
  slug: string;
  name: string;
  /** `removed` means the platform no longer offers it. The row is still shown:
   *  a plan card that quietly loses a line hides the change. */
  status: 'active' | 'removed';
  /** `null` when the tier has no price at all. Never rendered as zero — zero
   *  would claim that calling on this tier is free. */
  rate_credits_per_min: string | null;
  /**
   * The seconds a call's duration is rounded UP to before the rate above is
   * applied. **Never null**: per-second billing is the increment of one, not
   * an absence of one, so the card always has a sentence to write.
   *
   * A rate per minute does not describe the bill on its own — at 60 a
   * 47-second call costs a full minute — which is why this is stated on the
   * plan rather than left to be discovered in the history.
   */
  billing_increment_secs: number;
}

export interface WorkspacePlan {
  tiers: PlanTier[];
  /** Whether minutes are billed. True today — the dialer prices every call it
   *  places — and the card's wording follows it rather than restating it. */
  metered: boolean;
}

export interface WorkspaceBilling {
  balance: string;
  /** Whose balance that is. An ADMIN who is not the owner is being shown
   *  somebody else's number, and the surface says so rather than implying it
   *  is theirs. */
  owner_account_id: string;
  /**
   * `null` when the projection could not be computed. The backend answers the
   * balance without it rather than 500ing the whole payload, because the
   * phone-numbers rent dialog reads `balance` off this route too and a
   * projection failure must not take that down.
   */
  upcoming: UpcomingRenewals | null;
  /**
   * Superseded by `GET /api/workspaces/:id/billing/transactions`, which
   * paginates by offset and filters. Still answered by the backend because the
   * phone-numbers page reads `balance` off this route with `?limit=1`; nothing
   * new should read either field.
   */
  ledger: LedgerRow[];
  nextCursor: string | null;
}

/**
 * A call, as this workspace sees it.
 *
 * `status` and `disposition` are free text on purpose. They follow whichever
 * carrier placed the call and the published sets grow without either side
 * deploying, so a union here would make next month's value a type error and,
 * worse, tempt the UI into hiding a row it did not recognise. `StatusPill`
 * already renders an unknown value as itself.
 *
 * Both are present because they answer different questions: `status` is the
 * lifecycle the carrier reported, `disposition` is the outcome. Voicemail is a
 * disposition and never a status — a filter that looks for it in `status`
 * finds nothing and tells the reader there were no voicemails.
 */
export interface CallSummary {
  /** The platform's call id. There is no local mirror, so there is no local id. */
  id: string | null;
  direction: string | null;
  fromNumber: string | null;
  toNumber: string | null;
  status: string | null;
  disposition: string | null;
  answeredBy: string | null;
  /** Null, never 0 — a call of unknown length is not a call of no length. */
  durationSeconds: number | null;
  startedAt: string | null;
  endedAt: string | null;
  /** Resolved from the local mirror. Null means unlinked, and reads "Not set". */
  agent: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
}

/**
 * A transcript, or the reason there is not one.
 *
 * A discriminated union rather than a nullable array, because the platform's
 * transcript field is not always a transcript: a call that never connected
 * sends an object describing the failure. The union is what stops this
 * dashboard rendering that as a conversation.
 */
export type Transcript =
  | { kind: 'turns'; turns: { role: string; content: string; timestamp: string | null }[] }
  | { kind: 'unavailable'; reason: 'not_connected' | null };

/**
 * One event on a call's timeline.
 *
 * `at` is never absent: an event with no stamp is not emitted at all, because a
 * stamp defaulted to the epoch or to `now` would assert something that did not
 * happen.
 */
export interface CallTimelineEvent {
  kind: 'dialed' | 'answered' | 'ended' | 'resolved' | 'charged';
  at: string;
  /** The one fact worth carrying beside the event — a hangup cause, a
   *  disposition, `shortfall` — or null when it is unset. */
  detail: string | null;
}

/**
 * What this workspace was charged for a call.
 *
 * Null — not a zeroed block — when this platform holds no attempt for the call.
 * A zero asserts a charge that came to nothing; the truth is that an inbound or
 * hand-placed call is not charged to the workspace at all.
 */
export interface CallBilling {
  /** Display units, as a string. Null when nothing was charged. */
  creditsCharged: string | null;
  /** Null on a call settled before pulse billing existed. Not zero, and not
   *  "the same as the duration" — the figure was not recorded. */
  billedSeconds: number | null;
  /** The balance could not cover the call: the amount was owed, not taken. */
  shortfall: boolean;
}

export interface CallDetail extends CallSummary {
  billing: CallBilling | null;
  /** Oldest first. Empty when nothing recorded this call's progression. */
  timeline: CallTimelineEvent[];
  /**
   * Where the timeline came from. `none` means no attempt was recorded — the
   * ordinary case for inbound and hand-placed calls — and is what lets the page
   * say so rather than render an empty list that reads as a rendering fault.
   */
  timelineSource: 'attempt' | 'none';
  // The carrier's raw pair. Deprecated by the platform as of 2026-09-15
  // (slated for removal in its next release); read `endReason` first and
  // treat these as diagnostics that may go null.
  hangupCause: string | null;
  hangupSource: string | null;
  /** The platform's own token for how the call ended (`CUSTOMER_HUNG_UP`,
   *  ...). Never rendered — `endReason` is the reading. Optional for the
   *  deploy skew; absent means an older backend. */
  endCallReason?: string | null;
  /**
   * How the call ended, as a sentence the backend wrote for a customer to
   * read. Null when the platform did not say. Optional for the deploy skew;
   * absent means an older backend, and the panel then shows only the hangup
   * pair it always showed.
   */
  endReason?: string | null;
  billDurationSeconds: number | null;
  transcript: Transcript;
  /** Pre-call variables the caller supplied. `{}` when there were none. */
  variables: Record<string, unknown>;
  extraction: Record<string, unknown> | null;
  /**
   * Whether audio exists — not where it is. The URL never reaches the browser;
   * `/calls/:id/recording` streams the bytes through the backend instead.
   */
  recordingAvailable: boolean;
  /** False while post-call work may still populate transcript and recording. */
  processingComplete: boolean;
}

/**
 * One page of call history.
 *
 * There is deliberately **no `total`**. Counting a workspace's calls means
 * walking its whole history upstream, and the platform's own total counts every
 * workspace's calls — so any number here would be wrong. `hasMore` drives
 * paging instead.
 */
export interface CallsPage {
  items: CallSummary[];
  page: number;
  limit: number;
  hasMore: boolean;
  /**
   * The backend stopped searching before it could answer completely. The list
   * is a prefix of the truth and must say so — a reader who takes a truncated
   * list as complete concludes the calls do not exist.
   */
  truncated: boolean;
  /** How many calls were searched, so the UI can say what it looked at. */
  scanned: number;
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

/**
 * The six outcome buckets, in the order the backend reports them.
 *
 * `other` is a real bucket and is always present: the platform's disposition
 * set grows without either side deploying, so an unrecognised value lands here
 * rather than being folded into `failed` or dropped. Rendering it away would
 * shrink the denominator of every rate on the page.
 */
export type CallOutcome =
  | 'answered'
  | 'voicemail'
  | 'no_answer'
  | 'busy'
  | 'failed'
  /** The dialer closed the attempt without ever learning what became of it. */
  | 'abandoned'
  | 'other';

export interface AnalyticsRange {
  from: string;
  to: string;
}

export interface AnalyticsTotals {
  calls: number;
  /** Answered plus voicemail: the call reached the far end. */
  connected: number;
  /**
   * `connected / calls` as a fraction, or **null** when no calls were placed.
   *
   * Never render a null as `0%`. Zero asserts that calls were placed and none
   * connected, which is a different claim and a false one — and it is the claim
   * the reader acts on.
   */
  answerRate: number | null;
  /**
   * Calls whose outcome says something about our knowledge rather than about
   * the call — abandoned, or a carrier value the backend does not recognise.
   *
   * These sit in the answer rate's denominator, so a page that shows the rate
   * without ever showing this is overstating how much it knows. Optional for
   * the length of a staggered deploy.
   */
  unresolved?: number;
  totalDurationSecs: number;
  /** Over calls that have a duration; null when none do. */
  avgDurationSecs: number | null;
  /**
   * What the workspace was charged for these calls, as a decimal string, or
   * **null** when nothing was charged in this range.
   *
   * Null is not zero and must not render as one: a `0` under a credits heading
   * reads as "these calls were free". Summed by the backend from the ledger,
   * so it never includes a shortfall — a call that completed against a balance
   * too small to cover it, where nothing was actually debited.
   */
  creditsSpent: string | null;
}

export interface AnalyticsPoint {
  /** `YYYY-MM-DD`, a UTC day. */
  date: string;
  calls: number;
  connected: number;
}

export interface OutcomeCount {
  outcome: CallOutcome;
  count: number;
}

export interface DispositionCount {
  /** Exactly as the carrier sent it; null for a call that carried none. */
  disposition: string | null;
  count: number;
}

/**
 * How far back the fact table goes, and whether the last ingest finished.
 *
 * The reason this is on the wire at all: a workspace with calls from March,
 * looking at a table seeded in August, is **not** a workspace with no calls in
 * March. A page that says "no calls in this range" there states something false
 * about the reader's own business.
 *
 * `from: null` means no ingest has ever run — a third state, and it must not
 * render as "complete".
 */
export interface AnalyticsCoverage {
  /**
   * How far back the NON-campaign half goes. Campaign calls are recorded by the
   * dialer as they happen and have no such floor.
   */
  from: string | null;
  lastRunAt: string | null;
  /** The last pass spent its budget with the question still open. */
  truncated: boolean;
}

export interface CampaignRollup {
  id: string;
  name: string;
  calls: number;
  connected: number;
  answerRate: number | null;
  creditsSpent: string | null;
}

export interface WorkspaceAnalytics {
  /**
   * Which population these numbers are over.
   *
   * `workspace` is every call, from both sources; `campaigns` is the campaign
   * calls a filter selected and nothing else — calls placed outside a campaign
   * are not merely absent from it, they are outside the question it answers.
   * The page states this, because a reader cannot tell a narrowed total from a
   * quiet month by looking at it.
   *
   * Optional for the length of a staggered deploy, and **absent reads as
   * `workspace`**: a page that has not asked for a filter is unfiltered, and
   * that is the direction with nothing to get wrong.
   */
  scope?: 'workspace' | 'campaigns';
  range: AnalyticsRange;
  bucket: 'day';
  /** Always `UTC`. Stated on the page rather than relabelled as local days. */
  timezone: string;
  /**
   * Whether per-minute calling is billed.
   *
   * True on the current backend: the dialer prices each attempt and writes a
   * ledger row when the call completes. Still read rather than assumed, and
   * still optional — an older backend omits it, and absent must read as **not**
   * metered. The unsafe direction is the other one, where a missing field makes
   * the page print a credits figure nobody was charged.
   */
  metered?: boolean;
  totals: AnalyticsTotals;
  /**
   * Where the numbers came from.
   *
   * The two halves have different freshness and the reader cannot otherwise
   * tell: campaign calls are recorded as they happen, while everything else
   * arrives on the backend's sync interval. Optional for the length of a
   * staggered deploy — absent, the page says nothing about freshness rather
   * than guessing.
   */
  sources?: { campaignCalls: number; otherCalls: number };
  series: AnalyticsPoint[];
  outcomes: OutcomeCount[];
  dispositions: DispositionCount[];
  campaigns: CampaignRollup[];
  /** Optional for the length of a staggered deploy; absent claims nothing. */
  coverage?: AnalyticsCoverage;
  /**
   * When this workspace placed its earliest call, over **all time**, or null
   * when it never has.
   *
   * The field that tells the two empty states apart, and the only one that can:
   * "you have never placed a call" is a claim about the **workspace**, and
   * `coverage` is platform-wide — one ingest walking one shared pool, so it
   * reads identically on every workspace's page — and describes only the
   * non-campaign half besides.
   *
   * Optional, and **absent must read as "has calls"**: that shows the weaker
   * sentence ("no calls in this range") to a workspace on an older backend,
   * which is merely unhelpful, where the other direction tells a workspace with
   * four thousand calls that it has never placed one.
   */
  firstCallAt?: string | null;
}

/**
 * The campaign's shape **since it was created** — not over the selected range.
 *
 * All four stages count the campaign's lifetime, and that is what makes the
 * funnel readable: it is a set of numbers a reader subtracts from each other,
 * so it cannot survive two of its stages counting different spans. `connected`
 * used to be range-scoped while the other three were not, which meant a
 * campaign that finished in June, opened in August under the default thirty
 * days, read "attempted 950, connected 0, completed 900" — three true numbers
 * arranged into a false sentence, directly above "no calls in this range".
 *
 * The range-scoped reading is `totals`, in the same payload.
 */
export interface AnalyticsFunnel {
  /**
   * Always `campaign_to_date` when present. Optional for the length of a
   * staggered deploy; the page labels the section either way.
   */
  scope?: 'campaign_to_date';
  contacts: number;
  /** Contacts the dialer has attempted at least once. */
  attempted: number;
  /**
   * LEADS the campaign has reached — contacts, not calls, and the same figure
   * `lifetime.reached` carries.
   *
   * It counted attempt rows, which made it a different measurement sharing an
   * axis with three that count contacts: unbounded above, because a lead on a
   * retry ladder connects more than once, so the September Touchbase report
   * read **Connected calls 3026, 202% of contacts** with the bar pinned full
   * under two stages reading 1500. Every stage is a share of the roster now,
   * and the page prints it as one.
   */
  connected: number;
  /** Contacts the campaign has finished with. */
  completed: number;
}

/**
 * How one rung of the retry ladder actually did.
 *
 * The distribution this replaces counted how far up the ladder each contact had
 * climbed and said nothing about what happened there — "558 contacts on their
 * first retry", with no way to tell whether placing that retry was worth
 * anything, which is the only question a ladder raises.
 *
 * The two counts on a row are that ordinal's whole population, so a rate taken
 * over their sum answers "did this rung pick anybody up". `unique(contact,
 * attemptNo)` upstream is what makes that true: a contact contributes at most
 * one dial to each ordinal, so neither count can exceed the contacts that got
 * that far.
 */
/**
 * The lanes a campaign dials in, in the order an operator meets them.
 *
 * A resume is a follow-up that could not wait — same budget, same conversation,
 * shorter gap — so it spends the follow-up lane's rungs rather than a lane of
 * its own. A callback is exempt from every budget and is not evidence about the
 * number at all, so it keeps one.
 */

/** One rung of one lane: what it placed, and what it has left to place. */
export interface DialLadderRung {
  /**
   * The dial ordinal: 1 is the first time this contact's telephone rang, 2 the
   * second, whatever arm placed it. Optional on the wire only because a backend
   * older than this build sends the lane-split shape instead, which carries no
   * ordinal at all — read it, and fall back when it is missing.
   */
  attemptNo?: number;
  connected: number;
  notConnected: number;
  /**
   * Contacts still waiting for this dial. Zero means the campaign has finished
   * placing this rung — which is the one thing the placed counts cannot say.
   */
  due: number;
}

export interface AttemptOutcome {
  /** The dial ordinal. 1 is the first call, 2 the first retry. */
  attemptNo: number;
  /** Dials at this ordinal that reached a person. */
  connected: number;
  /** Dials at this ordinal that rang and reached nobody. A launch the platform
   *  refused is in neither count — no telephone rang, so it is not somebody
   *  who failed to pick up. */
  notConnected: number;
}

/**
 * The campaign-to-date figures the analytics strip reads.
 *
 * Lifetime, never range-scoped: two of the three are per-contact counts and a
 * contact carries only its current state, so a range-bounded talk-time sum
 * over a lifetime contact count would divide two different spans.
 *
 * Optional, because this dashboard deploys ahead of the backend — absent reads
 * as "not available", which is what the strip renders when it cannot measure.
 */
export interface CampaignLifetime {
  /**
   * Leads this campaign has had a conversation with, over its life.
   *
   * Contacts, not calls — unlike `funnel.connected`, and not the queue's
   * `funnel.completed` either. Counted over the ATTEMPTS, so it is monotonic
   * and cannot be reduced by a later dial that reached nobody. `/stats`
   * carries the same count as `reached`, which is what the Overview strip
   * draws.
   */
  reached: number;
  /**
   * Contacts the extraction judged done. **Null when the campaign has no
   * goal**, which is not zero: the verdict was never asked for.
   *
   * **A subset of `reached` in every case the platform can produce**, which is
   * what lets the completion rate divide by it: the verdict is written by the
   * post-call extraction, so a contact carrying one has a conversation in its
   * history, and `reached` now counts that history rather than the state the
   * contact ended in. It was NOT a subset while `reached` read the last dial —
   * a met goal settled on a voicemail sat outside it — which is why the rate
   * used to divide by the roster.
   *
   * The backend calls the subset a property of how the verdict is produced
   * rather than a constraint it enforces, so the tile still clamps.
   */
  goalCompleted: number | null;
  /** Every recorded call second on the campaign, over all attempts. */
  talkSecs: number;
  /**
   * The subset of `talkSecs` spent on the contacts `reached` counts — the
   * numerator an average per reached contact needs.
   *
   * `talkSecs / reached` is not that average: the numerator carries every
   * voicemail and every ringing no-answer while the denominator counts only
   * people, so five conversations of a minute among ninety-five thirty-second
   * answering machines read as ten and a half minutes "per contact".
   *
   * Required within the block, unlike `lifetime` itself: it ships in the same
   * backend release as the other three, so a payload carrying `lifetime`
   * carries this. The skew guard belongs on the block, not inside it.
   */
  reachedTalkSecs: number;
}

export interface CampaignAnalytics {
  range: AnalyticsRange;
  bucket: 'day';
  timezone: string;
  metered?: boolean;
  campaign: { id: string; name: string };
  totals: AnalyticsTotals;
  funnel: AnalyticsFunnel;
  lifetime?: CampaignLifetime;
  /**
   * One row per dial ordinal, ascending. Ordinals nothing rang at are absent
   * rather than zero-filled — the ladder is as long as it has been used.
   *
   * **Optional, and absent is not empty.** This app deploys on Vercel and the
   * backend on Render, which runs a migration before it serves, so this one is
   * routinely minutes ahead — and read as required, `.length` on the missing
   * field threw and took the whole campaign page down through the `(dash)`
   * error boundary, header and every other tab with it. Absent means this
   * backend does not report the breakdown; `[]` means the campaign has placed
   * no calls. The panel says which, and never the second when it means the
   * first.
   */
  attemptOutcomes?: AttemptOutcome[];
  /**
   * The same dials by LANE, with what each rung still owes — what this build
   * renders. Optional for the reason `attemptOutcomes` is: the dashboard
   * deploys ahead of the backend, and a payload without it falls back to the
   * ordinal rows rather than to an empty panel.
   */
  dialLadder?: DialLadderRung[];
  series: AnalyticsPoint[];
  outcomes: OutcomeCount[];
  dispositions: DispositionCount[];
  coverage?: AnalyticsCoverage;
  /**
   * What this campaign RECEIVED, over the range.
   *
   * Sent only for an inbound-facing campaign, and **optional for the reason
   * `attemptOutcomes` is**: this app deploys on Vercel and the backend on
   * Render, so it is routinely minutes ahead, and a build that read a new
   * field as required once threw on `.length` and took the whole campaign
   * page down through the `(dash)` error boundary.
   *
   * **Absent has two causes and neither of them is zero.** Either this backend
   * does not report the block yet, or the campaign is OUTBOUND and the
   * question does not apply. Zero would be a claim about the business — a
   * campaign that answers calls and took none — where absent is a claim about
   * the deploy. The tab says "not available"; it never draws an empty chart.
   */
  inbound?: CampaignInboundReport;
}

/** One day of calls received. `talkSecs` rather than `connected`: an inbound
 *  call has no dial to have connected. */
export interface InboundPoint {
  /** `YYYY-MM-DD`, a UTC day. */
  date: string;
  calls: number;
  talkSecs: number;
}

export interface InboundOutcomeCount {
  /**
   * The bot's own verdict off the call note.
   *
   * `null` is a real bucket and is always drawn: no note at all, or a verdict
   * this build cannot read. Both mean we do not know how the conversation
   * went, and splitting them would put a segment on the chart about JSON
   * rather than about the calls.
   */
  outcome: InboundCallOutcome | null;
  count: number;
}

/** The three verdicts the call-note contract can carry. */
export type InboundCallOutcome = 'incomplete' | 'stop' | 'completed';

/**
 * The inbound half of a campaign report.
 *
 * Every figure is range-scoped on the call's ARRIVAL — which is why `callers`
 * here is a smaller number than the lifetime `callers` on the Overview strip.
 * That is two questions rather than a disagreement: this one counts the people
 * who rang in the range, the strip counts everyone who has ever rung. Both are
 * labelled with their scope.
 */
export interface CampaignInboundReport {
  calls: number;
  /** Distinct numbers, so a stranger who rang three times is one caller
   *  whether or not a settle has enrolled them yet. */
  callers: number;
  repeatCallers: number;
  /** Calls with no contact attached at read time. Shrinks as settles enrol. */
  unknownCalls: number;
  talkSecs: number;
  /** Over the calls that HAVE a duration. `null`, never `0` — zero seconds is
   *  a call that ended instantly, and this is a call still on the line. */
  avgTalkSecs: number | null;
  /** Display credits, as a decimal string. `null` when nothing was charged in
   *  the range: a zero under a credits heading reads as "these calls were
   *  free". */
  creditsSpent: string | null;
  series: InboundPoint[];
  /** The bot's verdict. */
  outcomes: InboundOutcomeCount[];
  /** The carrier's, which answers a different question — a call can complete
   *  perfectly and leave the caller's business unfinished. */
  dispositions: DispositionCount[];
  /** One row per distinct call count, ascending. Empty when nobody rang. */
  callerHistogram: Array<{ calls: number; callers: number }>;
}

/**
 * Where one campaign's leads landed.
 *
 * Deliberately unscoped by date, unlike every other analytics payload. Which
 * bucket a lead is in is a fact about the campaign's whole history, re-derived
 * on every read from what each call extracted — so a range picker above this
 * would be narrowing a question nobody asks of it.
 */
export interface CampaignBuckets {
  campaign: { id: string; name: string };
  /** Whether this campaign sorts its leads at all. */
  configured: boolean;
  /** The extraction key it sorts by; null when it does not sort. */
  key: string | null;
  /** As stored. The panel marks a bucket won from `buckets[].won`, not from this. */
  wonBuckets: string[];
  /** Descending by count, then by name. Capped; the totals below are not. */
  buckets: { name: string; count: number; won: boolean }[];
  /** Whether `buckets` was capped. The totals are complete either way. */
  truncated: boolean;
  /** Contacts whose latest extracting call answered `key`. */
  bucketed: number;
  /** Of those, the ones in a bucket this campaign counts as won. */
  won: number;
  /**
   * Contacts no call has ever been placed for.
   *
   * Never dialled, not never connected. The evidence is **a placed dial** —
   * the claim stamps `lastAttemptAt` on every one, in every lane — and the
   * funnel's `attempted` stage on the same tab is the same evidence read the
   * other way round, which is what stops the two panels on one screen stating
   * different things about the same contacts.
   *
   * **No counter can answer this, and one of them nearly did.** `attempts`
   * counts retries CONSUMED: a first dial moves nothing, so a contact that
   * answered on its first ring and settled reads zero and would be reported
   * here as untouched. `callbackCount` and `followUpCount` each see only the
   * lane they own. Together the three cover it — that is what
   * `stats.waiting.betweenCalls` is built from — but any one of them alone
   * undercounts, and this figure was defined off `attempts` alone until the
   * funnel beside it was corrected.
   *
   * Stated as evidence rather than as a column on purpose. The previous
   * wording tied the invariant to *how* the two were counted, so the day one
   * of them changed what it counted, the sentence explaining why they agreed
   * was still there and no longer true.
   */
  unreached: number;
  /** Every contact on the campaign. The denominator for all of the above. */
  contacts: number;
}

/**
 * What the backend hands back to open a browser test session.
 *
 * `room_url` and `token` are what the WebRTC client connects to — both
 * single-use and scoped to one room. The platform's own session id is
 * deliberately not among them, so the browser holds no upstream handle on an
 * account every workspace shares.
 */
export interface TestSessionStart {
  /** The local row id, and what the end route is addressed by. */
  id: string;
  room_url: string;
  token: string;
  /**
   * The hard ceiling on this session, in seconds. Carried on the wire rather
   * than compiled into the browser so the client's cap and the server's gate
   * cannot drift apart.
   */
  max_duration_secs: number;
}

/* ------------------------------------------------------------------ *
 * Lead-centric analytics.
 *
 * The distinction the whole surface rests on: `WorkspaceAnalytics` counts
 * DIALS, these count the PEOPLE dialled. A lead rung four times is four
 * calls and one lead, and the two give different numbers over the same data
 * on purpose. Neither is a correction of the other.
 *
 * Every rate is `number | null` and every credits figure is `string | null`.
 * A null is an absence and must never render as `0` or `0%` — the rule the
 * analytics page's header comment states at length.
 * ------------------------------------------------------------------ */

export interface LeadRange {
  from: string;
  to: string;
}

export interface LeadTotals {
  /** Leads with at least one dial inside the window. */
  attemptedLeads: number;
  /** Of those, the ones an attempt actually reached. */
  connectedLeads: number;
  /** `connected / attempted`, or null when nothing was dialled. Never 0. */
  connectivity: number | null;
  /** Over the reached leads, or null when none were reached. */
  goalAchievedRate: number | null;
}

export interface LeadStateCounts {
  completed: number;
  active: number;
}

/**
 * Three parts, not two. `notEvaluated` is not a rounding of `no`: a null
 * verdict means the campaign has no goal or the contact has not settled, and
 * neither is a missed goal. Nothing in the UI may label it "missed".
 */
export interface GoalCounts {
  yes: number;
  no: number;
  notEvaluated: number;
}

export interface QualificationCounts {
  qualified: number;
  notQualified: number;
  inProgress: number;
  notEvaluated: number;
}

/**
 * The interest ring, pooled across campaigns keyed on DIFFERENT extraction
 * keys. That is deliberate, and `distinctKeys` is what the card uses to say
 * so — a ring drawn over more than one question must not be presented as
 * one question's answer.
 */
export interface InterestBuckets {
  buckets: { name: string; count: number }[];
  /** Complete, not the sum of `buckets` — which is capped. */
  bucketed: number;
  won: number;
  truncated: boolean;
  keys: string[];
  distinctKeys: number;
}

export interface LeadOutcomePayload {
  range: LeadRange;
  totals: LeadTotals;
  /** The denominator every distribution below is drawn over. */
  population: number;
  leadState: LeadStateCounts;
  goal: GoalCounts;
  qualification: QualificationCounts;
  interest: InterestBuckets;
  inbound?: LeadInbound | undefined;
}

export interface CallerIdRow {
  /** Null is a real row: attempts predating the rotation carry no number. */
  fromNumber: string | null;
  attempted: number;
  connected: number;
  noAnswer: number;
  failed: number;
  connectivity: number | null;
}

/** One heatmap cell. `weekday` is 0 = Sunday, in `timeZone`. */
export interface WeeklyCell {
  weekday: number;
  hour: number;
  attempted: number;
  connected: number;
}

/**
 * The Activity tab's tiles.
 *
 * Its own interface rather than `LeadTotals & { avgTalkSecs }`, because the
 * intersection declared `goalAchievedRate` as REQUIRED and the backend's
 * `ActivityTotals` has never carried it — four fields, and that is not one of
 * them. The type invited a fifth tile that typechecks and renders `NaN%` at
 * runtime, since `undefined === null` is false and every null-guard on this
 * page tests for null.
 */
export interface LeadActivityTotals {
  attemptedLeads: number;
  connectedLeads: number;
  connectivity: number | null;
  /** Mean seconds of a REACHED call, or null when none were reached. */
  avgTalkSecs: number | null;
}

/**
 * The calls this workspace ANSWERED, or absent when nothing answers any.
 *
 * Never folded into the dial figures: a received call is not a dial, so
 * `connectivity` would otherwise be a fraction over two populations. Absent
 * rather than zeroed, because a zero asserts that a workspace which answers
 * calls took none.
 */
export interface LeadInbound {
  calls: number;
  callers: number;
  unknownCalls: number;
  talkSecs: number;
}

export interface LeadActivityPayload {
  range: LeadRange;
  /** The zone the pattern was bucketed in. Rendered, never assumed. */
  timeZone: string;
  totals: LeadActivityTotals;
  callerIds: CallerIdRow[];
  weekly: WeeklyCell[];
  inbound?: (LeadInbound & { avgTalkSecs: number | null }) | undefined;
}

export interface SpendPoint {
  date: string;
  credits: string;
}

export interface LeadSpendPayload {
  range: LeadRange;
  /** Read, never assumed. False suppresses every figure below. */
  metered: boolean;
  /**
   * Display credits across BOTH directions, or null when nothing was charged.
   *
   * Money is the one figure inbound is folded into — a credit is spent
   * whichever way the phone rang. The `costPer*` figures below divide only the
   * outbound half, because a ratio needs one population and `attemptedLeads`
   * counts dials.
   */
  totalSpend: string | null;
  /**
   * The dialled half alone, or null when no dial was charged.
   *
   * Optional because this dashboard deploys ahead of the backend: absent means
   * a payload from before the split existed, which must read as unmeasured
   * rather than as zero.
   */
  outboundSpend?: string | null;
  /** The answered half alone, or null when nothing inbound was charged. */
  inboundSpend?: string | null;
  costPerConnectedLead: string | null;
  costPerGoalLead: string | null;
  costPerInterestedLead: string | null;
  timeline: SpendPoint[];
}

/**
 * One Google account this workspace has connected.
 *
 * Every field but `id` is nullable because the platform owns the record and
 * this backend passes it through: a connection whose provider never returned
 * an address is a real state, and inventing "unknown@" for it would be a claim
 * about the reader's Google account that nothing supports.
 */
export interface IntegrationConnection {
  id: string;
  /** The Google account the connection was made with. */
  providerEmail: string | null;
  /** `ACTIVE`, or `EXPIRED`/`ERROR` when it needs connecting again. */
  status: string | null;
  createdAt: string | null;
}

/**
 * A tool a workspace may connect, with what it has connected to it.
 *
 * `connections` is optional rather than required because this dashboard
 * deploys ahead of its backend, and an older payload that omits the key must
 * read as "none connected" rather than crashing the page on `.map`. It is
 * plural because the contract is: the platform allows more than one Google
 * account against one tool, and a single-connection assumption here would
 * silently hide the second.
 */
export interface IntegrationTool {
  slug: string;
  name: string | null;
  connections?: IntegrationConnection[];
}

export interface IntegrationList {
  tools?: IntegrationTool[];
}

/**
 * The actions that ran around one call.
 *
 * `reason` carries the one distinction the runs themselves cannot make. An
 * empty list means "this call ran and no action fired"; the same empty list
 * with a reason means there was nothing the log could be asked about —
 * `not_placed` (never dialled), `not_tracked` (an inbound or otherwise
 * untracked call), `outside_window` (older than the log). They are different
 * sentences and the panel prints them as such — telling somebody no actions
 * ran on a call that was never dialled sends them to debug an integration that
 * was never reached. The set is the backend's and open: an unknown value gets
 * a neutral sentence, never "no actions ran".
 *
 * `runs` is optional only for deploy skew: this app ships ahead of the backend
 * that serves the route, and an absent field must read as "nothing to show",
 * never crash a page whose transcript loaded fine.
 */
export interface CallActions {
  runs?: ActionRun[] | null;
  reason?: 'not_placed' | 'not_tracked' | 'outside_window' | (string & {}) | null;
}

// ---------------------------------------------------------------------------
// Campaign insights, the Calls log and Leads.
// Contract: docs/plans/2026-09-29-campaign-insights-design.md.
//
// **Every field is optional or nullable, on purpose.** This app deploys ahead
// of the backend that serves these routes, and the (dash) error boundary blanks
// the whole page on one unguarded read. Read with `?? null` / `?? []`, and say
// "not available" for an absent field rather than drawing it as zero.
// ---------------------------------------------------------------------------

export type LeadFieldName = 'name' | 'business' | 'city' | 'category' | 'volume';
export type LeadFields = Partial<Record<LeadFieldName, string | null>>;

export interface InsightTheme {
  id: string;
  label: string;
  keywords: string[];
  action: boolean;
}

export interface InsightConfig {
  themes?: InsightTheme[];
  fields?: Partial<Record<LeadFieldName, string | null>>;
  bucketOrder?: string[];
  disqualifiedBuckets?: string[];
  uploadWindow?: { startHour: number; endHour: number } | null;
  dailySummary?: { enabled: boolean; hour: number } | null;
}

export interface InsightTier {
  key: string;
  name: string;
  won: boolean;
  disqualified?: boolean;
  rank?: number;
}

export interface InsightTierCount {
  key: string;
  count: number;
}

/** Connected calls by length: (0,30] (30,60] (60,120] (120,180] >180 s. */
export type DurationBuckets = [number, number, number, number, number];

export interface InsightCohortRow {
  /** YYYY-MM-DD, null for imported history, 'total' on the totals row. */
  date: string | null;
  leads: number;
  dialled: number;
  pickedUp: number;
  durations: DurationBuckets;
  whatsappSent: number;
  won: number;
  disqualified: number;
  spendCredits: number;
  perWonCredits: number | null;
}

export interface InsightDayRow {
  date: string;
  leadsDialled: number;
  fresh: number;
  old: number;
  attempts: number;
  pickedUp: number;
  durations: DurationBuckets;
  whatsappSent: number;
  won: number;
  disqualified: number;
  spendCredits: number;
  perWonCredits: number | null;
}

export interface InsightSegmentRow {
  name: string;
  leads: number;
  reached: number;
  won: number;
}

export interface InsightSegmentTable {
  field: string;
  rows: InsightSegmentRow[];
  other: (InsightSegmentRow & { breakdown: InsightSegmentRow[] }) | null;
}

export type InsightSignal =
  | { kind: 'action_theme'; themeId: string; label: string; count: number }
  | { kind: 'callbacks_owed'; count: number }
  | { kind: 'do_not_call'; count: number }
  /** `pct`: out of 100, one decimal — the ladder's attempt-2 `cumulativePct`. */
  | { kind: 'retry_by_2'; pct: number }
  /**
   * The local hour whose picked-up calls most often land in the top tier.
   * `topTierRate`: a 0–1 fraction (three decimals) of that hour's picked-up
   * calls. `avgConnectedSecs`: whole seconds. The overall rate it beat is not
   * sent.
   */
  | { kind: 'best_hour'; hour: number; avgConnectedSecs: number; topTierRate: number }
  | { kind: string & {} };

export interface InsightActionItem {
  campaignContactId: string;
  name: string | null;
  business: string | null;
  phone: string;
  city: string | null;
  tier: string | null;
  quote: string | null;
  at: string | null;
}

export interface CampaignInsights {
  generatedAt?: string;
  timezone?: string;
  bucketKey?: string | null;
  tiers?: InsightTier[];
  freshness?: {
    status: 'on_track' | 'window_open' | 'missed';
    message: string;
    window: string;
    uploadedToday: number;
    today: string;
  } | null;
  kpis?: {
    leads: number;
    calls: number;
    avgAttempts: number | null;
    pickedUp: number;
    tierCounts: InsightTierCount[];
    won: number;
    /** Display credits (not the ×10,000 internal unit), to two decimals. */
    spendCredits: number;
    /** Display credits per lead, two decimals; null with nothing to divide by. */
    perWonCredits: number | null;
    perTopTierCredits: number | null;
  } | null;
  funnel?: { key: 'enrolled' | 'dialled' | 'picked_up' | 'won' | 'top_tier' | (string & {}); label: string; count: number }[] | null;
  cohorts?: { rows: InsightCohortRow[]; totals: InsightCohortRow } | null;
  days?: { rows: InsightDayRow[]; totals: InsightDayRow } | null;
  segments?: {
    availableFields: string[];
    a: InsightSegmentTable | null;
    b: InsightSegmentTable | null;
  } | null;
  voice?: {
    themes: {
      id: string;
      label: string;
      action: boolean;
      calls: number;
      /**
       * A whole percentage, 0–100 (`Math.round(100 * won / calls)`), NOT a 0–1
       * rate like `pickupRate`. Null when the campaign has no tiers.
       */
      wonRate: number | null;
    }[];
    quotes: { text: string; name: string | null; business: string | null; city: string | null; tier: string | null }[];
  } | null;
  retry?: {
    categories: string[];
    category: string | null;
    ladder: {
      attempt: '1' | '2' | '3' | '4' | '5+';
      firstReached: number;
      /** Out of 100, one decimal: the share of ever-reached leads first reached by this attempt. */
      cumulativePct: number;
      byTier: InsightTierCount[];
      unbucketed: number;
    }[];
    hourly: {
      hour: number;
      dials: number;
      pickedUp: number;
      /** A 0–1 fraction, three decimals: `pickedUp / dials`. */
      pickupRate: number | null;
      byTier: InsightTierCount[];
      /** Whole seconds. */
      avgConnectedSecs: number | null;
    }[];
  } | null;
  signals?: InsightSignal[] | null;
  actionLists?: {
    callbacks: InsightActionItem[];
    doNotCall: InsightActionItem[];
    themes: { themeId: string; label: string; items: InsightActionItem[] }[];
  } | null;
}

export interface DailySummaryResult {
  delivery: 'sent' | 'failed';
  sentAt?: string | null;
}

export type WhatsappStatus = 'sent' | 'skipped' | 'failed';

export interface CallLogRow {
  id: string;
  direction?: 'outbound' | 'inbound';
  startedAt?: string | null;
  campaign?: { id: string; name: string } | null;
  agent?: { id: string; name: string } | null;
  phone?: string | null;
  fields?: LeadFields | null;
  attemptOrdinal?: number | null;
  durationSecs?: number | null;
  status?: string | null;
  disposition?: string | null;
  tier?: InsightTier | null;
  whatsapp?: WhatsappStatus | null;
  hasRecording?: boolean;
  upstreamCallId?: string | null;
}

export interface CallLogPage {
  items?: CallLogRow[];
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
}

export interface CallLogDetail {
  id: string;
  summary?: { source: 'extraction' | 'call_note' | (string & {}); text: string } | null;
  transcript?: Transcript | null;
  themes?: string[] | null;
  extraction?: Record<string, unknown> | null;
  recordingAvailable?: boolean;
  upstreamCallId?: string | null;
}

export interface LeadTab {
  key: string;
  name: string;
  won: boolean;
  count: number;
}

export interface LeadRow {
  id: string;
  campaign?: { id: string; name: string } | null;
  phone?: string | null;
  fields?: LeadFields | null;
  attempts?: number;
  longestCallSecs?: number | null;
  tier?: InsightTier | null;
  whatsapp?: { status: WhatsappStatus; at: string } | null;
  enrolledAt?: string | null;
  importedHistory?: boolean;
}

export interface LeadsPage {
  tabs?: LeadTab[];
  bucket?: string;
  items?: LeadRow[];
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
}

export interface LeadDetail {
  id: string;
  statusMix?: { label: string; count: number }[] | null;
  costCredits?: number | null;
  representativeCall?: CallLogDetail | null;
  whatsapp?: { status: WhatsappStatus; at: string; template: string | null }[] | null;
}

/**
 * A workspace API key as the list returns it. The key itself is never sent
 * again after creation; `lastFour` is all that identifies it afterwards.
 */
export interface ApiKeySummary {
  id: string;
  name: string;
  lastFour: string;
  /** The creator's email. */
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** The create response: the one time `key` is shown. */
export interface ApiKeyCreated extends ApiKeySummary {
  key: string;
}

/**
 * A dot-separated path into a lead payload. A numeric segment indexes an
 * array (`items.0.phone`); a path that runs into a non-object yields nothing
 * rather than an error, and a key that itself contains a dot cannot be named.
 */
export type LeadMappingPath = string;

/**
 * One reason not to call a lead. Compared on the stringified value, trimmed
 * and case-insensitively; `value` is read by `equals` and `notEquals` only.
 */
export interface SkipRule {
  path: LeadMappingPath;
  op: 'equals' | 'notEquals' | 'isEmpty' | 'isNotEmpty';
  value?: string;
}

/**
 * How a campaign reads a payload it did not design: which paths hold the
 * phone, name, email and tags, which become agent variables, and which leads
 * to skip.
 *
 * Every slot is an **ordered list of paths, and the first non-empty value
 * wins** — one path is a list of one. `phone` must have at least one. Empty
 * means `null`, missing, `""` or whitespace only.
 *
 * `listPath: null` means the whole body is one lead, the usual webhook case;
 * otherwise it names the array of leads. `variables` keys are agent variable
 * names, stored on the contact under that name. `skipIf` skips a lead when
 * **any** rule matches, each one being a reason not to call.
 */
export interface LeadMapping {
  listPath: LeadMappingPath | null;
  fields: {
    phone: LeadMappingPath[];
    name: LeadMappingPath[];
    email: LeadMappingPath[];
    tags: LeadMappingPath[];
  };
  variables: Record<string, LeadMappingPath[]>;
  skipIf: SkipRule[];
}

/**
 * A campaign's lead intake as the settings tab reads it.
 *
 * `mapping: null` is the fixed format, not an unconfigured one: leads sent in
 * the documented shape are read as they always were. `hook: null` means no
 * secret URL exists, so nothing but an API key can push to this campaign; the
 * URL itself is never sent again after it is created, and `lastFour` is all
 * that identifies it. `sampleReceivedAt` is the latest stored payload, `null`
 * when there is none or it is older than a day.
 */
export interface LeadIntake {
  mapping: LeadMapping | null;
  hook: { lastFour: string; createdAt: string; lastUsedAt: string | null } | null;
  sampleReceivedAt: string | null;
}

/**
 * The create-or-regenerate response: the one time `url` is shown. Regenerating
 * replaces the secret, so the previous URL stops working at once.
 */
export interface LeadHookCreated {
  url: string;
  lastFour: string;
}

/**
 * The latest payload either door received for the campaign, as sent. It holds
 * a real person's details, which is why only the most recent one is kept and
 * only for a day.
 */
export interface LeadSample {
  body: unknown;
  receivedAt: string;
}

/**
 * Why one lead in a delivery was not added. Closed: these are the codes a
 * preview can return per row, and each has a sentence in
 * `lib/lead-intake/reasons.ts`.
 */
export type LeadRejectionReason =
  | 'INVALID_PHONE'
  | 'INVALID_FIELDS'
  | 'INVALID_METADATA'
  | 'RESERVED_METADATA_KEY'
  | 'PHONE_NOT_FOUND'
  | 'SKIPPED_BY_RULE';

/**
 * The first reason a delivery's leads were turned away, which may also be
 * about the request as a whole (`NO_LEADS`: the list path did not lead to a
 * list). Open on purpose: codes the backend may add later render as a generic
 * sentence rather than failing to render.
 */
export type LeadDeliveryReason = LeadRejectionReason | 'NO_LEADS' | (string & {});

/**
 * One request either door received, newest first, the last twenty per
 * campaign. It answers "my lead never arrived" without anyone reading logs.
 *
 * Counts are over people, not array entries: a phone sent twice in one
 * request is one lead. No payload is kept, and `maskedPhones` carries only the
 * last four digits of each number.
 */
export interface LeadDelivery {
  id: string;
  /**
   * `KEY` for the API with a key, `HOOK` for the secret URL, `REPLAY` for a
   * kept request re-run from Lead intake. Open, so a source the backend adds
   * later renders as itself rather than failing to render.
   */
  via: 'KEY' | 'HOOK' | 'REPLAY' | (string & {});
  receivedAt: string;
  leads: number;
  added: number;
  duplicates: number;
  skipped: number;
  invalid: number;
  firstReason: LeadDeliveryReason | null;
  maskedPhones: string[];
}

/** `GET …/lead-replay?days=`: how many refused lead requests are kept in the window. */
export interface LeadReplayCount {
  days: number;
  since: string;
  rejected: number;
  /** How many one replay request takes. Absent on an older backend. */
  batch?: number;
}

/** `POST …/lead-replay`: what one batch of replays did. */
export interface LeadReplayResult {
  replayed: number;
  added: number;
  duplicates: number;
  /** Replayed and refused again; still counted, for the next fix. */
  stillRejected: number;
  /** Refused requests in the window this batch did not reach. */
  remaining: number;
}

/**
 * What a mapping makes of a sample, without writing anything.
 *
 * `invalid[].index` is the zero-based position of the lead in the payload's
 * list; `rule` is the index into `skipIf` of the rule that skipped it, present
 * only on `SKIPPED_BY_RULE`.
 */
export interface LeadPreview {
  rows: {
    phone: string;
    name: string | null;
    email: string | null;
    tags: string[];
    variables: Record<string, string>;
  }[];
  invalid: { index: number; reason: LeadRejectionReason; rule?: number }[];
}
