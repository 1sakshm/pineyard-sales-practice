import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { accountOf, requireAuth } from '../middleware/auth.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { generateHookToken } from '../lib/apiKeys.js';
import { campaignInWorkspace, type CampaignWithAgent } from '../lib/campaign.js';
import { applyLeadMapping, leadMappingSchema, NoLeadsError, type LeadMapping } from '../lib/leadMapping.js';
import { DEFAULT_COUNTRY, type CountryCode } from '../lib/phone.js';
import { writeLimiter } from '../lib/writeLimiter.js';
import {
  LEAD_DELIVERIES_KEPT,
  LEAD_REPLAY_BATCH,
  countRejectedPayloads,
  fitsLeadSample,
  leadSampleCutoff,
  replayLeadPayloads,
} from '../services/leadIntake.js';

/**
 * A campaign's lead intake, managed from the dashboard: how its payloads are
 * read, the secret URL that receives them, the latest sample and the delivery
 * log.
 *
 * ADMIN on every route, reads included. The sample is a real person's
 * details, the URL is a credential that adds people to a dialing queue, and
 * the mapping decides which field of a stranger's payload is called — all of
 * it is management in the sense API keys are.
 *
 * Nothing here returns a token or its hash, except the one response that
 * mints the token.
 */
export const leadIntakeRoutes: Router = Router();

const CAMPAIGN = '/:workspaceId/campaigns/:campaignId';

function campaignOf(req: { params: Record<string, string | undefined> }, workspaceId: string) {
  return campaignInWorkspace(workspaceId, req.params.campaignId!);
}

/**
 * Every write refuses a stopped campaign, on the column — `complete` relabels
 * STOPPED to COMPLETED. Its intake takes no more leads, so changing how they
 * would be read, or minting a door to send them through, describes nothing.
 * Every other status edits freely: a mapping says how the next lead is read,
 * never what a call already placed was placed against.
 */
function refuseIfStopped(campaign: CampaignWithAgent): void {
  if (campaign.stoppedAt !== null) {
    throw new ApiError(
      409,
      'CAMPAIGN_CONTACTS_LOCKED',
      'This campaign was stopped, so it takes no more leads and its lead intake cannot be changed. ' +
        'Create a new campaign for further leads.',
    );
  }
}

/**
 * A mapping out of a request body, validated, with the refusal naming the
 * first field it got wrong — `mapping.fields.phone.0: …` — so the dashboard
 * can point at it. The key must be present: an omitted `mapping` is a
 * malformed request, never a quiet clear.
 */
function mappingFrom(body: unknown, { nullable }: { nullable: boolean }): LeadMapping | null {
  const record = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (!('mapping' in record) || (record.mapping === null && !nullable)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'mapping: A lead mapping is required.');
  }
  if (record.mapping === null) return null;

  const parsed = leadMappingSchema.safeParse(record.mapping);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const path = ['mapping', ...(issue?.path ?? [])].join('.');
    throw new ApiError(400, 'VALIDATION_ERROR', `${path}: ${issue?.message ?? 'Invalid value.'}`);
  }
  return parsed.data;
}

/** The newest sample still young enough to read, or null. */
async function freshSample(campaignId: string) {
  return prisma.campaignLeadSample.findFirst({
    where: { campaignId, receivedAt: { gt: leadSampleCutoff(new Date()) } },
  });
}

leadIntakeRoutes.get(
  `${CAMPAIGN}/lead-intake`,
  requireAuth,
  requireMembership('ADMIN'),
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    const [hook, sample] = await Promise.all([
      prisma.campaignLeadHook.findUnique({
        where: { campaignId: campaign.id },
        // An allow-list: the hash is never read off this row, so it cannot leak.
        select: { lastFour: true, createdAt: true, lastUsedAt: true },
      }),
      freshSample(campaign.id),
    ]);

    res.json({
      success: true,
      data: {
        mapping: campaign.leadMapping ?? null,
        hook,
        sampleReceivedAt: sample?.receivedAt ?? null,
      },
    });
  }),
);

leadIntakeRoutes.put(
  `${CAMPAIGN}/lead-mapping`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    refuseIfStopped(campaign);
    const mapping = mappingFrom(req.body, { nullable: true });

    // Stored as parsed, defaults filled in, so every reader meets one shape.
    // `null` is SQL NULL, not a JSON null: "no mapping" stays one test.
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { leadMapping: mapping === null ? Prisma.DbNull : (mapping as Prisma.InputJsonValue) },
    });

    res.json({ success: true, data: { mapping } });
  }),
);

/**
 * What a mapping would make of a sample — the posted one, else the stored one
 * — before anybody saves it. Writes nothing: no contact, no sample, no
 * delivery. Allowed on a stopped campaign, since it changes nothing.
 */
leadIntakeRoutes.post(
  `${CAMPAIGN}/lead-mapping/preview`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    const mapping = mappingFrom(req.body, { nullable: false })!;

    const posted = (req.body as { sample?: unknown }).sample;
    let sample: unknown;
    if (posted !== undefined && posted !== null) {
      // The stored sample's cap, so a mapping is never built from a payload
      // the real door would not have kept.
      if (!fitsLeadSample(JSON.stringify(posted))) {
        throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'A sample may be at most 64 KB.');
      }
      sample = posted;
    } else {
      const stored = await freshSample(campaign.id);
      if (!stored) {
        throw new ApiError(
          404,
          'NO_SAMPLE',
          'This campaign has no recent sample. Send a test lead to its URL, or paste a sample.',
        );
      }
      sample = stored.body;
    }

    const country = (campaign.defaultCountry ?? DEFAULT_COUNTRY) as CountryCode;
    let parsed;
    try {
      parsed = applyLeadMapping(sample, mapping, country);
    } catch (error) {
      if (!(error instanceof NoLeadsError)) throw error;
      // The message is the reader's own sentence, printed as it is; the code
      // rides in `details` for the dashboard to branch on, since a token on a
      // customer's screen is a token nobody can act on.
      throw new ApiError(400, 'VALIDATION_ERROR', error.message, { reason: error.code });
    }

    res.json({
      success: true,
      data: {
        rows: parsed.rows.map((row) => ({
          phone: row.phone,
          name: row.name ?? null,
          email: row.email ?? null,
          tags: row.tags,
          // A mapping's variables are stored as the contact's metadata.
          variables: row.metadata,
        })),
        invalid: parsed.invalid,
      },
    });
  }),
);

/**
 * Creates the campaign's secret URL, or regenerates it: one hook per
 * campaign, so the upsert replaces the hash and the old URL stops working at
 * once. The row's dates restart with it — `createdAt` is when THIS URL was
 * made and a `lastUsedAt` belonged to the one it replaced.
 */
leadIntakeRoutes.post(
  `${CAMPAIGN}/lead-hook`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    refuseIfStopped(campaign);
    // Without this service's own origin the URL would be a path nobody can
    // reach from outside; refused before a token is minted for it.
    if (!env.publicApiUrl) {
      throw new ApiError(503, 'INTEGRATIONS_NOT_CONFIGURED', 'Lead intake URLs are not set up yet.');
    }

    const account = accountOf(req);
    const { token, tokenHash, lastFour } = generateHookToken();
    const now = new Date();
    await prisma.campaignLeadHook.upsert({
      where: { campaignId: campaign.id },
      create: { campaignId: campaign.id, tokenHash, lastFour, createdByAccountId: account.id, createdAt: now },
      update: { tokenHash, lastFour, createdByAccountId: account.id, createdAt: now, lastUsedAt: null },
    });

    // The only response that ever carries the token. Only its hash is kept,
    // so a caller who loses the URL regenerates it.
    res.status(201).json({
      success: true,
      data: { url: `${env.publicApiUrl}/api/v1/hooks/${token}`, lastFour },
    });
  }),
);

/** Turns the URL off. Idempotent: no hook is the state asked for. */
leadIntakeRoutes.delete(
  `${CAMPAIGN}/lead-hook`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    refuseIfStopped(campaign);
    await prisma.campaignLeadHook.deleteMany({ where: { campaignId: campaign.id } });
    res.status(204).end();
  }),
);

/** The latest payload received, for the mapper; `null` when none is under a day old. */
leadIntakeRoutes.get(
  `${CAMPAIGN}/lead-sample`,
  requireAuth,
  requireMembership('ADMIN'),
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    const sample = await freshSample(campaign.id);
    res.json({
      success: true,
      data: sample ? { body: sample.body, receivedAt: sample.receivedAt } : null,
    });
  }),
);

leadIntakeRoutes.get(
  `${CAMPAIGN}/lead-deliveries`,
  requireAuth,
  requireMembership('ADMIN'),
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    const deliveries = await prisma.leadDelivery.findMany({
      where: { campaignId: campaign.id },
      select: {
        id: true,
        via: true,
        receivedAt: true,
        leads: true,
        added: true,
        duplicates: true,
        skipped: true,
        invalid: true,
        firstReason: true,
        maskedPhones: true,
      },
      // The prune's own order, so the twenty listed are the twenty kept.
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: LEAD_DELIVERIES_KEPT,
    });
    res.json({ success: true, data: { deliveries } });
  }),
);

/** The windows a replay offers, in days. Anything else is a 400: the dashboard offers these. */
const REPLAY_WINDOWS = [1, 7, 30] as const;

function replayWindow(raw: unknown): { days: number; since: Date } {
  const days = typeof raw === 'number' ? raw : NaN;
  if (!(REPLAY_WINDOWS as readonly number[]).includes(days)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'days: Choose 1, 7 or 30 days.');
  }
  return { days, since: new Date(Date.now() - days * 24 * 60 * 60 * 1000) };
}

/**
 * How many rejected lead requests are kept for the window, so the dashboard
 * can say what a replay would take before anybody presses it. A count only:
 * the payloads are strangers' details and no route returns them.
 */
leadIntakeRoutes.get(
  `${CAMPAIGN}/lead-replay`,
  requireAuth,
  requireMembership('ADMIN'),
  asyncHandler(async (req, res) => {
    const campaign = await campaignOf(req, workspaceOf(req).id);
    const raw = typeof req.query.days === 'string' && /^\d+$/.test(req.query.days) ? Number(req.query.days) : NaN;
    const { days, since } = replayWindow(raw);
    const rejected = await countRejectedPayloads(campaign.id, since);
    res.json({ success: true, data: { days, since, rejected, batch: LEAD_REPLAY_BATCH } });
  }),
);

/**
 * Re-runs the window's rejected lead requests through the campaign's intake
 * as it is now — after a mapping fix, typically. A batch at a time, bounded by
 * count and by time; `remaining` says whether to ask again. Refused on a
 * stopped campaign, as every intake write is, and with 409
 * `LEAD_REPLAY_IN_PROGRESS` while another replay of it runs.
 */
leadIntakeRoutes.post(
  `${CAMPAIGN}/lead-replay`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const workspaceId = workspaceOf(req).id;
    const campaign = await campaignOf(req, workspaceId);
    refuseIfStopped(campaign);
    const { since } = replayWindow((req.body as { days?: unknown } | undefined)?.days);
    const result = await replayLeadPayloads({ workspaceId, campaignId: campaign.id, since });
    res.json({ success: true, data: result });
  }),
);
