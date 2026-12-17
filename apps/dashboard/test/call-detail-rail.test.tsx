import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The call rail, and the one thing it must never do on a row whose id does not
 * resolve: spin.
 *
 * It is opened from two surfaces now — the calls list, and a campaign's
 * received calls — and a 404 means something different on each. On the list it
 * is almost always a shared link opened by somebody whose workspace does not
 * hold the call. On a campaign's inbound tab it is likelier that the platform
 * never learned an id for the call at all: the imported history, and
 * everything settled before `upstreamPhoneCallId` existed, carry none. Telling
 * that reader the call is in another workspace sends them hunting for a
 * workspace that does not exist.
 *
 * (`call-details-rail.test.tsx` beside this one is about `CopyButton` and
 * `KeyValues` despite its name, and its static imports are why these live in
 * their own file: the `@/lib/api` mock has to be in place before anything
 * reaches it.)
 */

class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError,
}));

const { CallDetail } = await import('@/components/calls/call-detail');

const refuse = (code: string, status: number) =>
  api.mockImplementation(async () => {
    throw new ApiError(code, 'upstream wording nobody should read', status);
  });

// Braced. `mockReset()` returns the mock, and an arrow that returns it hands
// vitest the spy as a teardown hook — which then CALLS it, with no arguments
// and nothing to catch the rejection its implementation throws. Every test in
// the file then fails on one unhandled rejection, pointing at the throw rather
// than at this line.
beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

describe('CallDetail on a call that does not resolve', () => {
  it('says so rather than spinning', async () => {
    refuse('NOT_FOUND', 404);

    render(<CallDetail workspaceId="ws_1" callId="missing" onClose={vi.fn()} />);

    expect(await screen.findByText('That call is not in this workspace.')).toBeTruthy();
    expect(screen.queryByText('Loading call')).toBeNull();
  });

  it('lets the surface that opened it say what a 404 means there', async () => {
    refuse('NOT_FOUND', 404);

    render(
      <CallDetail
        workspaceId="ws_1"
        callId="CA-carrier-id"
        onClose={vi.fn()}
        notFound="This call is not on the calls surface."
      />,
    );

    expect(await screen.findByText('This call is not on the calls surface.')).toBeTruthy();
    expect(screen.queryByText(/not in this workspace/)).toBeNull();
  });

  /** The override is about what "no such call" means here, not about every way
   *  a fetch can fail — an outage keeps the sentence that describes an outage. */
  it('does not use the override for an outage', async () => {
    refuse('UPSTREAM_ERROR', 502);

    render(
      <CallDetail
        workspaceId="ws_1"
        callId="call_1"
        onClose={vi.fn()}
        notFound="This call is not on the calls surface."
      />,
    );

    expect(await screen.findByText(/temporarily unavailable/)).toBeTruthy();
    expect(screen.queryByText(/calls surface/)).toBeNull();
  });
});
