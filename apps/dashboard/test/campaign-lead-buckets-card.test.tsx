import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Campaign, CampaignStatus } from '@/lib/types';

/**
 * The lead-bucket settings card.
 *
 * It saves on its own rather than through the settings form beside it, and
 * that is the point: these two fields are accepted in EVERY status, including
 * the ones where the form itself renders read-only facts and offers no Save at
 * all. Folding them into the form would have made them editable exactly where
 * the form is, which is the opposite of the rule.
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

const { LeadBucketsCard } = await import('@/components/campaigns/lead-buckets-card');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: null,
    phoneNumber: null,
    phoneNumberIds: [],
    phoneNumbers: [],
    status: 'RUNNING',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 2,
    retryConcurrency: 0,
    retrySharePercent: 0,
    callbackEnabled: true,
    goalEnabled: false,
    // The follow-up lane, live since 2026-09-09. Zero follow-ups keeps these
    // fixtures describing what they always did: one conversation and no more.
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: null,
    leadBucketKey: null,
    wonBuckets: [],
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 10,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...over,
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Rendered, but not settled: what the card draws while the agent read is
 *  still in flight. */
function renderCardLoading(over: Partial<Campaign> = {}) {
  render(
    <LeadBucketsCard
      campaign={campaign(over)}
      workspaceId="ws_1"
      canEdit
      onSaved={vi.fn()}
    />,
  );
}

async function renderCard(over: Partial<Campaign> = {}, canEdit = true) {
  const onSaved = vi.fn();
  render(
    <LeadBucketsCard
      campaign={campaign(over)}
      workspaceId="ws_1"
      canEdit={canEdit}
      onSaved={onSaved}
    />,
  );
  await settle();

  return { onSaved };
}

function patched() {
  const call = api.mock.calls.find(([, init]) => (init as { method?: string })?.method === 'PATCH');
  expect(call, 'expected a PATCH').toBeTruthy();

  return (call![1] as { body: Record<string, unknown> }).body;
}

const KEYS = {
  variables: [],
  config: { extraction_config: { keys: [{ name: 'lead_stage' }, { name: 'budget' }] } },
};

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (path: string) => {
    if (path.includes('/agents/')) return KEYS;

    return {};
  });
});

afterEach(cleanup);

describe('LeadBucketsCard', () => {
  /** Every status, because membership is computed at read time: choosing a key
   *  re-reads history rather than changing what any call did. */
  it.each(['DRAFT', 'RUNNING', 'PAUSED', 'COMPLETED', 'STOPPED'] as CampaignStatus[])(
    'offers the controls while %s',
    async (status) => {
      await renderCard({ status });

      expect(screen.getByLabelText(/sort leads by/i)).toBeTruthy();
      expect(screen.getByRole('button', { name: /save lead buckets/i })).toBeTruthy();
    },
  );

  it('offers the agent’s extraction keys', async () => {
    await renderCard();

    const select = screen.getByLabelText(/sort leads by/i) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'lead_stage', 'budget']);
  });

  it('saves the key and the won buckets in one request', async () => {
    await renderCard();

    fireEvent.change(screen.getByLabelText(/sort leads by/i), { target: { value: 'lead_stage' } });
    fireEvent.change(screen.getByLabelText('Won buckets'), { target: { value: 'Hot' } });
    fireEvent.click(screen.getByRole('button', { name: /add/i }));
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched()).toEqual({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });
  });

  /**
   * The backend refuses a won bucket with no key to be a value of, so the card
   * clears them together rather than sending a body it knows will 400.
   */
  it('clears the won buckets along with the key', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    fireEvent.change(screen.getByLabelText(/sort leads by/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched()).toEqual({ leadBucketKey: null, wonBuckets: [] });
  });

  it('drops a chip the operator removes', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot', 'Warm'] });

    fireEvent.click(screen.getByRole('button', { name: /remove won bucket hot/i }));
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched().wonBuckets).toEqual(['Warm']);
  });

  it('says why a repeated bucket was not added', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    fireEvent.change(screen.getByLabelText('Won buckets'), { target: { value: 'hot' } });
    fireEvent.click(screen.getByRole('button', { name: /add/i }));

    expect(screen.getByRole('alert').textContent).toContain('already a won bucket');
  });

  /** Won buckets name values of the key, so there is nothing to name until one
   *  is chosen. The control is absent rather than present and useless. */
  it('offers no won buckets until a key is chosen', async () => {
    await renderCard();

    expect(screen.queryByLabelText('Won buckets')).toBeNull();
  });

  /**
   * A campaign with no agent has nothing declaring keys. Said plainly, with
   * the next step, rather than rendered as an empty select.
   */
  it('explains an empty list instead of offering one', async () => {
    await renderCard({ agentId: null, agent: null });

    expect(screen.getByText(/needs an agent/i)).toBeTruthy();
    expect(screen.queryByLabelText(/sort leads by/i)).toBeNull();
  });

  it('says so when the agent extracts nothing', async () => {
    api.mockImplementation(async () => ({ variables: [], config: null }));
    await renderCard();

    expect(screen.getByText(/does not extract anything yet/i)).toBeTruthy();
  });

  /** A key the agent no longer declares is kept and still selected — dropping
   *  it would silently re-point a working campaign at another answer. */
  it('keeps a stored key the agent no longer declares', async () => {
    await renderCard({ leadBucketKey: 'legacy_key' });

    expect((screen.getByLabelText(/sort leads by/i) as HTMLSelectElement).value).toBe('legacy_key');
  });

  it('reads as facts, with no controls, for a member', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] }, false);

    expect(screen.queryByRole('button', { name: /save lead buckets/i })).toBeNull();
    expect(screen.getByText('lead_stage')).toBeTruthy();
    expect(screen.getByText('Hot')).toBeTruthy();
  });

  /** The key list exists to populate a select a MEMBER is never shown, so
   *  fetching it is a request whose result nothing renders. */
  it('asks nothing of the agent for a member', async () => {
    await renderCard({ leadBucketKey: 'lead_stage' }, false);

    expect(api.mock.calls.some(([path]) => String(path).includes('/agents/'))).toBe(false);
  });

  /**
   * The buckets name values of the key. Carried across a key change they name
   * values of a key that cannot produce them, and the campaign reports as
   * having won nothing while the card still lists what it counts.
   */
  it('clears the won buckets when the key changes', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    fireEvent.change(screen.getByLabelText(/sort leads by/i), { target: { value: 'budget' } });

    expect(screen.queryByRole('button', { name: /remove won bucket hot/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched()).toEqual({ leadBucketKey: 'budget', wonBuckets: [] });
  });

  /**
   * The won-bucket control is chosen by the key, so drawing it before the
   * agent's answers land shows the free-text box to a key that pins answers —
   * and it is replaced by checkboxes a moment later.
   */
  it('offers no won buckets until the agent’s answers land', () => {
    api.mockImplementation(() => new Promise(() => {}));
    renderCardLoading({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    expect(screen.getByText(/loading the agent/i)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('Won buckets')).toBeNull();
  });

  /**
   * The two guards have to answer the same question. The key select survives a
   * re-fetch because it keys off `keys === null` rather than the loading flag —
   * the agent changing under a card that has already read one is a settings
   * save, not a first load — and a won-bucket block that vanished and came back
   * beside a select that did not would read as the card losing the operator's
   * list.
   */
  it('keeps both controls through a re-fetch, rather than half of them', async () => {
    const props = { workspaceId: 'ws_1', canEdit: true, onSaved: vi.fn() };
    const { rerender } = render(
      <LeadBucketsCard campaign={campaign({ leadBucketKey: 'lead_stage' })} {...props} />,
    );
    await settle();

    expect(screen.getByLabelText(/sort leads by/i)).toBeTruthy();
    expect(screen.getByLabelText('Won buckets')).toBeTruthy();

    // The agent was swapped on the settings form beside this card, so the key
    // list is read again — with the previous answers still on screen.
    api.mockImplementation(() => new Promise(() => {}));
    rerender(
      <LeadBucketsCard
        campaign={campaign({ agentId: 'agent_2', leadBucketKey: 'lead_stage' })}
        {...props}
      />,
    );

    expect(screen.getByLabelText(/sort leads by/i)).toBeTruthy();
    expect(screen.getByLabelText('Won buckets')).toBeTruthy();
  });

  it('reports a refusal without claiming the save landed', async () => {
    await renderCard({ leadBucketKey: 'lead_stage' });
    api.mockRejectedValueOnce(new ApiError('VALIDATION_ERROR', 'leadBucketKey is not one of…', 400));

    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(screen.getByRole('alert').textContent).toContain('leadBucketKey');
  });
});

/**
 * A key whose answers the agent pinned.
 *
 * The free-text box is the wrong control for one: the agent has already
 * written the list of what the field can come back as, and a typo against it
 * is silent — a won bucket matching nothing simply reports the campaign as
 * having won nothing, with the settings card still listing it.
 */
describe('a key with pinned answers', () => {
  const PINNED = {
    variables: [],
    config: {
      extraction_config: {
        keys: [
          { name: 'lead_stage', analytics: true, values: ['Hot', 'Warm', 'Cold'] },
          { name: 'interest', analytics: true, values: ['High', 'Low'] },
          { name: 'budget' },
        ],
      },
    },
  };

  beforeEach(() => {
    api.mockReset();
    api.mockImplementation(async (path: string) => {
      if (path.includes('/agents/')) return PINNED;

      return {};
    });
  });

  it('offers the pinned answers and no text box', async () => {
    await renderCard({ leadBucketKey: 'lead_stage' });

    expect(screen.getByRole('checkbox', { name: 'Hot' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Warm' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Cold' })).toBeTruthy();
    // The group itself is still named "Won buckets" — what must be gone is
    // the box that asked the operator to retype an answer the agent pinned.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^add$/i })).toBeNull();
  });

  it('ticks what the campaign already counts as won', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    expect((screen.getByRole('checkbox', { name: 'Hot' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Cold' }) as HTMLInputElement).checked).toBe(false);
  });

  /** The backend folds case at read time, so a bucket stored as `hot` is the
   *  same bucket as a pinned `Hot` — and a box left unticked beside a count
   *  that says otherwise would mark the wrong chip. */
  it('ticks a stored answer whatever its case', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['hot'] });

    expect((screen.getByRole('checkbox', { name: 'Hot' }) as HTMLInputElement).checked).toBe(true);
  });

  it('saves what was ticked', async () => {
    await renderCard({ leadBucketKey: 'lead_stage' });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Warm' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hot' }));
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched().wonBuckets).toEqual(['Warm', 'Hot']);
  });

  it('unticks a bucket back off the list', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot', 'Warm'] });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Hot' }));
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched().wonBuckets).toEqual(['Warm']);
  });

  /**
   * The rule the key picker already applies to a stored key the agent stopped
   * declaring: loading a page must never edit what it is showing. An answer
   * pinned last month and removed since is still counting real calls as won.
   */
  it('keeps a stored answer the key no longer pins, and lets it be removed', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot', 'Qualified'] });

    expect(screen.getByRole('button', { name: /remove won bucket qualified/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    // Untouched by a render — still won until somebody says otherwise.
    expect(patched().wonBuckets).toEqual(['Hot', 'Qualified']);
  });

  it('drops a stored answer the key no longer pins when it is removed', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot', 'Qualified'] });

    fireEvent.click(screen.getByRole('button', { name: /remove won bucket qualified/i }));
    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched().wonBuckets).toEqual(['Hot']);
  });

  /**
   * Pinned to pinned is the case a stray copy reads worst in: `Hot` is not one
   * of the new key's answers, so it would be drawn above the checkboxes as an
   * answer the agent *stopped* pinning — a claim about the agent's history
   * that nothing that happened supports.
   */
  it('clears the won buckets when one pinned key is swapped for another', async () => {
    await renderCard({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    fireEvent.change(screen.getByLabelText(/sort leads by/i), { target: { value: 'interest' } });

    expect(screen.queryByRole('button', { name: /remove won bucket hot/i })).toBeNull();
    expect((screen.getByRole('checkbox', { name: 'High' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: 'Low' }) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched()).toEqual({ leadBucketKey: 'interest', wonBuckets: [] });
  });

  /** Pinning answers is optional and the agent editor says so out loud, so a
   *  key that pins none has to keep the control it always had. */
  it('falls back to free text on a key that pins nothing', async () => {
    await renderCard({ leadBucketKey: 'budget' });

    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.getByLabelText('Won buckets')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^add$/i })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
