import type { IncomingMessage, ServerResponse } from 'node:http';
import { Router, type Request, type RequestHandler } from 'express';
import { ApiError, asyncHandler, fail } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { hashApiKey, looksLikeHookToken } from '../lib/apiKeys.js';
import { CAMPAIGN_INCLUDE } from '../lib/campaign.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  errorCode,
  ingestLeads,
  isEmptyBody,
  recordLeadDelivery,
  type LeadIntakeCampaign,
  type LeadIntakeResult,
} from '../services/leadIntake.js';

const LAST_USED_RESOLUTION_MS = 60_000;

/** Lead requests one campaign's intake URL may take per window. */
export const HOOK_WRITE_LIMIT = 120;

/**
 * The secret intake URL, `POST /api/v1/hooks/:token`, for lead senders that
 * cannot set an `Authorization` header — most CRM and form webhooks.
 *
 * A router of its own, mounted in `app.ts` ahead of the keyed router, rather
 * than a route on it: the keyed router authenticates everything below its
 * `requireApiKey`, and the token here IS the credential. It sits behind the
 * same per-address limiter all the same.
 *
 * The token names one campaign and grants nothing else. Any `Authorization`
 * header is ignored: the token alone decides the campaign, so a key for some
 * other workspace cannot widen or redirect it.
 *
 * A factory so each app gets its own per-campaign window, as each app gets
 * its own per-address one.
 */
export function createLeadHookRoutes(): Router {
  const routes = Router();

  /**
   * Keyed on the campaign, not the workspace: a token is one campaign's door,
   * and one CRM stuck in a retry loop must not spend the budget of the
   * workspace's other campaigns or of its API keys. After the token resolves,
   * so a guesser cannot spend a real campaign's allowance — and before the
   * stopped-campaign refusal, whose delivery row is a write: a sender
   * hammering a dead URL is bounded per campaign like a live one.
   */
  const hookLimiter = createRateLimiter({
    limit: HOOK_WRITE_LIMIT,
    windowMs: 60_000,
    keyOf: (req) => `hook:${hookOf(req).campaign.id}`,
  });

  routes.post(
    '/hooks/:token',
    resolveHook(),
    hookLimiter,
    refuseStoppedCampaign(),
    asyncHandler(async (req, res) => {
      const { id: hookId, campaign } = hookOf(req);

      // At most one write a minute per hook; fire-and-forget, a missed stamp is cosmetic.
      const stale = new Date(Date.now() - LAST_USED_RESOLUTION_MS);
      void prisma.campaignLeadHook
        .updateMany({
          where: { id: hookId, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: stale } }] },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);

      // Once the token resolves, the answer is 200 whatever became of the
      // leads, short of a failure nobody planned for (below): a sender handed
      // a 4xx retries the same body for ever or switches the webhook off, and
      // neither helps. A refusal goes in the campaign's delivery log, where
      // the people who can fix it look.
      const body = readHookBody(req.body);
      if (body === UNREADABLE) {
        await recordLeadDelivery({ campaignId: campaign.id, via: 'HOOK', firstReason: 'UNSUPPORTED_BODY' });
        res.json({ success: true, data: refused(campaign, 'UNSUPPORTED_BODY') });
        return;
      }

      let data: LeadIntakeResult;
      try {
        data = await ingestLeads({ campaign, body, via: 'HOOK' });
      } catch (error) {
        if (!(error instanceof ApiError)) {
          // The one exception to "always 200". A failure nobody planned for —
          // the database dropping in the read or the upsert — lands before
          // the leads are committed, so the sender's retry is what gets them
          // in; a 200 would tell it a lead had landed when nothing had. (A
          // failure after the commit makes that retry a duplicate, which the
          // top-up dedupes.) Logged by campaign and the error's code only,
          // and answered without the error: it may quote the payload.
          logger.error(
            { campaignId: campaign.id, code: errorCode(error) },
            'lead intake: an intake URL request failed unexpectedly',
          );
          await recordLeadDelivery({ campaignId: campaign.id, via: 'HOOK', firstReason: 'INTERNAL_ERROR' });
          fail(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Send the request again.');
          return;
        }
        await recordLeadDelivery({ campaignId: campaign.id, via: 'HOOK', firstReason: error.code });
        data = refused(campaign, error.code);
      }
      res.json({ success: true, data });
    }),
  );

  // Last, and terminal, for everything under the prefix: a method or path
  // here the route above does not serve ends in the same plain 404 an unknown
  // token gets, rather than falling through to the keyed router and its 401.
  // That keeps `/api/v1/hooks/*` wholly this router's, so the per-address
  // limiter in front of it (`app.ts`) is the only one that ever counts a
  // request here, and the keyed limiter behind never sees one.
  routes.use('/hooks', (_req, res) => {
    fail(res, 404, 'NOT_FOUND', 'Not found.');
  });

  return routes;
}

/** The zero result, carrying the refusal's code, that a refused request answers. */
function refused(campaign: LeadIntakeCampaign, code: string): LeadIntakeResult {
  return {
    added: 0,
    duplicates: 0,
    skipped: 0,
    invalid: [],
    campaign: { id: campaign.id, status: campaign.status },
    campaign_reopened: false,
    campaign_resumed: false,
    resume_blocked_reason: null,
    error: code,
  };
}

const formTexts = new WeakMap<IncomingMessage, string>();

/**
 * The form parser's `verify` hook: keeps the text of a body labelled
 * `application/x-www-form-urlencoded`, for `readJsonLabelledAsForm` to look
 * at. Only ever set on a request the form parser read.
 */
export function keepFormText(req: IncomingMessage, _res: ServerResponse, buf: Buffer, _encoding: string): void {
  // Always UTF-8 here: the form parser answers 415 to any other charset
  // before it reads the body, so the encoding it passes is not consulted.
  formTexts.set(req, buf.toString('utf8'));
}

/**
 * Reads a body labelled as a form, but holding JSON, as the JSON it is.
 *
 * `curl -d '{...}'` without `-H` sends exactly this, and so does a no-code
 * tool with the wrong content type picked. Parsed as a form, the JSON became
 * one key nobody could map — the request logged as NO_LEADS and that key
 * stored over the sample. A real form body never starts with `{` or `[`, and
 * text that starts so but is not JSON stays the form it was parsed as.
 */
export const readJsonLabelledAsForm: RequestHandler = (req, _res, next) => {
  const text = formTexts.get(req)?.trim();
  // Looked at once; a second copy of up to 1 MB has no reason to outlive this.
  formTexts.delete(req);
  if (text && (text.startsWith('{') || text.startsWith('['))) {
    try {
      req.body = JSON.parse(text);
    } catch {
      // Not JSON after all: keep the form.
    }
  }
  next();
};

const UNREADABLE = Symbol('unreadable');

/**
 * The request body as the intake URL reads it: a form already parsed into an
 * object, or raw text parsed as JSON whatever its content type said (see the
 * parsers in `app.ts`).
 *
 * Unreadable is text that is not JSON, and a body with nothing in it — no
 * bytes, `{}`, `[]` or `null`. An empty body is what a sender's test button or
 * a misconfigured content type produces; read on, it would be stored as the
 * campaign's sample over the payload somebody is mapping from, and logged as
 * a lead with no phone rather than as a request the URL could not read.
 */
function readHookBody(raw: unknown): unknown {
  let body = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return UNREADABLE;
    try {
      body = JSON.parse(raw);
    } catch {
      return UNREADABLE;
    }
  }
  if (body === undefined || body === null || isEmptyBody(body)) return UNREADABLE;
  return body;
}

interface ResolvedHook {
  id: string;
  campaign: LeadIntakeCampaign;
}

const resolvedHooks = new WeakMap<Request, ResolvedHook>();

function hookOf(req: Request): ResolvedHook {
  const hook = resolvedHooks.get(req);
  if (!hook) throw new Error('hookOf called before resolveHook');
  return hook;
}

/**
 * Turns the token into its hook and campaign, and sets `req.workspace` so the
 * request log and anything workspace-scoped downstream behave as on the keyed
 * route. Sets no account and no role: nobody signed in.
 *
 * Unknown, malformed and a deleted workspace are one plain 404, and a
 * stopped campaign answers the same one a step later. The sender cannot act
 * on the difference, and telling them apart would tell a guesser which URLs
 * once worked.
 */
function resolveHook(): RequestHandler {
  return (req, _res, next) => {
    void (async () => {
      const token = req.params.token ?? '';
      if (!looksLikeHookToken(token)) throw notFound();

      const row = await prisma.campaignLeadHook.findUnique({
        where: { tokenHash: hashApiKey(token) },
        // The include `campaignInWorkspace` uses, so `ingestLeads` gets the
        // campaign shape it gets from the keyed door.
        include: { campaign: { include: { ...CAMPAIGN_INCLUDE.include, workspace: true } } },
      });
      if (!row || row.campaign.workspace.deletedAt) throw notFound();

      const { workspace, ...campaign } = row.campaign;
      req.workspace = workspace;
      // The hook row IS this campaign's intake URL, so the intake shape is
      // filled from it rather than joined back.
      resolvedHooks.set(req, { id: row.id, campaign: { ...campaign, leadHook: { id: row.id } } });
      next();
    })().catch(next);
  };
}

/**
 * A stopped campaign's URL is a dead door, not a delivery that went wrong:
 * the same plain 404 an unknown token gets, logged on the campaign because it
 * is the one a customer may be puzzled by.
 *
 * On the column, as `ingestLeads` does: `complete` relabels STOPPED to
 * COMPLETED. Its own step, after the per-campaign limiter, so the delivery
 * row it writes is inside that campaign's budget.
 */
function refuseStoppedCampaign(): RequestHandler {
  return (req, _res, next) => {
    void (async () => {
      const { campaign } = hookOf(req);
      if (campaign.stoppedAt !== null) {
        await recordLeadDelivery({
          campaignId: campaign.id,
          via: 'HOOK',
          firstReason: 'CAMPAIGN_CONTACTS_LOCKED',
        });
        throw notFound();
      }
      next();
    })().catch(next);
  };
}

function notFound(): ApiError {
  return new ApiError(404, 'NOT_FOUND', 'Not found.');
}
