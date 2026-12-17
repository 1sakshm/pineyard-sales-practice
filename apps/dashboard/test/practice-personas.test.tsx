import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { LibraryPersona, Persona, PracticeContext } from '@/lib/practice/types';

/**
 * The persona editor (dash-personas). The claims pinned here:
 *
 * - dirtiness is what would be sent, not a flag; a model-answer-only edit is
 *   dirty but does not start a new scorecard version;
 * - imported criteria lose their foreign keys, skip duplicates and respect
 *   the 30-point cap; "Did the customer…" questions are linted;
 * - the score preview uses the server's rule (weights over applied points, a
 *   missed must-pass zeroes the call);
 * - scorecard rows keep their identity across remove/move (B24), focus moves
 *   to the next row after Remove, and Undo puts the row back;
 * - a failed submit focuses the first invalid field and lists every problem;
 * - the detail page turns Publish into "Save & publish" while dirty, saves
 *   before publishing, confirms Unpublish with the agent count, and disables
 *   Delete with its reason once the persona has calls (B5/B10);
 * - the library marks entries in use, filters by difficulty, and "Edit before
 *   copying" creates the persona in one request with the edits.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const push = vi.fn();
const replace = vi.fn();
let params: Record<string, string> = {};
let search = '';

const VOICES = [
  { id: 'v-asha', name: 'Asha', description: null, language: 'en', gender: null, tier: null },
  { id: 'v-ravi', name: 'Ravi', description: null, language: 'en', gender: null, tier: null },
];

const stableApi = vi.fn(async (path: string) => {
  if (path.endsWith('/voices')) return VOICES;
  throw new Error(`unexpected ${path}`);
});

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => 'token' }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ replace, push }),
  usePathname: () => '/sales-practice/ws-1/personas/p-1',
  useParams: () => params,
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const practice: Record<string, ReturnType<typeof vi.fn>> = {};
const stablePractice = new Proxy({ workspaceId: 'ws-1' } as Record<string, unknown>, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    return practice[prop] ?? (async () => []);
  },
});

vi.mock('@/lib/practice/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/practice/api')>('@/lib/practice/api');
  return { ...actual, usePracticeApi: () => stablePractice, usePracticeWorkspaceId: () => 'ws-1' };
});

const draft = await import('@/components/practice-admin/persona-draft');
const { settingsErrors, settingsPatch } = await import('@/components/practice-admin/settings-draft');
const { CriteriaEditor } = await import('@/components/practice-admin/criteria-editor');
const { PersonaForm } = await import('@/components/practice-admin/persona-form');
const { LibraryCopy } = await import('@/components/practice-admin/library-copy');
const { PracticeContextProvider } = await import('@/components/practice-admin/practice-context');
const { default: PersonaPage } = await import('@/app/(dash)/sales-practice/[workspaceId]/personas/[personaId]/page');

function persona(extra: Partial<Persona> = {}): Persona {
  return {
    id: 'p-1',
    agentId: 'a-1',
    name: 'Manoj',
    label: 'Manoj (Hard)',
    difficulty: 'HARD',
    promptFields: { identity: 'i', situation: 's', objections: 'o', push: 'p', agree: 'a' },
    criteria: [
      { key: 'asked_budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false },
      { key: 'next_step', question: 'Did the agent agree a next step?', type: 'yes_no', weight: 1, fatal: true },
    ],
    passScore: 70,
    scorecardVersion: 3,
    published: false,
    premadeKey: null,
    voiceId: 'v-asha',
    voiceName: 'Asha',
    language: 'en',
    calls: 0,
    averageScore: null,
    passRate: null,
    lastCallAt: null,
    hasCalls: false,
    brief: null,
    audience: 'WORKSPACE',
    teamLeadId: null,
    createdBy: { accountId: 'acc-1', email: 'lead@acme.test' },
    callCapSecs: null,
    effectiveCallCapSecs: 600,
    testedAt: null,
    extractionRulesVersion: 2,
    canEdit: true,
    audienceAgents: 12,
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
    ...extra,
  };
}

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  params = {};
  search = '';
  for (const key of Object.keys(practice)) delete practice[key];
});

afterEach(cleanup);

describe('the persona draft rules', () => {
  it('is dirty only when what would be sent changes, and a model answer alone starts no new version', () => {
    const initial = draft.draftFrom(persona(), 70);
    const same = { ...initial, name: 'Manoj ' };
    expect(draft.isDraftDirty(initial, same)).toBe(false);

    const modelOnly = {
      ...initial,
      criteria: initial.criteria.map((c, i) => (i === 0 ? { ...c, modelAnswer: 'What budget have you set aside?' } : c)),
    };
    expect(draft.isDraftDirty(initial, modelOnly)).toBe(true);
    expect(draft.scorecardChanged(initial, modelOnly)).toBe(false);

    const guided = {
      ...initial,
      criteria: initial.criteria.map((c, i) => (i === 0 ? { ...c, guidance: 'A number or a range.' } : c)),
    };
    expect(draft.scorecardChanged(initial, guided)).toBe(true);
    expect(draft.scorecardChanged(initial, { ...initial, passScore: '75' })).toBe(true);
  });

  it('keeps a criterion key when only its wording changes, and sends the brief, audience and cap in the patch', () => {
    const p = persona();
    const initial = draft.draftFrom(p, 70);
    const edited = {
      ...initial,
      criteria: initial.criteria.map((c, i) => (i === 0 ? { ...c, question: 'Did the agent ask what budget they have?' } : c)),
      brief: { roleCompany: 'Ops head, Sharma Logistics', scenario: 'Website enquiry', goal: 'Book a demo', opener: 'CUSTOMER' as const },
      callCapMins: '5',
    };
    const patch = draft.personaPatch(p, draft.draftToInput(edited));
    expect(patch.criteria?.[0]).toMatchObject({ key: 'asked_budget', question: 'Did the agent ask what budget they have?' });
    expect(patch.brief).toEqual({ roleCompany: 'Ops head, Sharma Logistics', scenario: 'Website enquiry', goal: 'Book a demo', opener: 'CUSTOMER' });
    expect(patch.callCapSecs).toBe(300);
    expect(patch.name).toBeUndefined();
  });

  it('asks for the whole brief once any of it is filled, and a condition once a point is conditional', () => {
    const d = draft.draftFrom(persona(), 70);
    const errors = draft.draftErrors({
      ...d,
      brief: { ...draft.blankBrief(), scenario: 'Follow-up' },
      criteria: [{ ...d.criteria[0], appliesWhen: '  ' }],
    });
    expect(errors['brief.roleCompany']).toBeTruthy();
    expect(errors['brief.goal']).toBeTruthy();
    expect(errors['brief.scenario']).toBeUndefined();
    expect(errors['criteria.0.appliesWhen']).toBeTruthy();
    expect(draft.draftErrors(d)).toEqual({});
  });

  it('caps a per-persona call length at the workspace cap', () => {
    const d = { ...draft.draftFrom(persona(), 70), callCapMins: '15' };
    expect(draft.draftErrors(d, { maxCallCapSecs: 600 }).callCapMins).toBeTruthy();
    expect(draft.draftErrors({ ...d, callCapMins: '10' }, { maxCallCapSecs: 600 }).callCapMins).toBeUndefined();
  });

  it('imports criteria without their keys, skipping questions already on the scorecard and past the cap', () => {
    const existing = draft.withUids([{ key: 'k1', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 1, fatal: false }]);
    const result = draft.importCriteria(existing, [
      { key: 'other', question: 'did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false },
      { key: 'other2', question: 'Did the agent summarise next steps?', type: 'yes_no', weight: 2, fatal: true },
    ]);
    expect(result.added).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.criteria[1].key).toBeUndefined();
    expect(result.criteria[1].fatal).toBe(true);

    const full = draft.withUids(
      Array.from({ length: 30 }, (_, i) => ({ question: `Q${i}`, type: 'yes_no' as const, weight: 1, fatal: false })),
    );
    expect(draft.importCriteria(full, [{ question: 'New', type: 'yes_no', weight: 1, fatal: false }]).added).toBe(0);
  });

  it('replaces a lone blank row rather than keeping it above an import', () => {
    const result = draft.importCriteria([draft.blankCriterion()], [{ question: 'A', type: 'yes_no', weight: 1, fatal: false }]);
    expect(result.criteria.map((c) => c.question)).toEqual(['A']);
  });

  it('lints questions about the customer and "how" questions on yes/no', () => {
    expect(draft.questionLint('Did the customer agree to a demo?', 'yes_no')).toMatch(/about the customer/);
    expect(draft.questionLint('Did the agent ask about budget?', 'yes_no')).toBeNull();
    expect(draft.questionLint('How well did the agent handle price?', 'yes_no')).toMatch(/0–10/);
    expect(draft.questionLint('How well did the agent handle price?', 'scale_0_10')).toBeNull();
  });

  it('points the scorecard builder at the rep, not the customer (bigger bet: lint)', () => {
    const hint = /Points are about what the rep did — try “Did the rep …\?”/;
    for (const q of [
      'Did the customer agree to a demo?',
      'Was the prospect convinced?',
      'Did they book a meeting?',
      'Customer agreed to a follow-up call',
      'The buyer said yes to pricing',
    ]) {
      expect(draft.questionLint(q, 'yes_no')).toMatch(hint);
    }
    // A question about the rep that mentions the customer is fine.
    expect(draft.questionLint('Did the rep ask the customer about budget?', 'yes_no')).toBeNull();
    expect(draft.questionLint('Customer objection handled calmly?', 'yes_no')).toBeNull();
    expect(draft.questionLint('', 'yes_no')).toBeNull();
  });

  it('scores a try-call by the server rule', () => {
    const criteria = [
      { type: 'yes_no' as const, weight: 2, fatal: false },
      { type: 'yes_no' as const, weight: 1, fatal: true },
      { type: 'scale_0_10' as const, weight: 1, fatal: false },
    ];
    expect(draft.tryScore(criteria, ['yes', 'yes', 5], 70)).toEqual({ score: 88, passed: true, fatalFailed: false });
    expect(draft.tryScore(criteria, ['yes', 'no', 10], 70)).toEqual({ score: 0, passed: false, fatalFailed: true });
    expect(draft.tryScore(criteria, ['na', 'yes', 'na'], 70)).toEqual({ score: 100, passed: true, fatalFailed: false });

    const math = draft.scoreMath(criteria, 70);
    expect(math.totalWeight).toBe(4);
    expect(math.weightToPass).toBe(3);
    expect(math.needsEveryPoint).toBe(false);
    expect(draft.scoreMath(criteria, 100).needsEveryPoint).toBe(true);
  });

  it('moves rows and refuses to move past either end', () => {
    expect(draft.moveCriterion(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(draft.moveCriterion(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
});

describe('lead settings rules', () => {
  const before = { callCapMins: '10', defaultPassScore: '70', weeklyGoalCalls: '' };
  it('sends only what changed, and a cleared goal as null', () => {
    expect(settingsPatch(before, { ...before, callCapMins: '8' })).toEqual({ callCapSecs: 480 });
    expect(settingsPatch({ ...before, weeklyGoalCalls: '5' }, before)).toEqual({ weeklyGoalCalls: null });
    expect(settingsPatch(before, before)).toEqual({});
  });
  it('keeps the call length within what Pineyard allows', () => {
    expect(settingsErrors({ ...before, callCapMins: '20' }, 900).callCapMins).toBeTruthy();
    expect(settingsErrors(before, 900)).toEqual({});
    expect(settingsErrors({ ...before, weeklyGoalCalls: '0' }, 900).weeklyGoalCalls).toBeTruthy();
  });
});

describe('the criteria editor', () => {
  function Harness({ initial }: { initial: ReturnType<typeof draft.withUids> }) {
    const [rows, setRows] = useState(initial);
    return <CriteriaEditor criteria={rows} onChange={setRows} errors={{}} passScore={70} />;
  }

  const rows = () =>
    draft.withUids([
      { question: 'First', type: 'yes_no', weight: 1, fatal: false },
      { question: 'Second', type: 'yes_no', weight: 1, fatal: false },
      { question: 'Third', type: 'yes_no', weight: 1, fatal: false },
    ]);

  it('moves focus to the next row after Remove, and Undo puts the row back where it was', async () => {
    render(<Harness initial={rows()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove point 1' }));
    await settle();
    expect((document.activeElement as HTMLInputElement).value).toBe('Second');
    expect(screen.getByRole('status').textContent).toMatch(/Removed “First”/);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await settle();
    const inputs = screen.getAllByPlaceholderText('Did the agent ask about budget?') as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['First', 'Second', 'Third']);
  });

  it('moves a row down, keeping its own identity', async () => {
    render(<Harness initial={rows()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move point 1 down' }));
    await settle();
    const inputs = screen.getAllByPlaceholderText('Did the agent ask about budget?') as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['Second', 'First', 'Third']);
    expect((document.activeElement as HTMLInputElement).value).toBe('First');
  });

  it('asks when a conditional point applies', async () => {
    render(<Harness initial={rows()} />);
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Only applies sometimes' })[1]);
    await settle();
    expect(screen.getByLabelText('Applies only when…')).toBeTruthy();
  });

  it('hints, without blocking, when a point asks about the customer', async () => {
    render(<Harness initial={rows()} />);
    const input = (screen.getAllByPlaceholderText('Did the agent ask about budget?') as HTMLInputElement[])[0];
    fireEvent.change(input, { target: { value: 'Did the customer agree to a demo?' } });
    await settle();
    const hint = screen.getByText(/Points are about what the rep did/);
    expect(input.getAttribute('aria-describedby')).toContain(hint.id);
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('the persona form', () => {
  it('focuses the first invalid field on a failed save and lists every problem', async () => {
    const onSubmit = vi.fn(async () => true);
    render(
      <PersonaForm
        workspaceId="ws-1"
        initial={draft.draftFrom(null, 70)}
        submitLabel="Create persona"
        pendingNotice="Creating"
        error={null}
        onSubmit={onSubmit}
      />,
    );
    await settle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(onSubmit).not.toHaveBeenCalled();
    const summary = screen.getByRole('alert');
    expect(within(summary).getByRole('button', { name: /Name — Give the persona a name\./ })).toBeTruthy();
    expect(within(summary).getByRole('button', { name: /Who they are — Fill this in\./ })).toBeTruthy();
    expect((document.activeElement as HTMLElement).getAttribute('data-field')).toBe('name');
  });

  it('shows the unsaved bar with Discard once edited, and the scorecard version a save would start', async () => {
    const p = persona({ hasCalls: true });
    render(
      <PersonaForm
        workspaceId="ws-1"
        initial={draft.draftFrom(p, 70)}
        submitLabel="Save changes"
        pendingNotice="Saving"
        error={null}
        onSubmit={vi.fn(async () => true)}
        requireChanges
        meta={{ scorecardVersion: 3, hasCalls: true, createdByEmail: 'lead@acme.test' }}
      />,
    );
    await settle();
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('Unsaved changes')).toBeNull();

    fireEvent.change(screen.getByLabelText('Pass score (0–100)'), { target: { value: '80' } });
    await settle();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('Saving starts scorecard v4; earlier calls keep v3.')).toBeTruthy();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await settle();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    confirm.mockRestore();
  });
});

describe('the persona page', () => {
  beforeEach(() => {
    params = { personaId: 'p-1' };
  });

  it('turns Publish into Save & publish while dirty, and saves before publishing', async () => {
    const order: string[] = [];
    practice.persona = vi.fn(async () => persona());
    practice.updatePersona = vi.fn(async (_id: string, body: Record<string, unknown>) => {
      order.push('save');
      return persona({ name: String(body.name) });
    });
    practice.setPublished = vi.fn(async () => {
      order.push('publish');
      return persona({ name: 'Manoj Sharma', published: true });
    });
    render(<PersonaPage />);
    await settle();

    expect(screen.getByText('Not tested yet')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Manoj Sharma' } });
    await settle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save & publish' }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(order).toEqual(['save', 'publish']);
    expect(practice.updatePersona).toHaveBeenCalledWith('p-1', { name: 'Manoj Sharma' });
  });

  it('confirms Unpublish with how many agents lose the persona', async () => {
    practice.persona = vi.fn(async () => persona({ published: true, audienceAgents: 12 }));
    practice.setPublished = vi.fn(async () => persona({ published: false }));
    render(<PersonaPage />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    expect(screen.getByText(/12 agents will no longer see it/)).toBeTruthy();
    expect(practice.setPublished).not.toHaveBeenCalled();
  });

  it('disables Delete with the reason once the persona has calls', async () => {
    practice.persona = vi.fn(async () => persona({ hasCalls: true, calls: 4 }));
    practice.deletePersona = vi.fn(async () => undefined);
    render(<PersonaPage />);
    await settle();
    const del = screen.getByRole('button', { name: 'Delete persona' });
    expect(del.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(/has practice calls, so it can’t be deleted/)).toBeTruthy();
    fireEvent.click(del);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the name once beside its badge, never "Manoj (Hard)"', async () => {
    practice.persona = vi.fn(async () => persona());
    render(<PersonaPage />);
    await settle();
    expect(screen.queryByText('Manoj (Hard)')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: /Manoj/ })).toBeTruthy();
  });
});

describe('the library', () => {
  const library: LibraryPersona[] = [
    {
      key: 'busy-ops-manager',
      name: 'Manoj',
      difficulty: 'HARD',
      summary: 'Operations manager who was promised a demo before.',
      promptFields: { identity: 'Ops head', situation: 'Spreadsheets', objections: 'Price', push: 'Firm', agree: 'Demo' },
      criteria: [{ key: 'asked_budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false }],
      passScore: 70,
      brief: { roleCompany: 'Ops head, Sharma Logistics', scenario: 'Follow-up call', goal: 'Book a demo', opener: 'REP' },
      inUse: true,
    },
    {
      key: 'friendly-founder',
      name: 'Asha',
      difficulty: 'EASY',
      summary: 'A founder happy to talk.',
      promptFields: { identity: 'Founder', situation: 'Growing', objections: 'None', push: 'Soft', agree: 'Quickly' },
      criteria: [{ key: 'opened', question: 'Did the agent introduce themselves?', type: 'yes_no', weight: 1, fatal: false }],
      passScore: 60,
      brief: null,
      inUse: false,
    },
  ];

  it('marks entries in use and filters by difficulty', async () => {
    practice.personaLibrary = vi.fn(async () => library);
    render(<LibraryCopy onCopied={vi.fn()} />);
    await settle();
    expect(screen.getByRole('radio', { name: /Manoj \(Hard\), in use/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Easy/ }));
    expect(screen.queryByRole('radio', { name: /Manoj/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /Asha \(Easy\)/ })).toBeTruthy();
  });

  it('shows the brief and the hidden prompt read-only before copying', async () => {
    practice.personaLibrary = vi.fn(async () => library);
    const ctx = { settings: { callCapSecs: 600 } } as unknown as PracticeContext;
    render(
      <PracticeContextProvider value={ctx}>
        <LibraryCopy onCopied={vi.fn()} />
      </PracticeContextProvider>,
    );
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /Manoj/ }));
    expect(screen.getByText('Follow-up call')).toBeTruthy();
    expect(screen.getByText('Up to 10 minutes')).toBeTruthy();
    expect(screen.getByText('Spreadsheets')).toBeTruthy();
  });

  it('creates an edited copy in one request', async () => {
    practice.personaLibrary = vi.fn(async () => library);
    practice.copyFromLibraryWith = vi.fn(async () => ({ id: 'p-9', name: 'Manoj', difficulty: 'MEDIUM' }));
    const onCopied = vi.fn();
    render(<LibraryCopy onCopied={onCopied} />);
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /Manoj/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Ravi/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit before copying' }));
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /^Medium/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(practice.copyFromLibraryWith).toHaveBeenCalledTimes(1);
    expect(practice.copyFromLibraryWith.mock.calls[0][0]).toMatchObject({
      key: 'busy-ops-manager',
      voiceId: 'v-ravi',
      difficulty: 'MEDIUM',
      brief: { roleCompany: 'Ops head, Sharma Logistics', scenario: 'Follow-up call', goal: 'Book a demo', opener: 'REP' },
    });
    expect(onCopied).toHaveBeenCalled();
  });
});
