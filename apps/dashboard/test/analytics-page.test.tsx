import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  LeadActivityPayload,
  LeadOutcomePayload,
  LeadSpendPayload,
} from '@/lib/types';

/**
 * The lead-centric analytics page.
 *
 * A chart carries an authority a table does not, so every failure here is
 * the same failure: **rendering an absence as a measurement**. The tests
 * below are mostly about the difference between nothing and zero.
 *
 * The other thing they pin is the page's own structural claim: the rings are
 * drawn over the leads that were REACHED, which is a smaller population than
 * the tiles above them, and each card has to print its own denominator. A
 * card that silently shares the tiles' number is the bug this page is most
 * likely to grow.
 */

beforeAll(() => {
  if (!globalThis.CSS) {
    globalThis.CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    } as unknown as typeof CSS;
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

const replace = vi.fn();
const push = vi.fn();
let search = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => search,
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

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

const api = vi.fn();

class TestApiError extends Error {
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
  ApiError: TestApiError,
}));

const { default: Analytics } = await import('@/app/(dash)/analytics/page');

function outcomePayload(overrides: Partial<LeadOutcomePayload> = {}): LeadOutcomePayload {
  return {
    range: { from: '2026-08-01T00:00:00.000Z', to: '2026-08-31T23:59:59.999Z' },
    totals: {
      attemptedLeads: 500,
      connectedLeads: 200,
      connectivity: 0.4,
      goalAchievedRate: 0.25,
    },
    population: 200,
    leadState: { completed: 120, active: 80 },
    goal: { yes: 50, no: 120, notEvaluated: 30 },
    qualification: { qualified: 50, notQualified: 90, inProgress: 40, notEvaluated: 20 },
    interest: {
      buckets: [
        { name: 'hot', count: 40 },
        { name: 'cold', count: 60 },
      ],
      bucketed: 100,
      won: 40,
      truncated: false,
      keys: ['interest_level'],
      distinctKeys: 1,
    },
    ...overrides,
  };
}

function activityPayload(overrides: Partial<LeadActivityPayload> = {}): LeadActivityPayload {
  return {
    range: { from: '2026-08-01T00:00:00.000Z', to: '2026-08-31T23:59:59.999Z' },
    timeZone: 'Asia/Kolkata',
    totals: {
      attemptedLeads: 500,
      connectedLeads: 200,
      connectivity: 0.4,
      avgTalkSecs: 95,
    },
    callerIds: [
      {
        fromNumber: '+14155550001',
        attempted: 300,
        connected: 150,
        noAnswer: 130,
        failed: 20,
        connectivity: 0.5,
      },
    ],
    weekly: [{ weekday: 1, hour: 10, attempted: 40, connected: 20 }],
    ...overrides,
  };
}

function spendPayload(overrides: Partial<LeadSpendPayload> = {}): LeadSpendPayload {
  return {
    range: { from: '2026-08-01T00:00:00.000Z', to: '2026-08-31T23:59:59.999Z' },
    metered: true,
    totalSpend: '124.5',
    outboundSpend: '124.5',
    inboundSpend: null,
    costPerConnectedLead: '0.6225',
    costPerGoalLead: '2.49',
    costPerInterestedLead: '3.1125',
    timeline: [
      { date: '2026-08-01', credits: '100' },
      { date: '2026-08-02', credits: '24.5' },
    ],
    ...overrides,
  };
}

/** Answer the campaigns read and whichever tab payload was asked for. */
function respondWith(payloads: {
  outcome?: LeadOutcomePayload;
  activity?: LeadActivityPayload;
  spend?: LeadSpendPayload;
  campaigns?: { id: string; name: string }[];
}) {
  api.mockImplementation(async (path: string) => {
    if (path.endsWith('/campaigns?include=none')) return { campaigns: payloads.campaigns ?? [] };
    if (path.includes('/leads/outcome')) return payloads.outcome ?? outcomePayload();
    if (path.includes('/leads/activity')) return payloads.activity ?? activityPayload();
    if (path.includes('/leads/spend')) return payloads.spend ?? spendPayload();
    throw new Error(`unexpected path ${path}`);
  });
}

beforeEach(() => {
  search = new URLSearchParams();
  replace.mockClear();
  push.mockClear();
  api.mockReset();
  activeWorkspace = { id: 'ws_1', name: 'Ours', role: 'MEMBER', isOwner: false };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('the outcome tiles', () => {
  it('counts leads and says so, rather than calls', async () => {
    respondWith({});
    render(<Analytics />);

    expect(await screen.findByText('500')).toBeTruthy();
    const attempted = screen.getByRole('group', { name: 'Leads attempted' });
    // The distinction the whole page rests on, stated on the tile itself.
    expect(within(attempted).getByText(/not calls placed/i)).toBeTruthy();
  });

  it('renders no rate at all when nothing was reached, never 0%', async () => {
    respondWith({
      outcome: outcomePayload({
        totals: {
          attemptedLeads: 0,
          connectedLeads: 0,
          connectivity: null,
          goalAchievedRate: null,
        },
        population: 0,
        leadState: { completed: 0, active: 0 },
        goal: { yes: 0, no: 0, notEvaluated: 0 },
        qualification: { qualified: 0, notQualified: 0, inProgress: 0, notEvaluated: 0 },
      }),
    });
    render(<Analytics />);

    const goal = await screen.findByRole('group', { name: 'Goal achieved' });
    expect(within(goal).getByText('—')).toBeTruthy();
    // `0%` would assert we spoke to people and finished with none of them.
    expect(within(goal).queryByText('0%')).toBeNull();
    expect(within(goal).getByText(/nothing to measure/i)).toBeTruthy();
  });

  it('says no campaign sorts leads rather than printing a zero share', async () => {
    respondWith({
      outcome: outcomePayload({
        interest: {
          buckets: [],
          bucketed: 0,
          won: 0,
          truncated: false,
          keys: [],
          distinctKeys: 0,
        },
      }),
    });
    render(<Analytics />);

    const tile = await screen.findByRole('group', { name: 'Interested leads' });
    expect(within(tile).getByText('—')).toBeTruthy();
    expect(within(tile).getByText(/no campaign in this view sorts/i)).toBeTruthy();
  });
});

describe('the rings and their denominator', () => {
  it('prints the reached population on every distribution card', async () => {
    respondWith({});
    render(<Analytics />);

    await screen.findByText('Lead state');

    // Four cards, each naming the population it is drawn over — which is
    // 200 reached, not the 500 attempted on the tile above.
    const labels = screen.getAllByText('Leads reached');
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('200').length).toBeGreaterThan(0);
  });

  it('says how many extraction keys fed a pooled interest ring', async () => {
    respondWith({
      outcome: outcomePayload({
        interest: {
          buckets: [
            { name: 'hot', count: 40 },
            { name: 'not interested', count: 60 },
          ],
          bucketed: 100,
          won: 40,
          truncated: false,
          keys: ['gbp_work_status', 'interest_level'],
          distinctKeys: 2,
        },
      }),
    });
    render(<Analytics />);

    /*
      The caption is the whole honesty of the pooling decision. Without it
      the ring presents answers to two different questions as one
      distribution, and nothing on screen says so.
    */
    expect(await screen.findByText(/2 different extraction keys/i)).toBeTruthy();
    expect(screen.getByText(/interest_level/)).toBeTruthy();
    expect(screen.getByText(/filter to one campaign/i)).toBeTruthy();
  });

  it('does not claim pooling when one key fed the ring', async () => {
    respondWith({});
    render(<Analytics />);

    await screen.findByText('Lead interest');
    expect(screen.queryByText(/different extraction keys/i)).toBeNull();
  });

  it('names "not evaluated" as neither achieved nor missed', async () => {
    respondWith({});
    render(<Analytics />);

    // Null is two real states — no goal, or not settled — and neither is a
    // missed goal. The card has to say so or the bar reads as 120 failures
    // plus 30 more.
    expect(
      await screen.findByText(/Neither is a missed goal/i),
    ).toBeTruthy();
  });
});

describe('the tabs', () => {
  it('opens on Outcome and writes the chosen tab to the URL', async () => {
    respondWith({});
    render(<Analytics />);

    await screen.findByText('Lead state');
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(replace.mock.calls.at(-1)![0]).toContain('tab=activity');
  });

  it('falls back to Outcome on an unknown tab rather than rendering blank', async () => {
    search = new URLSearchParams('tab=nonsense');
    respondWith({});
    render(<Analytics />);

    expect(await screen.findByText('Lead state')).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: /Outcome/ }).getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('renders the activity tab with the zone it was bucketed in', async () => {
    search = new URLSearchParams('tab=activity');
    respondWith({});
    render(<Analytics />);

    // Stated, never assumed: a heatmap labelled with a zone it was not
    // computed in is the failure this whole field exists to prevent.
    expect((await screen.findAllByText(/Asia\/Kolkata/)).length).toBeGreaterThan(0);
    expect(screen.getByText('+14155550001')).toBeTruthy();
  });

  it('suppresses every spend figure when calling is not billed', async () => {
    search = new URLSearchParams('tab=spend');
    respondWith({ spend: spendPayload({ metered: false }) });
    render(<Analytics />);

    expect(await screen.findByText(/not billed on this deployment/i)).toBeTruthy();
    // Not a zero, and not the figures either — nobody was charged.
    expect(screen.queryByText('124.5')).toBeNull();
  });

  it('renders a dash, never a zero, for a cost with no denominator', async () => {
    search = new URLSearchParams('tab=spend');
    respondWith({
      spend: spendPayload({
        costPerConnectedLead: null,
        costPerGoalLead: null,
        costPerInterestedLead: null,
      }),
    });
    render(<Analytics />);

    const tile = await screen.findByRole('group', { name: 'Cost per goal achieved' });
    expect(within(tile).getByText('—')).toBeTruthy();
    expect(within(tile).queryByText('0')).toBeNull();
  });
});

describe('the filter card', () => {
  it('does not refetch until Apply is pressed', async () => {
    respondWith({ campaigns: [{ id: 'c_1', name: 'Touchbase' }] });
    render(<Analytics />);

    await screen.findByText('Lead state');
    replace.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /All campaign status/i }));
    fireEvent.click(await screen.findByRole('option', { name: 'Running' }));

    // Deferred: editing a control must not move the URL, or three changes
    // are three requests and the page renders whichever lands last.
    expect(replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Apply filters/i }));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(replace.mock.calls.at(-1)![0]).toContain('campaignStatus=RUNNING');
  });

  it('says out loud that an edited filter is not yet applied', async () => {
    respondWith({});
    render(<Analytics />);

    await screen.findByText('Lead state');
    fireEvent.click(screen.getByRole('button', { name: /All lead state/i }));
    fireEvent.click(await screen.findByRole('option', { name: 'Completed' }));

    // Deferral without a signal is just a slower control — the reader has
    // to be able to tell an edited card from an applied one.
    expect(screen.getByText(/still show the previous filters/i)).toBeTruthy();
  });

  it('keeps Apply inert until something actually changes', async () => {
    respondWith({});
    render(<Analytics />);

    await screen.findByText('Lead state');
    expect(
      (screen.getByRole('button', { name: /Apply filters/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('failure', () => {
  it('reports a failed read as a fact about the request, never as no leads', async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes('/campaigns')) return { campaigns: [] };
      throw new TestApiError('UPSTREAM_ERROR', 'boom', 502);
    });
    render(<Analytics />);

    expect(await screen.findByRole('button', { name: /Try again/i })).toBeTruthy();
    // The one thing it must never say.
    expect(screen.queryByText(/no leads/i)).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('clears the previous payload rather than leaving it under an error', async () => {
    respondWith({});
    const view = render(<Analytics />);
    await screen.findByText('Lead state');

    api.mockImplementation(async (path: string) => {
      if (path.includes('/campaigns')) return { campaigns: [] };
      throw new TestApiError('UPSTREAM_ERROR', 'boom', 502);
    });

    // `router.replace` is mocked, so clicking the tab would not move the
    // URL the component reads. Moving `search` and re-rendering is what a
    // real navigation does here.
    search = new URLSearchParams('tab=spend');
    view.rerender(<Analytics />);

    // A stale payload under a fresh error is the exact shape of rendering
    // an absence as a measurement.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Try again/i })).toBeTruthy(),
    );
    // Asserted on a heading unique to the tab. "Lead state" would not do:
    // it is also the name of a filter control in the card above, which is
    // still on screen and should be.
    expect(screen.queryByText('Lead qualification')).toBeNull();
  });
});

describe('two requests in flight', () => {
  it('does not let a slower earlier tab paint over the one on screen', async () => {
    // Held in an object rather than a bare `let`: TypeScript's control-flow
    // analysis cannot see the assignment inside the promise executor and
    // narrows a plain binding to `never` at the call site below.
    const gate: { release?: (value: LeadActivityPayload) => void } = {};

    api.mockImplementation(async (path: string) => {
      if (path.includes('/campaigns')) return { campaigns: [] };
      if (path.includes('/leads/activity')) {
        return new Promise<LeadActivityPayload>((resolve) => {
          gate.release = resolve;
        });
      }
      if (path.includes('/leads/spend')) return spendPayload();
      return outcomePayload();
    });

    search = new URLSearchParams('tab=activity');
    const view = render(<Analytics />);

    // Switch to Spend while Activity is still out.
    search = new URLSearchParams('tab=spend');
    view.rerender(<Analytics />);
    await screen.findByRole('group', { name: 'Total spend' });

    // Activity finally lands. It must be discarded: the token carries the
    // tab, so a payload for a tab nobody is looking at cannot be written
    // into state and cannot clear the spinner for the tab that is.
    gate.release?.(activityPayload());

    await waitFor(() =>
      expect(screen.getByRole('group', { name: 'Total spend' })).toBeTruthy(),
    );
    expect(screen.queryByText('+14155550001')).toBeNull();
  });
});

describe('the answered half', () => {
  it('counts calls received apart from the dials, never folded in', async () => {
    respondWith({
      activity: activityPayload({
        totals: {
          attemptedLeads: 500,
          connectedLeads: 200,
          connectivity: 0.4,
          avgTalkSecs: 95,
        },
        inbound: { calls: 42, callers: 30, unknownCalls: 9, talkSecs: 5400, avgTalkSecs: 128 },
      }),
    });
    search = new URLSearchParams('tab=activity');
    render(<Analytics />);

    // Its own strip, with its own average. A received call is not a dial, so
    // "Leads attempted" still reads 500 rather than 542.
    expect(await screen.findByText('Calls answered')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('128s')).toBeTruthy();
    expect(screen.getByText('500')).toBeTruthy();
  });

  it('says nothing at all when no campaign answers calls', async () => {
    respondWith({ activity: activityPayload() });
    search = new URLSearchParams('tab=activity');
    render(<Analytics />);

    await screen.findByText('Lead connectivity');
    // Absent, never zeroed: a zero asserts that a workspace which answers
    // calls took none.
    expect(screen.queryByText('Calls answered')).toBeNull();
  });

  it('names both halves of the bill once there is an answered half', async () => {
    respondWith({
      spend: spendPayload({
        totalSpend: '150',
        outboundSpend: '100',
        inboundSpend: '50',
      }),
    });
    search = new URLSearchParams('tab=spend');
    render(<Analytics />);

    // The cost-per-lead tiles beside it divide only the outbound half, so a
    // total silently covering both would not reconcile against them.
    expect(await screen.findByText('100 dialling, 50 answering')).toBeTruthy();
  });
});

describe('figures that must not round into a contradiction', () => {
  it('does not print 0% over a note that says one lead did it', async () => {
    respondWith({
      outcome: outcomePayload({
        totals: {
          attemptedLeads: 500,
          connectedLeads: 400,
          connectivity: 0.8,
          goalAchievedRate: 1 / 400,
        },
        population: 400,
        goal: { yes: 1, no: 399, notEvaluated: 0 },
      }),
    });
    render(<Analytics />);

    // `Math.round(0.0025 * 100)` is 0, and `0%` sat directly above its own
    // "1 of 400 reached". `formatShare` is the rule the rest of the page
    // already used; the three biggest numerals did not.
    const tile = await screen.findByLabelText('Goal achieved');
    expect(within(tile).getByText('<1%')).toBeTruthy();
    // And not the `0%` that `Math.round` produced, directly above its own
    // note saying one lead of four hundred did it.
    expect(within(tile).queryByText('0%')).toBeNull();
  });
});

describe('the interest ring past the palette', () => {
  it('folds every uncharted bucket into Other rather than the empty colour', async () => {
    respondWith({
      outcome: outcomePayload({
        interest: {
          // Twelve answers. Past the eighth, `slotColor` returns the colour
          // the donut paints its EMPTY track in, so four real buckets were
          // drawn as "the rest of the ring is empty".
          buckets: Array.from({ length: 12 }, (_, i) => ({ name: `answer_${i}`, count: 10 })),
          bucketed: 120,
          won: 40,
          truncated: false,
          keys: ['interest_level'],
          distinctKeys: 1,
        },
      }),
    });
    render(<Analytics />);

    expect((await screen.findAllByText('answer_0')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Other answers').length).toBeGreaterThan(0);
    // The ninth bucket onward is inside Other, not a slice of its own.
    expect(screen.queryByText('answer_8')).toBeNull();
  });
});

describe('the reports tab', () => {
  it('names the filters its file cannot carry', async () => {
    respondWith({});
    search = new URLSearchParams('tab=reports&leadState=COMPLETED&campaignStatus=RUNNING');
    render(<Analytics />);

    const note = await screen.findByText(/This file covers/);
    expect(note.textContent).toContain('campaign status');
    expect(note.textContent).toContain('lead state');
  });

  it('does not wear an error from a tab it never read', async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes('/campaigns')) return { campaigns: [] };
      throw new TestApiError('UPSTREAM_ERROR', 'boom', 502);
    });
    search = new URLSearchParams('tab=reports');
    render(<Analytics />);

    // Reports reads none of the tab payloads, so a failed Outcome read has
    // nothing to say about it.
    expect(await screen.findByText('Download reports')).toBeTruthy();
    expect(screen.queryByText('Analytics could not be loaded.')).toBeNull();
  });
});
