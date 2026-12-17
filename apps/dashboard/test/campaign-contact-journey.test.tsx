import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  CallDetail,
  CampaignContact,
  CampaignContactJourney,
  JourneyAttempt,
  JourneyEvent,
  Transcript,
} from '@/lib/types';

/**
 * The journey dialog.
 *
 * Everything worth testing here is a claim about honesty rather than about
 * layout. An empty timeline means two completely different things — never
 * dialled, and dialled with the rows since removed — and a dialog that renders
 * them the same way tells an operator their contact was never called. A
 * cooldown whose configured gap cannot be identified must print no gap at all,
 * because the number that looks right would name the wrong rung of the ladder.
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

/**
 * Every transcript the panel has asked to be drawn, in render order.
 *
 * Instrumented at render rather than sampled off a timer, because the window
 * worth catching is **one commit wide**: `act` flushes the passive effect that
 * clears the previous call's state before any assertion can run, so a stale
 * paint leaves no trace in the DOM by the time a test looks. In a browser that
 * same commit is painted and survives to the next macrotask, which is long
 * enough to read a name in. Recording what the panel handed the transcript is
 * the same observation without the race.
 *
 * The real component is still rendered, so every other test in this file reads
 * genuine output.
 */
const transcriptRenders: string[] = [];

vi.mock('@/components/calls/transcript', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/calls/transcript')>();

  return {
    CallTranscript: (props: Parameters<typeof actual.CallTranscript>[0]) => {
      transcriptRenders.push(
        props.transcript.kind === 'turns'
          ? props.transcript.turns.map((turn) => turn.content).join(' / ')
          : `unavailable:${props.transcript.reason}`,
      );

      return <actual.CallTranscript {...props} />;
    },
  };
});

const { ContactJourney } = await import('@/components/campaigns/contact-journey');

function contact(over: Partial<CampaignContact> = {}): CampaignContact {
  return {
    id: 'cc_1',
    status: 'PENDING',
    attempts: 1,
    lastAttemptAt: null,
    nextEligibleAt: null,
    callbackAt: null,
    callbackCount: 0,
    callbackPending: false,
    disposition: null,
    answeredBy: null,
    lastSessionId: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    contactId: 'ct_1',
    phone: '+919000000001',
    name: 'Asha',
    email: null,
    tags: [],
    metadata: {},
    ...over,
  };
}

function journey(over: Partial<CampaignContactJourney> = {}): CampaignContactJourney {
  return {
    campaign: {
      id: 'camp_1',
      name: 'Q3 outreach',
      retryCount: 3,
      cooldownMinutes: 30,
      retryDelaysMinutes: [],
    },
    contact: {
      campaignContactId: 'cc_1',
      contactId: 'ct_1',
      name: 'Asha',
      phone: '+919000000001',
      email: null,
      tags: [],
      metadata: {},
      status: 'PENDING',
      disposition: null,
      answeredBy: null,
      attempts: 1,
      nextEligibleAt: null,
      callbackAt: null,
      callbackCount: 0,
      callbackPending: false,
      creditsUsed: '0',
      lastSessionId: null,
      lastAttemptAt: null,
      addedAt: '2026-08-01T00:00:00.000Z',
    },
    attemptsRecorded: true,
    inFlight: null,
    events: [],
    ...over,
  };
}

function attempt(over: Partial<Extract<JourneyEvent, { kind: 'attempt' }>> = {}): JourneyEvent {
  return {
    kind: 'attempt',
    attemptNo: 1,
    disposition: 'no_answer',
    answeredBy: 'not_answered',
    fromNumber: '+14155550100',
    startedAt: '2026-08-20T09:00:00.000Z',
    resolvedAt: '2026-08-20T09:00:30.000Z',
    durationSecs: 30,
    costCredits: null,
    shortfall: false,
    sessionId: null,
    callId: null,
    hasRecording: false,
    ...over,
  };
}

/**
 * A call the campaign ANSWERED. No `attemptNo` and no `startedAt` — the two
 * fields whose absence used to render this row as `Attempt undefined` at
 * `an unreadable time`.
 */
function inboundCall(
  over: Partial<Extract<JourneyEvent, { kind: 'inbound_call' }>> = {},
): JourneyEvent {
  return {
    kind: 'inbound_call',
    direction: 'inbound',
    at: '2026-08-20T09:30:00.000Z',
    endedAt: '2026-08-20T09:30:46.000Z',
    durationSecs: 46,
    disposition: 'completed',
    fromNumber: '+917969730000',
    sessionId: null,
    callId: null,
    hasRecording: false,
    costCredits: null,
    ...over,
  };
}

/** A conversation, as the call detail carries it. */
function turns(lines: [role: string, content: string][]): Transcript {
  return {
    kind: 'turns',
    turns: lines.map(([role, content]) => ({ role, content, timestamp: null })),
  };
}

function callDetail(over: Partial<CallDetail> = {}): CallDetail {
  return {
    id: 'call_1',
    direction: 'outbound',
    fromNumber: '+14155550100',
    toNumber: '+919000000001',
    status: 'completed',
    disposition: 'no_answer',
    answeredBy: 'not_answered',
    durationSeconds: 30,
    startedAt: '2026-08-20T09:00:00.000Z',
    endedAt: '2026-08-20T09:00:30.000Z',
    agent: null,
    campaign: null,
    billing: null,
    timeline: [],
    timelineSource: 'attempt',
    hangupCause: null,
    hangupSource: null,
    billDurationSeconds: null,
    transcript: { kind: 'unavailable', reason: null },
    variables: {},
    extraction: null,
    recordingAvailable: false,
    processingComplete: true,
    ...over,
  };
}

/** Every call handle the panel has asked the detail route for, in order. */
const detailRequests: string[] = [];

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function open(
  data: CampaignContactJourney,
  row: CampaignContact = contact(),
  /** What the detail route answers for a given call handle. Async so a test
   *  can hold one open and land it after the reader has moved on. */
  onDetail: (callId: string, signal?: AbortSignal) => Promise<CallDetail> = async () =>
    callDetail(),
) {
  api.mockImplementation(async (path: string, init?: { signal?: AbortSignal }) => {
    if (path.includes('/journey')) return data;
    if (path.includes('/recording-token')) return { token: 'tok_1' };

    // Checked after the token route, whose path also carries `/calls/`.
    const detail = /\/calls\/([^/?]+)$/.exec(path);
    if (detail) {
      const callId = decodeURIComponent(detail[1]);
      detailRequests.push(callId);
      return onDetail(callId, init?.signal);
    }

    return {};
  });

  render(
    <ContactJourney
      campaignId="camp_1"
      workspaceId="ws_1"
      contact={row}
      onClose={vi.fn()}
    />,
  );
  await settle();
}

// Braced: `mockReset()` returns the mock, and an arrow that returns it hands
// vitest the spy as a teardown hook — which then calls it with no arguments.
beforeEach(() => {
  api.mockReset();
  detailRequests.length = 0;
  transcriptRenders.length = 0;
});
afterEach(cleanup);

describe('the dialog itself', () => {
  /** The id can arrive off `?contact=` in a hand-edited address. A slash in it
   *  must reach the server as part of the id, not as a different route. */
  it('encodes the assignment id into the journey path', async () => {
    await open(journey(), contact({ id: 'cc_1/../evil' }));

    expect(api.mock.calls[0][0]).toContain('/contacts/cc_1%2F..%2Fevil/journey');
  });

  it('names the contact it is about, and asks for that assignment’s journey', async () => {
    await open(journey());

    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Journey for Asha');
    expect(api.mock.calls[0][0]).toContain('/campaigns/camp_1/contacts/cc_1/journey');
  });

  it('offers no way to place a call — no endpoint does that', async () => {
    await open(journey({ events: [attempt()] }));

    expect(screen.queryByRole('button', { name: /call now/i })).toBeNull();
  });

  // The response has always carried the email; the page never printed it, so
  // a lead pushed with one looked as if it had arrived without.
  it('shows the contact’s email beside the phone, and nothing when there is none', async () => {
    await open(journey({ contact: { ...journey().contact, email: 'asha@example.com' } }));
    expect(screen.getByText('asha@example.com')).toBeTruthy();

    cleanup();
    await open(journey());
    expect(screen.queryByText('asha@example.com')).toBeNull();
  });

  it('names an unnamed contact rather than leaving the title blank', async () => {
    await open(
      journey({ contact: { ...journey().contact, name: null } }),
      contact({ name: null }),
    );

    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe(
      'Journey for Unnamed contact',
    );
  });
});

describe('a contact nobody has dialed', () => {
  it('says so, rather than showing an empty list', async () => {
    await open(journey());

    expect(screen.getByText('Not dialed yet')).toBeTruthy();
    expect(screen.getByText(/no call has been placed/i)).toBeTruthy();
  });
});

describe('a contact whose attempt rows are gone', () => {
  it('never reads as "nothing happened", and says what is still knowable', async () => {
    await open(
      journey({
        attemptsRecorded: false,
        contact: {
          ...journey().contact,
          disposition: 'voicemail',
          answeredBy: 'machine',
          attempts: 2,
          callbackCount: 1,
        },
      }),
    );

    expect(screen.queryByText('Not dialed yet')).toBeNull();
    expect(screen.getByText(/predates attempt recording/i)).toBeTruthy();
    expect(screen.getByText('Voicemail')).toBeTruthy();
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.getByText('Callbacks booked')).toBeTruthy();
  });
});

describe('an attempt row', () => {
  it('names the outcome, where it dialed from, and whether the ladder re-arms', async () => {
    await open(journey({ events: [attempt()] }));

    expect(screen.getByText(/Attempt 1 — No answer/)).toBeTruthy();
    expect(screen.getByText('Dialed from +14155550100.')).toBeTruthy();
    expect(screen.getByText(/retryable, subject to the retry budget/i)).toBeTruthy();
  });

  it('calls a permanent outcome permanent on an older backend that sent no sentence of its own', async () => {
    // The deploy-skew path: a backend without `failureReason` still gets the
    // generic ladder line. A current backend sends the sentence below instead.
    await open(journey({ events: [attempt({ disposition: 'blocked' })] }));

    expect(screen.getByText(/the retry ladder does not re-arm it/i)).toBeTruthy();
  });

  it('prints the backend’s own sentence for a blocked number, and not the ladder line', async () => {
    await open(
      journey({
        events: [attempt({ disposition: 'blocked', failureReason: 'This number is blocked. It will not be called again.' })],
      }),
    );

    expect(screen.getByText('This number is blocked. It will not be called again.')).toBeTruthy();
    expect(screen.queryByText(/retry ladder/i)).toBeNull();
  });

  it('says nothing about retryability for an outcome outside the nine', async () => {
    await open(journey({ events: [attempt({ disposition: 'carrier_weirdness' })] }));

    expect(screen.queryByText(/retry ladder/i)).toBeNull();
    expect(screen.queryByText(/retryable/i)).toBeNull();
  });

  it('prints the backend’s reason for a dial that produced nothing, in place of the ladder line', async () => {
    await open(
      journey({
        events: [
          attempt({
            disposition: 'failed',
            answeredBy: null,
            errorCode: 'PENDING_TIMEOUT',
            failureReason: 'The voice platform gave up on this call before it connected. It was not counted against this contact’s retries.',
          }),
        ],
      }),
    );

    expect(screen.getByText(/gave up on this call before it connected/)).toBeTruthy();
    // The generic ladder sentence would contradict it on exactly this row.
    expect(screen.queryByText(/retryable, subject to the retry budget/i)).toBeNull();
    // No code on the screen.
    expect(screen.queryByText(/PENDING_TIMEOUT/)).toBeNull();
  });

  it('reports an unmeasured call length as unrecorded, never as zero', async () => {
    await open(journey({ events: [attempt({ durationSecs: null })] }));

    expect(screen.getByText('Length not recorded')).toBeTruthy();
  });

  it('reports a missing outcome as not recorded, never as a failure', async () => {
    await open(journey({ events: [attempt({ disposition: null, answeredBy: null })] }));

    expect(screen.getByText(/Attempt 1 — outcome not recorded/)).toBeTruthy();
    // Absent fields print nothing at all rather than a negative.
    expect(screen.queryByText(/Answerer not reported/i)).toBeNull();
  });
});

/**
 * The row for a call the campaign received.
 *
 * Production, 2026-09-11: every inbound row on this dialog read
 * `Attempt undefined — Conversation` at `an unreadable time`, said
 * `Dialed from` the number that had dialed US, and carried a retry-ladder
 * sentence about a call nobody placed. `TimelineRow` handled three kinds and
 * fell through to `<AttemptRow>` for the rest, and `JourneyEvent` had four
 * members, so the fall-through typechecked for an event with neither an
 * ordinal nor a `startedAt`.
 *
 * One test per symptom, deliberately. A single "renders correctly" assertion
 * would go on passing the moment any one of the four came back.
 */
describe('an inbound call on the timeline', () => {
  it('says who rang, and says rang rather than dialed', async () => {
    await open(journey({ events: [inboundCall()] }));

    expect(screen.getByText('Rang from +917969730000.')).toBeTruthy();
  });

  it('gives it no attempt number — an inbound call is not a rung on the ladder', async () => {
    await open(journey({ events: [inboundCall()] }));

    expect(screen.queryByText(/Attempt undefined/)).toBeNull();
    expect(screen.queryByText(/^Attempt /)).toBeNull();
    expect(screen.getByText(/Inbound call — Conversation/)).toBeTruthy();
  });

  it('reads its time off the arrival, not off a `startedAt` it does not have', async () => {
    await open(journey({ events: [inboundCall()] }));

    expect(screen.queryByText('an unreadable time')).toBeNull();
  });

  it('never says the campaign dialed the caller', async () => {
    await open(journey({ events: [inboundCall()] }));

    expect(screen.queryByText(/Dialed from/)).toBeNull();
  });

  it('says nothing about the retry ladder — there is no dial to re-arm', async () => {
    await open(journey({ events: [inboundCall({ disposition: 'no_answer' })] }));

    expect(screen.queryByText(/retry ladder/i)).toBeNull();
    expect(screen.queryByText(/retryable/i)).toBeNull();
  });

  it('reports a call still open as in progress, never as a call that ended at once', async () => {
    await open(journey({ events: [inboundCall({ endedAt: null, durationSecs: null })] }));

    expect(screen.getByText('In progress')).toBeTruthy();
  });

  /**
   * The fall-through is load-bearing for every other kind. A branch added in
   * the wrong place inside `TimelineRow` takes the attempt row out with it,
   * and both rows have to be on one timeline for that to be observable.
   */
  it('leaves an outbound attempt in the same timeline rendering as an attempt', async () => {
    await open(journey({ events: [attempt(), inboundCall()] }));

    expect(screen.getByText(/Attempt 1 — No answer/)).toBeTruthy();
    expect(screen.getByText('Dialed from +14155550100.')).toBeTruthy();
    expect(screen.getByText('Rang from +917969730000.')).toBeTruthy();
  });
});

/**
 * An inbound call opened in place.
 *
 * A call that rang in is a conversation like any dial, and the panel behind it
 * is the same one — keyed on the call id, since an inbound call has no
 * ordinal. A row with no id has nothing to fetch and must offer nothing, and
 * one open row at a time holds across both kinds.
 */
describe('an inbound call opened in place', () => {
  const answered = journey({
    events: [
      attempt({ attemptNo: 1, callId: 'call_1', sessionId: 'sess_1' }),
      inboundCall({ callId: 'call_in_1', hasRecording: true }),
    ],
  });

  function inboundRow(): HTMLElement {
    return screen.getByRole('button', { name: /Inbound call/ });
  }

  it('opens the conversation of the call that rang in', async () => {
    await open(answered, contact(), async (callId) =>
      callDetail({
        id: callId,
        direction: 'inbound',
        transcript: turns([['user', 'I saw your listing.']]),
      }),
    );

    expect(inboundRow().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(inboundRow());
    await settle();

    expect(inboundRow().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('I saw your listing.')).toBeTruthy();
    expect(detailRequests).toEqual(['call_in_1']);

    // The row shuts the way it opened.
    fireEvent.click(inboundRow());
    await settle();

    expect(inboundRow().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('I saw your listing.')).toBeNull();
  });

  it('points its button at its own named region', async () => {
    await open(answered, contact(), async (callId) =>
      callDetail({ id: callId, transcript: turns([['user', 'I saw your listing.']]) }),
    );

    fireEvent.click(inboundRow());
    await settle();

    const panel = document.getElementById(inboundRow().getAttribute('aria-controls')!);
    expect(panel?.getAttribute('role')).toBe('region');
    expect(panel?.textContent).toContain('I saw your listing.');

    const title = document.getElementById(panel!.getAttribute('aria-labelledby')!);
    expect(inboundRow().contains(title)).toBe(true);
    expect(title?.textContent).toMatch(/Inbound call/);

    // Not attempt 1's region, which sits one row above.
    const attemptButton = screen.getByRole('button', { name: /Attempt 1/ });
    expect(inboundRow().getAttribute('aria-controls')).not.toBe(
      attemptButton.getAttribute('aria-controls'),
    );
  });

  it('keeps apart two call ids that differ only in punctuation', async () => {
    await open(
      journey({
        events: [inboundCall({ callId: 'call.in' }), inboundCall({ callId: 'call:in' })],
      }),
    );

    const [first, second] = screen.getAllByRole('button', { name: /Inbound call/ });
    expect(first.getAttribute('aria-controls')).not.toBe(second.getAttribute('aria-controls'));
  });

  it('asks again on reopen when the first ask was abandoned', async () => {
    let inboundAsks = 0;

    await open(answered, contact(), (callId, signal) => {
      if (callId !== 'call_in_1') return Promise.resolve(callDetail({ id: callId }));

      inboundAsks += 1;
      if (inboundAsks === 1) {
        // Held until the panel abandons it, then rejected the way a real
        // aborted request is: nothing lands and nothing is cached.
        return new Promise<CallDetail>((_, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        });
      }

      return Promise.resolve(
        callDetail({
          id: callId,
          direction: 'inbound',
          transcript: turns([['user', 'The caller rang in.']]),
        }),
      );
    });

    fireEvent.click(inboundRow());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Attempt 1/ }));
    await settle();
    fireEvent.click(inboundRow());
    await settle();

    expect(inboundAsks).toBe(2);
    expect(screen.getByText('The caller rang in.')).toBeTruthy();
  });

  it('names the inbound call on its player, never an attempt', async () => {
    await open(answered, contact(), async () => callDetail({ recordingAvailable: true }));

    fireEvent.click(inboundRow());
    await settle();

    expect(
      screen.getByRole('button', { name: /^Play the recording of the inbound call at / }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Play the recording of attempt/ })).toBeNull();
  });

  it('offers nothing to open on a row with no call id', async () => {
    await open(journey({ events: [inboundCall({ callId: null })] }));

    expect(screen.queryByRole('button', { name: /Inbound call/ })).toBeNull();
    expect(detailRequests).toEqual([]);
  });

  it('keeps one row open at a time across both kinds', async () => {
    await open(answered);

    const attemptRow = () => screen.getByRole('button', { name: /Attempt 1/ });

    fireEvent.click(attemptRow());
    await settle();
    fireEvent.click(inboundRow());
    await settle();

    expect(attemptRow().getAttribute('aria-expanded')).toBe('false');
    expect(inboundRow().getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(attemptRow());
    await settle();

    expect(inboundRow().getAttribute('aria-expanded')).toBe('false');
    expect(attemptRow().getAttribute('aria-expanded')).toBe('true');
  });

  /**
   * The stale-answer guard, across the two kinds.
   *
   * Both kinds share one fetch state, so an inbound call's slow answer landing
   * after the reader has moved to an attempt is the attempt tests' failure
   * mode with a new way in: it would put what a caller said under the heading
   * of a dial we placed. And the way back is the one-commit window those tests
   * pin — reopening the inbound row, the state still holds the attempt's
   * answer for a frame, and only the call-id half of the panel's guard keeps
   * it off the inbound row. `transcriptRenders` is what can see that frame.
   */
  it('never paints one kind of call under the other', async () => {
    let landInbound: ((detail: CallDetail) => void) | undefined;
    let inboundAsks = 0;

    await open(answered, contact(), async (callId) => {
      if (callId === 'call_in_1') {
        inboundAsks += 1;
        // Held, and deliberately deaf to the abort: this is the answer that
        // lands after the reader has left, which only `live` and the
        // call-id guard stand in front of. Landing finished, it is cached,
        // so the reopen at the end is served from cache and never asks
        // again — the re-ask after a real abort is its own test above.
        if (inboundAsks === 1) {
          return new Promise<CallDetail>((resolve) => {
            landInbound = resolve;
          });
        }

        return callDetail({
          id: callId,
          direction: 'inbound',
          transcript: turns([['user', 'The caller rang in.']]),
        });
      }

      return callDetail({ id: callId, transcript: turns([['user', 'We dialled out.']]) });
    });

    const attemptRow = () => screen.getByRole('button', { name: /Attempt 1/ });

    fireEvent.click(inboundRow());
    await settle();
    fireEvent.click(attemptRow());
    await settle();

    landInbound!(
      callDetail({
        id: 'call_in_1',
        direction: 'inbound',
        transcript: turns([['user', 'The caller rang in.']]),
      }),
    );
    await settle();

    expect(screen.getByText('We dialled out.')).toBeTruthy();
    expect(screen.queryByText('The caller rang in.')).toBeNull();
    expect(transcriptRenders.every((text) => text === 'We dialled out.')).toBe(true);

    // Everything recorded from here belongs to the inbound row.
    transcriptRenders.length = 0;

    fireEvent.click(inboundRow());
    await settle();

    expect(screen.getByText('The caller rang in.')).toBeTruthy();
    expect(screen.queryByText('We dialled out.')).toBeNull();
    expect(transcriptRenders.length).toBeGreaterThan(0);
    expect(transcriptRenders.every((text) => text === 'The caller rang in.')).toBe(true);
    expect(inboundAsks).toBe(1);
  });
});

describe('a cooldown', () => {
  it('reports what was served against what the policy asked for', async () => {
    await open(
      journey({
        events: [
          attempt(),
          {
            kind: 'cooldown',
            from: '2026-08-20T09:00:30.000Z',
            to: '2026-08-20T09:31:00.000Z',
            servedMinutes: 30.5,
            scheduledMinutes: 30,
          },
        ],
      }),
    );

    expect(screen.getByText(/Waited 31 min|Waited 30 min/)).toBeTruthy();
    expect(screen.getByText(/The policy asked for 30 min/)).toBeTruthy();
  });

  it('prints no schedule at all once a callback has taken an attempt number', async () => {
    await open(
      journey({
        events: [
          attempt(),
          {
            kind: 'cooldown',
            from: '2026-08-20T09:00:30.000Z',
            to: '2026-08-20T11:00:00.000Z',
            servedMinutes: 120,
            scheduledMinutes: null,
          },
        ],
      }),
    );

    expect(screen.getByText(/an attempt number is no longer a retry number/i)).toBeTruthy();
    expect(screen.queryByText(/The policy asked for/)).toBeNull();
  });
});

describe('a live promise and a live dial', () => {
  it('says a callback is a promise rather than a retry', async () => {
    await open(journey({ events: [{ kind: 'callback_due', at: '2026-09-01T10:00:00.000Z' }] }));

    expect(screen.getByText('Callback due — not yet placed')).toBeTruthy();
    expect(screen.getByText(/consumes no attempt/i)).toBeTruthy();
  });

  it('says a resumed call is not a promise, and never that the lead asked', async () => {
    // The row an operator would ring back apologising for. Nobody named this
    // hour: the call cut out and Pineyard picked a moment minutes later, and the
    // agent is told to write `null` for a requested time on one of these.
    await open(journey({ events: [{ kind: 'resume_due', at: '2026-09-01T10:00:00.000Z' }] }));

    const row = screen.getByText('Resuming a dropped call').closest('li, div')!;
    expect(row.textContent).toMatch(/not a promise/i);
    expect(row.textContent).toMatch(/the campaign chose it/i);
    expect(screen.queryByText(/the lead asked to be called/i)).toBeNull();
    expect(screen.queryByText('Callback due — not yet placed')).toBeNull();
  });

  it('shows a dial in progress as having no outcome yet', async () => {
    await open(
      journey({
        inFlight: {
          attemptNo: 2,
          sessionId: 'sess_2',
          fromNumber: '+14155550100',
          startedAt: '2026-08-20T10:00:00.000Z',
        },
      }),
    );

    expect(screen.getByText('On a call now')).toBeTruthy();
    expect(screen.getByText(/join the history above once it resolves/i)).toBeTruthy();
    // And it is not the "never dialed" empty state.
    expect(screen.queryByText('Not dialed yet')).toBeNull();
  });
});

describe('the recording', () => {
  const withRecording = journey({
    events: [attempt({ hasRecording: true, sessionId: 'sess_1', callId: 'call_1' })],
  });

  /** A call the platform actually holds audio for. The row's `hasRecording`
   *  is necessary and not sufficient — the detail's own flag decides. */
  const withAudio = async () => callDetail({ recordingAvailable: true });

  /** The player lives inside the attempt's panel now, so reaching it means
   *  opening the row — one toggle for the whole call rather than two. */
  async function openAttemptOne() {
    fireEvent.click(screen.getByRole('button', { name: /Attempt 1/ }));
    await settle();
  }

  it('is fetched only when somebody asks, and names the attempt it belongs to', async () => {
    await open(withRecording, contact(), withAudio);
    await openAttemptOne();

    const play = screen.getByRole('button', { name: 'Play the recording of attempt 1' });
    // Nothing minted on open: a journey of twenty attempts would mint twenty
    // two-minute tokens, nineteen of which expire unused.
    expect(api.mock.calls.some(([path]) => (path as string).includes('recording-token'))).toBe(
      false,
    );

    fireEvent.click(play);
    await settle();

    // The token is minted against the CALL handle — the recording route
    // resolves the upstream call id, and a session id there answers 404.
    const minted = api.mock.calls.find(([path]) => (path as string).includes('recording-token'));
    expect(minted?.[0]).toContain('/calls/call_1/recording-token');

    const audio = document.querySelector('audio');
    expect(audio?.getAttribute('src')).toContain('token=tok_1');
    expect(audio?.getAttribute('src')).toContain('/calls/call_1/recording');
  });

  it('offers no retry for a recording that is gone', async () => {
    await open(withRecording, contact(), withAudio);
    await openAttemptOne();

    api.mockImplementation(async () => {
      throw new ApiError('RECORDING_NOT_AVAILABLE', 'no recording', 404);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Play the recording of attempt 1' }));
    await settle();

    expect(screen.getByText(/no longer available/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('offers a retry for a failure that is about the request', async () => {
    await open(withRecording, contact(), withAudio);
    await openAttemptOne();

    api.mockImplementation(async () => {
      throw new ApiError('UPSTREAM_ERROR', 'boom', 502);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Play the recording of attempt 1' }));
    await settle();

    expect(screen.getByText(/Could not load this recording/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('is absent for an attempt the platform kept no call for', async () => {
    await open(
      journey({ events: [attempt({ hasRecording: false, sessionId: 'sess_1', callId: null })] }),
    );

    expect(screen.queryByRole('button', { name: /play the recording/i })).toBeNull();
  });

  it('is absent inside an opened attempt the call itself kept no audio for', async () => {
    await open(
      journey({ events: [attempt({ hasRecording: false, sessionId: 'sess_1', callId: 'call_1' })] }),
    );
    await openAttemptOne();

    expect(screen.queryByRole('button', { name: /play the recording/i })).toBeNull();
  });

  /**
   * The row's heuristic does not get a vote once the call has answered.
   *
   * `hasRecording` is `upstreamCallId !== null && durationSecs > 0` off the
   * journey query's own columns — a guess, made before anybody asked for this
   * call. `recordingAvailable` is the platform's answer about the recording
   * itself. When they disagree the panel has the better fact in hand, and
   * gating on the guess suppressed a recording that exists: an attempt whose
   * duration never landed on the journey row (a dial the sweep resolved late,
   * a mirror that had not caught up) offered nothing to play, silently, with
   * the audio sitting there. Nothing on screen would say why.
   *
   * The row-level Play affordance that `hasRecording` used to gate is gone —
   * this branch deleted it — so there is no longer a cheaper promise for it
   * to be the guard of.
   */
  it('offers the player when the call has audio the row did not know about', async () => {
    await open(
      journey({ events: [attempt({ hasRecording: false, sessionId: 'sess_1', callId: 'call_1' })] }),
      contact(),
      withAudio,
    );
    await openAttemptOne();

    expect(screen.getByRole('button', { name: 'Play the recording of attempt 1' })).toBeTruthy();
  });

  /**
   * The other direction, which is the reported bug.
   *
   * A Play button over a `recordingAvailable: false` can only 404 — a link
   * whose only possible outcome is a failure the reader has to press to
   * discover.
   */
  it('offers no player when the call itself says there is no audio', async () => {
    await open(withRecording, contact(), async () =>
      callDetail({ recordingAvailable: false, processingComplete: true }),
    );
    await openAttemptOne();

    expect(screen.queryByRole('button', { name: /play the recording/i })).toBeNull();
    expect(screen.getByText('No recording is available for this call.')).toBeTruthy();
  });

  it('does not call a recording missing while the call is still being processed', async () => {
    await open(withRecording, contact(), async () =>
      callDetail({ recordingAvailable: false, processingComplete: false }),
    );
    await openAttemptOne();

    expect(screen.getByText(/A recording may appear shortly/)).toBeTruthy();
    expect(screen.queryByText('No recording is available for this call.')).toBeNull();
  });
});

/**
 * An attempt opened in place.
 *
 * The row is the summary and the panel is the call: what was said, what it
 * collected, and the audio. Opening is the only thing that fetches — a ladder
 * of twenty attempts must not cost twenty call fetches for a reader who wanted
 * one, which is the same reason the journey route mints no recording tokens up
 * front.
 */
describe('an attempt opened in place', () => {
  const dialled = journey({
    events: [
      attempt({ attemptNo: 1, callId: 'call_1', sessionId: 'sess_1' }),
      {
        kind: 'cooldown',
        from: '2026-08-20T09:00:30.000Z',
        to: '2026-08-20T09:31:00.000Z',
        servedMinutes: 30.5,
        scheduledMinutes: 30,
      },
      attempt({
        attemptNo: 2,
        callId: 'call_2',
        sessionId: 'sess_2',
        disposition: 'answered',
        answeredBy: 'human',
        startedAt: '2026-08-20T09:31:00.000Z',
      }),
    ],
  });

  function row(attemptNo: number): HTMLElement {
    return screen.getByRole('button', { name: new RegExp(`Attempt ${attemptNo}`) });
  }

  /** The panel a row actually controls. Resolved through `aria-controls`
   *  rather than by role, because a shut panel deliberately has no role — and
   *  because following the IDREF checks that it still points at something. */
  function panelOf(header: HTMLElement): HTMLElement {
    const id = header.getAttribute('aria-controls')!;
    const panel = document.getElementById(id);
    expect(panel).toBeTruthy();

    return panel!;
  }

  it('shows the transcript of the call that row placed', async () => {
    await open(dialled, contact(), async (callId) =>
      callDetail({
        id: callId,
        transcript: turns([
          ['bot', 'Hi, is this Asha?'],
          ['user', 'Speaking.'],
        ]),
      }),
    );

    expect(row(2).getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(row(2));
    await settle();

    expect(row(2).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Speaking.')).toBeTruthy();
    // Asked for the handle this row carries, never its session id — the
    // detail route resolves the call.
    expect(detailRequests).toEqual(['call_2']);
  });

  it('fetches nothing until a row is opened', async () => {
    await open(dialled);

    expect(detailRequests).toEqual([]);
  });

  it('does not ask again when the same row is reopened', async () => {
    await open(dialled);

    fireEvent.click(row(2));
    await settle();
    fireEvent.click(row(2));
    await settle();
    fireEvent.click(row(2));
    await settle();

    expect(detailRequests).toEqual(['call_2']);
  });

  /**
   * The cache's own rule, applied.
   *
   * A journey with a dial in flight polls every ten seconds, so sitting on
   * this dialog while a call finishes is the ordinary way to use it. Cached
   * unconditionally, the panel's "not here yet" sentences became permanent:
   * the reader who reopened the row to check was told the same thing for the
   * life of the dialog, and closing it was the only escape.
   */
  it('asks again for a call that had not finished processing', async () => {
    let answered = 0;

    await open(dialled, contact(), async (callId) => {
      answered += 1;

      return answered > 1
        ? callDetail({ id: callId, transcript: turns([['user', 'The transcript arrived.']]) })
        : callDetail({ id: callId, processingComplete: false });
    });

    fireEvent.click(row(2));
    await settle();
    expect(screen.getByText(/transcript may appear shortly/i)).toBeTruthy();

    fireEvent.click(row(2));
    await settle();
    fireEvent.click(row(2));
    await settle();

    expect(detailRequests).toEqual(['call_2', 'call_2']);
    expect(screen.getByText('The transcript arrived.')).toBeTruthy();
  });

  /**
   * The cache is keyed by workspace as well as by call.
   *
   * One `ContactJourney` outlives a workspace switch — the shell swaps the
   * active workspace under the open dialog rather than remounting the page —
   * and a `Map` keyed on the call handle alone would serve the first
   * workspace's answer for the second workspace's request. Call ids are
   * upstream handles, not ours: two workspaces reading the same handle is a
   * mirror away, and the failure would be one workspace's conversation drawn
   * under another's, which is precisely what this panel exists to prevent.
   */
  it('does not serve one workspace’s call to another', async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes('/journey')) return dialled;

      const detail = /\/calls\/([^/?]+)$/.exec(path);
      if (detail) {
        detailRequests.push(path as string);

        return callDetail({ id: decodeURIComponent(detail[1]) });
      }

      return {};
    });

    const view = render(
      <ContactJourney
        campaignId="camp_1"
        workspaceId="ws_1"
        contact={contact()}
        onClose={vi.fn()}
      />,
    );
    await settle();

    fireEvent.click(row(2));
    await settle();
    expect(detailRequests).toEqual(['/api/workspaces/ws_1/calls/call_2']);

    view.rerender(
      <ContactJourney
        campaignId="camp_1"
        workspaceId="ws_2"
        contact={contact()}
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(detailRequests).toEqual([
      '/api/workspaces/ws_1/calls/call_2',
      '/api/workspaces/ws_2/calls/call_2',
    ]);
  });

  /**
   * The same one-commit window as the row above, across a workspace switch.
   *
   * The shell swaps the active workspace under an open dialog rather than
   * remounting the page, so `workspaceId` changes in a render while the state
   * still holds the previous workspace's answer for the same call handle —
   * and the effect that clears it is passive, so that commit is painted. Call
   * ids are upstream handles, not ours: two workspaces reading the same one
   * is a mirror away, and the frame shows one workspace's conversation under
   * the other's heading.
   */
  it('does not hand one workspace’s answer to the next', async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes('/journey')) return dialled;

      // Only ws_1 ever answers: everything ws_2's panel draws is therefore
      // something it had no business drawing.
      if (path.startsWith('/api/workspaces/ws_1/calls/')) {
        return callDetail({ id: 'call_2', transcript: turns([['user', 'The first workspace.']]) });
      }

      return new Promise<CallDetail>(() => {});
    });

    const view = render(
      <ContactJourney
        campaignId="camp_1"
        workspaceId="ws_1"
        contact={contact()}
        onClose={vi.fn()}
      />,
    );
    await settle();

    fireEvent.click(row(2));
    await settle();
    expect(screen.getByText('The first workspace.')).toBeTruthy();

    // Everything recorded from here belongs to ws_2.
    transcriptRenders.length = 0;

    view.rerender(
      <ContactJourney
        campaignId="camp_1"
        workspaceId="ws_2"
        contact={contact()}
        onClose={vi.fn()}
      />,
    );
    await settle();

    expect(transcriptRenders).toEqual([]);
    expect(screen.getByText('Loading this call')).toBeTruthy();
  });

  it('opens one attempt at a time', async () => {
    await open(dialled);

    fireEvent.click(row(1));
    await settle();
    fireEvent.click(row(2));
    await settle();

    expect(row(1).getAttribute('aria-expanded')).toBe('false');
    expect(row(2).getAttribute('aria-expanded')).toBe('true');
  });

  it('leaves a cooldown inert — it has no call to open', async () => {
    await open(dialled);

    expect(screen.queryByRole('button', { name: /Waited/ })).toBeNull();
    expect(screen.getByText(/Waited 3[01] min/)).toBeTruthy();
  });

  it('leaves a callback marker inert', async () => {
    await open(journey({ events: [{ kind: 'callback_due', at: '2026-09-01T10:00:00.000Z' }] }));

    expect(screen.queryByRole('button', { name: /Callback due/ })).toBeNull();
  });

  it('leaves an attempt carrying no call handle inert', async () => {
    await open(journey({ events: [attempt({ callId: null })] }));

    expect(screen.queryByRole('button', { name: /Attempt 1/ })).toBeNull();
    expect(screen.getByText(/Attempt 1 — No answer/)).toBeTruthy();
  });

  it('names the panel after the row that opened it', async () => {
    await open(dialled);

    fireEvent.click(row(2));
    await settle();

    const panel = screen.getByRole('region', { name: /Attempt 2/ });
    expect(row(2).getAttribute('aria-controls')).toBe(panel.getAttribute('id'));
  });

  it('says a transcript is still coming rather than claiming there is none', async () => {
    await open(dialled, contact(), async () =>
      callDetail({ transcript: { kind: 'unavailable', reason: null }, processingComplete: false }),
    );

    fireEvent.click(row(2));
    await settle();

    expect(screen.getByText(/transcript may appear shortly/i)).toBeTruthy();
    expect(screen.queryByText(/No transcript is available/i)).toBeNull();
  });

  it('shows what the call collected', async () => {
    await open(dialled, contact(), async () =>
      callDetail({ extraction: { interested: 'yes' } }),
    );

    fireEvent.click(row(2));
    await settle();

    expect(screen.getByText('interested')).toBeTruthy();
    expect(screen.getByText('yes')).toBeTruthy();
  });

  it('says a failed fetch failed, rather than rendering an empty transcript', async () => {
    await open(dialled, contact(), async () => {
      throw new ApiError('UPSTREAM_ERROR', 'boom', 502);
    });

    fireEvent.click(row(2));
    await settle();

    expect(screen.getByText(/voice platform is temporarily unavailable/i)).toBeTruthy();
    // Not one of the four absences: none of them is true, and each is a claim
    // about the call rather than about the request that failed.
    expect(screen.queryByText(/No transcript is available/i)).toBeNull();
    expect(screen.queryByText(/did not connect/i)).toBeNull();
  });

  /**
   * The rule the rest of this file already keeps: a fact about the request
   * comes with a way to ask again. Without one, recovery was collapsing the
   * row and reopening it — which works, and which nothing on screen says.
   */
  it('offers a way to ask again after a failed fetch, and takes it', async () => {
    let attempts = 0;

    await open(dialled, contact(), async (callId) => {
      attempts += 1;
      if (attempts === 1) throw new ApiError('UPSTREAM_ERROR', 'boom', 502);

      return callDetail({ id: callId, transcript: turns([['user', 'Second time lucky.']]) });
    });

    fireEvent.click(row(2));
    await settle();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await settle();

    expect(detailRequests).toEqual(['call_2', 'call_2']);
    expect(screen.getByText('Second time lucky.')).toBeTruthy();
    expect(screen.queryByText(/voice platform is temporarily unavailable/i)).toBeNull();
  });

  /**
   * The guard the panel is built around.
   *
   * One fetch state serves whichever row is open, so a slow answer for a row
   * the reader has already left is the failure mode: it would paint one
   * call's conversation under another call's heading, on the surface somebody
   * uses to decide whether to ring a person again. The cleanup that disarms
   * it is the effect's own, so it runs both when the open row changes and
   * when the dialog unmounts — a guard captured by a `useCallback` instead
   * would outlive its own cleanup and write anyway.
   */
  it('never paints the call the reader has already left', async () => {
    let landFirst: ((detail: CallDetail) => void) | undefined;

    await open(dialled, contact(), async (callId) => {
      if (callId === 'call_1') {
        return new Promise<CallDetail>((resolve) => {
          landFirst = resolve;
        });
      }

      return callDetail({ id: callId, transcript: turns([['user', 'This is the second call.']]) });
    });

    fireEvent.click(row(1));
    await settle();
    fireEvent.click(row(2));
    await settle();

    expect(screen.getByText('This is the second call.')).toBeTruthy();

    landFirst!(
      callDetail({ id: 'call_1', transcript: turns([['user', 'This is the first call.']]) }),
    );
    await settle();

    expect(screen.queryByText('This is the first call.')).toBeNull();
    expect(screen.getByText('This is the second call.')).toBeTruthy();
  });

  /**
   * The same guard, one commit earlier.
   *
   * The test above lets the effects settle before it looks, and that is
   * exactly the window the DOM cannot show: `openRow` changes inside the
   * click, but the effect that clears the previous call's state is passive and
   * runs after the commit that opened the new row. So there is one painted
   * frame holding attempt 1's `ready` under attempt 2's heading — and in a
   * browser it survives to the next macrotask, which is long enough to read a
   * name in. Only tagging the state with the call it describes closes it.
   */
  it('does not hand the previous call to the row that replaced it', async () => {
    await open(dialled, contact(), async (callId) => {
      // Never settles: everything attempt 2's panel draws after the click is
      // therefore something it had no business drawing.
      if (callId === 'call_2') return new Promise<CallDetail>(() => {});

      return callDetail({ id: callId, transcript: turns([['user', 'The first call.']]) });
    });

    fireEvent.click(row(1));
    await settle();
    expect(screen.getByText('The first call.')).toBeTruthy();

    // Everything recorded from here belongs to attempt 2.
    transcriptRenders.length = 0;

    fireEvent.click(row(2));
    await settle();

    expect(transcriptRenders).toEqual([]);
    expect(screen.getByText('Loading this call')).toBeTruthy();
  });

  /**
   * The guard stops the write; this stops the request.
   *
   * `live` was doing both jobs and could only do one: the answer for the row
   * the reader has left still arrives, still costs the socket and the
   * bandwidth, and is then thrown away. On a ladder a reader clicks down,
   * that is one in-flight call detail per row they passed through. The
   * cleanup that disarms the guard now aborts the fetch as well, which is the
   * same line covering both the row changing and the dialog closing.
   */
  it('abandons the request for a row the reader has left', async () => {
    await open(dialled, contact(), async (callId) => {
      // Neither settles: what matters is what happens to the request, not
      // what it would eventually have said.
      void callId;

      return new Promise<CallDetail>(() => {});
    });

    fireEvent.click(row(1));
    await settle();

    const first = api.mock.calls.find(([path]) => /\/calls\/call_1$/.test(path as string));
    const signal = (first?.[1] as { signal?: AbortSignal } | undefined)?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal!.aborted).toBe(false);

    fireEvent.click(row(2));
    await settle();

    expect(signal!.aborted).toBe(true);
  });

  /**
   * An open row catches up on its own.
   *
   * A call still settling is the ordinary way to arrive here: the journey
   * polls every ten seconds while a dial is in flight, so a reader watching a
   * call finish is the case this dialog is for. The panel had two sentences
   * saying the transcript and the extraction are not here *yet*, and nothing
   * that would ever replace them — the fetch effect's deps cannot change
   * while the row stays open, and the journey's own poll stops the moment the
   * call leaves `inFlight`. "Still being processed" was permanent for that
   * row, with collapse-and-reopen the only escape, and nothing on screen says
   * to do that.
   */
  it('catches up on a call that was still processing when it opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      let answered = 0;

      await open(dialled, contact(), async (callId) => {
        answered += 1;

        return answered > 1
          ? callDetail({ id: callId, transcript: turns([['user', 'The transcript arrived.']]) })
          : callDetail({ id: callId, processingComplete: false });
      });

      fireEvent.click(row(2));
      await settle();
      expect(screen.getByText(/transcript may appear shortly/i)).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      // Same row, still open, no second click anywhere in this test.
      expect(row(2).getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByText('The transcript arrived.')).toBeTruthy();
      expect(detailRequests).toEqual(['call_2', 'call_2']);
    } finally {
      vi.useRealTimers();
    }
  });

  /** Once the call is finished there is nothing left to catch up on, and a
   *  settled journey polled forever is a request every ten seconds for a row
   *  that cannot change. */
  it('stops asking once the call has finished processing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      await open(dialled, contact(), async (callId) => callDetail({ id: callId }));

      fireEvent.click(row(2));
      await settle();
      expect(detailRequests).toEqual(['call_2']);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(detailRequests).toEqual(['call_2']);
    } finally {
      vi.useRealTimers();
    }
  });

  /** A refresh that fails leaves what is on screen alone. The reader is
   *  looking at a real call; replacing it with an apology because one
   *  background poll missed would lose the transcript they were reading, and
   *  the next tick asks again anyway. */
  it('keeps the call on screen when a catch-up request fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      let answered = 0;

      await open(dialled, contact(), async (callId) => {
        answered += 1;
        if (answered > 1) throw new ApiError('UPSTREAM_ERROR', 'boom', 502);

        return callDetail({
          id: callId,
          processingComplete: false,
          transcript: turns([['user', 'Half a conversation.']]),
        });
      });

      fireEvent.click(row(2));
      await settle();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      // The tick has to have happened, or this passes against a panel that
      // never polls at all — which is the state this whole block replaced.
      expect(detailRequests).toEqual(['call_2', 'call_2']);
      expect(screen.getByText('Half a conversation.')).toBeTruthy();
      expect(screen.queryByText(/voice platform is temporarily unavailable/i)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * One catch-up in flight at a time, because the answers are not ordered.
   *
   * The gap between ticks is ten seconds and `useApi` lets a request hang for
   * twenty, so a fixed interval issues a second ask while the first is still
   * out — and they share one `AbortController`, so neither is cancelled and
   * whichever lands last wins. The reader would watch the panel go backwards:
   * a transcript that arrived, replaced by the older body that said it had
   * not. Re-arming only after an answer makes that unrepresentable.
   */
  it('never has two catch-up requests in flight at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      let answered = 0;
      let land: ((detail: CallDetail) => void) | undefined;

      await open(dialled, contact(), async (callId) => {
        answered += 1;
        if (answered === 1) return callDetail({ id: callId, processingComplete: false });

        return new Promise<CallDetail>((resolve) => {
          land = resolve;
        });
      });

      fireEvent.click(row(2));
      await settle();
      expect(detailRequests).toEqual(['call_2']);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(detailRequests).toEqual(['call_2', 'call_2']);

      // Three more windows pass with that ask still out. A fixed interval
      // would have three more requests on the wire by now.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(detailRequests).toEqual(['call_2', 'call_2']);

      // And the loop is not dead: it re-arms off the answer.
      await act(async () => {
        land!(callDetail({ id: 'call_2', processingComplete: false }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(detailRequests).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * A catch-up that keeps failing gives up.
   *
   * Silence is the right answer to one missed tick and the wrong answer to a
   * backend that is down: a dialog left open on a settling call would ask
   * every ten seconds for as long as the tab lives, against a per-workspace
   * budget, and report none of it. Three consecutive misses is enough to
   * distinguish a blip from a wall.
   */
  it('stops asking after three catch-up requests in a row have failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      let answered = 0;

      await open(dialled, contact(), async (callId) => {
        answered += 1;
        if (answered === 1) return callDetail({ id: callId, processingComplete: false });

        throw new ApiError('UPSTREAM_ERROR', 'boom', 502);
      });

      fireEvent.click(row(2));
      await settle();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(detailRequests).toEqual(['call_2', 'call_2', 'call_2', 'call_2']);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(detailRequests).toEqual(['call_2', 'call_2', 'call_2', 'call_2']);
    } finally {
      vi.useRealTimers();
    }
  });

  /** A 404 is an answer, not a miss: this call is not in this workspace, and
   *  asking three times will not change that. */
  it('stops asking at once about a call that is no longer there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      let answered = 0;

      await open(dialled, contact(), async (callId) => {
        answered += 1;
        if (answered === 1) return callDetail({ id: callId, processingComplete: false });

        throw new ApiError('NOT_FOUND', 'gone', 404);
      });

      fireEvent.click(row(2));
      await settle();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });

      expect(detailRequests).toEqual(['call_2', 'call_2']);
      // The call the reader was reading is still on screen: a 404 on a
      // background refresh is not a reason to take away what they have.
      expect(screen.getByText(/transcript may appear shortly/i)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes again when the open row is pressed a second time', async () => {
    await open(dialled);

    fireEvent.click(row(2));
    await settle();
    expect(row(2).getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(row(2));
    await settle();

    expect(row(2).getAttribute('aria-expanded')).toBe('false');
    // Shut means the call is gone from the page, not merely flagged shut.
    expect(panelOf(row(2)).textContent).toBe('');
  });

  /**
   * A `region` with an accessible name is a landmark, and a landmark per
   * closed row is six entries of nothing in the list a screen-reader user
   * navigates by. `aria-controls` only asks that its target resolve, so the
   * role waits until there is something to be a region of.
   */
  it('gives a shut row no landmark, while still controlling something real', async () => {
    await open(dialled);

    expect(screen.queryAllByRole('region')).toHaveLength(0);
    panelOf(row(1));
    panelOf(row(2));

    fireEvent.click(row(2));
    await settle();

    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(screen.getByRole('region', { name: /Attempt 2/ })).toBe(panelOf(row(2)));
  });

  /** A `<button>` takes phrasing content. Two `<p>` elements inside one is
   *  invalid, and the row header is the content of a button. */
  it('builds the row header out of phrasing content', async () => {
    await open(dialled);

    expect(row(2).querySelector('p')).toBeNull();
    expect(row(2).textContent).toMatch(/Attempt 2/);
    expect(row(2).textContent).toMatch(/Lasted/);
  });

  it('heads the collected values without skipping a level under the dialog', async () => {
    await open(dialled, contact(), async () => callDetail({ extraction: { interested: 'yes' } }));

    fireEvent.click(row(2));
    await settle();

    expect(screen.getByRole('heading', { name: 'What this call collected', level: 3 })).toBeTruthy();
  });
});

describe('a failed load', () => {
  it('is a fact about the request, with a retry, never an empty history', async () => {
    api.mockImplementation(async () => {
      throw new ApiError('INTERNAL_ERROR', 'boom', 500);
    });
    render(
      <ContactJourney campaignId="camp_1" workspaceId="ws_1" contact={contact()} onClose={vi.fn()} />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    expect(screen.queryByText('Not dialed yet')).toBeNull();
  });
});

/**
 * The header state, over a contact the goal engine re-armed.
 *
 * The dialog's own goal block says what is still needed; a header two inches
 * above it reading "Retry scheduled" is the same contradiction the rows
 * carry, in the one place both facts are on screen together.
 */
describe('a contact waiting for a follow-up', () => {
  const FUTURE = '2099-01-01T10:00:00.000Z';

  it('says a follow-up is scheduled, not a retry', async () => {
    await open(
      journey({
        contact: { ...journey().contact, attempts: 1, nextEligibleAt: FUTURE },
        goal: {
          achieved: null,
          followUpCount: 1,
          memory: 'Priya, looking at 2BHKs.',
          lastCallNote: 'spoke, still deciding',
          goalMissing: 'their budget',
        },
      }),
      contact({ attempts: 1, followUpCount: 1, nextEligibleAt: FUTURE }),
    );

    expect(screen.getByText('Follow-up scheduled')).toBeTruthy();
    expect(screen.queryByText('Retry scheduled')).toBeNull();
  });

  it('still reads a plain cooldown as a retry on a campaign with no goal', async () => {
    await open(
      journey({ contact: { ...journey().contact, attempts: 1, nextEligibleAt: FUTURE } }),
      contact({ attempts: 1, nextEligibleAt: FUTURE }),
    );

    expect(screen.getByText('Retry scheduled')).toBeTruthy();
  });
});

/**
 * The goal block and the opt-out banner.
 *
 * Both make claims an operator acts on: the first says what the agent knows
 * about this person and whether they are finished with, the second says this
 * campaign will not dial the number again.
 */
describe('the goal block', () => {
  const goal = (over: Partial<NonNullable<CampaignContactJourney['goal']>> = {}) => ({
    achieved: null as boolean | null,
    followUpCount: 0,
    memory: 'Priya, looking at 2BHKs in Baner.' as string | null,
    lastCallNote: 'spoke, asked to call back next Tuesday',
    goalMissing: 'their budget' as string | null,
    ...over,
  });

  it('says where the verdict was made, since the campaign holds no words', async () => {
    // The campaign's own goal used to lead this block, so a reader who did
    // not have the settings tab open still knew what the verdict answered.
    // There is no such text now — the judgement is the agent's, against its
    // own prompt — and left unsaid a reader goes looking for a goal on the
    // settings tab and finds a switch.
    await open(journey({ goal: goal() }));

    expect(screen.getByText(/the agent’s own verdict, against what its prompt asks for/i)).toBeTruthy();
  });

  /**
   * The extracted values do not reach the reader.
   *
   * `memory` and `goalMissing` are the agent's own extraction played back
   * verbatim — internal machinery, not a report on the contact — so this
   * dialog says where the contact got to without quoting what was pulled out
   * of the call. The record still carries both; nothing renders them.
   */
  it('never shows the extracted values, even when the record carries them', async () => {
    await open(journey({ goal: goal() }));

    expect(screen.queryByText(/what the agent knows/i)).toBeNull();
    expect(screen.queryByText(/priya, looking at 2bhks in baner/i)).toBeNull();
    expect(screen.queryByText(/still needed/i)).toBeNull();
    expect(screen.queryByText(/their budget/i)).toBeNull();
  });

  /** What IS shown: the platform's own per-attempt note, which is a sentence
   *  about the call rather than a value the extraction returned. */
  it('still shows the last-call note', async () => {
    await open(journey({ goal: goal() }));

    expect(screen.getByText(/spoke, asked to call back next tuesday/i)).toBeTruthy();
  });

  it('drops the last-call line for a contact nobody has dialed', async () => {
    // What a goal campaign actually sends for an undialed contact: the record
    // is *present*, and empty. The note is derived on every recorded attempt,
    // so `''` is not a note the agent wrote — it is "no attempt has resolved
    // yet". A label with nothing after it is worse than the missing line: it
    // reads as a sentence that failed to arrive.
    await open(journey({ goal: goal({ memory: null, lastCallNote: '', goalMissing: null }) }));

    expect(screen.queryByText(/last call/i)).toBeNull();
    // And the verdict still stands, so the block is not empty.
    expect(screen.getByText(/goal in progress/i)).toBeTruthy();
  });

  it('treats a whitespace-only note as the empty one it is', async () => {
    // Whichever of empty, spaces and null the wire happens to carry, the block
    // says the same thing — otherwise a stray space slips a bare label back in.
    await open(journey({ goal: goal({ memory: '  ', lastCallNote: ' \n ', goalMissing: '   ' }) }));

    expect(screen.queryByText(/last call/i)).toBeNull();
    expect(screen.queryByText(/still needed/i)).toBeNull();
  });

  it('leads with the verdict once there is one', async () => {
    await open(journey({ goal: goal({ achieved: true, goalMissing: null }) }));

    expect(screen.getByText(/goal achieved/i)).toBeTruthy();
  });

  it('words a settled partial as settled-without, never as failed', async () => {
    // They did talk to us, which is why it settles COMPLETED underneath.
    await open(journey({ goal: goal({ achieved: false }) }));

    expect(screen.getByText(/settled without the goal/i)).toBeTruthy();
    expect(screen.queryByText(/failed/i)).toBeNull();
  });

  it('says the goal is in progress while a call may still come', async () => {
    // `achieved` is null on a contact still in play, and that is the only
    // reading of null a live status allows.
    await open(journey({ goal: goal(), contact: { ...journey().contact, status: 'QUEUED' } }));

    expect(screen.getByText(/goal in progress/i)).toBeTruthy();
  });

  it('says a contact that settled with no verdict did so, not that it is in progress', async () => {
    // `achieved` is null on a FAILED contact too — nobody ever answered, so
    // the agent never judged. "In progress" above a row marked Failed promises
    // a call that is not coming.
    await open(journey({ goal: goal(), contact: { ...journey().contact, status: 'FAILED' } }));

    expect(screen.getByText(/settled with no verdict/i)).toBeTruthy();
    expect(screen.queryByText(/goal in progress/i)).toBeNull();
  });

  it('says how many follow-ups have been made, once any have', async () => {
    await open(journey({ goal: goal({ followUpCount: 1 }) }));
    expect(screen.getByText(/1 follow-up call made so far/i)).toBeTruthy();

    cleanup();
    await open(journey({ goal: goal({ followUpCount: 2 }) }));
    expect(screen.getByText(/2 follow-up calls made so far/i)).toBeTruthy();
  });

  it('draws nothing at all on a campaign with no goal', async () => {
    // `null` is the feature off; a block of blanks would claim a goal was set.
    await open(journey({ goal: null }));

    expect(screen.queryByText(/what the agent knows/i)).toBeNull();
  });
});

describe('the opt-out banner', () => {
  it('says the block is this campaign’s, and quotes the reason', async () => {
    // Per campaign, not workspace-wide: somebody who asked one campaign to
    // stop has not asked every campaign to, and a banner promising otherwise
    // tells an operator their other campaigns are safe when they are not.
    await open(
      journey({ optOut: { reason: 'Not interested', listedAt: '2026-08-20T09:00:00.000Z' } }),
    );

    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('On this campaign’s do-not-call list.');
    expect(banner.textContent).toContain('Not interested');
    expect(banner.textContent).toMatch(/this campaign will not dial this number again/i);
    expect(banner.textContent).not.toMatch(/workspace/i);
  });

  it('still says it when no reason was given', async () => {
    await open(journey({ optOut: { reason: null, listedAt: '2026-08-20T09:00:00.000Z' } }));

    expect(screen.getByRole('status').textContent).toContain('do-not-call list.');
  });

  it('draws nothing for a contact who is not on the list', async () => {
    await open(journey());

    expect(screen.queryByText(/do-not-call/i)).toBeNull();
  });
});

/**
 * The agent's verdict on one call, on the attempt row it belongs to.
 *
 * The agent decides what should happen next; Pineyard's caps, dial window and
 * do-not-call list are applied on top and always win. So a row saying "call
 * again" on a contact that settled is not a contradiction — it is the reason
 * an operator can tell a budget that ran out from a person who said no.
 */
describe('the verdict on an attempt row', () => {
  // A conversation, in the platform's own word for one. `answered` is not a
  // disposition the platform reports, and a made-up outcome lands in no tier.
  const withVerdict = (over: Partial<NonNullable<JourneyAttempt['goal']>>) =>
    journey({
      events: [
        attempt({
          disposition: 'completed',
          goal: { kind: 'follow_up', nextAction: null, reason: null, ...over },
        }),
      ],
    });

  it('says the next step in words, with the agent’s own reason', async () => {
    await open(withVerdict({ nextAction: 'call_again', reason: 'busy at work' }));

    expect(screen.getByText('Next step: call again — busy at work')).toBeTruthy();
  });

  it('has a wording for every verdict the agent can give', async () => {
    for (const [action, words] of [
      ['done', 'goal met'],
      ['call_again', 'call again'],
      ['call_back_at', 'call back at the promised time'],
      ['stop', 'stop calling'],
    ] as const) {
      await open(withVerdict({ nextAction: action }));
      expect(screen.getByText(`Next step: ${words}`)).toBeTruthy();
      cleanup();
    }
  });

  it('says there was no verdict rather than guessing at one', async () => {
    // Absent, failed or unreadable extraction. Pineyard treats it as a follow-up;
    // it must never be drawn as though the agent had decided something.
    await open(withVerdict({ nextAction: null }));

    expect(screen.getByText(/no verdict from this call/i)).toBeTruthy();
    expect(screen.queryByText(/next step/i)).toBeNull();
  });

  it('says nothing about a verdict on a call nobody answered', async () => {
    // A goal campaign records a goal entry on every terminal outcome, the
    // silences included — voicemail, no answer, busy — and every one of those
    // carries a null verdict, because there was no conversation to judge.
    // "No verdict from this call" on a voicemail reads as the agent failing
    // at something it was never asked to do.
    for (const disposition of ['voicemail', 'no_answer', 'busy']) {
      await open(
        journey({
          events: [
            attempt({
              disposition,
              goal: { kind: 'retry', nextAction: null, reason: null },
            }),
          ],
        }),
      );

      expect(screen.queryByText(/no verdict/i)).toBeNull();
      expect(screen.queryByText(/next step/i)).toBeNull();
      cleanup();
    }
  });

  it('says nothing on an attempt with no goal record behind it', async () => {
    await open(journey({ events: [attempt()] }));

    expect(screen.queryByText(/next step/i)).toBeNull();
    expect(screen.queryByText(/no verdict/i)).toBeNull();
  });
});

/**
 * The rail, and the nodes on it.
 *
 * A journey is one thread with pauses. Breaking the vertical rule to show a
 * transcript would say these were separate events, so the rail runs *through*
 * the open panel rather than stopping above it — which is a structural claim
 * (the rail and the panel share one positioned row) rather than a visual one,
 * and is asserted as such.
 *
 * The node type is information, not decoration: a call placed, a wait served
 * and a promise still owed are three different things, and the shape says
 * which without asking the reader to separate three hues.
 */
describe('the timeline rail', () => {
  const mixed = journey({
    events: [
      attempt({ attemptNo: 1, callId: 'call_1' }),
      {
        kind: 'cooldown',
        from: '2026-08-20T09:00:30.000Z',
        to: '2026-08-20T09:31:00.000Z',
        servedMinutes: 30.5,
        scheduledMinutes: 30,
      },
      { kind: 'callback_due', at: '2026-09-01T10:00:00.000Z' },
    ],
  });

  function nodeOf(text: RegExp): string | null {
    const row = screen.getByText(text).closest('li');
    return row?.querySelector('[data-node]')?.getAttribute('data-node') ?? null;
  }

  it('types each node by what happened, not by how it is coloured', async () => {
    await open(mixed);

    expect(nodeOf(/Attempt 1/)).toBe('attempt');
    expect(nodeOf(/Waited/)).toBe('cooldown');
    expect(nodeOf(/Callback due/)).toBe('due');
  });

  /**
   * Asserted through the containing block, because that is what decides the
   * answer and jsdom computes no geometry to read it from.
   *
   * The rail is absolutely positioned and stretched top to bottom, so what it
   * covers is the height of the nearest positioned ancestor — nothing else.
   * Moving it inside the row header, which is also positioned, is the exact
   * regression this test is named for: it would then stop at the header's
   * bottom edge, a hair above the transcript. So the claim is that the block
   * the rail is positioned against **contains the panel**, and that the rail
   * spans that block rather than a fixed slice of it.
   */
  it('runs through the open panel rather than stopping at it', async () => {
    await open(mixed);

    fireEvent.click(screen.getByRole('button', { name: /Attempt 1/ }));
    await settle();

    const panel = screen.getByRole('region', { name: /Attempt 1/ });
    const rail = panel.closest('li')!.querySelector('[data-rail]')!;
    const block = rail.parentElement!;

    expect(rail.className).toContain('absolute');
    expect(block.className).toContain('relative');
    expect(block.contains(panel)).toBe(true);

    // Stretched, not a fixed stub: a rail pinned to a height could satisfy
    // everything above and still stop short of the transcript.
    expect(rail.className).toContain('top-0');
    expect(rail.className).toContain('bottom-0');
  });

  /**
   * Asserted as classes rather than as computed style on purpose: jsdom does
   * not evaluate `@media` when it resolves a stylesheet, so the reduce rule is
   * invisible to `getComputedStyle` however faithfully it is written. Both
   * halves are pinned together, which is the failure worth catching — motion
   * added without the opt-out beside it.
   */
  it('is animated open, and not for a reader who asked for less motion', async () => {
    await open(mixed);

    fireEvent.click(screen.getByRole('button', { name: /Attempt 1/ }));
    await settle();

    const motion = screen.getByRole('region', { name: /Attempt 1/ }).closest('[data-motion]')!;
    expect(motion.className).toContain('transition-[grid-template-rows]');
    expect(motion.className).toContain('motion-reduce:transition-none');
  });

  /** The transition above animates one property, and this is the property.
   *  Without both tracks it animates a value that never changes, which looks
   *  exactly like motion nobody asked for being absent. */
  it('opens by growing the panel’s track from nothing to its content', async () => {
    await open(mixed);

    const header = screen.getByRole('button', { name: /Attempt 1/ });
    const motion = () =>
      document.getElementById(header.getAttribute('aria-controls')!)!.closest('[data-motion]')!;

    // Both halves on purpose. `data-open` is the state, and survives any
    // renaming of the utilities; the track values are the mechanism the
    // transition animates, and without them it animates nothing.
    expect(motion().getAttribute('data-open')).toBeNull();
    expect(motion().className).toContain('grid-rows-[0fr]');

    fireEvent.click(header);
    await settle();

    expect(motion().getAttribute('data-open')).toBe('true');
    expect(motion().className).toContain('grid-rows-[1fr]');
  });
});

/**
 * Opening the journey from a link rather than from a clicked row.
 *
 * The leads export's first column is a `Lead Link` naming one campaign
 * contact, so the dialog has to be reachable from an id alone — a link that
 * opens nothing is worse than no column. The dialog already fetches everything
 * it renders and reads only `id` off the row it was handed, with `name` as a
 * fallback until the fetch lands, so this is what it always needed rather than
 * a new capability.
 */
describe('opened from a link', () => {
  it('renders from an id alone, with no row to hand it', async () => {
    api.mockResolvedValue(journey());

    render(
      <ContactJourney
        campaignId="camp_1"
        workspaceId="ws_1"
        contact={{ id: 'cc_1' }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(api).toHaveBeenCalled());

    expect(JSON.stringify(api.mock.calls[0])).toContain(
      '/campaigns/camp_1/contacts/cc_1/journey',
    );
  });
});
