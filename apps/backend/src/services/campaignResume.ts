import type { CampaignStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { agentIsUsable } from '../lib/agentVisibility.js';
import { CAMPAIGN_INCLUDE, type CampaignWithAgent } from '../lib/campaign.js';
import { assertCampaignDialable, ensureCallerNumberReady } from '../lib/campaignStart.js';
import type { ConcurrencyUpdate } from '../lib/campaignConfig.js';
import { releaseInboundClaims, runInboundStart } from '../lib/inboundStart.js';
import { prepareCampaignAgent } from './campaignExtraction.js';
import { notify } from '../lib/notify.js';

/**
 * Putting a halted campaign back into RUNNING, in one place.
 *
 * Two doors again, for the reason `campaignStart.ts` gives for start: an
 * operator pressing Resume, and the public lead API following a re-open it
 * caused. The second runs with nobody watching, so it must be refused for
 * exactly what would refuse the first — a copy of these gates would drift,
 * and the copy that drifted would be the one dialing at 2am.
 *
 * Throws an `ApiError` on a refusal. Both callers have somewhere to put one:
 * the route answers with it, and the lead API reports its code beside leads it
 * has already accepted.
 */

/**
 * The statuses resume may be asked from. CREDIT_EXHAUSTED is the dispatcher's
 * own halt and the operator's to lift — a status only the dialer can write and
 * nothing accepts is a campaign stranded by a top-up nobody could act on.
 */
export const RESUMABLE: readonly CampaignStatus[] = ['PAUSED', 'CREDIT_EXHAUSTED'];

export async function resumeCampaign({
  campaign,
  workspaceId,
  notice,
  concurrency,
}: {
  campaign: CampaignWithAgent;
  workspaceId: string;
  /** The notification's sentence: who resumed it, or why it resumed itself.
   *  The title is the same for every door and is written here. */
  notice: string;
  /** Already validated against the stored pair by the caller. */
  concurrency: ConcurrencyUpdate;
}): Promise<CampaignWithAgent> {
  if (!RESUMABLE.includes(campaign.status)) {
    throw new ApiError(
      409,
      'INVALID_CAMPAIGN_TRANSITION',
      `A ${campaign.status.toLowerCase()} campaign cannot be resumed.`,
    );
  }

  // Not a null check. `agentId` being set proves only that an Agent row
  // exists — staff unassign by setting `Agent.workspaceId = null` and sync
  // retires by setting `status`, both UPDATEs the foreign key cannot see, so a
  // campaign can hold a perfectly valid id for an agent it cannot use.
  //
  // Read from the row the caller already joined rather than queried again: a
  // second read is taken at a different instant, so the gate and the response
  // could disagree about the same campaign within one request.
  if (!agentIsUsable(campaign.agent, campaign.workspaceId)) {
    throw new ApiError(
      409,
      'CAMPAIGN_AGENT_REQUIRED',
      'Assign an agent before starting this campaign.',
    );
  }

  /**
   * The dialer's own gates, and then the one thing resume does upstream.
   *
   * Local checks first and the platform call last, so a resume that is going
   * to be refused never writes to a partner account every customer shares.
   * A pure INBOUND campaign answers rather than dials, so the outbound gates
   * do not apply to it; BOTH runs both, using the identical inbound gate and
   * claim start does (`runInboundStart`, a no-op for OUTBOUND).
   */
  if (campaign.type === 'OUTBOUND' || campaign.type === 'BOTH') {
    await assertCampaignDialable(campaign);
    await ensureCallerNumberReady(campaign.phoneNumber!.did);
  }
  await runInboundStart(campaign);

  /**
   * Guarded on the from-state rather than written by id.
   *
   * The route only ever raced another click, but the lead API runs beside a
   * person: a resume and a stop can both pass their reads and both write.
   * Unguarded, the later write wins whatever it found, and a campaign stopped
   * a moment ago would be put back to dialing by a lead push.
   */
  const { count } = await prisma.campaign.updateMany({
    where: { id: campaign.id, status: { in: [...RESUMABLE] } },
    // Cleared rather than left standing: the column answers "paused since
    // when", and a resumed campaign is neither paused nor halted.
    data: { status: 'RUNNING', pausedAt: null, haltReason: null, ...concurrency },
  });

  const updated = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaign.id },
    ...CAMPAIGN_INCLUDE,
  });

  if (count === 0) {
    // The inbound claim above was taken for a resume that did not happen. A
    // campaign another request has just put into RUNNING owns those claims
    // now and keeps them; one that has stopped must not go on answering.
    if (updated.status !== 'RUNNING') await releaseInboundClaims(campaign.id);

    throw new ApiError(
      409,
      'INVALID_CAMPAIGN_TRANSITION',
      `A ${updated.status.toLowerCase()} campaign cannot be resumed.`,
    );
  }

  /**
   * The things a campaign needs upstream that are not about placing the call:
   * the extraction key that lets a finished call say a callback was asked
   * for, and — for a goal campaign — the verdict set plus the managed block in
   * the agent's prompt.
   *
   * **After** the transition, deliberately. Every write is idempotent and
   * safe to re-run on every start and resume, and none may ever fail one — a
   * campaign that cannot book callbacks still dials, and refusing to resume it
   * over this would be the worse outcome. Failures notify.
   */
  if (campaign.agent) {
    // Read on its own rather than widened into `CAMPAIGN_INCLUDE`: the
    // platform's id for an agent is not a campaign field, and an include that
    // grows for one caller is one careless spread away from a response.
    const agent = await prisma.agent.findUnique({
      where: { id: campaign.agent.id },
      select: { externalId: true },
    });

    if (agent) await prepareCampaignAgent(agent.externalId, workspaceId, updated);
  }

  // "Why is this campaign dialling again" is a question a MEMBER can act on,
  // so the whole workspace sees it — whichever door it came through.
  void notify(
    workspaceId,
    'ALL_MEMBERS',
    'campaign.resumed',
    `${updated.name} was resumed`,
    notice,
    `/campaigns/${updated.id}`,
  );

  return updated;
}
