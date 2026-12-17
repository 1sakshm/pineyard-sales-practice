import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Campaign } from '@/lib/types';

/**
 * The Insights panel at the bottom of a campaign's Settings tab.
 *
 * It saves on its own, through `PATCH { insightConfig }`, beside a settings
 * form it must not disturb. What is worth pinning is the body it sends — the
 * backend stores it whole, so a stray key or a missing one changes what every
 * report reads — and that it degrades to one sentence on a backend that does
 * not send the fields yet.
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

vi.mock('@/lib/api', () => ({ useApi: () => api, API_BASE: 'http://backend.test', ApiError }));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { InsightsSettingsPanel } = await import(
  '@/components/campaign-insights/insights-settings-panel'
);
const { SettingsTab } = await import('@/app/(dash)/campaigns/[id]/settings-tab');

function base(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: 'pn_1',
    phoneNumber: { id: 'pn_1', did: '+14155550100' },
    phoneNumberIds: ['pn_1'],
    phoneNumbers: [{ id: 'pn_1', did: '+14155550100' }],
    status: 'RUNNING',
    description: null,
    fromTime: '09:00',
    toTime: '21:00',
    timezone: 'Asia/Kolkata',
    defaultCountry: 'IN',
    retryCount: 3,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 2,
    retryConcurrency: 0,
    retrySharePercent: 0,
    callbackEnabled: true,
    goalEnabled: false,
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: null,
    leadBucketKey: null,
    wonBuckets: [],
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 120,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 120,
    ...over,
  };
}

/** A campaign as a backend that serves campaign insights sends it. */
function campaign(over: Partial<Campaign> = {}): Campaign {
  return base({
    insightConfig: null,
    insightFieldGuess: {
      name: 'contact_name',
      business: 'business_name',
      city: 'customer_city',
      category: null,
      volume: null,
    },
    insightVariableKeys: ['contact_name', 'business_name', 'customer_city', 'product_page'],
    ...over,
  });
}

const SORTED: Partial<Campaign> = {
  leadBucketKey: 'lead_stage',
  wonBuckets: ['Hot'],
  leadBuckets: {
    key: 'lead_stage',
    buckets: [
      { name: 'Warm', count: 9 },
      { name: 'HOT', count: 4 },
      { name: 'Not interested', count: 2 },
    ],
    truncated: false,
    bucketed: 15,
    won: 4,
  },
};

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPanel(over: Partial<Campaign> = {}, canEdit = true) {
  const onSaved = vi.fn();
  render(
    <InsightsSettingsPanel
      campaign={campaign(over)}
      workspaceId="ws_1"
      canEdit={canEdit}
      onSaved={onSaved}
    />,
  );
  await settle();

  return { onSaved };
}

function patches() {
  return api.mock.calls.filter(([, init]) => (init as { method?: string })?.method === 'PATCH');
}

function patched() {
  const calls = patches();
  expect(calls, 'expected one PATCH').toHaveLength(1);

  return (calls[0]![1] as { body: Record<string, unknown> }).body;
}

async function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save insights' }));
  await settle();
}

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path.endsWith('/agents')) return [];
    if (path.endsWith('/phone-numbers?include=inbound_agent')) return [];
    if (path.endsWith('/campaigns?include=none')) return { campaigns: [] };

    return {};
  });
});

afterEach(cleanup);

describe('the Insights panel', () => {
  it('says it needs a newer server when the campaign carries none of its fields', async () => {
    render(
      <InsightsSettingsPanel campaign={base()} workspaceId="ws_1" canEdit onSaved={vi.fn()} />,
    );

    expect(screen.getByText('Insights settings need a newer server.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save insights' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('adds a theme with keywords and sends exactly the config it shows', async () => {
    const { onSaved } = await renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Add theme' }));
    fireEvent.change(screen.getByLabelText('Theme 1 name'), { target: { value: 'Free sample' } });

    const keywords = screen.getByLabelText('Theme 1 keywords');
    fireEvent.change(keywords, { target: { value: 'Free Sample' } });
    fireEvent.keyDown(keywords, { key: 'Enter' });
    fireEvent.change(keywords, { target: { value: 'sample free' } });
    fireEvent.keyDown(keywords, { key: ',' });
    fireEvent.change(keywords, { target: { value: 'oops' } });
    fireEvent.keyDown(keywords, { key: 'Enter' });
    // Backspace on an empty box takes the last chip back off.
    fireEvent.change(keywords, { target: { value: '' } });
    fireEvent.keyDown(keywords, { key: 'Backspace' });

    fireEvent.click(screen.getByLabelText('Action list'));
    await save();

    expect(patched()).toEqual({
      insightConfig: {
        themes: [
          { id: 'free-sample', label: 'Free sample', keywords: ['free sample', 'sample free'], action: true },
        ],
        fields: {},
        uploadWindow: null,
        dailySummary: null,
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Saved.')).toBeTruthy();
  });

  it('keeps a stored theme id when its name changes, and makes new ids unique', async () => {
    await renderPanel({
      insightConfig: {
        themes: [{ id: 'catalogue', label: 'Catalogue', keywords: ['catalogue'], action: false }],
      },
    });

    fireEvent.change(screen.getByLabelText('Theme 1 name'), { target: { value: 'Rate list' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add theme' }));
    fireEvent.change(screen.getByLabelText('Theme 2 name'), { target: { value: 'Catalogue' } });
    const keywords = screen.getByLabelText('Theme 2 keywords');
    fireEvent.change(keywords, { target: { value: 'price list' } });
    fireEvent.keyDown(keywords, { key: 'Enter' });
    await save();

    const themes = (patched().insightConfig as { themes: { id: string; label: string }[] }).themes;
    expect(themes.map((t) => [t.id, t.label])).toEqual([
      ['catalogue', 'Rate list'],
      ['catalogue-2', 'Catalogue'],
    ]);
  });

  it('refuses to save a theme with no keywords, and says why', async () => {
    await renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Add theme' }));
    fireEvent.change(screen.getByLabelText('Theme 1 name'), { target: { value: 'Refunds' } });
    await save();

    expect(patches()).toHaveLength(0);
    expect(screen.getByText('Add at least one keyword.')).toBeTruthy();
  });

  it('opens each lead field on the guess, and sends null for "Not used"', async () => {
    await renderPanel();

    const business = screen.getByLabelText('Business') as HTMLSelectElement;
    expect(business.value).toBe('business_name');
    expect(within(business.closest('div')!).getByText('Guessed')).toBeTruthy();

    // A field the backend could not guess opens on "Not used", still guessed.
    expect((screen.getByLabelText('Category') as HTMLSelectElement).value).toBe('');

    fireEvent.change(business, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'product_page' } });
    await save();

    expect((patched().insightConfig as { fields: unknown }).fields).toEqual({
      business: null,
      city: 'product_page',
    });
  });

  it('puts a field back on the guess with "Use guess"', async () => {
    await renderPanel({ insightConfig: { fields: { business: null, name: 'contact_name' } } });

    const business = screen.getByLabelText('Business') as HTMLSelectElement;
    expect(business.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Use guess for Business' }));
    expect(business.value).toBe('business_name');
    await save();

    // The name mapping this panel does not show survives the save untouched.
    expect((patched().insightConfig as { fields: unknown }).fields).toEqual({ name: 'contact_name' });
  });

  it('blocks a save while the upload window ends before it starts', async () => {
    await renderPanel();

    fireEvent.change(screen.getByLabelText('Uploads expected from'), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('Uploads expected until'), { target: { value: '9' } });

    expect(screen.getByText('The upload window must end after it starts.')).toBeTruthy();
    await save();
    expect(patches()).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Uploads expected until'), { target: { value: '13' } });
    await save();
    expect((patched().insightConfig as { uploadWindow: unknown }).uploadWindow).toEqual({
      startHour: 11,
      endHour: 13,
    });
  });

  it('turns the day-end summary on at an hour, in the campaign timezone', async () => {
    await renderPanel();

    expect(screen.getByText(/at this hour in the campaign’s timezone \(Asia\/Kolkata\)/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    fireEvent.change(screen.getByLabelText('Day-end summary at'), { target: { value: '19' } });
    await save();

    expect((patched().insightConfig as { dailySummary: unknown }).dailySummary).toEqual({
      enabled: true,
      hour: 19,
    });
  });

  it('orders and disqualifies the buckets the campaign knows about', async () => {
    await renderPanel({
      leadBucketKey: 'lead_stage',
      wonBuckets: ['Hot'],
      leadBuckets: {
        key: 'lead_stage',
        buckets: [
          { name: 'Warm', count: 9 },
          { name: 'HOT', count: 4 },
          { name: 'Not interested', count: 2 },
        ],
        truncated: false,
        bucketed: 15,
        won: 4,
      },
    });

    const order = screen.getByRole('list', { name: 'Bucket order' });
    expect(within(order).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Hot'),
      expect.stringContaining('Warm'),
      expect.stringContaining('Not interested'),
    ]);
    expect(screen.getByText(/Guessed from names like ‘not interested’ until you choose/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Move Not interested up' }));
    const disqualified = screen.getByRole('group', { name: 'Disqualified buckets' });
    fireEvent.click(within(disqualified).getByLabelText('Not interested'));
    await save();

    const config = patched().insightConfig as Record<string, unknown>;
    expect(config.bucketOrder).toEqual(['hot', 'not interested', 'warm']);
    expect(config.disqualifiedBuckets).toEqual(['not interested']);
  });

  it('keeps a stored "none disqualified" through an unrelated save', async () => {
    // `[]` is an answer — nothing is disqualified — and it beats the backend's
    // guess from the names. Read as "not chosen", a theme save would drop the
    // key and quietly put the guess back.
    await renderPanel({
      ...SORTED,
      insightConfig: {
        themes: [{ id: 'catalogue', label: 'Catalogue', keywords: ['catalogue'], action: false }],
        disqualifiedBuckets: [],
      },
    });

    expect(screen.queryByText(/Guessed from names like/)).toBeNull();
    expect(screen.getByText('No bucket counts as disqualified.')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Save insights' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(screen.getByLabelText('Theme 1 name'), { target: { value: 'Rate list' } });
    await save();

    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual([]);
  });

  it('sends [] once every disqualified box is unticked, and nothing after "Use guess"', async () => {
    await renderPanel({ ...SORTED, insightConfig: { disqualifiedBuckets: ['not interested'] } });

    const group = screen.getByRole('group', { name: 'Disqualified buckets' });
    fireEvent.click(within(group).getByLabelText('Not interested'));
    expect(screen.getByText('No bucket counts as disqualified.')).toBeTruthy();
    await save();
    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual([]);

    api.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Use guess for disqualified buckets' }));
    expect(screen.getByText(/Guessed from names like ‘not interested’ until you choose/)).toBeTruthy();
    await save();
    expect(patched().insightConfig).not.toHaveProperty('disqualifiedBuckets');
  });

  it('can say "none" straight from the guess', async () => {
    await renderPanel(SORTED);

    fireEvent.click(screen.getByRole('button', { name: 'Disqualify none' }));
    await save();

    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual([]);
  });

  it('reads a stored "none" as none for a MEMBER, not as the guess', async () => {
    await renderPanel({ ...SORTED, insightConfig: { disqualifiedBuckets: [] } }, false);

    expect(screen.getByText('None')).toBeTruthy();
    expect(screen.queryByText(/Guessed from names like/)).toBeNull();
  });

  /**
   * The backend's own guess, sent as `insightDisqualifiedGuess`. While nothing
   * is stored the report counts these buckets as disqualified, so the boxes
   * must say so — every box unticked beside a report counting NOT INTERESTED
   * was the screen contradicting the report.
   */
  const GUESSED: Partial<Campaign> = { ...SORTED, insightDisqualifiedGuess: ['not interested'] };

  const box = (name: string) =>
    within(screen.getByRole('group', { name: 'Disqualified buckets' })).getByLabelText(name) as HTMLInputElement;

  it('ticks the buckets the backend guesses while nothing is chosen, and says they are guessed', async () => {
    await renderPanel(GUESSED);

    expect(box('Not interested').checked).toBe(true);
    expect(box('Hot').checked).toBe(false);
    expect(box('Warm').checked).toBe(false);
    expect(screen.getByText(/^Guessed from names like ‘not interested’ until you choose/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Save insights' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('turns the guess into an explicit list on the first click, starting from the guessed set', async () => {
    await renderPanel(GUESSED);

    fireEvent.click(box('Warm'));

    expect(box('Not interested').checked).toBe(true);
    expect(box('Warm').checked).toBe(true);
    expect(screen.queryByText(/Guessed from names like/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Use guess for disqualified buckets' })).toBeTruthy();
    await save();
    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual([
      'not interested',
      'warm',
    ]);
  });

  it('unticking a guessed box keeps the rest of the guess, and the last one is "none"', async () => {
    await renderPanel({ ...GUESSED, insightDisqualifiedGuess: ['not interested', 'warm'] });

    fireEvent.click(box('Warm'));
    expect(box('Not interested').checked).toBe(true);
    expect(box('Warm').checked).toBe(false);

    fireEvent.click(box('Not interested'));
    expect(screen.getByText('No bucket counts as disqualified.')).toBeTruthy();
    await save();
    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual([]);
  });

  it('omits disqualifiedBuckets on a save while on the guess, never sending the guess as a list', async () => {
    await renderPanel(GUESSED);

    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    await save();

    expect(box('Not interested').checked).toBe(true);
    expect(patched().insightConfig).not.toHaveProperty('disqualifiedBuckets');
  });

  it('returns to the ticked guess with "Use guess", and a save then omits the key', async () => {
    await renderPanel({ ...GUESSED, insightConfig: { disqualifiedBuckets: ['warm'] } });

    expect(box('Warm').checked).toBe(true);
    expect(box('Not interested').checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Use guess for disqualified buckets' }));

    expect(box('Warm').checked).toBe(false);
    expect(box('Not interested').checked).toBe(true);
    await save();
    expect(patched().insightConfig).not.toHaveProperty('disqualifiedBuckets');
  });

  it('keeps today’s behaviour when the backend sends no guess', async () => {
    await renderPanel(SORTED);

    expect(box('Not interested').checked).toBe(false);
    expect(box('Hot').checked).toBe(false);
    expect(screen.getByText(/Guessed from names like ‘not interested’ until you choose/)).toBeTruthy();

    fireEvent.click(box('Warm'));
    await save();
    expect((patched().insightConfig as Record<string, unknown>).disqualifiedBuckets).toEqual(['warm']);
  });

  it('shows a MEMBER the guessed buckets by name, marked as guessed', async () => {
    await renderPanel(GUESSED, false);

    const row = screen.getByText('Disqualified').parentElement!;
    expect(within(row).getByText('Not interested')).toBeTruthy();
    expect(within(row).getByText('Guessed')).toBeTruthy();
    expect(within(row).queryByText('Warm')).toBeNull();
  });

  it('shows a MEMBER the old sentence when the backend sends no guess', async () => {
    await renderPanel(SORTED, false);

    const row = screen.getByText('Disqualified').parentElement!;
    expect(within(row).getByText(/Guessed from names like ‘not interested’/)).toBeTruthy();
    expect(within(row).queryByText('Not interested')).toBeNull();
  });

  it('shows no bucket controls on a campaign that does not sort its leads', async () => {
    await renderPanel();

    expect(screen.queryByRole('list', { name: 'Bucket order' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Disqualified buckets' })).toBeNull();
  });

  it('stops adding themes at thirty', async () => {
    await renderPanel({
      insightConfig: {
        themes: Array.from({ length: 30 }, (_, i) => ({
          id: `t-${i}`,
          label: `Theme ${i}`,
          keywords: [`word${i}`],
          action: false,
        })),
      },
    });

    expect(screen.getByText('30 of 30')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add theme' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('refuses a twenty-first keyword and a keyword over sixty characters, and says why', async () => {
    await renderPanel({
      insightConfig: {
        themes: [
          {
            id: 'bulk',
            label: 'Bulk',
            keywords: Array.from({ length: 20 }, (_, i) => `kw${i}`),
            action: false,
          },
        ],
      },
    });
    const box = screen.getByLabelText('Theme 1 keywords');

    fireEvent.change(box, { target: { value: 'one more' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByText('A theme takes at most 20 keywords.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove keyword kw0' }));
    fireEvent.change(box, { target: { value: 'x'.repeat(61) } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByText('Keep a keyword to 60 characters.')).toBeTruthy();

    // Sixty is allowed.
    fireEvent.change(box, { target: { value: 'y'.repeat(60) } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await save();
    const [theme] = (patched().insightConfig as { themes: { keywords: string[] }[] }).themes;
    expect(theme!.keywords).toHaveLength(20);
    expect(theme!.keywords).toContain('y'.repeat(60));
    expect(theme!.keywords).not.toContain('one more');
  });

  it('caps a theme name at sixty characters, and refuses a longer stored one', async () => {
    await renderPanel({
      insightConfig: {
        themes: [{ id: 'long', label: 'n'.repeat(61), keywords: ['long'], action: false }],
      },
    });

    expect(screen.getByLabelText('Theme 1 name').getAttribute('maxLength')).toBe('60');
    fireEvent.click(screen.getByLabelText('Action list'));
    await save();

    expect(patches()).toHaveLength(0);
    expect(screen.getByText('Keep a theme name to 60 characters.')).toBeTruthy();
  });

  it('lets the upload window run to 24:00 and no later', async () => {
    await renderPanel();

    fireEvent.change(screen.getByLabelText('Uploads expected from'), { target: { value: '22' } });
    const until = screen.getByLabelText('Uploads expected until') as HTMLSelectElement;
    const hours = [...until.options].map((o) => Number(o.value));
    expect(Math.max(...hours)).toBe(24);
    expect(Math.min(...hours)).toBe(1);

    fireEvent.change(until, { target: { value: '24' } });
    await save();

    expect((patched().insightConfig as { uploadWindow: unknown }).uploadWindow).toEqual({
      startHour: 22,
      endHour: 24,
    });
  });

  it('gives two new themes of one name distinct ids', async () => {
    await renderPanel();

    for (const n of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: 'Add theme' }));
      fireEvent.change(screen.getByLabelText(`Theme ${n} name`), { target: { value: 'Refunds' } });
      const keywords = screen.getByLabelText(`Theme ${n} keywords`);
      fireEvent.change(keywords, { target: { value: `refund ${n}` } });
      fireEvent.keyDown(keywords, { key: 'Enter' });
    }
    await save();

    const ids = (patched().insightConfig as { themes: { id: string }[] }).themes.map((t) => t.id);
    expect(ids).toEqual(['refunds', 'refunds-2']);
  });

  it('shows the server’s refusal under the panel', async () => {
    await renderPanel();
    api.mockImplementation(async (_path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') {
        throw new ApiError('VALIDATION_ERROR', 'Theme ids must be unique.', 400);
      }

      return {};
    });

    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    await save();

    expect(screen.getByRole('alert').textContent).toContain('Theme ids must be unique.');
  });

  it('keeps Save disabled until something changes', async () => {
    await renderPanel();

    expect(
      (screen.getByRole('button', { name: 'Save insights' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    expect(
      (screen.getByRole('button', { name: 'Save insights' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('renders read-only for a MEMBER', async () => {
    await renderPanel(
      {
        insightConfig: {
          themes: [
            { id: 'bulk', label: 'Bulk order', keywords: ['wholesale', 'bulk order'], action: true },
          ],
          uploadWindow: { startHour: 9, endHour: 11 },
          dailySummary: { enabled: true, hour: 20 },
        },
      },
      false,
    );

    expect(screen.getByText('Bulk order')).toBeTruthy();
    expect(screen.getByText('wholesale')).toBeTruthy();
    expect(screen.getByText('09:00–11:00')).toBeTruthy();
    expect(screen.getByText(/20:00/)).toBeTruthy();
    expect(screen.getByText('business_name')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('the Settings tab', () => {
  async function renderTab(over: Partial<Campaign>, canEdit = true) {
    const view = render(
      <SettingsTab campaign={over as Campaign} workspaceId="ws_1" canEdit={canEdit} onSaved={vi.fn()} />,
    );
    await settle();

    return view;
  }

  function headings(container: HTMLElement) {
    return [...container.querySelectorAll('section > header h2')].map((h) => h.textContent);
  }

  it('keeps the existing panels and puts Insights last, on a draft', async () => {
    const { container } = await renderTab(campaign({ status: 'DRAFT' }));

    const titles = headings(container);
    expect(titles).toContain('Basics');
    expect(titles).toContain('Dialing window');
    expect(titles).toContain('Lead buckets');
    expect(titles.at(-1)).toBe('Insights');
    expect(screen.getByRole('button', { name: /save settings/i })).toBeTruthy();
  });

  it('puts Insights last on a locked campaign and for a MEMBER', async () => {
    const locked = await renderTab(campaign({ status: 'COMPLETED' }));
    expect(headings(locked.container).at(-1)).toBe('Insights');
    cleanup();

    const member = await renderTab(campaign({ status: 'RUNNING' }), false);
    expect(headings(member.container).at(-1)).toBe('Insights');
    expect(screen.queryByRole('button', { name: 'Save insights' })).toBeNull();
  });

  it('saves insights alone, without the settings form’s fields', async () => {
    await renderTab(campaign({ status: 'DRAFT' }));

    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    await save();

    expect(Object.keys(patched())).toEqual(['insightConfig']);
  });

  it('leaves insights out of the settings form’s save, and does not dirty the panel', async () => {
    await renderTab(
      campaign({
        status: 'DRAFT',
        insightConfig: { themes: [], dailySummary: { enabled: true, hour: 19 } },
      }),
    );

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Q4 outreach' } });
    expect(
      (screen.getByRole('button', { name: 'Save insights' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    const body = patched();
    expect(body.name).toBe('Q4 outreach');
    expect(body).not.toHaveProperty('insightConfig');
  });

  it('keeps the settings form’s unsaved edits when Insights saves and the campaign is re-read', async () => {
    const draft = campaign({ status: 'DRAFT' });
    const onSaved = vi.fn();
    const view = render(<SettingsTab campaign={draft} workspaceId="ws_1" canEdit onSaved={onSaved} />);
    await settle();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Q4 outreach' } });
    fireEvent.click(screen.getByLabelText('Send a day-end summary'));
    await save();

    expect(Object.keys(patched())).toEqual(['insightConfig']);
    expect(onSaved).toHaveBeenCalledTimes(1);

    // What the page does next: re-read the campaign and hand the tab a new
    // object carrying the saved insights.
    view.rerender(
      <SettingsTab
        campaign={{ ...draft, insightConfig: { dailySummary: { enabled: true, hour: 20 } } }}
        workspaceId="ws_1"
        canEdit
        onSaved={onSaved}
      />,
    );
    await settle();

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Q4 outreach');
    api.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();
    expect(patched().name).toBe('Q4 outreach');
  });

  it('degrades to one sentence on an older backend and leaves the rest alone', async () => {
    await renderTab(base({ status: 'DRAFT' }));

    expect(screen.getByText('Insights settings need a newer server.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /save settings/i })).toBeTruthy();
  });
});
