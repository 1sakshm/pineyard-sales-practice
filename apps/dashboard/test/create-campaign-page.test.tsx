import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readField, step, stubReactAria } from './helpers/time-field';
import type { Agent, PhoneNumber } from '@/lib/types';

/**
 * Creating a campaign, on a page.
 *
 * The one-field dialog this replaces created a draft and left every decision
 * that costs money — how many lines, how many redials, which hours — to be
 * discovered later on a settings form. A campaign is a configuration with
 * consequences, so it is configured where it is created.
 */

const AGENTS: Agent[] = [
  {
    id: 'a-1',
    name: 'Sales Bot',
    agent_type: 'outbound',
    status: 'active',
    voice: null,
    language: null,
    document_count: null,
    last_synced_at: null,
  },
];

const NUMBERS: PhoneNumber[] = [
  {
    id: 'n-1',
    did: '+14155550100',
    country_code: 'US',
    number_type: 'local',
    status: 'ASSIGNED',
    monthly_price_credits: '100',
    rented_at: null,
    next_renewal_at: null,
    past_due_since: null,
  },
  {
    id: 'n-2',
    did: '+14155550101',
    country_code: 'US',
    number_type: 'local',
    status: 'ASSIGNED',
    monthly_price_credits: '100',
    rented_at: null,
    next_renewal_at: null,
    past_due_since: null,
  },
];

/**
 * The chosen agent's own detail. The goal editor no longer fetches it — there
 * is nothing on that panel to keep in step with the agent — but choosing an
 * agent still loads it for the variable map, and a `null` resolving after the
 * test's own `act` is where the `act(...)` warning came from.
 */
const AGENT_DETAIL = {
  variables: [],
  config: { extraction_config: { keys: [{ name: 'budget' }, { name: 'timeline' }] } },
};

const push = vi.fn();
const api = vi.fn();
const workspace = { current: { id: 'ws-1', name: 'Alice Co', role: 'ADMIN' } };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, back: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: workspace.current }),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => api };
});

const { default: NewCampaignPage } = await import('@/app/(dash)/campaigns/new/page');

beforeEach(() => {
  push.mockReset();
  api.mockReset();
  workspace.current = { id: 'ws-1', name: 'Alice Co', role: 'ADMIN' };
  api.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return Promise.resolve({ id: 'c-1' });
    if (path.endsWith('/agents')) return Promise.resolve(AGENTS);
    if (path.endsWith('/phone-numbers?include=inbound_agent')) return Promise.resolve(NUMBERS);
    if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
    if (/\/agents\/[^/]+$/.test(path)) return Promise.resolve(AGENT_DETAIL);
    return Promise.resolve(null);
  });
});

afterEach(cleanup);
beforeAll(stubReactAria);

/** The time field named `label`: React Aria names both the group and the
 *  input inside it, and the segments live in the inner one. */
const timeField = (label: string) => screen.getAllByRole('group', { name: label }).at(-1)!;

async function renderPage() {
  await act(async () => {
    render(<NewCampaignPage />);
  });
}

const createButton = () => screen.getByRole('button', { name: /create draft/i });

/**
 * Everything the form refuses to submit without.
 *
 * Choosing the agent starts its own detail fetch, so this settles it before
 * returning: left in flight it resolves outside `act` and warns, and an
 * `act(...)` warning people learn to ignore is worse than none.
 */
/** Ticks one number in the multi-select and adds it to the rotation. */
function addNumber(did: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Add numbers' }));
  fireEvent.click(screen.getByRole('option', { name: new RegExp(did.replace('+', '\\+')) }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 number' }));
}

async function fillIn() {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Diwali outreach' } });
  fireEvent.click(screen.getByLabelText('Agent'));
  fireEvent.click(screen.getByRole('option', { name: /Sales Bot/ }));
  addNumber('+14155550100');
  await settle();
}

/** One turn of the microtask queue, inside `act`. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function submit() {
  await act(async () => {
    fireEvent.click(createButton());
  });
}

/** The body of the one POST this page makes. */
function postedBody(): Record<string, unknown> {
  const call = api.mock.calls.find(([, init]) => init?.method === 'POST');
  return (call?.[1] as { body: Record<string, unknown> }).body;
}

describe('the page', () => {
  /** Four sections, not five. "Campaign goal" was one of them, a switch and
   *  four knobs; the follow-ups have no settings of their own now, so what is
   *  left of them is a footnote on the calls-per-contact card. */
  it('is four numbered sections, in the order they are decided', async () => {
    await renderPage();

    expect(screen.getByText('1. Basics')).toBeTruthy();
    expect(screen.getByText('2. Dialing window')).toBeTruthy();
    expect(screen.getByText('3. Calls per contact')).toBeTruthy();
    expect(screen.getByText('4. Contacts')).toBeTruthy();
    expect(screen.queryByText(/campaign goal/i)).toBeNull();
  });

  /**
   * The policy sentence lives on the Follow-ups card, which owns three of the
   * four numbers it is computed from, and is live off all four — so it moves
   * as the retry box on the panel above it is typed.
   */
  it('states the whole policy on the Follow-ups card, and moves with the retry count', async () => {
    await renderPage();

    expect(screen.getByText(/A contact who never answers is called once in total/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Number of retries'), { target: { value: '2' } });
    fireEvent.blur(screen.getByLabelText('Number of retries'));

    expect(
      await screen.findByText(/up to 3 times in total: the first call plus 2 more/i),
    ).toBeTruthy();
  });

  /** The three-minute resume is switched off in the engine and no screen may
   *  promise it. It was the sentence's middle clause until 2026-09-09. */
  it('never promises a dropped call is picked back up in three minutes', async () => {
    await renderPage();

    expect(screen.queryByText(/picked back up after 3 minutes/i)).toBeNull();
  });

  /**
   * A new campaign follows nobody up unless somebody asks it to. The API's own
   * default is 2 — which is what existing campaigns hold — so the form has to
   * send 0 explicitly rather than omit the field.
   */
  it('defaults a new campaign to no follow-ups, and sends the three explicitly', async () => {
    await renderPage();

    expect(screen.getByLabelText(/Follow-ups after a partial conversation/i))
      .toHaveProperty('value', '0');

    await fillIn();
    await submit();

    expect(postedBody()).toMatchObject({
      maxGoalFollowUps: 0,
      followUpDelayHours: 24,
      maxDialsPerDay: 2,
    });
  });

  it('sends an edited follow-up budget', async () => {
    await renderPage();

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '3' },
    });

    await fillIn();
    await submit();

    expect(postedBody()).toMatchObject({ maxGoalFollowUps: 3 });
  });

  /**
   * Refused, never clamped. Two things stop it and both are wanted: the box
   * carries `min`/`max`, so the browser's own validation blocks the submit
   * before the handler runs, and `blocking` refuses it again for the values
   * native validation lets through. A campaign created at a number nobody
   * typed is the outcome neither may allow.
   *
   * The card's own message is unit-tested in
   * `test/campaign-follow-up-policy-card.test.tsx`; what is asserted here is
   * that the page does not post.
   */
  it('refuses a follow-up budget outside the range rather than clamping it', async () => {
    await renderPage();

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '16' },
    });
    await fillIn();
    await submit();

    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('says nothing is dialed yet', async () => {
    await renderPage();

    expect(screen.getByText(/This creates a draft\./)).toBeTruthy();
    expect(
      screen.getByText(/own page, once the draft exists/i),
    ).toBeTruthy();
  });

  it('opens on a working day rather than around the clock', async () => {
    await renderPage();

    expect(readField(timeField('Start time'))).toBe('09:00');
    expect(readField(timeField('End time'))).toBe('21:00');
    expect((screen.getByRole('combobox', { name: 'Timezone' }) as HTMLInputElement).value).toBe(
      'Asia/Kolkata',
    );
  });
});

describe('validation', () => {
  it('stays quiet until the first submit', async () => {
    await renderPage();

    expect(screen.queryByText('Give the campaign a name.')).toBeNull();
  });

  it('names every missing decision, and sends nothing', async () => {
    await renderPage();
    await submit();

    expect(screen.getByText('Give the campaign a name.')).toBeTruthy();
    expect(screen.getByText('Choose the agent that will make these calls.')).toBeTruthy();
    expect(screen.getByText('Choose at least one number to dial from.')).toBeTruthy();
    expect(screen.getByText('Fix the highlighted fields first.')).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  /** The same rule the Settings tab holds: a campaign that dials on no day
   *  never dials, and the API reads the empty list it would be sent as its
   *  opposite — every day. */
  it('refuses a week with no day ticked rather than creating one', async () => {
    await renderPage();
    await fillIn();
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      fireEvent.click(screen.getByRole('checkbox', { name: day }));
    }
    await submit();

    expect(screen.getByText('Choose at least one day, or the campaign never dials.')).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('refuses a backwards dialing window rather than saving one', async () => {
    await renderPage();
    await fillIn();
    // 21:00 stepped back below the 09:00 start.
    await step(timeField('End time'), 'hour', 'down', 13);
    await submit();

    expect(screen.getByText('The start time must be before the end time.')).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});

describe('slots reserved for retries', () => {
  it('is absent while the campaign places one call at a time', async () => {
    // With a single line there is nothing to divide, and a reservation of one
    // would be the whole campaign.
    await renderPage();

    expect(screen.queryByLabelText(/Slots reserved for retries/)).toBeNull();
  });

  it('appears once there is more than one line to share', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '2' } });

    expect(screen.getByLabelText(/Slots reserved for retries/)).toBeTruthy();
  });
});

describe('what it sends', () => {
  it('posts the whole configuration, not just a name', async () => {
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: '  Diwali leads  ' },
    });
    addNumber('+14155550101');
    await submit();

    expect(postedBody()).toEqual({
      name: 'Diwali outreach',
      // Outbound by default — the historical shape a new campaign holds unless
      // the operator chooses otherwise.
      type: 'OUTBOUND',
      description: 'Diwali leads',
      agentId: 'a-1',
      phoneNumberIds: ['n-1', 'n-2'],
      fromTime: '09:00',
      toTime: '21:00',
      timezone: 'Asia/Kolkata',
      // Every day: nobody restricted this campaign, and the API reads `[]` the
      // same way.
      dialDays: [0, 1, 2, 3, 4, 5, 6],
      // India by default: the ordinary upload here is ten digits with no +91.
      defaultCountry: 'IN',
      concurrencyLimit: 1,
      retryConcurrency: 0,
      retrySharePercent: 0,
      retryCount: 0,
      cooldownMinutes: 30,
      retryDelaysMinutes: [],
      // The follow-up lane, sent explicitly and defaulting to off: the API's
      // own default is 2, and a page that omitted the field would opt a new
      // campaign into follow-ups nobody asked for.
      maxGoalFollowUps: 0,
      followUpDelayHours: 24,
      maxDialsPerDay: 2,
      // Nothing from the three RETIRED goal fields, and the exhaustive body is
      // what enforces it. `goalEnabled`, `maxTotalDials` and
      // `immediateCallbackMinutes` are inert columns the API still accepts for
      // an older build's sake, and `goal` — the prose column they replaced —
      // has been absent longer. An accidental send of any of them would go
      // unnoticed, because the API answers 201 to all of it.
    });
  });

  /**
   * The share is on screen at ONE line too, because the value is sent at any
   * limit — a field hidden while still sent is a setting governing a campaign
   * with nothing on the page saying so. The fixture's limit is 1, which is
   * what makes this the case worth pinning.
   */
  it('sends a typed retry share, at one line', async () => {
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText(/retries. share, percent/i), { target: { value: '60' } });
    await submit();

    expect(postedBody().retrySharePercent).toBe(60);
  });

  it('sends an empty ladder on a flat cadence', async () => {
    // Not the rows left over from a look at the custom mode: an empty array
    // clears a stored ladder, where omitting it would keep one nobody can see.
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText('Number of retries'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Different gap each time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Same gap every time' }));
    await submit();

    expect(postedBody().retryDelaysMinutes).toEqual([]);
  });

  it('sends the ladder on a custom cadence', async () => {
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText('Number of retries'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Different gap each time' }));
    fireEvent.change(screen.getByLabelText('Retry 1 gap, minutes'), { target: { value: '45' } });
    await submit();

    expect(postedBody().retryDelaysMinutes).toEqual([45, 30]);
  });

  it('collapses the retry reservation to none when there is one line', async () => {
    // The control is hidden below two lines, so clamping to 1 would reserve
    // the campaign's only slot for retries — a setting nobody chose and
    // nobody can see to undo.
    await renderPage();
    await fillIn();
    fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText(/Slots reserved for retries/), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '1' } });
    await submit();

    expect(postedBody().concurrencyLimit).toBe(1);
    expect(postedBody().retryConcurrency).toBe(0);
  });

  it('opens the new draft on its contacts', async () => {
    await renderPage();
    await fillIn();
    await submit();

    expect(push).toHaveBeenCalledWith('/campaigns/c-1?tab=contacts');
  });
});

describe('while it creates', () => {
  /** What is typed after the press is not in the draft being created, so the
   *  form is held for the wait, and the wait is said. */
  it('says so and freezes the form until the answer', async () => {
    api.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return new Promise(() => {});
      if (path.endsWith('/agents')) return Promise.resolve(AGENTS);
      if (path.endsWith('/phone-numbers?include=inbound_agent')) return Promise.resolve(NUMBERS);
      if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
      if (/\/agents\/[^/]+$/.test(path)) return Promise.resolve(AGENT_DETAIL);
      return Promise.resolve(null);
    });
    await renderPage();
    await fillIn();
    await submit();

    const saying = screen.getByText(/creating the draft/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByLabelText('Name').closest('[inert]')).not.toBeNull();
  });
});

describe('when the server refuses', () => {
  it('says why, in words, and stays on the form', async () => {
    const { ApiError } = await import('@/lib/api');
    api.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        return Promise.reject(new ApiError('INSUFFICIENT_CREDITS', 'no credits', 402));
      }
      if (path.endsWith('/agents')) return Promise.resolve(AGENTS);
      if (path.endsWith('/phone-numbers?include=inbound_agent')) return Promise.resolve(NUMBERS);
      return Promise.resolve({ campaigns: [] });
    });

    await renderPage();
    await fillIn();
    await submit();

    // The one refusal whose remedy lives on another page.
    expect(screen.getByRole('link', { name: /billing/i })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('a member', () => {
  it('is told who can create a campaign rather than shown a form', async () => {
    workspace.current = { id: 'ws-1', name: 'Alice Co', role: 'MEMBER' };
    await renderPage();

    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByText(/Only workspace admins can create campaigns/)).toBeTruthy();
  });
});



/**
 * A campaign that never dials is not a dialing campaign with the boxes left
 * blank.
 *
 * The type is a live picker on this very page, so the branch reads `form.type`
 * — a panel that stayed on a saved value would keep drawing a retry ladder
 * under a control that now says INBOUND, and the payload built on the next
 * render would carry a schedule governing nothing.
 */
describe('creating a campaign that only answers', () => {
  /** The picker rows are radios; INBOUND additionally needs an inbound-enabled
   *  agent, which the fixture's agent is. */
  const chooseInbound = () =>
    fireEvent.click(screen.getByRole('radio', { name: /Inbound/ }));

  /* The page refuses an inbound campaign on an agent with no inbound face —
     the backend's own 422, caught before the request — so the fixture agent
     has to be able to answer for any of this to be reachable. */
  beforeEach(() => {
    AGENTS[0]!.inbound_enabled = true;
  });
  afterEach(() => {
    delete AGENTS[0]!.inbound_enabled;
  });

  it('drops every dialing section the moment the picker says INBOUND', async () => {
    await renderPage();
    await fillIn();

    expect(screen.getByText('2. Dialing window')).toBeTruthy();

    await act(async () => {
      chooseInbound();
    });

    expect(screen.queryByText(/Dialing window/)).toBeNull();
    expect(screen.queryByText(/Calls per contact/)).toBeNull();
    expect(screen.queryByText(/Contacts/)).toBeNull();
  });

  /**
   * A form that jumps from "1." to "4." is a form that looks broken — and one
   * numbered section is not a sequence either. Basics is all that survives
   * (the numbers picker is inside it), so it loses its ordinal rather than
   * standing alone as a lone "1.".
   */
  it('drops the numbering rather than leaving a lone step 1', async () => {
    await renderPage();
    await fillIn();
    await act(async () => {
      chooseInbound();
    });

    expect(screen.getByText('Basics')).toBeTruthy();
    expect(screen.queryByText('1. Basics')).toBeNull();
  });

  it('sends no dialing settings at all', async () => {
    await renderPage();
    await fillIn();
    await act(async () => {
      chooseInbound();
    });
    await submit();

    const body = postedBody();
    expect(body.type).toBe('INBOUND');
    // Present, because they are what the campaign IS.
    expect(body.name).toBe('Diwali outreach');
    expect(body.agentId).toBe('a-1');
    expect(body.phoneNumberIds).toEqual(['n-1']);
    // Absent, every one. These columns would sit in the database describing a
    // schedule that governs nothing, and the next reader of that row would
    // believe it.
    for (const key of [
      'fromTime',
      'toTime',
      'timezone',
      'dialDays',
      'defaultCountry',
      'concurrencyLimit',
      'retryConcurrency',
      'retrySharePercent',
      'retryCount',
      'cooldownMinutes',
      'retryDelaysMinutes',
      'maxGoalFollowUps',
      'followUpDelayHours',
      'maxDialsPerDay',
    ]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  /**
   * The blocking rule has to follow the controls off the screen.
   *
   * The dialing boxes are gone, so their values are whatever the form was
   * initialised with — and a validation that still read them would refuse a
   * create over a control the operator cannot see or fix.
   */
  it('creates without a dialing window the operator was never shown', async () => {
    await renderPage();
    await fillIn();
    await act(async () => {
      chooseInbound();
    });
    await submit();

    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
  });

  it('keeps every dialing section for a BOTH campaign, which still dials', async () => {
    await renderPage();
    await fillIn();
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Both/ }));
    });

    expect(screen.getByText('2. Dialing window')).toBeTruthy();
    expect(screen.getByText('3. Calls per contact')).toBeTruthy();
  });
});
