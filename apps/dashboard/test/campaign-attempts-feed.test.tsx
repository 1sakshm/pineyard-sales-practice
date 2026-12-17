import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { CallAttempt, CallAttemptPage } from '@/lib/types';

const api = vi.fn();
vi.mock('@/lib/api', () => ({ useApi: () => api }));

import { AttemptsFeed } from '@/components/campaigns/attempts-feed';

/**
 * The attempts feed's one sentence about a failure. The backend writes it
 * for a customer to read; this page prints it beside the outcome and prints
 * nothing else about the cause — no code, no upstream wording.
 */

function attempt(over: Partial<CallAttempt> = {}): CallAttempt {
  return {
    id: 'att_1',
    attempt_no: 1,
    status: 'FAILED',
    disposition: 'failed',
    upstream_status: 'failed',
    answered_by: null,
    hangup_cause: null,
    started_at: '2026-09-07T09:00:00.000Z',
    answered_at: null,
    ended_at: '2026-09-07T09:00:01.000Z',
    duration_secs: 0,
    cost_credits: null,
    shortfall: false,
    launch_error: null,
    contact: { phone: '+919876500001', name: 'Asha' },
    ...over,
  };
}

async function open(items: CallAttempt[]) {
  const page: CallAttemptPage = { items, page: 1, limit: 25, total: items.length };
  api.mockResolvedValue(page);

  render(<AttemptsFeed campaignId="camp_1" workspaceId="ws_1" />);
  await waitFor(() => expect(screen.getByText('Asha')).toBeTruthy());
}

afterEach(() => {
  cleanup();
  api.mockReset();
});

describe('a dial that produced nothing', () => {
  it('prints the backend’s sentence beside the outcome, and never the code', async () => {
    await open([
      attempt({
        error_code: 'DIAL_TRANSPORT_FAILURE',
        error_message: 'Could not reach the carrier',
        failure_reason: 'The voice platform could not reach the carrier for this call. It was not counted against this contact’s retries.',
      }),
    ]);

    expect(screen.getByText(/could not reach the carrier for this call/)).toBeTruthy();
    expect(screen.queryByText(/DIAL_TRANSPORT_FAILURE/)).toBeNull();
    expect(screen.queryByText(/Could not reach the carrier$/)).toBeNull();
  });

  it('keeps the generic footnote only for a row an older backend sent without its own sentence', async () => {
    await open([attempt({ launch_error: 'UPSTREAM_ERROR: Invalid destination' })]);

    expect(screen.getByText(/Some attempts could not be placed/)).toBeTruthy();
    expect(screen.queryByText(/UPSTREAM_ERROR/)).toBeNull();
  });

  it('drops the footnote once every refused row says why itself', async () => {
    await open([
      attempt({
        launch_error: 'UPSTREAM_ERROR: Invalid destination',
        failure_reason: 'The voice platform could not place a call to this number.',
      }),
    ]);

    expect(screen.getByText(/could not place a call to this number/)).toBeTruthy();
    expect(screen.queryByText(/Some attempts could not be placed/)).toBeNull();
  });

  it('says nothing extra on a dial whose outcome speaks for itself', async () => {
    await open([attempt({ status: 'COMPLETED', disposition: 'voicemail', failure_reason: null })]);

    expect(screen.getByText('Voicemail')).toBeTruthy();
    expect(screen.queryByText(/voice platform/)).toBeNull();
  });
});
