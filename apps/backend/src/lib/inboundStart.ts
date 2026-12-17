import { Prisma, type PhoneNumberStatus } from '@prisma/client';
import { ApiError } from './errors.js';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { phoneNumberIsUsable } from './phoneNumberVisibility.js';
import { isInboundFacing } from './campaignConfig.js';
import { rotationOf, type CampaignWithAgent } from './campaign.js';
import {
  clearPhoneNumberAgent,
  listPlatformPhoneNumbers,
  voicelinkInboundReady,
  type PlatformPhoneNumber,
} from '../adapter/vocobase.js';
import { ensureInboundFace } from './ensureInboundFace.js';
import { inboundAgentOf, matchPlatformNumber, visibleInboundAgents } from './platformBinding.js';

/**
 * The DID shape the inbound start path needs — exactly what `CAMPAIGN_INCLUDE`
 * projects for a rotation number, so the resolved rotation can be passed
 * straight in. `phoneNumberIsUsable` reads `status`/`workspaceId`; the claim
 * and the readiness call read `id`/`did`.
 */
export interface InboundDid {
  id: string;
  did: string;
  /** The id sync mirrored for this DID — the carrier's own DID id, NOT the
   *  platform's phone-number UUID (see `matchPlatformNumber`). Tried first when
   *  matching a platform row, and the release's unbind id only when the
   *  platform cannot be read. Null on a row sync has not matched. */
  externalId: string | null;
  status: PhoneNumberStatus;
  workspaceId: string | null;
}

/**
 * The local gates an INBOUND/BOTH campaign passes before its start reaches the
 * platform — the inbound twin of `assertCampaignDialable`, and run beside it.
 *
 * Every gate is local, so a start that will be refused never writes routing to
 * a partner account every customer shares. The face enable, the claim and the
 * upstream readiness pass all come after this (design §5.1, G5–G6).
 *
 * G0 is the load-bearing one: an OUTBOUND campaign takes no new gate at all, so
 * this feature can never refuse a start that succeeds today.
 */
export async function assertInboundStartable(
  campaign: CampaignWithAgent,
  dids: InboundDid[],
): Promise<void> {
  // G0 — outbound-only campaigns are untouched.
  if (!isInboundFacing(campaign.type)) return;

  // G1 — the deployment kill switch, the shape DIALER_ENABLED has.
  if (!env.inboundEnabled) {
    throw new ApiError(
      409,
      'INBOUND_DISABLED',
      'Inbound calling is turned off on this deployment.',
    );
  }

  // G2 is gone: an agent without a face is no longer refused here, it is
  // given one. See `ensureInboundFace`, which `runInboundStart` calls after
  // these gates — after, so a start that is going to be refused for any other
  // reason never writes to the partner account, and deliberately not from
  // inside this function, which asserts and must not act.

  // G3 — an inbound campaign with nothing to answer on.
  if (dids.length === 0) {
    throw new ApiError(
      409,
      'CAMPAIGN_INBOUND_DID_REQUIRED',
      'Attach at least one phone number before starting this campaign.',
    );
  }

  // G4 — the existing rule: ASSIGNED | PAST_DUE, and this workspace's.
  for (const did of dids) {
    if (!phoneNumberIsUsable(did, campaign.workspaceId)) {
      throw new ApiError(
        409,
        'CAMPAIGN_INBOUND_DID_UNAVAILABLE',
        `${did.did} is no longer available to this workspace.`,
      );
    }
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * The full DID rows this campaign will answer on — its rotation, loaded whole.
 *
 * The rotation carries only ids on the joined campaign row; the inbound path
 * needs each number's `did`, `externalId` and usability, so those are read
 * here rather than widening `CAMPAIGN_INCLUDE`'s deliberately narrow number
 * projection.
 */
export async function resolveInboundDids(campaign: CampaignWithAgent): Promise<InboundDid[]> {
  const ids = rotationOf(campaign);
  if (ids.length === 0) return [];

  const rows = await prisma.phoneNumber.findMany({
    where: { id: { in: ids } },
    select: { id: true, did: true, externalId: true, status: true, workspaceId: true },
  });

  // Preserve rotation order; a number that vanished between read and here is
  // simply absent, which G3/G4 then judge.
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is InboundDid => row !== undefined);
}

/**
 * The whole inbound half of a start or resume, in order: resolve the DIDs, run
 * the local gates, create the agent's inbound face if it has none, then claim
 * and provision. A no-op for OUTBOUND. Called by both doors into RUNNING so
 * they cannot drift.
 *
 * **The enable sits between the gates and the claim, and the order is the
 * point.** Every local refusal has already been made, so a start that was
 * going to fail never asks the platform to build anything; and the face
 * exists before the readiness pass binds the agent to a DID, which is the
 * step that needs it. A campaign with no agent skips the enable, and none of
 * the gates above looks at the agent: the one refusal it meets is
 * `claimInboundDids`' own fail-closed guard, before anything is claimed.
 */
export async function runInboundStart(campaign: CampaignWithAgent): Promise<void> {
  if (!isInboundFacing(campaign.type)) return;
  const dids = await resolveInboundDids(campaign);
  await assertInboundStartable(campaign, dids);
  await assertInboundDidsFree(campaign, dids);
  if (campaign.agent) await ensureInboundFace(campaign.agent);
  await claimInboundDids(campaign, dids);
}

/**
 * G4b — refuses a number the platform already has answering inbound for a
 * DIFFERENT agent (2026-10-19). The only remote gate before anything is
 * written: it reads, it never acts, so a refused start leaves the face, the
 * claims and the platform's routing exactly as they were.
 *
 * Why the claim table is not enough. `CAMPAIGN_INBOUND_DID_CONFLICT` catches a
 * rival Pineyard campaign, because Pineyard wrote that claim. A binding made in the
 * platform's own console — a support line somebody set up there by hand — is
 * in no table of ours, and `voicelinkInboundReady` would quietly repoint it at
 * this campaign's agent; the release on stop then cleared it, so the support
 * line went from answering for its own agent to answering for nobody. Refusing
 * is the decided behaviour: the number has an owner, and only a person can
 * say whether taking it over is what they meant.
 *
 * - **The same agent is not a conflict.** A restart or a resume finds the
 *   binding this campaign's own agent left (or that somebody made for that
 *   agent on purpose), and taking it over changes nothing.
 * - **An agent bound with inbound OFF is not a conflict** — that is a caller-id
 *   binding, and `inboundAgentOf` says why.
 * - **Every offending number is checked before refusing**, so the message can
 *   say how many there are. It names the first: one sentence an operator can
 *   act on beats a list of a hundred they have to read.
 * - **The agent is named only when it is this workspace's** (`visibleInboundAgents`):
 *   an agent from the pool or another tenant is "an agent outside this
 *   workspace", which is enough to know the number is not free without
 *   learning whose it is. Staff get the platform's own id and name in the log.
 *
 * **Fails CLOSED.** A platform that cannot be read cannot say a number is free,
 * and starting anyway is the exact silent takeover this gate exists to stop —
 * so an unreadable inventory refuses with 502 `CAMPAIGN_INBOUND_DID_UNVERIFIED`
 * (502, the status every upstream outage on this service answers with). The
 * message says to try again: nothing was written, so trying again is safe.
 *
 * A campaign with no agent is not judged here; `claimInboundDids` refuses it
 * on its own terms, before anything is claimed.
 */
export async function assertInboundDidsFree(
  campaign: CampaignWithAgent,
  dids: InboundDid[],
): Promise<void> {
  if (!isInboundFacing(campaign.type) || dids.length === 0) return;
  const ownAgent = campaign.agent?.externalId;
  if (!ownAgent) return;

  let rows: PlatformPhoneNumber[];
  try {
    rows = await listPlatformPhoneNumbers();
  } catch (err) {
    console.error(
      `[inbound] could not read the platform's phone numbers for campaign ${campaign.id}:`,
      err,
    );
    throw new ApiError(
      502,
      'CAMPAIGN_INBOUND_DID_UNVERIFIED',
      "This campaign's numbers could not be checked with the voice platform, so it was not " +
        'started. Nothing was changed; try again in a minute.',
    );
  }

  const taken: Array<{ did: string; agent: { id: string; name: string | null } }> = [];
  for (const did of dids) {
    const agent = inboundAgentOf(matchPlatformNumber(rows, did));
    if (agent && agent.id !== ownAgent) taken.push({ did: did.did, agent });
  }
  if (taken.length === 0) return;

  const first = taken[0]!;
  console.warn(
    `[inbound] refused to start campaign ${campaign.id}: ${taken.length} number(s) already ` +
      'answer inbound for another agent',
    { numbers: taken.map((t) => ({ did: t.did, agentId: t.agent.id, agentName: t.agent.name })) },
  );

  // Named whoever holds it, by product decision: the operator has to find that
  // agent to free the number, and "an agent outside this workspace" gave them
  // nothing to look for. The local name wins when the agent is mirrored here;
  // otherwise the platform's. The platform's agent id still never leaves.
  const visible = (await visibleInboundAgents(campaign.workspaceId, [first.agent.id])).get(
    first.agent.id,
  );
  const name = visible?.name ?? first.agent.name;
  const who = name ? `the agent "${name}"` : 'another agent';
  const more =
    taken.length > 1
      ? ` ${taken.length - 1} more of this campaign's numbers ${taken.length === 2 ? 'is' : 'are'} in the same position.`
      : '';

  throw new ApiError(
    409,
    'CAMPAIGN_INBOUND_DID_IN_USE',
    `${first.did} already answers inbound calls for ${who}. Remove it from that agent first, ` +
      `or choose a different number.${more}`,
  );
}

/**
 * Claims every DID for this inbound campaign, then provisions inbound routing
 * for each — all-or-nothing (design §5.1, G5–G6).
 *
 * The claim is the invariant: `CampaignInboundClaim.phoneNumberId` is the
 * primary key, so two starts in the same second cannot both hold a DID — the
 * second INSERT fails on the key rather than on our reading of the world. One
 * transaction, so a conflict on any row leaves none claimed.
 *
 * Provisioning is sequential, not concurrent: a burst of routing writes against
 * a shared telephony account is how one campaign's start becomes somebody
 * else's incident. On any failure every claim is released and every DID that
 * bound is unbound, so a half-provisioned start never leaves a number quietly
 * answering for a campaign that did not finish starting.
 */
export async function claimInboundDids(
  campaign: CampaignWithAgent,
  dids: InboundDid[],
): Promise<void> {
  if (!isInboundFacing(campaign.type)) return;

  const agentExternalId = campaign.agent?.externalId;
  if (!agentExternalId) {
    // The only refusal for an inbound campaign with no agent: the start-time
    // agent gate (G2) is gone and `ensureInboundFace` is skipped when there is
    // no agent to give a face to, so nothing above has checked this. The
    // readiness call cannot be made without it, and a claim that binds a DID
    // to nobody is a number ringing into silence — fail closed, claim nothing.
    throw new ApiError(
      409,
      'AGENT_INBOUND_NOT_ENABLED',
      'This campaign has no usable agent to answer inbound calls.',
    );
  }

  // G5 — the claim, all-or-nothing. The unique violation IS the refusal.
  //
  // This campaign's OWN leftover rows are taken over first, in the same
  // transaction: a start that claimed and then failed before the status
  // write, or an exit whose release did not land, must not make the next
  // start refuse on the campaign's own name. A rival's row still conflicts.
  try {
    await prisma.$transaction(async (tx) => {
      await tx.campaignInboundClaim.deleteMany({ where: { campaignId: campaign.id } });
      // One INSERT for the whole rotation, not one per DID: a hundred round
      // trips inside Prisma's 5 s interactive-transaction window is how a slow
      // database turns a clean start into a P2028 (a 500, not the named 409).
      // Deliberately NOT `skipDuplicates`: the primary-key collision is the
      // refusal, and it has to reach the P2002 branch below to be named.
      await tx.campaignInboundClaim.createMany({
        data: dids.map((did) => ({
          phoneNumberId: did.id,
          campaignId: campaign.id,
          agentId: campaign.agentId!,
        })),
      });
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;

    // Name the collision. Without this the operator hunts through rotations by
    // hand for which of a hundred numbers is taken.
    const held = await prisma.campaignInboundClaim.findMany({
      where: { phoneNumberId: { in: dids.map((d) => d.id) } },
      include: {
        campaign: { select: { name: true } },
        phoneNumber: { select: { did: true } },
      },
    });
    const first = held[0];
    throw new ApiError(
      409,
      'CAMPAIGN_INBOUND_DID_CONFLICT',
      first
        ? `${first.phoneNumber.did} is already answering for the campaign "${first.campaign.name}". ` +
          'Stop that campaign or choose a different number.'
        : 'One of these numbers is already answering for another running campaign.',
    );
  }

  // G6 — provision each DID, sequentially.
  for (const did of dids) {
    let ok = false;
    try {
      const result = await voicelinkInboundReady(did.did, agentExternalId);
      ok = result.ready === true && result.readiness?.inbound?.ready === true;
    } catch (err) {
      console.error(`[inbound] readiness call failed for ${did.did}:`, err);
    }

    if (ok) continue;

    // This DID did not reach inbound-ready. Unwind every claim and unbind every
    // DID that bound — the same release the exit paths use — and refuse.
    await releaseInboundClaims(campaign.id);
    throw new ApiError(
      409,
      'CAMPAIGN_DID_NOT_INBOUND_READY',
      `${did.did} could not be made ready to answer inbound calls. Try again, or remove it ` +
        'from this campaign.',
    );
  }
}

/**
 * Releases a campaign's inbound claims and unbinds the DIDs they held —
 * design §5.2. Reads the claims, deletes the claim rows, then clears the
 * agent binding upstream on each number that is still this campaign's to
 * clear.
 *
 * Used by every exit from RUNNING (pause, stop, complete, credit exhaustion,
 * delete) and by the start rollback. Idempotent: a campaign with no claims is a
 * no-op, and `clearPhoneNumberAgent` writes nothing to VoiceLink and treats an
 * already-gone number as done, so a double release cannot fail. The upstream
 * unbind is best-effort and sequential — one slow clear must not strand the
 * rest, and a stop is pressed exactly when something is already wrong, so it
 * cannot depend on the platform being reachable.
 *
 * **Only a binding this campaign made is cleared (2026-10-19).** The platform
 * is read once, and a number is unbound only while it still answers for the
 * agent the claim was taken with. One somebody has since repointed at another
 * agent — in the platform's console, or by staff mid-campaign — is theirs now:
 * clearing it is how a support line came to answer for nobody. It is left as
 * it is, and logged. A number bound to no agent, or one the platform does not
 * list, has nothing to clear.
 *
 * **When the platform cannot be read, every number is cleared, as before.**
 * That is the deliberate half of the trade, and it is the opposite of the
 * start gate's fail-closed: a release that skipped the clear whenever the read
 * failed would leave a stopped campaign's agent answering its numbers, and a
 * stop is exactly the moment an operator needs a number to stop answering.
 * The cost is that a number repointed mid-campaign AND a platform outage at
 * the moment of release, together, can still clear somebody else's binding.
 * That fallback calls with `PhoneNumber.externalId`, the id this path has
 * always used — which, as `matchPlatformNumber` explains, is the carrier's DID
 * id rather than the platform's. The platform's route refuses a non-UUID id,
 * so in today's data the fallback is today's behaviour exactly, including
 * that it may unbind nothing; it is kept so a row that ever does carry the
 * platform's id is still released through an outage.
 *
 * The id a successful read clears with is the PLATFORM's own phone-number id,
 * off the row it matched: that is the only id `PUT /phone-numbers/:id`
 * accepts.
 */
export async function releaseInboundClaims(campaignId: string): Promise<void> {
  const claims = await prisma.campaignInboundClaim.findMany({
    where: { campaignId },
    include: { phoneNumber: { select: { did: true, externalId: true } } },
  });

  if (claims.length === 0) return;

  await prisma.campaignInboundClaim.deleteMany({ where: { campaignId } });

  // The agent each claim was taken with, as the platform knows it. Read from
  // the claim rather than the campaign: the claim is the record of what this
  // campaign bound, and a campaign row is editable once it has stopped.
  const agentIds = [...new Set(claims.map((claim) => claim.agentId))];
  const agents = await prisma.agent.findMany({
    where: { id: { in: agentIds } },
    select: { id: true, externalId: true },
  });
  const platformAgentOf = new Map(agents.map((agent) => [agent.id, agent.externalId]));

  let rows: PlatformPhoneNumber[] | null = null;
  try {
    rows = await listPlatformPhoneNumbers();
  } catch (err) {
    console.error(
      `[inbound] could not read the platform's phone numbers releasing campaign ${campaignId}; ` +
        'clearing every claimed number:',
      err,
    );
  }

  for (const claim of claims) {
    const { did, externalId } = claim.phoneNumber;

    let clearId: string | null;
    if (rows === null) {
      clearId = externalId;
    } else {
      const row = matchPlatformNumber(rows, { did, externalId });
      const bound = row?.agent?.id ?? null;
      const ours = platformAgentOf.get(claim.agentId) ?? null;
      if (!row || bound === null) continue;
      if (bound !== ours) {
        console.warn(
          `[inbound] left ${did} bound on release of campaign ${campaignId}: it now answers ` +
            'for another agent',
          { agentId: bound, agentName: row.agent?.name ?? null },
        );
        continue;
      }
      clearId = row.id;
    }

    if (!clearId) continue;
    try {
      await clearPhoneNumberAgent(clearId);
    } catch (err) {
      console.error(`[inbound] could not clear the agent binding on ${did}:`, err);
    }
  }
}
