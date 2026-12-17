'use client';

import { ApiError } from '@/lib/api';

/**
 * Turns an error into copy that is safe to render.
 *
 * The rule is that the backend's own wording is never printed to the page
 * unless this file chose it. An `UPSTREAM_ERROR` or `INTERNAL_ERROR` message
 * is assembled server-side and can quote an upstream response — which is the
 * one thing the backend redacts out of its own logs, because it can carry the
 * partner credential and the upstream agent id. Rendering `err.message`
 * verbatim reintroduced exactly that path, in the surface furthest from the
 * people who reason about it.
 *
 * So codes map to copy written here, and anything unrecognised falls back to
 * the caller's own sentence. The raw text still goes to the console, where a
 * developer can see it and a customer cannot.
 *
 * `CURATED` holds only codes that mean the **same thing on every surface**. A
 * code whose right sentence depends on what the reader was doing belongs in
 * the `overrides` argument, next to the surface that knows: `NOT_FOUND` lived
 * here once, curated for phone numbers, and answered a missing call with a
 * sentence about a number the reader had not asked about.
 */
const CURATED: Record<string, string> = {
  UNAUTHORIZED: 'Your session has expired. Sign in again.',
  FORBIDDEN: 'You do not have access to this workspace.',
  UPSTREAM_ERROR: 'The voice platform is temporarily unavailable.',
  RATE_LIMITED: 'That was refreshed a moment ago. Try again shortly.',
  RECORDING_NOT_AVAILABLE: 'There is no recording for this call.',
  UPLOAD_TOO_LARGE: 'That file is too large. The limit is 25MB.',
  UNSUPPORTED_FILE_TYPE:
    'That file type cannot be used as a knowledge source. PDF, Word, Excel, text, Markdown and images are accepted.',
  RESOURCE_NOT_FOUND: 'That is no longer available in this workspace.',
  // Browser tests. Each of these means the same thing wherever it appears —
  // there is one surface that starts a test — so they belong here rather than
  // in that surface's overrides.
  TEST_SESSION_IN_PROGRESS:
    'A test is already running in this workspace. End it before starting another.',
  TEST_SESSION_UNAVAILABLE: 'All test lines are busy right now. Try again in a moment.',
  TEST_SESSION_RATE_UNAVAILABLE:
    'This agent\u2019s voice has no rate set, so it cannot be tested. Contact support.',
  TEST_SESSION_STARTED_UNTRACKED:
    'The test started but could not be recorded. Contact support rather than trying again.',
  AGENT_NOT_USABLE: 'This agent has been retired and can no longer take calls.',
  AGENT_CREATED_UNASSIGNED:
    'The agent was created but could not be added to this workspace. Contact support rather than trying again, or you may end up with two.',
  // Deliberately does not say what the name collided with. The voice platform
  // holds one namespace for every workspace, so the thing in the way is often
  // another customer's and invisible here — naming it would answer a question
  // this product exists not to answer.
  NAME_TAKEN: 'That name is already in use. Choose another.',
  PAYLOAD_TOO_LARGE: 'That is too long to send. Shorten it and try again.',
  MALFORMED_JSON: 'That request could not be read. Reload the page and try again.',
  // Both name the next action rather than only the problem. "Insufficient
  // credits" alone leaves the reader to work out whose balance and what to do
  // about it, and this is the moment they are least inclined to guess.
  INSUFFICIENT_CREDITS:
    'Not enough credits to rent this number. Top up the workspace owner’s balance and try again.',
  PHONE_NUMBER_TAKEN: 'Somebody rented that number first. Refresh the list and pick another.',
  // `NOT_FOUND` is deliberately absent from this map. It used to carry the
  // phone-numbers wording — "that number is no longer held by this workspace" —
  // which is right for the release-versus-sweep race and wrong for every other
  // surface that can 404, including a dashboard deployed ahead of a backend
  // that does not serve its routes yet. A 404 means different things in
  // different places, so the place that means it supplies the sentence, through
  // `overrides` below.
  // Authored in `useApi`, not by the backend. Deliberately does not claim the
  // action failed: on a request that may have moved money, a timeout means we
  // do not know, and saying otherwise would be a stronger claim than we have.
  TIMEOUT: 'The request took too long. Refresh to see whether it went through.',
};

/**
 * Codes whose own message is rendered.
 *
 * `NETWORK_ERROR` is authored in `useApi`, so it is ours and it names the
 * address the reader needs. The other two are the backend's, and both are
 * deliberate: a `VALIDATION_ERROR` carries the field and limit that were
 * violated — "prompt must be 120000 characters or fewer" — which is the only
 * thing that tells a writer what to fix, and the backend redacts it on the way
 * out through the same filter that protects its logs. `AGENT_IN_USE` names the
 * campaigns still pointing at the agent, which is the whole reason the backend
 * counts them instead of leaving it to a constraint.
 *
 * `overrides` lets one surface curate a code the whole app cannot agree on —
 * `NOT_FOUND` being the case that forced it. It is checked before the shared
 * map, so a surface can also sharpen a shared sentence for its own context;
 * it is an addition for one screen, not a licence to reword the app.
 */
const SPEAKS_FOR_ITSELF = new Set([
  'NETWORK_ERROR',
  // Not a code on the wire: the dashboard's name for the reason an action
  // write carries when its inbound copy did not follow. The backend writes
  // it — its own ApiError's message, already scrubbed, or its own generic
  // sentence — and it says whether the failure was a refusal or an outage.
  'INBOUND_ACTIONS_NOT_SYNCED',
  'VALIDATION_ERROR',
  'AGENT_IN_USE',
  // The inbound-face refusals. All three are authored by the backend itself,
  // never quoted from upstream, and each names the control to use: a draft
  // saved as Inbound on an agent with no inbound face (422), and the agent
  // page's own enable/config refusals.
  'CAMPAIGN_AGENT_INBOUND_NOT_ENABLED',
  'AGENT_INBOUND_NOT_ENABLED',
  'INBOUND_NOT_ENABLED',
  // The direction race guard. Backend-authored, and the whole content of the
  // refusal is that somebody else moved the agent while this reader was
  // looking at it — a generic "could not change the direction" withholds the
  // one fact that says what to do next, which is to look again.
  'DIRECTION_CHANGED',
]);

export function userMessage(
  err: unknown,
  fallback: string,
  overrides?: Record<string, string>,
): string {
  if (!(err instanceof ApiError)) {
    console.error('[api] unexpected error:', err);
    return fallback;
  }

  // A surface's explicit override outranks the pass-through: the screen that
  // curated a sentence for this code knows its context better than the wire.
  const override = overrides?.[err.code];
  if (override) return override;

  if (SPEAKS_FOR_ITSELF.has(err.code) && err.message.trim()) return err.message;

  const curated = overrides?.[err.code] ?? CURATED[err.code];
  if (curated) return curated;

  console.error(`[api] ${err.code} (${err.status}):`, err.message);
  return fallback;
}

/**
 * Whether a failed read means this backend does not serve the route at all —
 * a dashboard deployed ahead of the backend it talks to.
 *
 * Express answers an unmounted route with its HTML 404 page, which `useApi`
 * cannot parse and reports as `INTERNAL_ERROR` carrying the status it saw. A
 * 404 the backend chose to send comes as an envelope with its own code —
 * `NOT_FOUND` for a campaign this workspace does not hold — and is a fact
 * about the thing asked for, not about the deployment, so it is not this.
 */
export function routeNotServed(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.code === 'INTERNAL_ERROR';
}
