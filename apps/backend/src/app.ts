// First, before any module that logs: importing this installs the console
// override, so every existing console.* call in the codebase becomes a
// structured line rather than a bare string on stdout.
import { httpLogger, requestContextMiddleware } from './lib/logger.js';

import express, { type Express } from 'express';
import cors from 'cors';
import { clerkMiddleware } from '@clerk/express';
import { env } from './lib/env.js';
import { errorHandler } from './lib/errors.js';
import { isTestAuthEnabled } from './middleware/auth.js';
import { meRoutes } from './routes/me.routes.js';
import { superAdminRoutes } from './routes/superAdmin.routes.js';
import { workspaceRoutes } from './routes/workspaces.routes.js';
import { inviteRoutes, workspaceInviteRoutes } from './routes/invites.routes.js';
import { memberRoutes } from './routes/members.routes.js';
import { agentRoutes } from './routes/agents.routes.js';
import { agentActionRoutes } from './routes/agent-actions.routes.js';
import { agentDocumentRoutes } from './routes/agent-documents.routes.js';
import { dictionaryRoutes } from './routes/dictionaries.routes.js';
import { functionRoutes } from './routes/functions.routes.js';
import { adminRoutes } from './routes/admin/index.js';
import { campaignRoutes } from './routes/campaigns.routes.js';
import { contactRoutes } from './routes/contacts.routes.js';
import { doNotCallRoutes } from './routes/doNotCall.routes.js';
import { notificationRoutes } from './routes/notifications.routes.js';
import { callRoutes } from './routes/calls.routes.js';
import { callLogRoutes } from './routes/callLog.routes.js';
import { leadRoutes } from './routes/leads.routes.js';
import { testSessionRoutes } from './routes/testSessions.routes.js';
import { analyticsRoutes } from './routes/analytics.routes.js';
import { campaignInsightsRoutes } from './routes/campaignInsights.routes.js';
import { phoneNumberRoutes } from './routes/phoneNumbers.routes.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { webhookRoutes } from './routes/webhooks.routes.js';
import { inboundRouteRoutes } from './routes/inboundRoute.routes.js';
import { integrationRoutes, integrationReturnRoutes } from './routes/integrations.routes.js';
import { evalRoutes } from './routes/evals.routes.js';
import { apiKeyRoutes } from './routes/apiKeys.routes.js';
import { leadIntakeRoutes } from './routes/leadIntake.routes.js';
import { publicApiRoutes } from './routes/publicApi.routes.js';
import { createLeadHookRoutes, keepFormText, readJsonLabelledAsForm } from './routes/leadHook.routes.js';
import { practiceAgentRoutes } from './routes/practiceAgent.routes.js';
import { practiceRoutes } from './routes/practice.routes.js';
import { practiceReportsRoutes } from './routes/practiceReports.routes.js';
import { practicePersonaRoutes } from './routes/practicePersonas.routes.js';
import { practicePersonaGuard } from './middleware/practicePersonaGuard.js';
import { practiceAssignmentRoutes } from './routes/practiceAssignments.routes.js';
import { practiceReviewRoutes } from './routes/practiceReview.routes.js';
import { practiceNudgeRoutes } from './routes/practiceNudges.routes.js';
import { practiceRecordingRoutes, practiceRecordingStreamRoutes } from './routes/practiceRecording.routes.js';

export function createApp(): Express {
  // Tripwire: the header-based test identity must never be reachable in production.
  if (env.nodeEnv === 'production' && isTestAuthEnabled()) {
    throw new Error('Test auth bypass is enabled in production — refusing to start.');
  }

  const app = express();

  // `req.ip` is what the admin limiter keys on, so how far to trust
  // `X-Forwarded-For` is a security setting, not a deployment detail. Express
  // defaults to trusting nothing; behind an ingress this must be the real hop
  // count. See `TRUST_PROXY_HOPS`.
  app.set('trust proxy', env.trustProxyHops);

  // Ahead of every router, so a request that is rejected by CORS, by the
  // webhook signature check or by the body parser is still one logged line
  // with a request id — those are the requests worth having a trace of.
  // The request context first, so the line `httpLogger` writes can say how
  // many statements the request ran and on which pool.
  app.use(requestContextMiddleware);
  app.use(httpLogger);

  app.use(cors({ origin: env.corsOrigins, credentials: true }));

  /**
   * Sized to the largest field any route declares, not left at the 100kb
   * default.
   *
   * `agentPayload` allows a 120,000-character prompt and a knowledge source
   * allows 200,000 characters of pasted text; at the default limit both were
   * rejected by body-parser before reaching a route, as a 500. The cap still
   * exists — it is the ceiling on what one request can make this process hold
   * — it is simply set from what the routes actually accept. Multipart uploads
   * do not pass through here; `agent-documents.routes.ts` caps those itself.
   */
  /**
   * Before the JSON parser, deliberately.
   *
   * A webhook signature covers the exact bytes received, and a
   * parsed-and-restringified body is a different string — key order,
   * whitespace and number formatting all move. The router carries its own
   * `express.raw`, so mounting it here is what keeps the bytes intact.
   *
   * Outside `/api` and ahead of Clerk: the caller is the voice platform, and
   * the signature is the whole of the authentication.
   */
  app.use('/webhooks', webhookRoutes);

  // Before express.json, with its own express.raw inside: the routing policy's
  // signature is over the exact request bytes, so the body must reach it
  // unparsed. Mounted at its full path so it does not collide with the
  // outcome-webhook router above.
  app.use('/webhooks/vocobase/inbound-route', inboundRouteRoutes);

  /**
   * The intake URL's own per-address cap, ahead of its body parsers below and
   * on the keyed API's two budgets (3000 requests, 60 refusals a minute; the
   * same [limiter](#public-api) and the same `req.ip`). Its own window rather
   * than the keyed API's, because the two refuse differently: a token that
   * resolves to nothing is a 404 here, on purpose, so it is the 404 that
   * spends the failure budget, where the keyed limiter counts the 401 its
   * key check answers. Separate windows also mean a guesser hammering tokens
   * cannot lock a neighbour's keyed integration out through a shared egress,
   * nor a broken key its CRM — and no request is counted by both: the hook
   * router below is terminal for `/api/v1/hooks/*`, and the keyed limiter is
   * mounted behind it. Ahead of the parsers so a refused request is answered
   * before a megabyte of its body is buffered: without the cap an address
   * got 3000 hash lookups a minute, each behind a 1 MB read.
   */
  app.use(
    '/api/v1/hooks',
    createRateLimiter({
      limit: 3000,
      failureLimit: 60,
      windowMs: 60_000,
      isFailure: (res) => res.statusCode === 401 || res.statusCode === 404,
    }),
  );

  /**
   * The intake URL reads its body itself, so these run first and the JSON
   * parser below finds the body already read.
   *
   * A webhook sender picks its own content type, and plenty post JSON as
   * `text/plain` or a form as `application/x-www-form-urlencoded`; under the
   * JSON parser alone the first arrived as `{}` and the second as nothing.
   * A form is parsed here into one flat object. Anything else is kept as raw
   * text and parsed by the route — after the token resolves, so a body that
   * is not JSON is a logged delivery on the campaign it was sent to rather
   * than a 400 that a guesser could tell from an unknown token's 404. Same
   * 1 MB ceiling as every other body.
   *
   * A "form" that is really JSON — `curl -d '{...}'` with no -H, or a tool
   * with the wrong content type picked — is read as the JSON it is: the form
   * parser keeps the text, and `readJsonLabelledAsForm` swaps it in.
   */
  app.use(
    '/api/v1/hooks',
    express.urlencoded({ extended: false, limit: '1mb', verify: keepFormText }),
    readJsonLabelledAsForm,
    express.text({ type: () => true, limit: '1mb' }),
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ success: true, data: { ok: true } });
  });

  /**
   * The Google connect return leg, outside `/api` and ahead of Clerk for the
   * reason `/webhooks` is: the caller is a browser arriving from the voice
   * platform's consent screen with no session of ours, and the single-use
   * nonce in the path is the whole of the authentication.
   */
  app.use('/integrations', integrationReturnRoutes);

  /**
   * The public API, ahead of Clerk for the reason `/integrations` is: the
   * caller is a customer's own integration holding a workspace API key, not a
   * browser with a Clerk session, and `requireApiKey` is the whole of the
   * authentication.
   *
   * Capped per address ahead of the key check, on the admin limiter's two
   * budgets — keyed on `req.ip` like it, which is why `trust proxy` above
   * matters here too. The failure cap is the one doing the work: it counts
   * only requests the key check rejects, and is what stops a guesser (not that
   * 32 random bytes need it) and a misbehaving client turning every malformed
   * retry into a database lookup. The total cap is a backstop, deliberately
   * loose: one integration platform's egress address carries many customers'
   * traffic, each with its own per-workspace write budget below, and a total
   * sized for one tenant let any one of them 429 the rest. The trade-off is
   * that a failure cap still closes the window for the whole address — one
   * broken integration behind a shared egress locks its neighbours out until
   * the window rolls, which is the price of not knowing whose key it was.
   *
   * The intake URL goes first, ahead of this limiter as well as the keyed
   * router: its token is its own credential, `requireApiKey` would answer
   * every sender 401, and it has a per-address window of its own above. The
   * hook router is terminal for its prefix, so a request it took never
   * reaches this limiter, and one is never counted twice.
   */
  app.use('/api/v1', createLeadHookRoutes());
  app.use('/api/v1', createRateLimiter({ limit: 3000, failureLimit: 60, windowMs: 60_000 }));
  app.use('/api/v1', publicApiRoutes);

  // Clerk needs real keys; tests supply identity via header instead.
  if (!isTestAuthEnabled()) {
    // S1: a session token is accepted only when it was minted for one of our
    // own front ends (the dashboards in CORS_ORIGIN and the practice app), so
    // a token lifted from another app on the same Clerk instance is refused.
    const authorizedParties = [...env.corsOrigins, ...(env.practiceAppUrl ? [env.practiceAppUrl] : [])]
      .map((origin) => origin.replace(/\/+$/, ''))
      .filter(Boolean);
    app.use(clerkMiddleware(authorizedParties.length ? { authorizedParties } : {}));
  }

  // Sales agents' API for pineyard-agent-simulator (Clerk sign-in; each route asks
  // for it, except the tab-close beacon, whose one-time key is its credential).
  app.use('/api/practice', createRateLimiter({ limit: 600, failureLimit: 60, windowMs: 60_000 }));
  app.use('/api/practice', practiceAgentRoutes);

  // Practice recordings by token only (an <audio> element sends no header), ahead of
  // every other /api/workspaces router so nothing session-gated answers first.
  app.use('/api/workspaces', practiceRecordingStreamRoutes);

  app.use('/api', meRoutes);
  app.use('/api/super-admin', superAdminRoutes);
  app.use('/api/workspaces', workspaceRoutes);
  app.use('/api/workspaces', workspaceInviteRoutes);
  app.use('/api/workspaces', memberRoutes);
  // S7: a persona's platform agent is written only through /practice/personas.
  app.use('/api/workspaces/:workspaceId/agents/:agentId', practicePersonaGuard);
  app.use('/api/workspaces', agentRoutes);
  app.use('/api/workspaces', agentActionRoutes);
  // Before `agentRoutes`' own `/documents` reader would matter, and separate
  // only because the knowledge base carries multipart handling the rest of the
  // agent surface has no use for.
  app.use('/api/workspaces', agentDocumentRoutes);
  app.use('/api/workspaces', dictionaryRoutes);
  app.use('/api/workspaces', functionRoutes);
  app.use('/api/workspaces', campaignRoutes);
  app.use('/api/workspaces', contactRoutes);
  app.use('/api/workspaces', doNotCallRoutes);
  app.use('/api/workspaces', notificationRoutes);
  app.use('/api/workspaces', callRoutes);
  app.use('/api/workspaces', callLogRoutes);
  app.use('/api/workspaces', leadRoutes);
  app.use('/api/workspaces', testSessionRoutes);
  app.use('/api/workspaces', analyticsRoutes);
  app.use('/api/workspaces', campaignInsightsRoutes);
  app.use('/api/workspaces', phoneNumberRoutes);
  app.use('/api/workspaces', integrationRoutes);
  app.use('/api/workspaces', evalRoutes);
  app.use('/api/workspaces', apiKeyRoutes);
  app.use('/api/workspaces', leadIntakeRoutes);
  // be-features practice routers ahead of practiceRoutes, so POST /agents/nudge is
  // never read as POST /agents/:agentId.
  app.use('/api/workspaces', practiceNudgeRoutes);
  app.use('/api/workspaces', practiceAssignmentRoutes);
  app.use('/api/workspaces', practiceReviewRoutes);
  app.use('/api/workspaces', practiceRecordingRoutes);
  app.use('/api/workspaces', practicePersonaRoutes);
  app.use('/api/workspaces', practiceReportsRoutes);
  app.use('/api/workspaces', practiceRoutes);
  app.use('/api/invites', inviteRoutes);
  // Ahead of the staff guard, so what is capped is how fast a caller can try
  // tokens — not how fast an already-authenticated one can work. Mounted on
  // its own rather than in front of one router, so every staff router added
  // later is behind it by construction instead of by falling through the
  // first one — and so no admin request spends a rate-limit token twice.

  app.use(
    '/api/admin',
    createRateLimiter({
      limit: env.adminRateLimitMax,
      failureLimit: env.adminAuthFailureMax,
      windowMs: env.adminRateLimitWindowMs,
    }),
  );
  app.use('/api/admin', adminRoutes);

  app.use(errorHandler);

  return app;
}
