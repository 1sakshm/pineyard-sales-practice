import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CallDetail, Leaderboard, LibraryPersona, RankedAgent } from '@/lib/practice/types';

/**
 * Sales Practice in the dashboard (Combined PRD, 23 Nov 2026). The claims
 * pinned here:
 *
 * - a sales lead with no workspace role is not sent to onboarding, and the
 *   side rail shows Sales Practice and nothing of the voice-agent product;
 * - a sales agent with nothing else sees "This account is for practice only";
 * - copying from the library sends the chosen voice to `from-library`;
 * - the persona form refuses a scorecard with no points, and must-pass on a
 *   0–10 point;
 * - the leaderboard names its first and last ranked rows in words, and the
 *   name search never changes a rank;
 * - a FAILED call reads "Not scored" with a Retry that rescores it;
 * - PRACTICE_NOT_ENABLED and FORBIDDEN say so with no retry.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

// --- the account `/api/me` returns, and the generic API -------------------

let me: Record<string, unknown> = {};
const replace = vi.fn();
const push = vi.fn();
let pathname = '/';
let params: Record<string, string> = {};

const VOICES = [
  { id: 'v-asha', name: 'Asha', description: null, language: 'en', gender: null, tier: null },
  { id: 'v-ravi', name: 'Ravi', description: null, language: 'en', gender: null, tier: null },
];

const stableApi = vi.fn(async (path: string) => {
  if (path === '/api/me') return me;
  if (path.endsWith('/voices')) return VOICES;
  throw new Error(`unexpected ${path}`);
});

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => 'token' }),
  useClerk: () => ({ signOut: vi.fn(async () => undefined) }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ replace, push }),
  usePathname: () => pathname,
  useParams: () => params,
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

vi.mock('@/components/shell/workspace-switcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/shell/notification-bell', () => ({ NotificationBell: () => null }));

// --- the Sales Practice client -----------------------------------------------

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

const { WorkspaceProvider } = await import('@/components/workspace-provider');
const { Sidebar } = await import('@/components/shell/sidebar');
const { default: DashLayout } = await import('@/app/(dash)/layout');
const { default: LeaderboardPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/leaderboard/page');
const { default: CallPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/calls/[callId]/page');
const { default: OverviewPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/page');
const { LibraryCopy } = await import('@/components/practice-admin/library-copy');
const { PersonaForm } = await import('@/components/practice-admin/persona-form');
const { draftErrors, draftFrom } = await import('@/components/practice-admin/persona-draft');
const { ApiError } = await import('@/lib/api');

function account(extra: Record<string, unknown> = {}) {
  return { id: 'acc-1', email: 'lead@acme.test', name: null, imageUrl: null, credits: '0', createdAt: '2026-11-01', ...extra };
}

beforeEach(() => {
  replace.mockClear();
  push.mockClear();
  pathname = '/';
  params = {};
  for (const key of Object.keys(practice)) delete practice[key];
});

afterEach(cleanup);

describe('who sees Sales Practice', () => {
  it('keeps a lead with no workspace role out of onboarding and shows Sales Practice only', async () => {
    me = {
      account: account(),
      workspaces: [],
      pendingInvites: [],
      products: {
        salesPractice: [{ workspaceId: 'ws-1', name: 'Acme', slug: 'acme', as: 'LEAD' }],
        practiceAgent: false,
        practiceAppUrl: null,
      },
    };
    pathname = '/sales-practice';
    render(
      <WorkspaceProvider>
        <Sidebar />
      </WorkspaceProvider>,
    );
    await settle();

    expect(replace).not.toHaveBeenCalledWith('/onboarding');
    expect(screen.getByRole('link', { name: 'Sales Practice' }).getAttribute('href')).toBe('/sales-practice');
    expect(screen.queryByRole('link', { name: 'Agents' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Campaigns' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Billing' })).toBeNull();
  });

  it('still sends somebody with nothing at all to onboarding', async () => {
    me = { account: account(), workspaces: [], pendingInvites: [] };
    render(
      <WorkspaceProvider>
        <Sidebar />
      </WorkspaceProvider>,
    );
    await settle();

    expect(replace).toHaveBeenCalledWith('/onboarding');
  });

  it('does not offer Sales Practice to a workspace ADMIN who is not a lead', async () => {
    me = {
      account: account(),
      workspaces: [{ id: 'ws-1', name: 'Acme', slug: 'acme', color: null, role: 'ADMIN', isOwner: true, createdAt: '' }],
      pendingInvites: [],
      products: { salesPractice: [], practiceAgent: false, practiceAppUrl: null },
    };
    render(
      <WorkspaceProvider>
        <Sidebar />
      </WorkspaceProvider>,
    );
    await settle();

    expect(screen.getByRole('link', { name: 'Agents' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sales Practice' })).toBeNull();
  });

  it('tells a sales agent with nothing else that the account is for practice only', async () => {
    me = {
      account: account({ email: 'agent@acme.test' }),
      workspaces: [],
      pendingInvites: [],
      products: { salesPractice: [], practiceAgent: true, practiceAppUrl: 'https://practice.pineyard.test' },
    };
    render(
      <WorkspaceProvider>
        <DashLayout>
          <p>A page</p>
        </DashLayout>
      </WorkspaceProvider>,
    );
    await settle();

    expect(screen.getByText('This account is for practice only')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the practice app' }).getAttribute('href')).toBe(
      'https://practice.pineyard.test/',
    );
    expect(screen.queryByText('A page')).toBeNull();
    expect(replace).not.toHaveBeenCalledWith('/onboarding');
  });
});

describe('adding a persona', () => {
  const library: LibraryPersona[] = [
    {
      key: 'busy-ops-manager',
      name: 'Manoj',
      difficulty: 'HARD',
      summary: 'Operations manager who was promised a demo before.',
      promptFields: { identity: 'a', situation: 'b', objections: 'c', push: 'd', agree: 'e' },
      criteria: [{ key: 'asked_budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false }],
      passScore: 70,
      brief: null,
      inUse: false,
    },
  ];

  it('copies from the library with the chosen voice', async () => {
    practice.personaLibrary = vi.fn(async () => library);
    practice.copyFromLibrary = vi.fn(async () => ({ id: 'p-1', label: 'Manoj (Hard)' }));
    const onCopied = vi.fn();
    render(<LibraryCopy onCopied={onCopied} />);
    await settle();

    fireEvent.click(screen.getByRole('radio', { name: /Manoj \(Hard\)/ }));
    expect(screen.getByText('Did the agent ask about budget?')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Ravi/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy to this workspace' }));
    await settle();

    expect(practice.copyFromLibrary).toHaveBeenCalledWith({ key: 'busy-ops-manager', voiceId: 'v-ravi' });
    expect(onCopied).toHaveBeenCalledWith({ id: 'p-1', label: 'Manoj (Hard)' });
  });

  it('refuses to build a persona with no scorecard points', async () => {
    const onSubmit = vi.fn(async () => {});
    const initial = { ...draftFrom(null, 70), criteria: [] };
    render(
      <PersonaForm
        workspaceId="ws-1"
        initial={initial}
        submitLabel="Create persona"
        pendingNotice="Creating"
        error={null}
        onSubmit={onSubmit}
      />,
    );
    await settle();

    fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));
    await settle();

    expect(screen.getByText('Add at least one scorecard point.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses must-pass on a 0–10 point, and the editor offers it on yes/no only', async () => {
    const draft = {
      ...draftFrom(null, 70),
      criteria: [{ question: 'How well did they handle price?', type: 'scale_0_10' as const, weight: 3, fatal: true }],
    };
    expect(draftErrors(draft)['criteria.0.fatal']).toBe('Must-pass is only for yes/no questions.');

    render(
      <PersonaForm
        workspaceId="ws-1"
        initial={{ ...draft, criteria: [{ ...draft.criteria[0], fatal: false }] }}
        submitLabel="Create persona"
        pendingNotice="Creating"
        error={null}
        onSubmit={vi.fn(async () => {})}
      />,
    );
    await settle();
    expect(screen.queryByText('Must-pass')).toBeNull();
  });
});

function ranked(id: string, rank: number | null, avg: number): RankedAgent {
  return {
    agent: {
      id,
      email: `${id}@acme.test`,
      name: null,
      status: 'ACTIVE',
      leadId: 'lead-1',
      leadEmail: 'lead@acme.test',
      addedAt: '2026-11-01T00:00:00Z',
      activatedAt: '2026-11-01T00:00:00Z',
      removedAt: null,
      lastActiveAt: '2026-11-20T00:00:00Z',
      inviteStatus: null,
      invitedAt: null,
      joinedAt: '2026-11-01T00:00:00Z',
      declinedAt: null,
      lastNudgedAt: null,
      erasedAt: null,
    },
    rank,
    totals: {
      testCalls: 5,
      scoredCalls: rank === null ? 1 : 5,
      practiceSecs: 900,
      averageScore: avg,
      bestScore: avg + 5,
      passRate: 60,
      trend: { direction: 'up', change: 4 },
      lastActiveAt: '2026-11-20T00:00:00Z',
      credits: '1.2',
    },
  };
}

describe('leaderboard', () => {
  const board: Leaderboard = {
    ranked: [ranked('asha', 1, 88), ranked('ravi', 2, 70), ranked('sam', 3, 52)],
    unranked: [ranked('new', null, 40)],
    minCalls: 3,
    scorecardChanges: [],
  };

  it('names the top performer and who needs most help in words', async () => {
    practice.leaderboard = vi.fn(async () => board);
    render(<LeaderboardPage />);
    await settle();

    const grid = within(screen.getByRole('grid'));
    const top = grid.getByText('Top performer').closest('[role="row"]');
    expect(top?.textContent).toContain('asha@acme.test');
    const last = grid.getByText('Needs most help').closest('[role="row"]');
    expect(last?.textContent).toContain('sam@acme.test');
    expect(screen.getByText(/Not enough calls · 1 scored/)).toBeTruthy();
    // Below sm the same ranks are cards, labelled in the same words (Top#2).
    const cards = within(screen.getByRole('list', { name: 'Leaderboard' })).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain('#1');
    expect(cards[0].textContent).toContain('Top performer');
    expect(cards[2].textContent).toContain('Needs most help');
  });

  it('keeps ranks when searching by name', async () => {
    practice.leaderboard = vi.fn(async () => board);
    render(<LeaderboardPage />);
    await settle();

    fireEvent.change(screen.getByPlaceholderText('Name or email'), { target: { value: 'sam' } });
    const row = within(screen.getByRole('grid')).getByText('sam@acme.test').closest('[role="row"]');
    expect(row?.textContent).toContain('#3');
    expect(row?.textContent).toContain('Needs most help');
    expect(screen.queryByText('asha@acme.test')).toBeNull();
  });
});

describe('call view', () => {
  const failed: CallDetail = {
    id: 'call-1',
    agentId: 'asha',
    personaId: 'p-1',
    personaName: 'Manoj',
    difficulty: 'HARD',
    status: 'ENDED',
    scoreStatus: 'FAILED',
    score: null,
    passed: null,
    durationSecs: 245,
    startedAt: '2026-11-20T10:00:00Z',
    endReason: 'REP',
    agent: { id: 'asha', email: 'asha@acme.test', name: null },
    endedAt: '2026-11-20T10:04:05Z',
    passScore: 70,
    fatalFailed: null,
    scorecardVersion: 1,
    answers: [],
    scorecard: [],
    extracted: { asked_budget: true },
    transcript: [{ role: 'user', content: 'Hello Manoj, thanks for taking the call.' }],
    credits: null,
    coveragePct: null,
    aiScore: null,
    aiPassed: null,
    scoringRulesVersion: 2,
    delivery: null,
    repFlag: null,
    notes: [],
    review: { needsReview: false, reasons: [], reviewedAt: null, reviewedByEmail: null },
    recording: { available: false },
    assignmentId: null,
    contentPruned: false,
  };

  it('reads "Not scored" with a Retry that rescores a FAILED call', async () => {
    params = { workspaceId: 'ws-1', callId: 'call-1' };
    practice.call = vi.fn(async () => failed);
    practice.rescore = vi.fn(async () => ({ ...failed, scoreStatus: 'PENDING' }));
    render(<CallPage />);
    await settle();

    expect(screen.getByText('Not scored')).toBeTruthy();
    expect(screen.getByText('Manoj')).toBeTruthy();
    expect(screen.getByText('Hard')).toBeTruthy();
    expect(screen.getByText('Hello Manoj, thanks for taking the call.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();

    expect(practice.rescore).toHaveBeenCalledWith('call-1');
    expect(screen.getByText('Scoring…')).toBeTruthy();
  });

  it('shows a rep flag whose time the backend did not send, without "Invalid Date"', async () => {
    params = { workspaceId: 'ws-1', callId: 'call-1' };
    practice.call = vi.fn(async () => ({
      ...failed,
      repFlagged: true,
      repFlag: { reasons: ['AUDIO' as const], note: 'Could not hear Manoj', at: null },
    }));
    render(<CallPage />);
    await settle();

    expect(screen.getByText('The rep reported a problem')).toBeTruthy();
    expect(screen.getByText('“Could not hear Manoj”')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Invalid Date');
  });
});

describe('untrusted values', () => {
  it('renders a transcript turn whose content is not a string, rather than crashing', async () => {
    params = { workspaceId: 'ws-1', callId: 'call-1' };
    practice.call = vi.fn(async () => ({
      id: 'call-2',
      agentId: 'asha',
      personaId: 'p-1',
      personaName: 'Manoj',
      difficulty: 'HARD',
      status: 'ENDED',
      scoreStatus: 'TOO_SHORT',
      score: null,
      passed: null,
      durationSecs: 20,
      startedAt: '2026-11-20T10:00:00Z',
      endReason: 'REP',
      agent: { id: 'asha', email: 'asha@acme.test', name: null },
      endedAt: '2026-11-20T10:00:20Z',
      passScore: 70,
      fatalFailed: null,
      scorecardVersion: 1,
      answers: [],
      scorecard: [],
      extracted: {},
      transcript: [null, 'stray', { role: 'user', content: { text: 'hi' } as unknown as string }] as never,
      credits: null,
    }));
    render(<CallPage />);
    await settle();

    expect(screen.getByText('{"text":"hi"}')).toBeTruthy();
  });

  it('links the practice app only over http(s)', async () => {
    const { safePracticeAppUrl } = await import('@/lib/practice/access');
    expect(safePracticeAppUrl('https://practice.pineyard.test')).toBe('https://practice.pineyard.test/');
    expect(safePracticeAppUrl('javascript:alert(1)')).toBeNull();
    expect(safePracticeAppUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safePracticeAppUrl('not a url')).toBeNull();
    expect(safePracticeAppUrl(null)).toBeNull();
  });

  it('refuses ids that would step out of their path segment', async () => {
    const { readIdParam, isUsableId } = await import('@/lib/practice/api');
    expect(readIdParam('ws-1')).toBe('ws-1');
    expect(readIdParam('a%20b')).toBe('a b');
    for (const raw of ['..', '.', '%2E%2E', '%252E%252E', '%E0%A4%A', '']) expect(readIdParam(raw)).toBeNull();
    expect(isUsableId('%2e')).toBe(false);
  });

  it('finds emails in a CSV without stalling on a long line', async () => {
    const { emailsFromCsv } = await import('@/components/practice-admin/emails');
    const started = Date.now();
    const found = emailsFromCsv(`email\nasha@acme.test\n${'x'.repeat(200_000)}\n"Ravi",ravi@acme.test`);
    expect(Date.now() - started).toBeLessThan(500);
    expect(found).toEqual(['asha@acme.test', 'ravi@acme.test']);
  });
});

describe('overview gaps', () => {
  it('names the two reps who miss each gap most, each linking to their missed calls', async () => {
    params = { workspaceId: 'ws-1' };
    practice.nudges = vi.fn(async () => ({ zeroCalls: [], idle7d: [], neverSignedIn: [], overdueAssignments: [] }));
    practice.overview = vi.fn(async () => ({
      window: { from: '2026-11-01T00:00:00Z', to: '2026-11-24T00:00:00Z' },
      totals: { calls: 9, scoredCalls: 9, activeAgents: 2, averageScore: 60, passRate: 40, practiceMinutes: 30, creditsSpent: '12' },
      change: { calls: 0, activeAgents: 0, averageScore: null, passRate: null },
      team: { agents: 2, neverSignedIn: 0 },
      top: [],
      bottom: [],
      personas: [],
      biggestGaps: [
        {
          personaId: 'p-1',
          personaName: 'Manoj',
          key: 'budget',
          question: 'Did the rep ask about budget?',
          type: 'yes_no',
          applied: 9,
          passed: 3,
          passShare: 33.3,
          topMissers: [
            { agentId: 'a-1', agentName: 'Asha', email: 'asha@acme.test', missed: 4, applied: 5 },
            { agentId: 'a-2', agentName: null, email: 'ravi@acme.test', missed: 2, applied: 4 },
          ],
        },
      ],
      scorecardChanges: [],
      agreement: { reviewedCalls: 0, overriddenCalls: 0, reviewedCriteria: 0, overriddenCriteria: 0, criteriaAgreementPct: null, callAgreementPct: null, target: 80 },
      improvement: { samePersona: null, agents: 0 },
      assignments: { open: 0, overdue: 0 },
      reviewQueue: 0,
      delivery: null,
      rulesBackfill: { pending: 0 },
    }));
    render(<OverviewPage />);
    await settle();

    expect(screen.getByText(/Missed most by/)).toBeTruthy();
    const asha = screen.getByRole('link', { name: /^Asha\s*—\s*missed 4 of 5/ }).getAttribute('href') ?? '';
    expect(asha).toContain('/sales-practice/ws-1/calls?');
    expect(asha).toContain('agent=a-1');
    expect(asha).toContain('missed=p-1%3Abudget');
    expect(screen.getByRole('link', { name: /^ravi@acme\.test\s*—\s*missed 2 of 4/ }).getAttribute('href')).toContain('agent=a-2');
  });
});

describe('refusals', () => {
  it('says the product is off, with no retry, on PRACTICE_NOT_ENABLED', async () => {
    practice.overview = vi.fn(async () => {
      throw new ApiError('PRACTICE_NOT_ENABLED', "Sales Practice isn't turned on for this workspace.", 404);
    });
    render(<OverviewPage />);
    await settle();

    expect(screen.getByText("Sales Practice isn't turned on for this workspace. Contact Pineyard.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says who may open it, with no retry, on FORBIDDEN', async () => {
    practice.overview = vi.fn(async () => {
      throw new ApiError('FORBIDDEN', 'Only sales leads and Pineyard admins can open Sales Practice here.', 403);
    });
    render(<OverviewPage />);
    await settle();

    expect(screen.getByText('Only sales leads and Pineyard admins can open Sales Practice.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
