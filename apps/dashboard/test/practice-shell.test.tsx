import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AgentWithTotals, AssignmentDetail, PracticeContext } from '@/lib/practice/types';

/**
 * The Sales Practice shell and the lead's team views (audit Top-10 #2, S27,
 * S24, B2, B20, B22 and the lead-dashboard quick wins). Pinned here:
 *
 * - a lead with no workspace role gets an account menu naming the account,
 *   with Sign out and support, and is told about a pending workspace invite;
 * - the practice-only page offers Sign out and the invite too;
 * - the Reps table's search, sort (missing figures last), hide-removed and
 *   selection rules;
 * - the add-reps parser and the live counts it drives;
 * - the report window: presets, custom ranges, the remembered range;
 * - the setup checklist, document titles, the one date formatter;
 * - the section banners, and the assignment helpers.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

let me: Record<string, unknown> = {};
const replace = vi.fn();
const push = vi.fn();
const signOut = vi.fn(async () => undefined);
let pathname = '/sales-practice/ws-1';

const stableApi = vi.fn(async (path: string) => {
  if (path === '/api/me') return me;
  throw new Error(`unexpected ${path}`);
});

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => 'token' }),
  useClerk: () => ({ signOut }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ replace, push }),
  usePathname: () => pathname,
  useParams: () => ({ workspaceId: 'ws-1' }),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

vi.mock('@/components/shell/workspace-switcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/shell/notification-bell', () => ({ NotificationBell: () => null }));

const addAgentEntries = vi.fn();
const listAssignments = vi.fn();
const cancelAssignment = vi.fn();
vi.mock('@/lib/practice/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/practice/api')>('@/lib/practice/api');
  const stable = {
    workspaceId: 'ws-1',
    addAgentEntries,
    assignments: listAssignments,
    cancelAssignment,
    agentsBasic: async () => [],
    personasBasic: async () => [],
  };
  return { ...actual, usePracticeApi: () => stable, usePracticeWorkspaceId: () => 'ws-1' };
});

const { WorkspaceProvider } = await import('@/components/workspace-provider');
const { default: DashLayout } = await import('@/app/(dash)/layout');
const { filterAgents, isSelectable, mixDiffers, nextSort, pruneSelection, sortAgents } = await import('@/lib/practice/team');
const { parseEntries, csvToEntryLines } = await import('@/components/practice-admin/emails');
const { AddAgentsDialog, AddResultSummary } = await import('@/components/practice-admin/add-agents-dialog');
const { readFilters, rangeWindow, readRange } = await import('@/components/practice-admin/filters');
const { checklistSteps } = await import('@/components/practice-admin/setup-checklist');
const { PracticeBanners, PRACTICE_TABS, activeTab } = await import('@/components/practice-admin/section-chrome');
const { resolveDocumentTitle, titleOf, useDocumentTitle } = await import('@/lib/use-document-title');
const { formatDate, formatRelative, repName } = await import('@/lib/practice/format');
const assignments = await import('@/lib/practice/assignments');
const { default: AssignmentsPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/assignments/page');

function account(extra: Record<string, unknown> = {}) {
  return { id: 'acc-1', email: 'lead@acme.test', name: null, imageUrl: null, credits: '0', createdAt: '2026-11-01', ...extra };
}

const INVITE = {
  id: 'inv-1',
  email: 'lead@acme.test',
  role: 'ADMIN',
  status: 'PENDING',
  createdAt: '2026-11-20',
  workspace: { id: 'ws-9', name: 'Acme HQ', slug: 'acme-hq', color: null },
};

function agent(over: Partial<AgentWithTotals> & { id: string }): AgentWithTotals {
  return {
    email: `${over.id}@acme.test`,
    name: null,
    status: 'ACTIVE',
    leadId: 'lead-1',
    leadEmail: null,
    addedAt: '2026-11-01T00:00:00Z',
    activatedAt: null,
    removedAt: null,
    lastActiveAt: null,
    inviteStatus: null,
    invitedAt: null,
    joinedAt: null,
    declinedAt: null,
    lastNudgedAt: null,
    erasedAt: null,
    totals: {
      testCalls: 0,
      scoredCalls: 0,
      averageScore: null,
      bestScore: null,
      passRate: null,
      lastActiveAt: null,
      trend: null,
      credits: null,
    },
    ...over,
  } as unknown as AgentWithTotals;
}

function context(extra: Partial<PracticeContext> = {}): PracticeContext {
  return {
    workspace: { id: 'ws-1', name: 'Acme', slug: 'acme' },
    as: 'LEAD',
    leadId: 'lead-1',
    status: 'LIVE',
    settings: {
      liveCallCap: 5,
      dailyLimit: 10,
      callCapSecs: 600,
      maxCallCapSecs: 900,
      defaultPassScore: 70,
      seatLimit: null,
      weeklyGoalCalls: null,
      retentionDays: null,
    },
    seats: { used: 0, limit: null },
    credits: { balance: '100', low: false, refusedStarts24h: 0 },
    platform: { practicePaused: false },
    me: { email: 'lead@acme.test', name: null, digestOptOut: false },
    setup: {
      personas: 0,
      publishedByDifficulty: { EASY: 0, MEDIUM: 0, HARD: 0 },
      agents: 0,
      agentsSignedIn: 0,
      firstCallAt: null,
    },
    reviewQueue: 0,
    practiceAppUrl: null,
    leads: [],
    ...extra,
  } as PracticeContext;
}

beforeEach(() => {
  replace.mockClear();
  push.mockClear();
  signOut.mockClear();
  addAgentEntries.mockReset();
  pathname = '/sales-practice/ws-1';
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

afterEach(cleanup);

describe('the shell for an account with no workspace role', () => {
  it('names the account, signs out, links support and shows a pending invite (Top-10 #2, S27)', async () => {
    me = {
      account: account(),
      workspaces: [],
      pendingInvites: [INVITE],
      products: {
        salesPractice: [{ workspaceId: 'ws-1', name: 'Acme', slug: 'acme', as: 'LEAD' }],
        practiceAgent: false,
        practiceAppUrl: null,
      },
    };
    render(
      <WorkspaceProvider>
        <DashLayout>
          <p>The page</p>
        </DashLayout>
      </WorkspaceProvider>,
    );
    await settle();

    expect(screen.getByText('The page')).toBeTruthy();
    expect(replace).not.toHaveBeenCalledWith('/onboarding');
    // The invite is said above the page, with a way to it.
    expect(screen.getByText(/invited to join Acme HQ as an admin/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review invitation' }).getAttribute('href')).toBe('/onboarding');

    const trigger = screen.getByRole('button', { name: 'Account: lead@acme.test' });
    fireEvent.click(trigger);
    const panel = screen.getByRole('dialog', { name: 'Account' });
    expect(within(panel).getByText('lead@acme.test')).toBeTruthy();
    const support = within(panel).getByRole('link', { name: /WhatsApp/ });
    expect(support.getAttribute('href')).toMatch(/^https:\/\/wa\.me\//);
    expect(within(panel).getByRole('link', { name: /Invitation to join Acme HQ/ }).getAttribute('href')).toBe('/onboarding');

    fireEvent.click(within(panel).getByRole('button', { name: 'Sign out' }));
    await settle();
    expect(signOut).toHaveBeenCalledWith({ redirectUrl: '/sign-in' });
  });

  it('closes the account menu on Escape and returns focus to its button', async () => {
    me = {
      account: account(),
      workspaces: [],
      pendingInvites: [],
      products: { salesPractice: [{ workspaceId: 'ws-1', name: 'Acme', slug: 'acme', as: 'LEAD' }], practiceAgent: false, practiceAppUrl: null },
    };
    render(
      <WorkspaceProvider>
        <DashLayout>
          <p>The page</p>
        </DashLayout>
      </WorkspaceProvider>,
    );
    await settle();
    const trigger = screen.getByRole('button', { name: 'Account: lead@acme.test' });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Account' })).toBeTruthy();
    // No invite: the way to create or join a workspace instead.
    expect(screen.getByRole('link', { name: 'Create or join a workspace' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Account' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('gives a practice-only rep a way to sign out and to their invite', async () => {
    me = {
      account: account({ email: 'rep@acme.test' }),
      workspaces: [],
      pendingInvites: [INVITE],
      products: { salesPractice: [], practiceAgent: true, practiceAppUrl: 'https://practice.pineyard.test' },
    };
    render(
      <WorkspaceProvider>
        <DashLayout>
          <p>The page</p>
        </DashLayout>
      </WorkspaceProvider>,
    );
    await settle();
    expect(screen.getByText('This account is for practice only')).toBeTruthy();
    expect(screen.getByText('rep@acme.test')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review invitation' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await settle();
    expect(signOut).toHaveBeenCalled();
  });
});

describe('the Reps table rules', () => {
  const rows = [
    agent({ id: 'a', name: 'Zara', totals: { testCalls: 4, averageScore: 60 } as AgentWithTotals['totals'] }),
    agent({ id: 'b', name: null, email: 'bob@acme.test', status: 'INVITED' }),
    agent({ id: 'c', name: 'Amit', totals: { testCalls: 9, averageScore: 80 } as AgentWithTotals['totals'] }),
    agent({ id: 'd', name: 'Gone', status: 'REMOVED' }),
  ];

  it('hides removed reps unless asked for, and searches names and emails', () => {
    expect(filterAgents(rows, { search: '', status: '', showRemoved: false }).map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect(filterAgents(rows, { search: '', status: '', showRemoved: true })).toHaveLength(4);
    expect(filterAgents(rows, { search: '', status: 'REMOVED', showRemoved: false }).map((a) => a.id)).toEqual(['d']);
    expect(filterAgents(rows, { search: 'BOB', status: '', showRemoved: false }).map((a) => a.id)).toEqual(['b']);
    expect(filterAgents(rows, { search: 'ami', status: '', showRemoved: false }).map((a) => a.id)).toEqual(['c']);
  });

  it('sorts figures high-first by default and puts a missing figure last in both directions', () => {
    const avg = nextSort(null, 'avg');
    expect(avg).toEqual({ key: 'avg', dir: 'desc' });
    expect(sortAgents(rows, avg).map((a) => a.id).slice(0, 2)).toEqual(['c', 'a']);
    const asc = nextSort(avg, 'avg');
    const ascending = sortAgents(rows, asc).map((a) => a.id);
    expect(ascending.slice(0, 2)).toEqual(['a', 'c']);
    // b and d have no average: last either way.
    expect(ascending.slice(2).sort()).toEqual(['b', 'd']);
    expect(sortAgents(rows, nextSort(null, 'rep')).map((a) => a.id)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('never selects a removed or erased rep, and drops selections no longer on screen', () => {
    expect(isSelectable(rows[3])).toBe(false);
    expect(isSelectable({ status: 'ACTIVE', erasedAt: '2026-11-01' })).toBe(false);
    const kept = pruneSelection(new Set(['a', 'd', 'x']), rows);
    expect([...kept]).toEqual(['a']);
    const same = new Set(['a', 'c']);
    expect(pruneSelection(same, rows)).toBe(same);
  });

  it('says ranks are not like for like when reps practised mostly at different difficulties', () => {
    expect(mixDiffers([{ mix: { EASY: 5, MEDIUM: 0, HARD: 0 } }, { mix: { EASY: 4, MEDIUM: 1, HARD: 0 } }])).toBe(false);
    expect(mixDiffers([{ mix: { EASY: 5, MEDIUM: 0, HARD: 0 } }, { mix: { EASY: 0, MEDIUM: 0, HARD: 3 } }])).toBe(true);
    expect(mixDiffers([{}, { mix: { EASY: 0, MEDIUM: 0, HARD: 0 } }])).toBe(false);
  });

  it('shows a name first and falls back to the email', () => {
    expect(repName({ email: 'x@acme.test', name: '  Priya ' })).toBe('Priya');
    expect(repName({ email: 'x@acme.test', name: '  ' })).toBe('x@acme.test');
  });
});

describe('adding reps', () => {
  it('reads names with emails, counts invalid and repeated entries', () => {
    const parsed = parseEntries('Priya Sharma, priya@acme.com\nsam@acme.com\nnot-an-email\nSAM@acme.com\nRavi <ravi@acme.com>');
    expect(parsed.entries).toEqual([
      { email: 'priya@acme.com', name: 'Priya Sharma' },
      { email: 'sam@acme.com' },
      { email: 'ravi@acme.com', name: 'Ravi' },
    ]);
    expect(parsed.invalid).toEqual(['not-an-email']);
    expect(parsed.duplicates).toBe(1);
  });

  it('reads a CSV with a header row and the columns in either order', () => {
    expect(csvToEntryLines('email,name\npriya@acme.com,Priya\n"sam@acme.com",Sam K')).toEqual([
      'Priya, priya@acme.com',
      'Sam K, sam@acme.com',
    ]);
  });

  it('counts as the lead types: to add, already on the team, not valid, seats left (B20)', () => {
    render(
      <AddAgentsDialog
        leads={null}
        appUrl={null}
        existing={new Map([['sam@acme.com', 'ACTIVE']])}
        seats={{ used: 9, limit: 10 }}
        onClose={() => undefined}
        onAdded={() => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: 'a@acme.com\nb@acme.com\nsam@acme.com\nnope' } });
    expect(screen.getByText('2 to add · 1 already on the team · 1 not valid')).toBeTruthy();
    expect(screen.getByText(/Only 1 seat is left/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add 2 reps' })).toBeTruthy();
  });

  it('sends names with the emails and reports queued invites rather than claiming they were sent (S24)', async () => {
    addAgentEntries.mockResolvedValue({
      added: [{ id: '1', email: 'priya@acme.com', name: 'Priya', inviteStatus: 'QUEUED' }],
      restored: [],
      rejected: [{ email: 'sam@acme.com', reason: 'ALREADY_ADDED', inviteStatus: 'FAILED' }],
      seats: { used: 2, limit: null },
    });
    const onAdded = vi.fn();
    render(<AddAgentsDialog leads={null} appUrl={null} onClose={() => undefined} onAdded={onAdded} />);
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: 'Priya, priya@acme.com\nsam@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 reps' }));
    await settle();
    expect(addAgentEntries).toHaveBeenCalledWith({
      entries: [{ email: 'priya@acme.com', name: 'Priya' }, { email: 'sam@acme.com' }],
    });
    expect(onAdded).toHaveBeenCalled();
    expect(screen.getByText(/An invite is on the way/)).toBeTruthy();
    expect(screen.getByText(/Already on your team · Invite failed/)).toBeTruthy();
  });

  it('says held invites wait for launch', () => {
    render(
      <AddResultSummary
        appUrl={null}
        result={{ added: [{ id: '1', email: 'a@acme.com', name: null, inviteStatus: 'HELD' }], restored: [], rejected: [], seats: { used: 1, limit: 5 } }}
      />,
    );
    expect(screen.getByText(/held while Sales Practice is in setup/)).toBeTruthy();
    expect(screen.getByText(/1 of 5 seats used/)).toBeTruthy();
  });
});

describe('the report window', () => {
  const now = new Date(2026, 10, 24, 15, 0, 0); // Tue 24 Nov 2026, local

  it('defaults to the last 30 days, and a URL range wins over a remembered one', () => {
    expect(readFilters('', null, now).rangeLabel).toBe('Last 30 days');
    expect(readFilters('', 'days=90', now).rangeLabel).toBe('Last 90 days');
    expect(readFilters('days=7', 'days=90', now).rangeLabel).toBe('Last 7 days');
    // The remembered window is carried in the effective params, so links keep it.
    expect(readFilters('persona=p1', 'range=week', now).params.get('range')).toBe('week');
  });

  it('starts "This week" on Monday and "Last month" on the 1st of the previous month', () => {
    const week = rangeWindow({ kind: 'preset', preset: 'week' }, now);
    expect(new Date(week.from).getDay()).toBe(1);
    expect(new Date(week.from).getDate()).toBe(23);
    const last = rangeWindow({ kind: 'preset', preset: 'lastmonth' }, now);
    expect(new Date(last.from).getMonth()).toBe(9);
    expect(new Date(last.to).getMonth()).toBe(10);
    expect(new Date(last.to).getDate()).toBe(1);
  });

  it('takes a custom range up to 366 days and refuses a longer or backwards one', () => {
    expect(readRange(new URLSearchParams('from=2026-11-01&to=2026-11-20'))).toEqual({ kind: 'custom', from: '2026-11-01', to: '2026-11-20' });
    expect(readRange(new URLSearchParams('from=2025-01-01&to=2026-11-20'))).toBeNull();
    expect(readRange(new URLSearchParams('from=2026-11-20&to=2026-11-01'))).toBeNull();
    expect(readRange(new URLSearchParams('from=2026-02-30&to=2026-03-01'))).toBeNull();
    const custom = readFilters('from=2026-11-01&to=2026-11-20', null, now);
    expect(custom.days).toBe(20);
    expect(custom.key).toContain('c2026-11-01..2026-11-20');
  });
});

describe('the section', () => {
  it('orders the tabs as a lead works and calls reps "Reps"', () => {
    expect(PRACTICE_TABS.map((t) => t.label).slice(0, 6)).toEqual(['Overview', 'Leaderboard', 'Gaps', 'Calls', 'Review', 'Reps']);
    expect(activeTab('/sales-practice/ws-1/agents/a-1', '/sales-practice/ws-1')).toBe('agents');
    expect(activeTab('/sales-practice/ws-1', '/sales-practice/ws-1')).toBe('');
    expect(activeTab('/sales-practice/ws-1/nonsense', '/sales-practice/ws-1')).toBe('');
  });

  it('ticks the setup checklist from live data only', () => {
    const empty = checklistSteps(context(), 'ws-1');
    expect(empty.every((s) => !s.done)).toBe(true);
    expect(empty[1].detail).toContain('Easy, Medium, Hard');
    const going = checklistSteps(
      context({
        setup: {
          personas: 3,
          publishedByDifficulty: { EASY: 1, MEDIUM: 1, HARD: 0 },
          agents: 4,
          agentsSignedIn: 1,
          firstCallAt: null,
        },
      }),
      'ws-1',
    );
    expect(going.map((s) => s.done)).toEqual([true, false, true, true, false]);
    expect(going[1].detail).toContain('Hard');
  });

  it('says when reps are refused for credits, and when practice is in setup', () => {
    render(
      <PracticeBanners
        context={context({ status: 'SETUP', credits: { balance: '0', low: true, refusedStarts24h: 3 } })}
      />,
    );
    expect(screen.getByText('Sales Practice is in setup')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('3 calls were refused');
    // Out of credits replaces the softer "running low".
    expect(screen.queryByText('Credits are running low')).toBeNull();
  });

  it('names the deepest live page in the tab title and restores it on leave', () => {
    document.title = 'Pineyard';
    expect(titleOf('Calls', null, 'Sales Practice')).toBe('Calls · Sales Practice · Pineyard');
    function Title({ text, depth }: { text: string; depth: number }) {
      useDocumentTitle(text, depth);
      return null;
    }
    const view = render(
      <>
        <Title text="Leaderboard · Pineyard" depth={0} />
        <Title text="Priya · Reps · Pineyard" depth={2} />
      </>,
    );
    expect(document.title).toBe('Priya · Reps · Pineyard');
    view.unmount();
    expect(resolveDocumentTitle()).toBeNull();
    expect(document.title).toBe('Pineyard');
  });
});

describe('dates', () => {
  const now = new Date(2026, 10, 24, 12, 0, 0);

  it('adds the year only when it is not this year', () => {
    expect(formatDate(new Date(2026, 2, 3, 14, 5).toISOString(), { now })).not.toMatch(/2026/);
    expect(formatDate(new Date(2025, 2, 3, 14, 5).toISOString(), { now })).toMatch(/2025/);
    expect(formatDate(null)).toBe('—');
    expect(formatDate('nonsense')).toBe('—');
  });

  it('reads Last active relative, then as a date past a week', () => {
    expect(formatRelative(new Date(now.getTime() - 30_000).toISOString(), now)).toBe('just now');
    expect(formatRelative(new Date(now.getTime() - 5 * 60_000).toISOString(), now)).toBe('5 min ago');
    expect(formatRelative(new Date(now.getTime() - 26 * 3_600_000).toISOString(), now)).toBe('yesterday');
    expect(formatRelative(new Date(now.getTime() - 20 * 86_400_000).toISOString(), now)).not.toMatch(/ago/);
  });
});

describe('assignments', () => {
  const base = {
    cancelledAt: null,
    overdue: false,
    agents: 3,
    completed: 1,
    dueAt: null,
    note: null,
    targetCalls: 2,
    targetPasses: null,
    targetScore: 70,
  };

  it('reads the status filter, targets and state in words', () => {
    expect(assignments.readAssignmentFilter('overdue')).toBe('overdue');
    expect(assignments.readAssignmentFilter('bogus')).toBe('open');
    expect(assignments.targetsText(base)).toBe('2 calls · score 70+');
    expect(assignments.assignmentState(base)).toBe('OPEN');
    expect(assignments.assignmentState({ ...base, overdue: true })).toBe('OVERDUE');
    expect(assignments.assignmentState({ ...base, completed: 3, overdue: true })).toBe('COMPLETED');
    expect(assignments.assignmentState({ ...base, cancelledAt: '2026-11-20', completed: 3 })).toBe('CANCELLED');
    expect(assignments.completionText(base)).toBe('1 of 3 reps done');
  });

  it('lists unfinished reps first, fewest calls first', () => {
    const row = (id: string, callsDone: number, completedAt: string | null): AssignmentDetail['progress'][number] => ({
      agentId: id,
      agent: { id, email: `${id}@acme.test`, name: null },
      callsDone,
      passesDone: 0,
      bestScore: null,
      completedAt,
    });
    const rows = [row('done', 5, '2026-11-20'), row('two', 2, null), row('none', 0, null)];
    expect(assignments.sortProgress(rows).map((r) => r.agentId)).toEqual(['none', 'two', 'done']);
    expect(assignments.unfinishedReps({ progress: rows }).map((r) => r.agentId)).toEqual(['two', 'none']);
  });

  it('patches only what changed, clears with null, and keeps a target', () => {
    const form = { due: '', note: '', calls: '2', passes: '', score: '70' };
    expect(assignments.assignmentPatch(base, form)).toEqual({ body: {}, error: null });
    expect(assignments.assignmentPatch(base, { ...form, score: '', note: ' Work on price ' }).body).toEqual({
      note: 'Work on price',
      targetScore: null,
    });
    expect(assignments.assignmentPatch(base, { ...form, calls: '', score: '' }).error).toMatch(/at least one target/);
    expect(assignments.assignmentPatch(base, { ...form, calls: '0' }).error).toMatch(/1 to 50/);
    const due = assignments.assignmentPatch(base, { ...form, due: '2026-12-04' }).body?.dueAt as string;
    expect(new Date(due).getDate()).toBe(4);
    expect(new Date(due).getHours()).toBe(23);
    expect(assignments.dueDay(due)).toBe('2026-12-04');
    expect(assignments.endOfDayInstant('2026-02-30')).toBeNull();
  });
});

describe('the Assignments tab', () => {
  const row = {
    id: 'as-1',
    personaId: 'p-1',
    personaName: 'Manoj',
    difficulty: 'HARD',
    leadId: 'lead-1',
    createdByEmail: 'lead@acme.test',
    dueAt: '2026-11-20T18:29:59.000Z',
    targetCalls: 3,
    targetPasses: null,
    targetScore: null,
    criterionKey: null,
    criterionQuestion: 'Handled the price objection',
    note: null,
    cancelledAt: null,
    createdAt: '2026-11-10T00:00:00Z',
    overdue: true,
    agents: 4,
    completed: 1,
  };

  it('lists open assignments with progress and cancels one after a confirm', async () => {
    listAssignments.mockResolvedValue([row]);
    cancelAssignment.mockResolvedValue(undefined);
    render(<AssignmentsPage />);
    await settle();
    expect(listAssignments).toHaveBeenCalledWith({ status: 'open' });
    const table = screen.getByRole('table', { name: 'Practice assignments' });
    expect(within(table).getByRole('link', { name: 'Manoj' }).getAttribute('href')).toBe('/sales-practice/ws-1/assignments/as-1');
    expect(within(table).getByText('1 of 4 reps done')).toBeTruthy();
    expect(within(table).getByText('Overdue')).toBeTruthy();
    expect(within(table).getByText('Focus: Handled the price objection')).toBeTruthy();

    fireEvent.click(within(table).getByRole('button', { name: /Cancel/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel assignment' }));
    await settle();
    expect(cancelAssignment).toHaveBeenCalledWith('as-1');
    expect(listAssignments).toHaveBeenCalledTimes(2);
  });

  it('offers to assign practice when there is nothing open', async () => {
    listAssignments.mockResolvedValue([]);
    render(<AssignmentsPage />);
    await settle();
    expect(screen.getByText('No assignments yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Assign practice' }).length).toBeGreaterThan(0);
  });
});
