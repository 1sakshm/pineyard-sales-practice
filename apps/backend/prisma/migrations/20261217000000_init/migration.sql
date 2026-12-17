-- Pineyard Sales Practice: initial schema.
-- Generated from a database migrated with the full upstream history, so it
-- includes the hand-written indexes and constraints schema.prisma cannot express.


CREATE TYPE "AgentDirection" AS ENUM (
    'UNI',
    'BI'
);

CREATE TYPE "CallAttemptStatus" AS ENUM (
    'QUEUED',
    'RINGING',
    'IN_PROGRESS',
    'COMPLETED',
    'FAILED',
    'ABANDONED'
);

CREATE TYPE "CampaignContactSource" AS ENUM (
    'CSV',
    'LIBRARY',
    'API'
);

CREATE TYPE "CampaignContactStatus" AS ENUM (
    'PENDING',
    'QUEUED',
    'CALLING',
    'COMPLETED',
    'FAILED',
    'EXCLUDED',
    'SKIPPED'
);

CREATE TYPE "CampaignStatus" AS ENUM (
    'DRAFT',
    'SCHEDULED',
    'RUNNING',
    'PAUSED',
    'COMPLETED',
    'STOPPED',
    'CREDIT_EXHAUSTED'
);

CREATE TYPE "CampaignType" AS ENUM (
    'OUTBOUND',
    'INBOUND',
    'BOTH'
);

CREATE TYPE "ContactArmKind" AS ENUM (
    'FRESH',
    'RETRY',
    'FOLLOW_UP',
    'RESUME',
    'CALLBACK'
);

CREATE TYPE "CreditTransactionType" AS ENUM (
    'DID_PURCHASE',
    'DID_RENEWAL',
    'DID_RELEASE',
    'DID_RELEASE_NONPAYMENT',
    'ADJUSTMENT',
    'CALL_USAGE',
    'CALL_USAGE_SHORTFALL',
    'TEST_SESSION_USAGE',
    'TEST_SESSION_SHORTFALL',
    'ONBOARDING_TOPUP',
    'ACCOUNT_TRANSFER_OUT',
    'ACCOUNT_TRANSFER_IN',
    'DID_RELEASE_UPSTREAM'
);

CREATE TYPE "DailySummaryTrigger" AS ENUM (
    'SCHEDULED',
    'MANUAL'
);

CREATE TYPE "InviteStatus" AS ENUM (
    'PENDING',
    'ACCEPTED',
    'DECLINED',
    'REVOKED'
);

CREATE TYPE "LeadDeliveryVia" AS ENUM (
    'KEY',
    'HOOK',
    'REPLAY'
);

CREATE TYPE "NotificationScope" AS ENUM (
    'ALL_MEMBERS',
    'ADMINS_ONLY'
);

CREATE TYPE "PersonaSide" AS ENUM (
    'OUTBOUND',
    'INBOUND'
);

CREATE TYPE "PersonaSnapshotReason" AS ENUM (
    'DIRECTION_UNI_KEEP_OUTBOUND',
    'DIRECTION_UNI_KEEP_INBOUND',
    'DIRECTION_BI_REVIVE',
    'INBOUND_START_REVIVE',
    'RESTORE'
);

CREATE TYPE "PhoneNumberReleaseReason" AS ENUM (
    'RELEASED_BY_WORKSPACE',
    'NONPAYMENT',
    'RELEASED_UPSTREAM',
    'STAFF'
);

CREATE TYPE "PhoneNumberStatus" AS ENUM (
    'UNASSIGNED',
    'ASSIGNED',
    'RELEASED_NONPAYMENT',
    'PAST_DUE',
    'RELEASED_UPSTREAM'
);

CREATE TYPE "PlatformTopupStatus" AS ENUM (
    'CREATED',
    'ATTEMPTED',
    'FAILED',
    'CREDITED',
    'EXPIRED',
    'MISMATCH'
);

CREATE TYPE "PracticeAgentStatus" AS ENUM (
    'INVITED',
    'ACTIVE',
    'REMOVED'
);

CREATE TYPE "PracticeCallStatus" AS ENUM (
    'LIVE',
    'ENDED',
    'FAILED'
);

CREATE TYPE "PracticeDifficulty" AS ENUM (
    'EASY',
    'MEDIUM',
    'HARD'
);

CREATE TYPE "PracticeInviteStatus" AS ENUM (
    'QUEUED',
    'HELD',
    'SENT',
    'EXISTING_USER',
    'FAILED',
    'NOT_SENT'
);

CREATE TYPE "PracticeLeadRole" AS ENUM (
    'LEAD',
    'VIEWER'
);

CREATE TYPE "PracticeNudgeKind" AS ENUM (
    'INVITE_REMINDER',
    'PRACTICE_REMINDER',
    'ASSIGNMENT_DUE'
);

CREATE TYPE "PracticePersonaAudience" AS ENUM (
    'WORKSPACE',
    'TEAM'
);

CREATE TYPE "PracticeScoreStatus" AS ENUM (
    'PENDING',
    'SCORED',
    'TOO_SHORT',
    'FAILED'
);

CREATE TYPE "PracticeStatus" AS ENUM (
    'OFF',
    'SETUP',
    'LIVE'
);

CREATE TYPE "TestSessionSource" AS ENUM (
    'DASHBOARD',
    'PRACTICE'
);

CREATE TYPE "TestSessionStatus" AS ENUM (
    'ACTIVE',
    'ENDING',
    'COMPLETED',
    'FAILED',
    'ABANDONED'
);

CREATE TYPE "TierStatus" AS ENUM (
    'ACTIVE',
    'REMOVED'
);

CREATE TYPE "WhatsappOutcome" AS ENUM (
    'SENT',
    'SKIPPED',
    'FAILED'
);

CREATE TYPE "WorkspaceResourceKind" AS ENUM (
    'DOCUMENT',
    'DICTIONARY',
    'FUNCTION',
    'CONNECTION'
);

CREATE TYPE "WorkspaceRole" AS ENUM (
    'ADMIN',
    'MEMBER'
);

CREATE TABLE "Account" (
    id text NOT NULL,
    "clerkUserId" text NOT NULL,
    email text NOT NULL,
    name text,
    "imageUrl" text,
    credits bigint DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "concurrencyLimit" integer,
    "isSuperAdmin" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Account_credits_nonnegative" CHECK ((credits >= 0))
);

CREATE TABLE "AccountTier" (
    id text NOT NULL,
    "accountId" text NOT NULL,
    "tierId" text NOT NULL,
    "priceCreditsPerMin" bigint,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "billingIncrementSecs" integer,
    CONSTRAINT "AccountTier_billingIncrementSecs_range" CHECK ((("billingIncrementSecs" IS NULL) OR (("billingIncrementSecs" >= 1) AND ("billingIncrementSecs" <= 600))))
);

CREATE TABLE "Agent" (
    id text NOT NULL,
    "externalId" text NOT NULL,
    "workspaceId" text,
    name text NOT NULL,
    status text,
    "agentType" text,
    "voiceId" text,
    "voiceName" text,
    language text,
    "documentCount" integer,
    variables jsonb DEFAULT '[]'::jsonb NOT NULL,
    "rawConfig" jsonb,
    "lastSyncedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "voiceTierSlug" text,
    "inboundEnabled" boolean DEFAULT false NOT NULL,
    direction "AgentDirection" DEFAULT 'UNI'::"AgentDirection" NOT NULL
);

CREATE TABLE "AgentPersonaSnapshot" (
    id text NOT NULL,
    "agentId" text NOT NULL,
    "workspaceId" text,
    side "PersonaSide" NOT NULL,
    reason "PersonaSnapshotReason" NOT NULL,
    config jsonb NOT NULL,
    hooks jsonb NOT NULL,
    "takenByUserId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "AnalyticsCursor" (
    id text DEFAULT 'singleton'::text NOT NULL,
    "lastStartedAt" timestamp(3) without time zone,
    "lastCallId" text,
    "coverageFrom" timestamp(3) without time zone,
    "lastRunAt" timestamp(3) without time zone,
    "lastRunCount" integer DEFAULT 0 NOT NULL,
    "lastRunTruncated" boolean DEFAULT false NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "ApiKey" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    name text NOT NULL,
    "keyHash" text NOT NULL,
    "lastFour" text NOT NULL,
    "createdByAccountId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastUsedAt" timestamp(3) without time zone,
    "revokedAt" timestamp(3) without time zone
);

CREATE TABLE "CallAttempt" (
    id text NOT NULL,
    "campaignId" text,
    "campaignContactId" text,
    "workspaceId" text NOT NULL,
    "accountId" text NOT NULL,
    "attemptNo" integer NOT NULL,
    "upstreamCallId" text,
    "upstreamSessionId" text,
    status "CallAttemptStatus" DEFAULT 'QUEUED'::"CallAttemptStatus" NOT NULL,
    disposition text,
    "upstreamStatus" text,
    "answeredBy" text,
    "hangupCause" text,
    "startedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "answeredAt" timestamp(3) without time zone,
    "endedAt" timestamp(3) without time zone,
    "durationSecs" integer,
    "tierId" text,
    "tierSlug" text,
    "rateCreditsPerMin" bigint,
    "costCredits" bigint,
    "chargedAt" timestamp(3) without time zone,
    shortfall boolean DEFAULT false NOT NULL,
    "launchError" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "fromNumber" text,
    "resolvedAt" timestamp(3) without time zone,
    extraction jsonb,
    "billedSecs" integer,
    "billingIncrementSecs" integer,
    kind text,
    "errorCode" text,
    "errorMessage" text,
    "hangupSource" text,
    transcript jsonb,
    variables jsonb,
    "recordingAvailable" boolean,
    "billDurationSeconds" integer,
    "endCallReason" text
);

CREATE TABLE "CallRecord" (
    id text NOT NULL,
    "upstreamCallId" text NOT NULL,
    "workspaceId" text,
    "agentId" text,
    direction text,
    status text,
    disposition text,
    phone text,
    "startedAt" timestamp(3) without time zone,
    "durationSecs" integer,
    "creditsCharged" bigint,
    "ingestedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "Campaign" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    name text NOT NULL,
    "agentId" text,
    status "CampaignStatus" DEFAULT 'DRAFT'::"CampaignStatus" NOT NULL,
    "fromTime" text,
    "toTime" text,
    timezone text,
    "defaultCountry" text,
    "retryCount" integer DEFAULT 2 NOT NULL,
    "cooldownMinutes" integer DEFAULT 120 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "concurrencyLimit" integer DEFAULT 2 NOT NULL,
    "phoneNumberId" text,
    description text,
    "retryDelaysMinutes" integer[] DEFAULT ARRAY[]::integer[],
    "retryConcurrency" integer DEFAULT 0 NOT NULL,
    "callbackEnabled" boolean DEFAULT true NOT NULL,
    "variableMap" jsonb,
    "stoppedAt" timestamp(3) without time zone,
    "scheduledStartAt" timestamp(3) without time zone,
    "scheduleError" text,
    "rrCursor" integer DEFAULT 0 NOT NULL,
    "totalContacts" integer DEFAULT 0 NOT NULL,
    "completedCount" integer DEFAULT 0 NOT NULL,
    "failedCount" integer DEFAULT 0 NOT NULL,
    "skippedCount" integer DEFAULT 0 NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "pausedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "leadBucketKey" text,
    "wonBuckets" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "followUpDelayHours" integer DEFAULT 24 NOT NULL,
    "maxGoalFollowUps" integer DEFAULT 2 NOT NULL,
    "maxTotalDials" integer DEFAULT 6 NOT NULL,
    goal text,
    "immediateCallbackMinutes" integer DEFAULT 3 NOT NULL,
    "goalEnabled" boolean DEFAULT true NOT NULL,
    "dialDays" integer[] DEFAULT ARRAY[]::integer[] NOT NULL,
    "haltReason" text,
    "retrySharePercent" integer DEFAULT 0 NOT NULL,
    "maxDialsPerDay" integer DEFAULT 2 NOT NULL,
    type "CampaignType" DEFAULT 'OUTBOUND'::"CampaignType" NOT NULL,
    "insightConfig" jsonb,
    "leadMapping" jsonb
);

CREATE TABLE "CampaignContact" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    "contactId" text NOT NULL,
    status "CampaignContactStatus" DEFAULT 'PENDING'::"CampaignContactStatus" NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    "lastAttemptAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "nextEligibleAt" timestamp(3) without time zone,
    "callbackAt" timestamp(3) without time zone,
    "callbackCount" integer DEFAULT 0 NOT NULL,
    "lastSessionId" text,
    disposition text,
    "answeredBy" text,
    "claimedAt" timestamp(3) without time zone,
    "followUpCount" integer DEFAULT 0 NOT NULL,
    "goalAchieved" boolean,
    "armKind" "ContactArmKind" DEFAULT 'FRESH'::"ContactArmKind" NOT NULL,
    "lastImmediateAt" timestamp(3) without time zone,
    source "CampaignContactSource" DEFAULT 'CSV'::"CampaignContactSource" NOT NULL
);

CREATE TABLE "CampaignContactGoal" (
    id text NOT NULL,
    "campaignContactId" text NOT NULL,
    "attemptLog" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "goalMissing" text,
    "lastCallNote" text DEFAULT ''::text NOT NULL,
    memory text,
    "memoryAttempt" integer
);

CREATE TABLE "CampaignDailySummary" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    "localDate" text NOT NULL,
    trigger "DailySummaryTrigger" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CampaignInboundCall" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    "campaignContactId" text,
    "contactId" text,
    "workspaceId" text NOT NULL,
    "phoneNumberId" text NOT NULL,
    "fromNumber" text NOT NULL,
    "upstreamCallId" text,
    "upstreamSessionId" text,
    "arrivedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "endedAt" timestamp(3) without time zone,
    "durationSecs" integer,
    disposition text,
    extraction jsonb,
    "costCredits" bigint,
    "upstreamPhoneCallId" text,
    transcript jsonb,
    "recordingAvailable" boolean,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CampaignInboundClaim" (
    "phoneNumberId" text NOT NULL,
    "campaignId" text NOT NULL,
    "agentId" text NOT NULL,
    "claimedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CampaignLeadHook" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    "tokenHash" text NOT NULL,
    "lastFour" text NOT NULL,
    "createdByAccountId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastUsedAt" timestamp(3) without time zone
);

CREATE TABLE "CampaignLeadSample" (
    "campaignId" text NOT NULL,
    body jsonb NOT NULL,
    "receivedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CampaignLeadSummary" (
    "campaignContactId" text NOT NULL,
    "campaignId" text NOT NULL,
    phone text NOT NULL,
    name text,
    business text,
    city text,
    category text,
    volume text,
    placed integer NOT NULL,
    "inboundCalls" integer NOT NULL,
    reached boolean NOT NULL,
    "lastPlacedAt" timestamp(3) without time zone,
    "lastInboundAt" timestamp(3) without time zone,
    "lastCallAt" timestamp(3) without time zone,
    "enrolledAt" timestamp(3) without time zone NOT NULL,
    "longestReachedSecs" integer,
    "importedHistory" boolean NOT NULL,
    answers text[],
    "refreshedAt" timestamp(3) without time zone NOT NULL,
    "searchText" text[],
    "contactId" text NOT NULL
);

CREATE TABLE "CampaignLeadTier" (
    "campaignId" text NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    won boolean NOT NULL,
    disqualified boolean NOT NULL,
    rank integer NOT NULL
);

CREATE TABLE "CampaignPhoneNumber" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    "phoneNumberId" text NOT NULL,
    "position" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "Contact" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    phone text NOT NULL,
    name text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    email text,
    tags text[] DEFAULT ARRAY[]::text[]
);

CREATE TABLE "CreditTransaction" (
    id text NOT NULL,
    "accountId" text NOT NULL,
    "workspaceId" text,
    "phoneNumberId" text,
    amount bigint NOT NULL,
    type "CreditTransactionType" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "callAttemptId" text,
    note text,
    reference text,
    "testSessionId" text
);

CREATE TABLE "DoNotCall" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    phone text NOT NULL,
    reason text,
    "sourceCampaignContactId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "LeadDelivery" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    via "LeadDeliveryVia" NOT NULL,
    "receivedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    leads integer NOT NULL,
    added integer NOT NULL,
    duplicates integer NOT NULL,
    skipped integer NOT NULL,
    invalid integer NOT NULL,
    "firstReason" text,
    "maskedPhones" text[]
);

CREATE TABLE "LeadPayload" (
    id text NOT NULL,
    "campaignId" text NOT NULL,
    via "LeadDeliveryVia" NOT NULL,
    "receivedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    body jsonb NOT NULL,
    rejected boolean DEFAULT true NOT NULL,
    "firstReason" text,
    "settledAt" timestamp(3) without time zone,
    "replayedAt" timestamp(3) without time zone,
    "replayCount" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "LeadSummaryState" (
    id text DEFAULT 'singleton'::text NOT NULL,
    watermark timestamp(3) without time zone,
    "sweepCursor" text,
    "fullSweepAt" timestamp(3) without time zone,
    fingerprints jsonb DEFAULT '{}'::jsonb NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "Notification" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    scope "NotificationScope" NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    href text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "NotificationRead" (
    id text NOT NULL,
    "notificationId" text NOT NULL,
    "accountId" text NOT NULL,
    "readAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PhoneNumber" (
    id text NOT NULL,
    did text NOT NULL,
    "externalId" text,
    provider text,
    "countryCode" text,
    "numberType" text,
    "providerStatus" text,
    "providerExpiresAt" timestamp(3) without time zone,
    "rawProvider" jsonb,
    "lastSyncedAt" timestamp(3) without time zone,
    status "PhoneNumberStatus" DEFAULT 'UNASSIGNED'::"PhoneNumberStatus" NOT NULL,
    "workspaceId" text,
    "monthlyPriceCredits" bigint,
    "rentedAt" timestamp(3) without time zone,
    "nextRenewalAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "pastDueSince" timestamp(3) without time zone,
    "rentedPriceCredits" bigint,
    "reservedAt" timestamp(3) without time zone
);

CREATE TABLE "PhoneNumberRental" (
    id text NOT NULL,
    "phoneNumberId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "rentedAt" timestamp(3) without time zone,
    "releasedAt" timestamp(3) without time zone,
    reason "PhoneNumberReleaseReason",
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PlatformTopup" (
    id text NOT NULL,
    "paymentOrderId" text NOT NULL,
    "shortUrl" text NOT NULL,
    "amountRupees" integer NOT NULL,
    "gstRupees" integer NOT NULL,
    "totalRupees" integer NOT NULL,
    status "PlatformTopupStatus" DEFAULT 'CREATED'::"PlatformTopupStatus" NOT NULL,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "creditedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PracticeAgent" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    email text NOT NULL,
    "leadId" text,
    "accountId" text,
    status "PracticeAgentStatus" DEFAULT 'INVITED'::"PracticeAgentStatus" NOT NULL,
    "addedByAccountId" text NOT NULL,
    "addedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "activatedAt" timestamp(3) without time zone,
    "removedAt" timestamp(3) without time zone,
    "lastActiveAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    name text,
    "joinedAt" timestamp(3) without time zone,
    "declinedAt" timestamp(3) without time zone,
    "inviteStatus" "PracticeInviteStatus",
    "invitedAt" timestamp(3) without time zone,
    "lastInviteError" text,
    "inviteAttempts" integer DEFAULT 0 NOT NULL,
    "lastNudgedAt" timestamp(3) without time zone,
    "erasedAt" timestamp(3) without time zone
);

CREATE TABLE "PracticeAssignment" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "personaId" text NOT NULL,
    "leadId" text,
    "createdByAccountId" text NOT NULL,
    "createdByEmail" text NOT NULL,
    "dueAt" timestamp(3) without time zone,
    "targetCalls" integer,
    "targetPasses" integer,
    "targetScore" integer,
    "criterionKey" text,
    note text,
    "cancelledAt" timestamp(3) without time zone,
    "remindedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PracticeAssignmentAgent" (
    "assignmentId" text NOT NULL,
    "practiceAgentId" text NOT NULL,
    "callsDone" integer DEFAULT 0 NOT NULL,
    "passesDone" integer DEFAULT 0 NOT NULL,
    "bestScore" integer,
    "completedAt" timestamp(3) without time zone
);

CREATE TABLE "PracticeAuditLog" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "actorType" text NOT NULL,
    "actorAccountId" text,
    "actorLabel" text NOT NULL,
    action text NOT NULL,
    "targetType" text,
    "targetId" text,
    details jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PracticeCallNote" (
    id text NOT NULL,
    "sessionId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "authorAccountId" text NOT NULL,
    "authorEmail" text NOT NULL,
    body text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PracticeNudge" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "practiceAgentId" text NOT NULL,
    kind "PracticeNudgeKind" NOT NULL,
    "sentByAccountId" text,
    status text NOT NULL,
    error text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PracticePersona" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "agentId" text NOT NULL,
    name text NOT NULL,
    difficulty "PracticeDifficulty" DEFAULT 'MEDIUM'::"PracticeDifficulty" NOT NULL,
    "promptFields" jsonb DEFAULT '{}'::jsonb NOT NULL,
    criteria jsonb DEFAULT '[]'::jsonb NOT NULL,
    "passScore" integer DEFAULT 70 NOT NULL,
    "scorecardVersion" integer DEFAULT 1 NOT NULL,
    published boolean DEFAULT false NOT NULL,
    "premadeKey" text,
    "extractionSetExternalId" text,
    "createdByAccountId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    brief jsonb,
    audience "PracticePersonaAudience" DEFAULT 'WORKSPACE'::"PracticePersonaAudience" NOT NULL,
    "teamLeadId" text,
    "callCapSecs" integer,
    "testedAt" timestamp(3) without time zone,
    "pendingDetachSetIds" text[] DEFAULT ARRAY[]::text[],
    "extractionRulesVersion" integer DEFAULT 1 NOT NULL
);

CREATE TABLE "PracticeScoreOverride" (
    id text NOT NULL,
    "sessionId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "criterionKey" text NOT NULL,
    "aiAnswer" jsonb,
    answer jsonb,
    note text,
    "byAccountId" text NOT NULL,
    "byEmail" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PracticeScorecardVersion" (
    id text NOT NULL,
    "personaId" text NOT NULL,
    version integer NOT NULL,
    criteria jsonb NOT NULL,
    "passScore" integer NOT NULL,
    "createdByAccountId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PracticeSession" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "practiceAgentId" text,
    "leadId" text,
    "personaId" text NOT NULL,
    "personaName" text NOT NULL,
    difficulty "PracticeDifficulty" NOT NULL,
    "testSessionId" text NOT NULL,
    status "PracticeCallStatus" DEFAULT 'LIVE'::"PracticeCallStatus" NOT NULL,
    "startedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "endedAt" timestamp(3) without time zone,
    "endReason" text,
    "endKeyHash" text,
    "durationSecs" integer,
    "scoreStatus" "PracticeScoreStatus" DEFAULT 'PENDING'::"PracticeScoreStatus" NOT NULL,
    score integer,
    passed boolean,
    "fatalFailed" boolean DEFAULT false NOT NULL,
    answers jsonb,
    scorecard jsonb NOT NULL,
    "scorecardVersion" integer NOT NULL,
    "passScore" integer NOT NULL,
    extracted jsonb,
    transcript jsonb,
    "scoredAt" timestamp(3) without time zone,
    "scoreDeadline" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "isLeadTest" boolean DEFAULT false NOT NULL,
    "callCapSecs" integer,
    "startedByAccountId" text,
    "tooShortReason" text,
    "coveragePct" integer,
    "aiScore" integer,
    "aiPassed" boolean,
    "scoringRulesVersion" integer DEFAULT 1 NOT NULL,
    "rescoredAt" timestamp(3) without time zone,
    "needsReview" boolean DEFAULT false NOT NULL,
    "reviewReasons" text[] DEFAULT ARRAY[]::text[],
    "reviewedAt" timestamp(3) without time zone,
    "reviewedByAccountId" text,
    "reviewedByEmail" text,
    "repFlags" text[] DEFAULT ARRAY[]::text[],
    "repFlagNote" text,
    "repFlaggedAt" timestamp(3) without time zone,
    delivery jsonb,
    "assignmentId" text,
    "contentPrunedAt" timestamp(3) without time zone,
    CONSTRAINT "PracticeSession_lead_test_agent_check" CHECK ((("isLeadTest" AND ("practiceAgentId" IS NULL)) OR ((NOT "isLeadTest") AND ("practiceAgentId" IS NOT NULL))))
);

CREATE TABLE "PracticeSettings" (
    "workspaceId" text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "liveCallCap" integer DEFAULT 20 NOT NULL,
    "dailyLimit" integer DEFAULT 50 NOT NULL,
    "callCapSecs" integer DEFAULT 600 NOT NULL,
    "defaultPassScore" integer DEFAULT 70 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    status "PracticeStatus" DEFAULT 'OFF'::"PracticeStatus" NOT NULL,
    "maxCallCapSecs" integer DEFAULT 1800 NOT NULL,
    "seatLimit" integer,
    "weeklyGoalCalls" integer,
    "retentionDays" integer
);

CREATE TABLE "SalesLead" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    email text NOT NULL,
    "accountId" text,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "removedAt" timestamp(3) without time zone,
    name text,
    "linkedAt" timestamp(3) without time zone,
    "lastSeenAt" timestamp(3) without time zone,
    "inviteStatus" "PracticeInviteStatus",
    "invitedAt" timestamp(3) without time zone,
    "lastInviteError" text,
    "digestOptOut" boolean DEFAULT false NOT NULL,
    "lastDigestAt" timestamp(3) without time zone,
    role "PracticeLeadRole" DEFAULT 'LEAD'::"PracticeLeadRole" NOT NULL
);

CREATE TABLE "SuperAdminAction" (
    id text NOT NULL,
    "accountId" text,
    "workspaceId" text,
    method text NOT NULL,
    path text NOT NULL,
    status integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "subjectAccountId" text
);

CREATE TABLE "TestSession" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "accountId" text NOT NULL,
    "agentId" text NOT NULL,
    "startedByAccountId" text NOT NULL,
    "upstreamSessionId" text,
    status "TestSessionStatus" DEFAULT 'ACTIVE'::"TestSessionStatus" NOT NULL,
    "upstreamStatus" text,
    "tierId" text,
    "tierSlug" text,
    "rateCreditsPerMin" bigint,
    "billingIncrementSecs" integer,
    "durationSecs" integer,
    "billedSecs" integer,
    "costCredits" bigint,
    "chargedAt" timestamp(3) without time zone,
    shortfall boolean DEFAULT false NOT NULL,
    "startedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "endedAt" timestamp(3) without time zone,
    "resolvedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    source "TestSessionSource" DEFAULT 'DASHBOARD'::"TestSessionSource" NOT NULL,
    "reservedCredits" bigint
);

CREATE TABLE "Tier" (
    id text NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    status "TierStatus" DEFAULT 'ACTIVE'::"TierStatus" NOT NULL,
    "defaultPriceCreditsPerMin" bigint,
    "isDefault" boolean DEFAULT false NOT NULL,
    "lastSyncedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "billingIncrementSecs" integer,
    CONSTRAINT "Tier_billingIncrementSecs_range" CHECK ((("billingIncrementSecs" IS NULL) OR (("billingIncrementSecs" >= 1) AND ("billingIncrementSecs" <= 600))))
);

CREATE TABLE "WebhookEvent" (
    id text NOT NULL,
    "eventKey" text NOT NULL,
    event text NOT NULL,
    "receivedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "WhatsappMessage" (
    id text NOT NULL,
    "dedupeKey" text NOT NULL,
    "messageId" text,
    "upstreamSessionId" text,
    "toNumber" text,
    "templateRef" text,
    provider text,
    outcome "WhatsappOutcome" NOT NULL,
    "errorCode" text,
    "eventAt" timestamp(3) without time zone NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "Workspace" (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    color text,
    "ownerAccountId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastAgentSyncAt" timestamp(3) without time zone,
    "deletedAt" timestamp(3) without time zone,
    "partnerCustomerId" text
);

CREATE TABLE "WorkspaceInvite" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    email text NOT NULL,
    role "WorkspaceRole" NOT NULL,
    status "InviteStatus" DEFAULT 'PENDING'::"InviteStatus" NOT NULL,
    "invitedById" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "WorkspaceMember" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "accountId" text NOT NULL,
    role "WorkspaceRole" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "WorkspaceResource" (
    id text NOT NULL,
    kind "WorkspaceResourceKind" NOT NULL,
    "externalId" text NOT NULL,
    "workspaceId" text NOT NULL,
    name text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

ALTER TABLE ONLY "AccountTier"
    ADD CONSTRAINT "AccountTier_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Account"
    ADD CONSTRAINT "Account_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "AgentPersonaSnapshot"
    ADD CONSTRAINT "AgentPersonaSnapshot_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Agent"
    ADD CONSTRAINT "Agent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "AnalyticsCursor"
    ADD CONSTRAINT "AnalyticsCursor_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ApiKey"
    ADD CONSTRAINT "ApiKey_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CallAttempt"
    ADD CONSTRAINT "CallAttempt_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CallRecord"
    ADD CONSTRAINT "CallRecord_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignContactGoal"
    ADD CONSTRAINT "CampaignContactGoal_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignContact"
    ADD CONSTRAINT "CampaignContact_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignDailySummary"
    ADD CONSTRAINT "CampaignDailySummary_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignInboundCall"
    ADD CONSTRAINT "CampaignInboundCall_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignInboundClaim"
    ADD CONSTRAINT "CampaignInboundClaim_pkey" PRIMARY KEY ("phoneNumberId");

ALTER TABLE ONLY "CampaignLeadHook"
    ADD CONSTRAINT "CampaignLeadHook_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CampaignLeadSample"
    ADD CONSTRAINT "CampaignLeadSample_pkey" PRIMARY KEY ("campaignId");

ALTER TABLE ONLY "CampaignLeadSummary"
    ADD CONSTRAINT "CampaignLeadSummary_pkey" PRIMARY KEY ("campaignContactId");

ALTER TABLE ONLY "CampaignLeadTier"
    ADD CONSTRAINT "CampaignLeadTier_pkey" PRIMARY KEY ("campaignId", key);

ALTER TABLE ONLY "CampaignPhoneNumber"
    ADD CONSTRAINT "CampaignPhoneNumber_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Campaign"
    ADD CONSTRAINT "Campaign_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Contact"
    ADD CONSTRAINT "Contact_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "DoNotCall"
    ADD CONSTRAINT "DoNotCall_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "LeadDelivery"
    ADD CONSTRAINT "LeadDelivery_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "LeadPayload"
    ADD CONSTRAINT "LeadPayload_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "LeadSummaryState"
    ADD CONSTRAINT "LeadSummaryState_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "NotificationRead"
    ADD CONSTRAINT "NotificationRead_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Notification"
    ADD CONSTRAINT "Notification_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PhoneNumberRental"
    ADD CONSTRAINT "PhoneNumberRental_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PhoneNumber"
    ADD CONSTRAINT "PhoneNumber_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PlatformTopup"
    ADD CONSTRAINT "PlatformTopup_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeAgent"
    ADD CONSTRAINT "PracticeAgent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeAssignmentAgent"
    ADD CONSTRAINT "PracticeAssignmentAgent_pkey" PRIMARY KEY ("assignmentId", "practiceAgentId");

ALTER TABLE ONLY "PracticeAssignment"
    ADD CONSTRAINT "PracticeAssignment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeAuditLog"
    ADD CONSTRAINT "PracticeAuditLog_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeCallNote"
    ADD CONSTRAINT "PracticeCallNote_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeNudge"
    ADD CONSTRAINT "PracticeNudge_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticePersona"
    ADD CONSTRAINT "PracticePersona_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeScoreOverride"
    ADD CONSTRAINT "PracticeScoreOverride_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeScorecardVersion"
    ADD CONSTRAINT "PracticeScorecardVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PracticeSettings"
    ADD CONSTRAINT "PracticeSettings_pkey" PRIMARY KEY ("workspaceId");

ALTER TABLE ONLY "SalesLead"
    ADD CONSTRAINT "SalesLead_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SuperAdminAction"
    ADD CONSTRAINT "SuperAdminAction_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "TestSession"
    ADD CONSTRAINT "TestSession_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Tier"
    ADD CONSTRAINT "Tier_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WebhookEvent"
    ADD CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WhatsappMessage"
    ADD CONSTRAINT "WhatsappMessage_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WorkspaceMember"
    ADD CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WorkspaceResource"
    ADD CONSTRAINT "WorkspaceResource_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Workspace"
    ADD CONSTRAINT "Workspace_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX "AccountTier_accountId_tierId_key" ON "AccountTier" USING btree ("accountId", "tierId");

CREATE INDEX "AccountTier_tierId_idx" ON "AccountTier" USING btree ("tierId");

CREATE UNIQUE INDEX "Account_clerkUserId_key" ON "Account" USING btree ("clerkUserId");

CREATE UNIQUE INDEX "Account_email_key" ON "Account" USING btree (email);

CREATE INDEX "AgentPersonaSnapshot_agentId_createdAt_idx" ON "AgentPersonaSnapshot" USING btree ("agentId", "createdAt");

CREATE INDEX "AgentPersonaSnapshot_agentId_side_createdAt_idx" ON "AgentPersonaSnapshot" USING btree ("agentId", side, "createdAt");

CREATE UNIQUE INDEX "Agent_externalId_key" ON "Agent" USING btree ("externalId");

CREATE INDEX "Agent_workspaceId_idx" ON "Agent" USING btree ("workspaceId");

CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey" USING btree ("keyHash");

CREATE INDEX "ApiKey_workspaceId_idx" ON "ApiKey" USING btree ("workspaceId");

CREATE INDEX "CallAttempt_accountId_status_idx" ON "CallAttempt" USING btree ("accountId", status);

CREATE UNIQUE INDEX "CallAttempt_campaignContactId_attemptNo_key" ON "CallAttempt" USING btree ("campaignContactId", "attemptNo");

CREATE INDEX "CallAttempt_campaignContactId_idx" ON "CallAttempt" USING btree ("campaignContactId");

CREATE INDEX "CallAttempt_campaignId_startedAt_idx" ON "CallAttempt" USING btree ("campaignId", "startedAt");

CREATE INDEX "CallAttempt_campaignId_status_idx" ON "CallAttempt" USING btree ("campaignId", status);

CREATE INDEX "CallAttempt_status_startedAt_idx" ON "CallAttempt" USING btree (status, "startedAt");

CREATE UNIQUE INDEX "CallAttempt_upstreamCallId_key" ON "CallAttempt" USING btree ("upstreamCallId");

CREATE UNIQUE INDEX "CallAttempt_upstreamSessionId_key" ON "CallAttempt" USING btree ("upstreamSessionId");

CREATE INDEX "CallAttempt_workspaceId_startedAt_idx" ON "CallAttempt" USING btree ("workspaceId", "startedAt");

CREATE INDEX "CallRecord_startedAt_idx" ON "CallRecord" USING btree ("startedAt");

CREATE UNIQUE INDEX "CallRecord_upstreamCallId_key" ON "CallRecord" USING btree ("upstreamCallId");

CREATE INDEX "CallRecord_workspaceId_disposition_idx" ON "CallRecord" USING btree ("workspaceId", disposition);

CREATE INDEX "CallRecord_workspaceId_startedAt_idx" ON "CallRecord" USING btree ("workspaceId", "startedAt");

CREATE UNIQUE INDEX "CampaignContactGoal_campaignContactId_key" ON "CampaignContactGoal" USING btree ("campaignContactId");

CREATE INDEX "CampaignContact_campaignId_callbackAt_idx" ON "CampaignContact" USING btree ("campaignId", "callbackAt");

CREATE UNIQUE INDEX "CampaignContact_campaignId_contactId_key" ON "CampaignContact" USING btree ("campaignId", "contactId");

CREATE INDEX "CampaignContact_campaignId_status_idx" ON "CampaignContact" USING btree ("campaignId", status);

CREATE INDEX "CampaignContact_campaignId_status_nextEligibleAt_idx" ON "CampaignContact" USING btree ("campaignId", status, "nextEligibleAt");

CREATE INDEX "CampaignContact_contactId_idx" ON "CampaignContact" USING btree ("contactId");

CREATE UNIQUE INDEX "CampaignDailySummary_campaignId_localDate_trigger_key" ON "CampaignDailySummary" USING btree ("campaignId", "localDate", trigger);

CREATE INDEX "CampaignInboundCall_campaignContactId_idx" ON "CampaignInboundCall" USING btree ("campaignContactId");

CREATE INDEX "CampaignInboundCall_campaignId_arrivedAt_idx" ON "CampaignInboundCall" USING btree ("campaignId", "arrivedAt");

CREATE UNIQUE INDEX "CampaignInboundCall_upstreamCallId_key" ON "CampaignInboundCall" USING btree ("upstreamCallId");

CREATE UNIQUE INDEX "CampaignInboundCall_upstreamPhoneCallId_key" ON "CampaignInboundCall" USING btree ("upstreamPhoneCallId");

CREATE UNIQUE INDEX "CampaignInboundCall_upstreamSessionId_key" ON "CampaignInboundCall" USING btree ("upstreamSessionId");

CREATE INDEX "CampaignInboundClaim_campaignId_idx" ON "CampaignInboundClaim" USING btree ("campaignId");

CREATE UNIQUE INDEX "CampaignLeadHook_campaignId_key" ON "CampaignLeadHook" USING btree ("campaignId");

CREATE UNIQUE INDEX "CampaignLeadHook_tokenHash_key" ON "CampaignLeadHook" USING btree ("tokenHash");

CREATE INDEX "CampaignLeadSummary_campaignId_idx" ON "CampaignLeadSummary" USING btree ("campaignId");

CREATE UNIQUE INDEX "CampaignPhoneNumber_campaignId_phoneNumberId_key" ON "CampaignPhoneNumber" USING btree ("campaignId", "phoneNumberId");

CREATE UNIQUE INDEX "CampaignPhoneNumber_campaignId_position_key" ON "CampaignPhoneNumber" USING btree ("campaignId", "position");

CREATE INDEX "CampaignPhoneNumber_phoneNumberId_idx" ON "CampaignPhoneNumber" USING btree ("phoneNumberId");

CREATE INDEX "Campaign_agentId_idx" ON "Campaign" USING btree ("agentId");

CREATE INDEX "Campaign_phoneNumberId_idx" ON "Campaign" USING btree ("phoneNumberId");

CREATE INDEX "Campaign_status_scheduledStartAt_idx" ON "Campaign" USING btree (status, "scheduledStartAt");

CREATE INDEX "Campaign_workspaceId_idx" ON "Campaign" USING btree ("workspaceId");

CREATE INDEX "Contact_workspaceId_idx" ON "Contact" USING btree ("workspaceId");

CREATE UNIQUE INDEX "Contact_workspaceId_phone_key" ON "Contact" USING btree ("workspaceId", phone);

CREATE INDEX "CreditTransaction_accountId_createdAt_idx" ON "CreditTransaction" USING btree ("accountId", "createdAt");

CREATE UNIQUE INDEX "CreditTransaction_accountId_reference_key" ON "CreditTransaction" USING btree ("accountId", reference);

CREATE INDEX "CreditTransaction_callAttemptId_idx" ON "CreditTransaction" USING btree ("callAttemptId");

CREATE INDEX "CreditTransaction_phoneNumberId_idx" ON "CreditTransaction" USING btree ("phoneNumberId");

CREATE INDEX "CreditTransaction_type_createdAt_idx" ON "CreditTransaction" USING btree (type, "createdAt");

CREATE INDEX "CreditTransaction_workspaceId_createdAt_idx" ON "CreditTransaction" USING btree ("workspaceId", "createdAt");

CREATE UNIQUE INDEX "DoNotCall_campaignId_phone_key" ON "DoNotCall" USING btree ("campaignId", phone);

CREATE INDEX "LeadDelivery_campaignId_receivedAt_idx" ON "LeadDelivery" USING btree ("campaignId", "receivedAt");

CREATE INDEX "LeadPayload_campaignId_rejected_receivedAt_idx" ON "LeadPayload" USING btree ("campaignId", rejected, "receivedAt");

CREATE INDEX "LeadPayload_receivedAt_idx" ON "LeadPayload" USING btree ("receivedAt");

CREATE INDEX "NotificationRead_accountId_idx" ON "NotificationRead" USING btree ("accountId");

CREATE UNIQUE INDEX "NotificationRead_notificationId_accountId_key" ON "NotificationRead" USING btree ("notificationId", "accountId");

CREATE INDEX "Notification_workspaceId_scope_createdAt_idx" ON "Notification" USING btree ("workspaceId", scope, "createdAt");

CREATE UNIQUE INDEX "PhoneNumberRental_open_key" ON "PhoneNumberRental" USING btree ("phoneNumberId") WHERE ("releasedAt" IS NULL);

CREATE INDEX "PhoneNumberRental_phoneNumberId_releasedAt_idx" ON "PhoneNumberRental" USING btree ("phoneNumberId", "releasedAt");

CREATE INDEX "PhoneNumberRental_workspaceId_releasedAt_idx" ON "PhoneNumberRental" USING btree ("workspaceId", "releasedAt");

CREATE UNIQUE INDEX "PhoneNumber_did_key" ON "PhoneNumber" USING btree (did);

CREATE UNIQUE INDEX "PhoneNumber_externalId_key" ON "PhoneNumber" USING btree ("externalId");

CREATE INDEX "PhoneNumber_status_idx" ON "PhoneNumber" USING btree (status);

CREATE INDEX "PhoneNumber_status_nextRenewalAt_idx" ON "PhoneNumber" USING btree (status, "nextRenewalAt");

CREATE INDEX "PhoneNumber_workspaceId_idx" ON "PhoneNumber" USING btree ("workspaceId");

CREATE UNIQUE INDEX "PlatformTopup_paymentOrderId_key" ON "PlatformTopup" USING btree ("paymentOrderId");

CREATE INDEX "PlatformTopup_status_expiresAt_idx" ON "PlatformTopup" USING btree (status, "expiresAt");

CREATE INDEX "PracticeAgent_accountId_idx" ON "PracticeAgent" USING btree ("accountId");

CREATE INDEX "PracticeAgent_email_idx" ON "PracticeAgent" USING btree (email);

CREATE INDEX "PracticeAgent_leadId_idx" ON "PracticeAgent" USING btree ("leadId");

CREATE UNIQUE INDEX "PracticeAgent_workspaceId_email_key" ON "PracticeAgent" USING btree ("workspaceId", email);

CREATE INDEX "PracticeAssignmentAgent_practiceAgentId_idx" ON "PracticeAssignmentAgent" USING btree ("practiceAgentId");

CREATE INDEX "PracticeAssignment_personaId_idx" ON "PracticeAssignment" USING btree ("personaId");

CREATE INDEX "PracticeAssignment_workspaceId_createdAt_idx" ON "PracticeAssignment" USING btree ("workspaceId", "createdAt");

CREATE INDEX "PracticeAuditLog_workspaceId_createdAt_idx" ON "PracticeAuditLog" USING btree ("workspaceId", "createdAt");

CREATE INDEX "PracticeCallNote_sessionId_createdAt_idx" ON "PracticeCallNote" USING btree ("sessionId", "createdAt");

CREATE INDEX "PracticeNudge_practiceAgentId_createdAt_idx" ON "PracticeNudge" USING btree ("practiceAgentId", "createdAt");

CREATE INDEX "PracticeNudge_workspaceId_createdAt_idx" ON "PracticeNudge" USING btree ("workspaceId", "createdAt");

CREATE UNIQUE INDEX "PracticePersona_agentId_key" ON "PracticePersona" USING btree ("agentId");

CREATE INDEX "PracticePersona_teamLeadId_idx" ON "PracticePersona" USING btree ("teamLeadId");

CREATE INDEX "PracticePersona_workspaceId_published_idx" ON "PracticePersona" USING btree ("workspaceId", published);

CREATE INDEX "PracticeScoreOverride_sessionId_createdAt_idx" ON "PracticeScoreOverride" USING btree ("sessionId", "createdAt");

CREATE INDEX "PracticeScoreOverride_workspaceId_createdAt_idx" ON "PracticeScoreOverride" USING btree ("workspaceId", "createdAt");

CREATE UNIQUE INDEX "PracticeScorecardVersion_personaId_version_key" ON "PracticeScorecardVersion" USING btree ("personaId", version);

CREATE INDEX "PracticeSession_assignmentId_idx" ON "PracticeSession" USING btree ("assignmentId");

CREATE INDEX "PracticeSession_leadId_startedAt_idx" ON "PracticeSession" USING btree ("leadId", "startedAt");

CREATE INDEX "PracticeSession_personaId_startedAt_idx" ON "PracticeSession" USING btree ("personaId", "startedAt");

CREATE INDEX "PracticeSession_practiceAgentId_startedAt_idx" ON "PracticeSession" USING btree ("practiceAgentId", "startedAt");

CREATE INDEX "PracticeSession_scoreStatus_idx" ON "PracticeSession" USING btree ("scoreStatus");

CREATE INDEX "PracticeSession_status_idx" ON "PracticeSession" USING btree (status);

CREATE UNIQUE INDEX "PracticeSession_testSessionId_key" ON "PracticeSession" USING btree ("testSessionId");

CREATE INDEX "PracticeSession_workspaceId_needsReview_idx" ON "PracticeSession" USING btree ("workspaceId", "needsReview");

CREATE INDEX "PracticeSession_workspaceId_startedAt_idx" ON "PracticeSession" USING btree ("workspaceId", "startedAt");

CREATE INDEX "SalesLead_email_idx" ON "SalesLead" USING btree (email);

CREATE UNIQUE INDEX "SalesLead_workspaceId_email_key" ON "SalesLead" USING btree ("workspaceId", email);

CREATE INDEX "SuperAdminAction_accountId_createdAt_idx" ON "SuperAdminAction" USING btree ("accountId", "createdAt");

CREATE INDEX "SuperAdminAction_createdAt_idx" ON "SuperAdminAction" USING btree ("createdAt");

CREATE INDEX "SuperAdminAction_subjectAccountId_createdAt_idx" ON "SuperAdminAction" USING btree ("subjectAccountId", "createdAt");

CREATE INDEX "SuperAdminAction_workspaceId_createdAt_idx" ON "SuperAdminAction" USING btree ("workspaceId", "createdAt");

CREATE INDEX "TestSession_accountId_status_idx" ON "TestSession" USING btree ("accountId", status);

CREATE INDEX "TestSession_status_startedAt_idx" ON "TestSession" USING btree (status, "startedAt");

CREATE UNIQUE INDEX "TestSession_upstreamSessionId_key" ON "TestSession" USING btree ("upstreamSessionId");

CREATE INDEX "TestSession_workspaceId_startedAt_idx" ON "TestSession" USING btree ("workspaceId", "startedAt");

CREATE UNIQUE INDEX "Tier_isDefault_key" ON "Tier" USING btree ("isDefault") WHERE "isDefault";

CREATE UNIQUE INDEX "Tier_slug_key" ON "Tier" USING btree (slug);

CREATE UNIQUE INDEX "WebhookEvent_eventKey_key" ON "WebhookEvent" USING btree ("eventKey");

CREATE INDEX "WebhookEvent_receivedAt_idx" ON "WebhookEvent" USING btree ("receivedAt");

CREATE UNIQUE INDEX "WhatsappMessage_dedupeKey_key" ON "WhatsappMessage" USING btree ("dedupeKey");

CREATE INDEX "WhatsappMessage_upstreamSessionId_idx" ON "WhatsappMessage" USING btree ("upstreamSessionId");

CREATE INDEX "WorkspaceInvite_email_status_idx" ON "WorkspaceInvite" USING btree (email, status);

CREATE UNIQUE INDEX "WorkspaceInvite_workspaceId_email_status_key" ON "WorkspaceInvite" USING btree ("workspaceId", email, status);

CREATE INDEX "WorkspaceMember_accountId_idx" ON "WorkspaceMember" USING btree ("accountId");

CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_accountId_key" ON "WorkspaceMember" USING btree ("workspaceId", "accountId");

CREATE UNIQUE INDEX "WorkspaceResource_kind_externalId_key" ON "WorkspaceResource" USING btree (kind, "externalId");

CREATE INDEX "WorkspaceResource_workspaceId_kind_idx" ON "WorkspaceResource" USING btree ("workspaceId", kind);

CREATE INDEX "Workspace_deletedAt_idx" ON "Workspace" USING btree ("deletedAt");

CREATE INDEX "Workspace_ownerAccountId_idx" ON "Workspace" USING btree ("ownerAccountId");

CREATE UNIQUE INDEX "Workspace_partnerCustomerId_key" ON "Workspace" USING btree ("partnerCustomerId");

CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace" USING btree (slug);

CREATE INDEX call_attempts_campaign_extraction_idx ON "CallAttempt" USING btree ("campaignId", "campaignContactId", "attemptNo" DESC) WHERE (extraction IS NOT NULL);

CREATE INDEX call_attempts_campaign_reached_idx ON "CallAttempt" USING btree ("campaignId", "campaignContactId") WHERE (disposition = ANY (ARRAY['completed'::text, 'transferred'::text]));

CREATE INDEX call_attempts_updated_at_idx ON "CallAttempt" USING brin ("updatedAt");

CREATE INDEX campaign_contacts_arm_lane_idx ON "CampaignContact" USING btree ("campaignId", status, "armKind");

CREATE INDEX campaign_contacts_callback_claim_idx ON "CampaignContact" USING btree ("campaignId", "callbackAt") WHERE ((status = 'PENDING'::"CampaignContactStatus") AND ("callbackAt" IS NOT NULL));

CREATE INDEX campaign_contacts_export_keyset_idx ON "CampaignContact" USING btree ("campaignId", "createdAt", id);

CREATE INDEX campaign_contacts_updated_at_idx ON "CampaignContact" USING btree ("updatedAt");

CREATE INDEX campaign_inbound_calls_updated_at_idx ON "CampaignInboundCall" USING brin ("updatedAt");

CREATE INDEX contacts_updated_at_idx ON "Contact" USING brin ("updatedAt");

CREATE UNIQUE INDEX practice_sessions_one_live_per_agent ON "PracticeSession" USING btree ("practiceAgentId") WHERE ((status = 'LIVE'::"PracticeCallStatus") AND ("practiceAgentId" IS NOT NULL));

CREATE UNIQUE INDEX test_sessions_one_live_per_workspace ON "TestSession" USING btree ("workspaceId") WHERE ((status = 'ACTIVE'::"TestSessionStatus") AND (source = 'DASHBOARD'::"TestSessionSource"));

ALTER TABLE ONLY "AccountTier"
    ADD CONSTRAINT "AccountTier_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "AccountTier"
    ADD CONSTRAINT "AccountTier_tierId_fkey" FOREIGN KEY ("tierId") REFERENCES "Tier"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "AgentPersonaSnapshot"
    ADD CONSTRAINT "AgentPersonaSnapshot_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Agent"
    ADD CONSTRAINT "Agent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "ApiKey"
    ADD CONSTRAINT "ApiKey_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "ApiKey"
    ADD CONSTRAINT "ApiKey_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CallAttempt"
    ADD CONSTRAINT "CallAttempt_campaignContactId_fkey" FOREIGN KEY ("campaignContactId") REFERENCES "CampaignContact"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "CallAttempt"
    ADD CONSTRAINT "CallAttempt_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "CampaignContactGoal"
    ADD CONSTRAINT "CampaignContactGoal_campaignContactId_fkey" FOREIGN KEY ("campaignContactId") REFERENCES "CampaignContact"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignContact"
    ADD CONSTRAINT "CampaignContact_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignContact"
    ADD CONSTRAINT "CampaignContact_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CampaignDailySummary"
    ADD CONSTRAINT "CampaignDailySummary_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignInboundClaim"
    ADD CONSTRAINT "CampaignInboundClaim_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignInboundClaim"
    ADD CONSTRAINT "CampaignInboundClaim_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignLeadHook"
    ADD CONSTRAINT "CampaignLeadHook_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignLeadHook"
    ADD CONSTRAINT "CampaignLeadHook_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CampaignLeadSample"
    ADD CONSTRAINT "CampaignLeadSample_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignLeadSummary"
    ADD CONSTRAINT "CampaignLeadSummary_campaignContactId_fkey" FOREIGN KEY ("campaignContactId") REFERENCES "CampaignContact"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignLeadTier"
    ADD CONSTRAINT "CampaignLeadTier_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignPhoneNumber"
    ADD CONSTRAINT "CampaignPhoneNumber_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CampaignPhoneNumber"
    ADD CONSTRAINT "CampaignPhoneNumber_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "Campaign"
    ADD CONSTRAINT "Campaign_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "Campaign"
    ADD CONSTRAINT "Campaign_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "Campaign"
    ADD CONSTRAINT "Campaign_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Contact"
    ADD CONSTRAINT "Contact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_callAttemptId_fkey" FOREIGN KEY ("callAttemptId") REFERENCES "CallAttempt"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_testSessionId_fkey" FOREIGN KEY ("testSessionId") REFERENCES "TestSession"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CreditTransaction"
    ADD CONSTRAINT "CreditTransaction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "DoNotCall"
    ADD CONSTRAINT "DoNotCall_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "LeadDelivery"
    ADD CONSTRAINT "LeadDelivery_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "LeadPayload"
    ADD CONSTRAINT "LeadPayload_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "NotificationRead"
    ADD CONSTRAINT "NotificationRead_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "NotificationRead"
    ADD CONSTRAINT "NotificationRead_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Notification"
    ADD CONSTRAINT "Notification_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PhoneNumberRental"
    ADD CONSTRAINT "PhoneNumberRental_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PhoneNumberRental"
    ADD CONSTRAINT "PhoneNumberRental_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PhoneNumber"
    ADD CONSTRAINT "PhoneNumber_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PracticeAgent"
    ADD CONSTRAINT "PracticeAgent_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "SalesLead"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PracticeAgent"
    ADD CONSTRAINT "PracticeAgent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeAssignmentAgent"
    ADD CONSTRAINT "PracticeAssignmentAgent_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "PracticeAssignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeAssignmentAgent"
    ADD CONSTRAINT "PracticeAssignmentAgent_practiceAgentId_fkey" FOREIGN KEY ("practiceAgentId") REFERENCES "PracticeAgent"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeAssignment"
    ADD CONSTRAINT "PracticeAssignment_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "SalesLead"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PracticeAssignment"
    ADD CONSTRAINT "PracticeAssignment_personaId_fkey" FOREIGN KEY ("personaId") REFERENCES "PracticePersona"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeAssignment"
    ADD CONSTRAINT "PracticeAssignment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeCallNote"
    ADD CONSTRAINT "PracticeCallNote_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PracticeSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeNudge"
    ADD CONSTRAINT "PracticeNudge_practiceAgentId_fkey" FOREIGN KEY ("practiceAgentId") REFERENCES "PracticeAgent"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticePersona"
    ADD CONSTRAINT "PracticePersona_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PracticePersona"
    ADD CONSTRAINT "PracticePersona_teamLeadId_fkey" FOREIGN KEY ("teamLeadId") REFERENCES "SalesLead"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PracticePersona"
    ADD CONSTRAINT "PracticePersona_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeScoreOverride"
    ADD CONSTRAINT "PracticeScoreOverride_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PracticeSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeScorecardVersion"
    ADD CONSTRAINT "PracticeScorecardVersion_personaId_fkey" FOREIGN KEY ("personaId") REFERENCES "PracticePersona"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "PracticeAssignment"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "SalesLead"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_personaId_fkey" FOREIGN KEY ("personaId") REFERENCES "PracticePersona"(id) ON UPDATE CASCADE ON DELETE RESTRICT NOT VALID;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_practiceAgentId_fkey" FOREIGN KEY ("practiceAgentId") REFERENCES "PracticeAgent"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_testSessionId_fkey" FOREIGN KEY ("testSessionId") REFERENCES "TestSession"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PracticeSession"
    ADD CONSTRAINT "PracticeSession_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;

ALTER TABLE ONLY "PracticeSettings"
    ADD CONSTRAINT "PracticeSettings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "SalesLead"
    ADD CONSTRAINT "SalesLead_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "SuperAdminAction"
    ADD CONSTRAINT "SuperAdminAction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SuperAdminAction"
    ADD CONSTRAINT "SuperAdminAction_subjectAccountId_fkey" FOREIGN KEY ("subjectAccountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SuperAdminAction"
    ADD CONSTRAINT "SuperAdminAction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "WorkspaceMember"
    ADD CONSTRAINT "WorkspaceMember_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "WorkspaceMember"
    ADD CONSTRAINT "WorkspaceMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "WorkspaceResource"
    ADD CONSTRAINT "WorkspaceResource_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Workspace"
    ADD CONSTRAINT "Workspace_ownerAccountId_fkey" FOREIGN KEY ("ownerAccountId") REFERENCES "Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

