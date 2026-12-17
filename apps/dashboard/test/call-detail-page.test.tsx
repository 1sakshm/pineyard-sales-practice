import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { CallDetail } from '@/lib/types';

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'call-1' }),
}));

let activeWorkspace: { id: string; name: string; role: string; isOwner: boolean } | null = {
  id: 'ws_1',
  name: 'Ours',
  role: 'MEMBER',
  isOwner: false,
};
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace }),
}));

const api = vi.fn();
class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError,
}));

const CallDetailPage = (await import('@/app/(dash)/calls/[id]/page')).default;

const CALL: CallDetail = {
  id: 'call-1',
  direction: 'outbound',
  fromNumber: '+919876543200',
  toNumber: '+919876543210',
  status: 'completed',
  disposition: 'voicemail',
  answeredBy: null,
  durationSeconds: 38,
  startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: '2026-08-20T10:00:38.000Z',
  agent: { id: 'agt_1', name: 'Support Bot' },
  campaign: { id: 'cmp_1', name: 'August outreach' },
  billing: { creditsCharged: '1.5', billedSeconds: 60, shortfall: false },
  timeline: [{ kind: 'dialed', at: '2026-08-20T10:00:00.000Z', detail: null }],
  timelineSource: 'attempt',
  hangupCause: 'NORMAL_CLEARING',
  hangupSource: 'callee',
  billDurationSeconds: 42,
  transcript: {
    kind: 'turns',
    turns: [{ role: 'bot', content: 'Hello?', timestamp: '2026-08-20T10:00:01.000Z' }],
  },
  variables: { brand_name: 'University Of Mumbai' },
  extraction: { callback_at: '2026-09-02T09:30:00.000Z' },
  recordingAvailable: true,
  processingComplete: true,
};

/**
 * The endpoints this page reads, answered by path.
 *
 * URL-aware rather than a single return value: the page makes three
 * independent reads, and a mock that answers them all with the call detail
 * lets a panel pass while asking for the wrong thing entirely.
 */
function serve(call: Partial<CallDetail> = {}, actions: unknown = { runs: [] }) {
  api.mockImplementation(async (path: string) => {
    if (path.endsWith('/recording-token')) return { token: 'tok-1', expiresIn: 120 };
    if (path.endsWith('/actions')) {
      if (actions instanceof Error) throw actions;
      return actions;
    }
    return { ...CALL, ...call };
  });
}

beforeEach(() => {
  api.mockReset();
  push.mockReset();
  activeWorkspace = { id: 'ws_1', name: 'Ours', role: 'MEMBER', isOwner: false };
});

describe('call detail page', () => {
  it('heads the page with both numbers and the two vocabularies kept apart', async () => {
    // Status and disposition are different questions. A header showing only
    // status reports every voicemail as "completed".
    serve();
    render(<CallDetailPage />);

    await screen.findByText(/\+919876543210/);
    expect(screen.getByText('+919876543200')).toBeTruthy();

    const status = screen.getByTestId('field-status');
    const outcome = screen.getByTestId('field-outcome');
    // StatusPill renders a value as itself, capitalized. What matters here is
    // that the two live in separate fields rather than being merged.
    expect(status.textContent?.toLowerCase()).toContain('completed');
    expect(outcome.textContent?.toLowerCase()).toContain('voicemail');
    expect(status.textContent?.toLowerCase()).not.toContain('voicemail');
  });

  it('links the agent and the campaign to their own pages', async () => {
    serve();
    render(<CallDetailPage />);

    const agent = await screen.findByRole('link', { name: 'Support Bot' });
    expect(agent.getAttribute('href')).toBe('/agents/agt_1');
    expect(screen.getByRole('link', { name: 'August outreach' }).getAttribute('href')).toBe(
      '/campaigns/cmp_1',
    );
  });

  it('states the charge in display units', async () => {
    serve();
    render(<CallDetailPage />);

    expect((await screen.findByTestId('field-credits')).textContent).toContain('1.5');
  });

  it('says a call was not charged to this workspace rather than showing a zero', async () => {
    // An inbound or hand-placed call is not billed to the workspace at all. A
    // "0" asserts a charge that came to nothing, which is a different claim.
    serve({ billing: null, timeline: [], timelineSource: 'none' });
    render(<CallDetailPage />);

    expect((await screen.findByTestId('field-credits')).textContent).toMatch(/not charged/i);
  });

  it('renders the transcript, the variables and the extraction', async () => {
    serve();
    render(<CallDetailPage />);

    expect(await screen.findByText('Hello?')).toBeTruthy();
    expect(screen.getByText('brand_name')).toBeTruthy();
    expect(screen.getByText('callback_at')).toBeTruthy();
  });

  it('offers the session id with a way to copy it', async () => {
    serve();
    render(<CallDetailPage />);

    await screen.findByText('Hello?');
    expect(screen.getByRole('button', { name: /copy call id/i })).toBeTruthy();
  });

  it('renders not-found for a call this workspace cannot see, rather than crashing', async () => {
    // The likeliest way a shared link fails: opened by somebody whose own
    // workspace does not hold that call.
    api.mockRejectedValue(new ApiError('NOT_FOUND', 'Call not found.', 404));
    render(<CallDetailPage />);

    expect(await screen.findByText(/not in this workspace/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /back to calls/i })).toBeTruthy();
  });

  it('offers a retry on a request that failed, never "you have no calls"', async () => {
    api.mockRejectedValue(new ApiError('UPSTREAM_ERROR', 'Could not reach it.', 502));
    render(<CallDetailPage />);

    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('keeps a recording failure out of the transcript', async () => {
    // The panels fail independently: a recording that cannot be authorised must
    // not take the conversation down with it.
    api.mockImplementation(async (path: string) => {
      if (path.endsWith('/recording-token')) throw new ApiError('UPSTREAM_ERROR', 'no', 502);
      return CALL;
    });
    render(<CallDetailPage />);

    expect(await screen.findByText('Hello?')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/could not be authorised/i)).toBeTruthy());
  });

  it('shows a MEMBER the whole page — this is a read surface', async () => {
    serve();
    render(<CallDetailPage />);

    await screen.findByText('Hello?');
    expect(screen.getByTestId('field-credits')).toBeTruthy();
    expect(screen.getByTestId('recording-audio')).toBeTruthy();
  });

  it('says the timeline was not recorded rather than showing an empty one', async () => {
    serve({ timeline: [], timelineSource: 'none' });
    render(<CallDetailPage />);

    expect(await screen.findByText(/no timeline was recorded/i)).toBeTruthy();
  });

  it('says how the call ended in the backend\'s words, never the platform\'s token', async () => {
    // `endReason` is the customer-facing sentence the backend authors from
    // the platform's `end_call_reason`. The raw token is data for the
    // backend, not a thing a reader should ever meet on this page.
    serve({ endCallReason: 'CUSTOMER_HUNG_UP', endReason: 'The customer hung up' });
    render(<CallDetailPage />);

    const row = await screen.findByTestId('field-end-reason');
    expect(row.textContent).toContain('How it ended');
    expect(row.textContent).toContain('The customer hung up');
    expect(document.body.textContent).not.toContain('CUSTOMER_HUNG_UP');
  });

  it('renders as before against a backend that does not send the end reason', async () => {
    // The dashboard deploys ahead of the backend. Without the two fields the
    // page keeps its hangup pair and simply has no "How it ended" row.
    serve();
    render(<CallDetailPage />);

    expect((await screen.findByTestId('field-hangup-cause')).textContent).toContain(
      'NORMAL_CLEARING',
    );
    expect(screen.getByTestId('field-hangup-source').textContent).toContain('callee');
    expect(screen.queryByTestId('field-end-reason')).toBeNull();
    expect(screen.queryByText('How it ended')).toBeNull();
  });
});


describe('call detail page — the actions that ran', () => {
  it('reads the actions for this call and shows what ran', async () => {
    serve(
      {},
      {
        runs: [
          {
            id: 'r1',
            tool_slug: 'google_sheets',
            fn: 'post_call_append_extraction',
            status: 'OK',
            upstream_code: null,
            latency_ms: 310,
            error: null,
            created_at: '2026-08-20T10:00:40.000Z',
          },
        ],
      },
    );
    render(<CallDetailPage />);

    expect(await screen.findByText('Append the extraction')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/calls/call-1/actions');
  });

  it('keeps the transcript up when the actions cannot be loaded', async () => {
    // Every panel on this page loads and fails on its own. A second hop into
    // the platform's log store must not take the transcript down with it.
    serve({}, new ApiError('UPSTREAM_ERROR', 'boom', 502));
    render(<CallDetailPage />);

    expect(await screen.findByText('Hello?')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getAllByRole('alert').some((el) => /actions/i.test(el.textContent ?? '')),
      ).toBe(true),
    );
  });

  it('offers the agent’s actions tab from the panel header', async () => {
    serve();
    render(<CallDetailPage />);

    const link = await screen.findByRole('link', { name: /agent actions/i });
    expect(link.getAttribute('href')).toBe('/agents/agt_1?tab=variables');
  });
});
