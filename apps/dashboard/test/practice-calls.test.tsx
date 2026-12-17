import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { AnsweredCriterion, CallDetail, CallRow, GapRow } from '@/lib/practice/types';

/**
 * The practice calls surface (dash-calls, v2 contract §5.4–5.6). Pinned here:
 *
 * - the calls list's URL filters: junk never reaches the API, a reversed
 *   score range is sent the way it was meant, and the list's filters travel
 *   to the call view and back (Back, Previous / Next);
 * - S23: the call view polls the cheap status endpoint, re-reads the whole
 *   call only when it moved, backs off, pauses in a hidden tab and gives up;
 * - an evidence quote scrolls to and highlights its transcript turn, the raw
 *   extracted values sit behind "Show details" under their questions, and the
 *   override control never offers N/A on an unconditional point;
 * - the calls table: inline Retry on a FAILED row, the must-pass reason, the
 *   too-short reason, marks in words;
 * - Gaps: a persona column, links to the calls that missed a point (overall
 *   and per rep), Assign practice, and a positive empty state;
 * - export labels count what they export.
 */

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

let search = '';
const replace = vi.fn();
const push = vi.fn();
let params: Record<string, string> = {};

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => 'token' }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ replace, push }),
  usePathname: () => '/sales-practice/ws-1/calls',
  useParams: () => params,
}));

const practice: Record<string, ReturnType<typeof vi.fn>> = {};
const stablePractice = new Proxy({ workspaceId: 'ws-1' } as Record<string, unknown>, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    if (prop === 'exportUrl') return () => '/export';
    return practice[prop] ?? (async () => []);
  },
});

vi.mock('@/lib/practice/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/practice/api')>('@/lib/practice/api');
  return { ...actual, usePracticeApi: () => stablePractice, usePracticeWorkspaceId: () => 'ws-1' };
});

const calls = await import('@/lib/practice/calls');
const { exportLabel } = await import('@/components/practice-admin/export-button');
const { versionChanges } = await import('@/components/practice-admin/score-trend');
const { useCallPolling } = await import('@/components/practice-admin/use-call-polling');
const { PracticeCallsTable } = await import('@/components/practice-admin/calls-table');
const { OverrideControl } = await import('@/components/practice-admin/override-control');
const { default: CallPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/calls/[callId]/page');
const { default: GapsPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/gaps/page');

beforeEach(() => {
  search = '';
  params = {};
  replace.mockClear();
  push.mockClear();
  for (const key of Object.keys(practice)) delete practice[key];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('the calls list filters', () => {
  it('ignores junk and sends a reversed score range the way it was meant', () => {
    const q = calls.readCallsQuery(
      new URLSearchParams('score=NOPE&result=passed&minScore=80&maxScore=40&minDur=abc&sort=-score&hideShort=1&review=needs&missed=p1:asked_budget'),
    );
    expect(q).toEqual({
      result: 'passed',
      minScore: 40,
      maxScore: 80,
      sort: '-score',
      hideTooShort: true,
      needsReview: true,
      missed: 'p1:asked_budget',
    });
  });

  it('drops a malformed missed= rather than sending it', () => {
    expect(calls.parseMissed(':key')).toBeNull();
    expect(calls.parseMissed('p1:')).toBeNull();
    expect(calls.parseMissed('p1:a:b')).toEqual({ personaId: 'p1', key: 'a:b' });
    expect(calls.readCallsQuery(new URLSearchParams('missed=broken')).missed).toBeUndefined();
  });

  it('carries the shared and list filters to the call view and nothing else', () => {
    const carried = calls.carriedSearch(new URLSearchParams('days=7&persona=p1&score=FAILED&utm_source=mail&page=3'));
    expect(carried).toBe('?days=7&persona=p1&score=FAILED&page=3');
    expect(calls.carriedSearch(new URLSearchParams('page=3'), { keepPage: false })).toBe('');
  });
});

describe('call view polling (S23)', () => {
  it('backs off, slows down while live, and gives up after the score window', () => {
    expect(calls.nextPollDelay(0, { live: false, elapsedMs: 0 })).toBe(3_000);
    expect(calls.nextPollDelay(4, { live: false, elapsedMs: 60_000 })).toBe(10_000);
    expect(calls.nextPollDelay(99, { live: false, elapsedMs: 60_000 })).toBe(30_000);
    expect(calls.nextPollDelay(0, { live: true, elapsedMs: 0 })).toBe(calls.LIVE_POLL_MS);
    expect(calls.nextPollDelay(0, { live: false, elapsedMs: calls.POLL_GIVE_UP_MS })).toBeNull();
  });

  it('counts a status as moved only when something the page shows changed', () => {
    const call = { status: 'ENDED', scoreStatus: 'PENDING' as const, durationSecs: 200, score: null };
    expect(calls.statusMoved(call, { status: 'ENDED', scoreStatus: 'PENDING', durationSecs: 200, scored: false })).toBe(false);
    expect(calls.statusMoved(call, { status: 'ENDED', scoreStatus: 'SCORED', durationSecs: 200, scored: true })).toBe(true);
    expect(calls.statusMoved(call, { status: 'ENDED', scoreStatus: 'PENDING', durationSecs: 210, scored: false })).toBe(true);
    // A malformed answer is read as moved: the full read is the safe side.
    expect(calls.statusMoved(call, null)).toBe(true);
  });

  it('pauses while the tab is hidden and gives up with gaveUp', async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => undefined);
    let visibility: DocumentVisibilityState = 'visible';
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const { result } = renderHook(() => useCallPolling(true, refresh));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility = 'hidden';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    // One tick fired while hidden and did not read; nothing else was scheduled.
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(refresh).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(calls.POLL_GIVE_UP_MS);
    });
    expect(result.current.gaveUp).toBe(true);
    spy.mockRestore();
  });

  it('does not poll a call that has settled', async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => undefined);
    renderHook(() => useCallPolling(false, refresh));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('transcript helpers', () => {
  const turns = [
    { role: 'assistant', content: 'Hello, who is this?', timestamp: 0 },
    { role: 'user', content: "Hi! What's your budget for this quarter, roughly?", timestamp: 4.2 },
    { role: 'assistant', content: 'We have about five lakh.', timestamp: 9 },
  ];

  it('finds the agent turn a quote came from, ignoring case and punctuation', () => {
    expect(calls.findQuoteTurn(turns, "what's your BUDGET for this quarter")).toBe(1);
    expect(calls.findQuoteTurn(turns, 'something nobody said at all here')).toBeNull();
    expect(calls.findQuoteTurn(turns, '')).toBeNull();
  });

  it('times each turn into the call, and leaves an unreadable one blank', () => {
    expect(calls.turnClocks([...turns, { role: 'user', content: 'x', timestamp: null }])).toEqual(['0:00', '0:04', '0:09', null]);
    const start = '2026-11-20T10:00:00Z';
    expect(calls.turnClocks([{ role: 'user', content: 'a', timestamp: '2026-11-20T10:01:05Z' }], start)).toEqual(['1:05']);
  });
});

describe('words for results and comparisons', () => {
  it('names a must-pass miss as the reason', () => {
    expect(calls.resultWords({ scoreStatus: 'SCORED', passed: false, fatalFailed: true })).toBe('Must-pass missed');
    expect(calls.resultWords({ scoreStatus: 'SCORED', passed: false, fatalFailed: false })).toBe('Not passed');
    expect(calls.resultWords({ scoreStatus: 'FAILED', passed: null, fatalFailed: null })).toBeNull();
  });

  it('offers N/A only on a conditional point, and 0–10 only on a scale point', () => {
    expect(calls.answerChoices({ type: 'yes_no', appliesWhen: null })).toEqual(['yes', 'no']);
    expect(calls.answerChoices({ type: 'yes_no', appliesWhen: 'price comes up' })).toEqual(['yes', 'no', 'na']);
    expect(calls.answerChoices({ type: 'scale_0_10' })).toHaveLength(11);
  });

  it('compares a rep with the team, and says unknown as nothing', () => {
    expect(calls.vsTeamNote(75, 71)).toBe('+4 pts vs team (71)');
    expect(calls.vsTeamNote(58, 60, 'pp')).toBe('−2 pp vs team (60%)');
    expect(calls.vsTeamNote(70, 70)).toBe('Same as the team average');
    expect(calls.vsTeamNote(null, 70)).toBeNull();
    expect(calls.improvementText(6)).toBe('+6 pts');
    expect(calls.improvementText(-2.54)).toBe('−2.5 pts');
    expect(calls.improvementText(null)).toBeNull();
  });

  it('labels an export with what it holds', () => {
    expect(exportLabel('calls', 37, 'Export CSV')).toBe('Export 37 calls');
    expect(exportLabel('gaps', 1, 'Export CSV')).toBe('Export 1 point');
    expect(exportLabel('calls', null, 'Export CSV')).toBe('Export CSV');
  });

  it('marks where a persona’s scorecard version changed on the trend', () => {
    const point = (at: string, personaId: string, v: number) => ({ at, score: 50, personaName: personaId, personaId, scorecardVersion: v });
    expect(
      versionChanges([point('1', 'a', 1), point('2', 'b', 3), point('3', 'a', 1), point('4', 'a', 2), point('5', 'b', 3)]),
    ).toEqual([{ index: 3, version: 2, personaName: 'a' }]);
  });
});

// ---------------------------------------------------------------------------

function row(extra: Partial<CallRow> = {}): CallRow {
  return {
    id: 'c1',
    agentId: 'asha',
    personaId: 'p1',
    personaName: 'Manoj',
    difficulty: 'HARD',
    status: 'ENDED',
    scoreStatus: 'SCORED',
    score: 64,
    passed: false,
    durationSecs: 245,
    startedAt: '2026-11-20T10:00:00Z',
    endReason: 'REP',
    agent: { id: 'asha', email: 'asha@acme.test', name: 'Asha' },
    ...extra,
  };
}

describe('the calls table', () => {
  it('retries a FAILED row inline and offers it for the bulk retry', () => {
    const onRetry = vi.fn();
    const onToggle = vi.fn();
    render(
      <PracticeCallsTable
        rows={[row({ id: 'f1', scoreStatus: 'FAILED', score: null, passed: null }), row({ id: 's1' })]}
        label="Calls"
        workspaceId="ws-1"
        onRetry={onRetry}
        selected={new Set()}
        onToggle={onToggle}
      />,
    );
    // The grid (sm and up); the card list below sm is pinned separately.
    const grid = screen.getByRole('grid');
    fireEvent.click(within(grid).getByRole('button', { name: (n) => /^Retry scoring.*for this call$/.test(n) }));
    expect(onRetry).toHaveBeenCalledWith('f1');
    // Only the FAILED row is selectable.
    const boxes = within(grid).getAllByRole('checkbox');
    expect(boxes).toHaveLength(1);
    fireEvent.click(boxes[0]);
    expect(onToggle).toHaveBeenCalledWith('f1', true);
  });

  it('says why a call did not pass or was not scored, in words', () => {
    render(
      <PracticeCallsTable
        rows={[
          row({ id: 'm1', fatalFailed: true, needsReview: true, repFlagged: true }),
          row({ id: 't1', scoreStatus: 'TOO_SHORT', score: null, passed: null, tooShortReason: 'AGENT_SILENT' }),
          row({ id: 'l1', isLeadTest: true, agent: null }),
        ]}
        label="Calls"
        workspaceId="ws-1"
        linkSearch="?score=SCORED"
      />,
    );
    const grid = within(screen.getByRole('grid'));
    expect(grid.getByText('Must-pass missed')).toBeTruthy();
    expect(grid.getByText('The rep said nothing')).toBeTruthy();
    expect(grid.getByText('Needs review')).toBeTruthy();
    expect(grid.getByText('Flagged by the rep')).toBeTruthy();
    expect(grid.getByText('Lead test call')).toBeTruthy();
    const link = grid.getAllByRole('link')[0] as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/sales-practice/ws-1/calls/m1?score=SCORED');
  });

  it('renders the rows as cards below sm, with the same links, results and retry (Top#2)', () => {
    const onRetry = vi.fn();
    const onToggle = vi.fn();
    const { container } = render(
      <PracticeCallsTable
        rows={[
          row({ id: 'f1', scoreStatus: 'FAILED', score: null, passed: null }),
          row({ id: 'm1', fatalFailed: true, repFlagged: true, missed: { key: 'asked_budget', question: 'Did the rep ask about budget?' } }),
          row({ id: 'l1', isLeadTest: true, agent: null }),
        ]}
        label="Calls"
        workspaceId="ws-1"
        linkSearch="?review=needs"
        onRetry={onRetry}
        selected={new Set()}
        onToggle={onToggle}
      />,
    );
    const list = screen.getByRole('list', { name: 'Calls' });
    // The card list shows only below sm; the grid only from sm up.
    expect(list.className).toContain('sm:hidden');
    expect(container.querySelector('div.hidden')?.className).toContain('sm:block');
    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    const first = within(cards[1]).getByRole('link') as HTMLAnchorElement;
    expect(first.getAttribute('href')).toBe('/sales-practice/ws-1/calls/m1?review=needs');
    expect(within(cards[1]).getByText('Must-pass missed')).toBeTruthy();
    expect(within(cards[1]).getByText('Flagged by the rep')).toBeTruthy();
    expect(within(cards[1]).getByText('Missed: Did the rep ask about budget?')).toBeTruthy();
    expect(within(cards[2]).getByText('Lead test call')).toBeTruthy();
    fireEvent.click(within(cards[0]).getByRole('button', { name: /Retry scoring/ }));
    expect(onRetry).toHaveBeenCalledWith('f1');
    fireEvent.click(within(cards[0]).getByRole('checkbox'));
    expect(onToggle).toHaveBeenCalledWith('f1', true);
  });

  it('says why a review-queue call is waiting, in labelled words', () => {
    render(
      <PracticeCallsTable
        rows={[{ ...row({ id: 'r1' }), reviewReasons: ['OUTLIER_JUMP', 'REP_FLAG', 'SOMETHING_NEW'] }, row({ id: 'r2' })]}
        label="Calls waiting for review"
        workspaceId="ws-1"
      />,
    );
    const grid = within(screen.getByRole('grid'));
    expect(grid.getByText('Big jump from their usual score')).toBeTruthy();
    expect(grid.getByText('The rep reported a problem')).toBeTruthy();
    // A reason this build does not know prints as sent rather than vanishing.
    expect(grid.getByText('SOMETHING_NEW')).toBeTruthy();
    const cards = within(screen.getByRole('list', { name: 'Calls waiting for review' })).getAllByRole('listitem');
    expect(within(cards[0]).getByText('Big jump from their usual score')).toBeTruthy();
    expect(within(cards[1]).queryByText(/In the queue because/)).toBeNull();
  });
});

describe('changing an answer', () => {
  const point: AnsweredCriterion = {
    key: 'asked_budget',
    question: 'Did the rep ask about budget?',
    type: 'yes_no',
    weight: 2,
    fatal: false,
    appliesWhen: null,
    raw: false,
    answer: 'no',
    aiAnswer: 'no',
    evidence: null,
    override: null,
  };

  it('never offers N/A on an unconditional point, and sends the choice with the note', async () => {
    const changed = { id: 'c1' } as CallDetail;
    practice.overrideCriterion = vi.fn(async () => changed);
    const onChanged = vi.fn();
    render(<OverrideControl callId="c1" criterion={point} enabled onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the answer to “Did the rep ask about budget?”' }));
    const group = screen.getByRole('radiogroup');
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(within(group).getAllByRole('radio')[0]);
    fireEvent.change(screen.getByLabelText('Why (optional)'), { target: { value: ' Asked in Hindi ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    await flush();
    expect(practice.overrideCriterion).toHaveBeenCalledWith('c1', 'asked_budget', { answer: 'yes', note: 'Asked in Hindi' });
    expect(onChanged).toHaveBeenCalledWith(changed);
  });

  it('is not offered on a call that is not scored', () => {
    render(<OverrideControl callId="c1" criterion={point} enabled={false} onChanged={() => {}} />);
    expect(screen.queryByRole('button', { name: /Change the answer/ })).toBeNull();
  });
});

// ---------------------------------------------------------------------------

function detail(extra: Partial<CallDetail> = {}): CallDetail {
  return {
    ...row(),
    agent: { id: 'asha', email: 'asha@acme.test', name: 'Asha' },
    endedAt: '2026-11-20T10:04:05Z',
    passScore: 70,
    fatalFailed: false,
    scorecardVersion: 2,
    answers: [
      {
        key: 'asked_budget',
        question: 'Did the rep ask about budget?',
        type: 'yes_no',
        weight: 2,
        fatal: false,
        raw: true,
        answer: 'yes',
        aiAnswer: 'yes',
        evidence: { reason: 'The rep asked directly.', quote: "what's your budget for this quarter" },
        override: null,
      },
    ],
    scorecard: [],
    extracted: { asked_budget: true, asked_budget__ev: 'what’s your budget || asked directly' },
    transcript: [
      { role: 'assistant', content: 'Hello, who is this?' },
      { role: 'user', content: "Hi! What's your budget for this quarter, roughly?" },
    ],
    credits: '1.20',
    coveragePct: 100,
    aiScore: 64,
    aiPassed: false,
    scoringRulesVersion: 2,
    delivery: null,
    repFlag: null,
    notes: [],
    review: { needsReview: false, reasons: [], reviewedAt: null, reviewedByEmail: null },
    recording: { available: false },
    assignmentId: null,
    contentPruned: false,
    ...extra,
  };
}

describe('the call view', () => {
  it('highlights the transcript turn a quote came from, and maps extracted keys to questions', async () => {
    params = { workspaceId: 'ws-1', callId: 'c1' };
    practice.call = vi.fn(async () => detail());
    practice.callNeighbors = vi.fn(async () => ({ prevId: null, nextId: 'c2' }));
    render(<CallPage />);
    await flush();

    expect(screen.getByText('The rep asked directly.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Show this in the transcript/ }));
    const turn = document.getElementById('turn-1')!;
    expect(within(turn).getByText('(the quoted turn)')).toBeTruthy();
    expect(document.activeElement).toBe(turn);

    // The raw values are behind "Show details", by question.
    expect(screen.queryByText('What the AI extracted')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(screen.getByText('What the AI extracted')).toBeTruthy();
    expect(screen.getByText('Evidence for “Did the rep ask about budget?”')).toBeTruthy();
  });

  it('keeps the list filters on Back and on Next', async () => {
    params = { workspaceId: 'ws-1', callId: 'c1' };
    search = 'score=SCORED&persona=p1&utm=x';
    practice.call = vi.fn(async () => detail());
    practice.callNeighbors = vi.fn(async () => ({ prevId: null, nextId: 'c2' }));
    render(<CallPage />);
    await flush();

    expect(practice.callNeighbors).toHaveBeenCalledWith('c1', expect.objectContaining({ personaId: 'p1', scoreStatus: 'SCORED' }));
    expect(screen.getByRole('link', { name: 'Practice calls' }).getAttribute('href')).toBe(
      '/sales-practice/ws-1/calls?persona=p1&score=SCORED',
    );
    expect(screen.getByRole('link', { name: /Next call/ }).getAttribute('href')).toBe(
      '/sales-practice/ws-1/calls/c2?persona=p1&score=SCORED',
    );
    expect(screen.queryByRole('link', { name: /Previous call/ })).toBeNull();
  });

  it('polls the status endpoint and re-reads the call only once it moved', async () => {
    vi.useFakeTimers();
    params = { workspaceId: 'ws-1', callId: 'c1' };
    const pending = detail({ scoreStatus: 'PENDING', score: null, passed: null, answers: [] });
    practice.call = vi.fn(async () => pending);
    practice.callNeighbors = vi.fn(async () => ({ prevId: null, nextId: null }));
    practice.callStatus = vi.fn(async () => ({
      id: 'c1',
      status: 'ENDED',
      scoreStatus: 'PENDING',
      durationSecs: 245,
      scored: false,
      endedAt: null,
      updatedAt: '',
    }));
    render(<CallPage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(practice.call).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(practice.callStatus).toHaveBeenCalledTimes(1);
    expect(practice.call).toHaveBeenCalledTimes(1);

    practice.callStatus.mockResolvedValue({
      id: 'c1',
      status: 'ENDED',
      scoreStatus: 'SCORED',
      durationSecs: 245,
      scored: true,
      endedAt: null,
      updatedAt: '',
    });
    practice.call.mockResolvedValue(detail());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(practice.callStatus).toHaveBeenCalledTimes(2);
    expect(practice.call).toHaveBeenCalledTimes(2);

    // Scored: the beat stops.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(practice.callStatus).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------

function gap(extra: Partial<GapRow> = {}): GapRow {
  return {
    personaId: 'p1',
    personaName: 'Manoj',
    key: 'asked_budget',
    question: 'Did the rep ask about budget?',
    type: 'yes_no',
    applied: 10,
    passed: 4,
    passShare: 40,
    agents: [{ agentId: 'asha', agent: 'asha@acme.test', agentName: 'Asha', missed: 3, applied: 5 }],
    ...extra,
  };
}

describe('gaps', () => {
  it('names the persona and links to the calls that missed the point, overall and per rep', async () => {
    params = { workspaceId: 'ws-1' };
    practice.gaps = vi.fn(async () => [gap()]);
    practice.scorecardChanges = vi.fn(async () => []);
    render(<GapsPage />);
    await flush();

    expect(practice.gaps).toHaveBeenCalledWith(expect.objectContaining({ groupBy: 'persona', versions: 'latest' }));
    const table = screen.getByRole('table');
    expect(within(table).getByText('Manoj')).toBeTruthy();
    const overall = within(table).getByRole('link', { name: 'See the calls that missed it' }).getAttribute('href') ?? '';
    expect(overall).toContain('missed=p1%3Aasked_budget');
    expect(overall).toContain('versions=latest');
    const perRep = within(table).getByRole('link', { name: (n) => /^calls.*where Asha missed it$/.test(n) }).getAttribute('href') ?? '';
    expect(perRep).toContain('agent=asha');
    expect(within(table).getByRole('button', { name: /Assign practice/ })).toBeTruthy();
  });

  it('renders each point as a card below sm (Top#2)', async () => {
    params = { workspaceId: 'ws-1' };
    practice.gaps = vi.fn(async () => [gap()]);
    practice.scorecardChanges = vi.fn(async () => []);
    render(<GapsPage />);
    await flush();
    const list = screen.getByRole('list', { name: /Scorecard points by how often reps passed them/ });
    expect(list.className).toContain('sm:hidden');
    const card = within(list).getAllByRole('listitem')[0];
    expect(within(card).getByText('Did the rep ask about budget?')).toBeTruthy();
    expect(within(card).getByText('Manoj')).toBeTruthy();
    expect(within(card).getByText('4 of 10')).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Asha' }).getAttribute('href')).toContain('/sales-practice/ws-1/agents/asha');
    expect(within(card).getByRole('link', { name: 'Calls that missed it' }).getAttribute('href')).toContain('missed=p1%3Aasked_budget');
    expect(within(card).getByRole('button', { name: /Assign practice/ })).toBeTruthy();
  });

  it('says so when nobody missed anything', async () => {
    params = { workspaceId: 'ws-1' };
    practice.gaps = vi.fn(async () => [gap({ passed: 10, passShare: 100, agents: [] })]);
    practice.scorecardChanges = vi.fn(async () => []);
    render(<GapsPage />);
    await flush();
    expect(screen.getByText(/Nobody missed a point in this range/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See the calls that missed it' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Calls that missed it' })).toBeNull();
  });

  it('asks for the merged view when grouped by question', async () => {
    params = { workspaceId: 'ws-1' };
    search = 'group=question';
    practice.gaps = vi.fn(async () => [gap({ personaId: null, personaName: null, personaIds: ['p1', 'p2'] })]);
    practice.scorecardChanges = vi.fn(async () => []);
    render(<GapsPage />);
    await flush();
    expect(practice.gaps).toHaveBeenCalledWith(expect.objectContaining({ groupBy: 'question' }));
    expect(within(screen.getByRole('table')).getByText('2 personas')).toBeTruthy();
  });
});
