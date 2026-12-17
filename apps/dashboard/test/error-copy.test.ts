import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { userMessage } from '@/lib/errors';

/**
 * `NOT_FOUND` used to be curated globally as "That number is no longer held by
 * this workspace" — copy written for the phone-numbers release race and wrong
 * everywhere else. Any surface that ever 404s inherited it, including a
 * dashboard deployed ahead of a backend that does not serve its routes yet.
 * The wording now belongs to the surface that means it.
 */

const notFound = new ApiError('NOT_FOUND', 'Not found.', 404);

describe('userMessage', () => {
  it('leaves NOT_FOUND to the caller, so no surface inherits another one’s wording', () => {
    expect(userMessage(notFound, 'Could not load transactions.')).toBe(
      'Could not load transactions.',
    );
  });

  it('lets a surface curate a code for itself', () => {
    expect(
      userMessage(notFound, 'That did not work.', {
        NOT_FOUND: 'That number is no longer held by this workspace.',
      }),
    ).toBe('That number is no longer held by this workspace.');
  });

  // The shared copy still wins where it is genuinely shared — an override is
  // an addition for one surface, not a licence to reword everything.
  it('still curates the codes that mean the same thing everywhere', () => {
    const forbidden = new ApiError('FORBIDDEN', 'Nope.', 403);

    expect(userMessage(forbidden, 'fallback')).toBe(
      'You do not have access to this workspace.',
    );
  });

  it('prefers a surface override to the shared copy for the same code', () => {
    const insufficient = new ApiError('INSUFFICIENT_CREDITS', 'Nope.', 402);

    expect(userMessage(insufficient, 'fallback', { INSUFFICIENT_CREDITS: 'mine' })).toBe('mine');
  });

  it('keeps a surface override from leaking into an unrelated code', () => {
    expect(
      userMessage(new ApiError('INTERNAL_ERROR', 'boom', 500), 'That did not work.', {
        NOT_FOUND: 'That number is no longer held by this workspace.',
      }),
    ).toBe('That did not work.');
  });
});

/**
 * A browser test can be refused for four different reasons, and each names a
 * different thing to fix — a rate nobody set, a session already running, every
 * line busy, a retired agent. One generic apology across all four would leave
 * the reader with no idea which.
 */
describe('the browser test refusals', () => {
  const refusal = (code: string, status = 409) =>
    userMessage(new ApiError(code, 'raw upstream wording', status), 'Could not start the test.');

  it('says a test is already running here', () => {
    expect(refusal('TEST_SESSION_IN_PROGRESS')).toMatch(/already running/i);
  });

  it('says the lines are busy rather than blaming the reader', () => {
    expect(refusal('TEST_SESSION_UNAVAILABLE')).toMatch(/busy/i);
  });

  it('says the voice has no rate, which support has to fix', () => {
    expect(refusal('TEST_SESSION_RATE_UNAVAILABLE')).toMatch(/rate/i);
  });

  it('tells the reader not to retry a test that started but was not recorded', () => {
    expect(refusal('TEST_SESSION_STARTED_UNTRACKED', 502)).toMatch(/rather than trying again/i);
  });

  it('says a retired agent can no longer take calls', () => {
    expect(refusal('AGENT_NOT_USABLE')).toMatch(/retired/i);
  });

  /**
   * `INSUFFICIENT_CREDITS` is deliberately NOT curated for this surface. The
   * shared copy says "not enough credits to rent this number" — right for the
   * phone-numbers page and wrong here, which is the exact trap this file's
   * `NOT_FOUND` comment describes. The test panel passes its own override, and
   * this pins the shared sentence so a well-meant edit to it is a failing test
   * on the surface it would break.
   */
  it('leaves the credits sentence to the surface that means it', () => {
    const shared = userMessage(
      new ApiError('INSUFFICIENT_CREDITS', 'raw', 402),
      'Could not start the test.',
    );

    expect(shared).toMatch(/rent this number/i);
    expect(
      userMessage(new ApiError('INSUFFICIENT_CREDITS', 'raw', 402), 'Could not start the test.', {
        INSUFFICIENT_CREDITS: 'Not enough credits to run a test.',
      }),
    ).toBe('Not enough credits to run a test.');
  });

  /** Which supplier is under the product is not theirs to learn from an error. */
  it('never names the supplier', () => {
    for (const code of [
      'TEST_SESSION_IN_PROGRESS',
      'TEST_SESSION_UNAVAILABLE',
      'TEST_SESSION_RATE_UNAVAILABLE',
      'TEST_SESSION_STARTED_UNTRACKED',
      'AGENT_NOT_USABLE',
    ]) {
      expect(refusal(code)).not.toMatch(/vocobase|daily|pipecat/i);
    }
  });
});

describe('the inbound refusals', () => {
  it('quotes the agent-has-no-inbound-face refusal on a draft save', () => {
    // A 422 from PATCH on a draft: the sentence names the agent and the fix,
    // and it is the only thing that tells the operator which control to use.
    const err = new ApiError(
      'CAMPAIGN_AGENT_INBOUND_NOT_ENABLED',
      'Turn Inbound on for this agent before it can run a campaign that receives calls.',
      422,
    );
    expect(userMessage(err, 'Could not save those settings.')).toBe(err.message);
  });

  it('quotes the agent inbound-face refusals from the agent page', () => {
    for (const code of ['AGENT_INBOUND_NOT_ENABLED', 'INBOUND_NOT_ENABLED']) {
      const err = new ApiError(code, `The backend's sentence for ${code}.`, 409);
      expect(userMessage(err, 'That did not work.')).toBe(err.message);
    }
  });
});
