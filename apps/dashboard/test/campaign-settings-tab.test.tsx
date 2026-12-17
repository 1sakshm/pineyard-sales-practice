import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Campaign, CampaignStatus } from '@/lib/types';

/**
 * The status-shaped settings tab.
 *
 * The claims worth a test are the ones a render cannot show: that each status
 * gets the shape whose payload the API will actually accept, that a
 * mid-campaign save carries exactly the keys the API names, and that lowering
 * the retry budget says what pressing Save will do to the contacts already
 * past it.
 *
 * A form offering a field the status forbids is not a cosmetic fault — the
 * refusal arrives as a 400 naming fields the operator never touched.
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

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { SettingsTab } = await import('@/app/(dash)/campaigns/[id]/settings-tab');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: 'pn_1',
    phoneNumber: { id: 'pn_1', did: '+14155550100' },
    phoneNumberIds: ['pn_1'],
    phoneNumbers: [{ id: 'pn_1', did: '+14155550100' }],
    status: 'DRAFT',
    description: 'Diwali list',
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
    // The follow-up lane, live since 2026-09-09. Zero follow-ups keeps these
    // fixtures describing what they always did: one conversation and no more.
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: null,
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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderTab(over: Partial<Campaign> = {}, canEdit = true) {
  const onSaved = vi.fn();
  /** What the page holds so Start can commit this form before it navigates. */
  const registered: { save: (() => Promise<boolean>) | null } = { save: null };

  render(
    <SettingsTab
      campaign={campaign(over)}
      workspaceId="ws_1"
      canEdit={canEdit}
      onSaved={onSaved}
      onRegisterSave={(save) => {
        registered.save = save;
      }}
    />,
  );
  await settle();

  return { onSaved, registered };
}

/** The body of the one PATCH this tab sent. */
function patched() {
  const call = api.mock.calls.find(([, init]) => (init as { method?: string })?.method === 'PATCH');
  expect(call, 'expected a PATCH').toBeTruthy();

  return (call![1] as { body: Record<string, unknown> }).body;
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

/**
 * Make a form dirty without disturbing what the case is about.
 *
 * Save is disabled while a VALID form has nothing to save, so a case that
 * renders and presses Save has to make an edit first, the way a reader would.
 * The field each helper nudges is one no case using it asserts, so what is
 * pinned is still "what this form sends for this campaign" rather than the
 * edit itself.
 */
const touchDraft = () =>
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'touched' } });

const touchMid = () =>
  fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '6' } });

describe('a draft', () => {
  it('edits everything, and sends the draft payload', async () => {
    await renderTab();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Q4 outreach' } });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    const body = patched();
    expect(body.name).toBe('Q4 outreach');
    expect(body.phoneNumberIds).toEqual(['pn_1']);
    expect(body.concurrencyLimit).toBe(2);
    // The draft shape is the only one that may carry these at all.
    expect(body).toHaveProperty('agentId');
    expect(body).toHaveProperty('timezone');
  });

  /**
   * The split of the reserved slots rides on the draft body like the
   * reservation itself. Worth its own assertion because the field is a floor
   * and not a ceiling: a value that never reached the API would show up only
   * as retries moving slower than the operator set them to, which reads as a
   * busy hour rather than as a dropped field.
   */
  it('opens on the stored retry share, and sends it with the draft', async () => {
    await renderTab({ retryConcurrency: 1, retrySharePercent: 60 });

    const share = screen.getByLabelText(/retries. share, percent/i) as HTMLInputElement;
    expect(share.value).toBe('60');

    fireEvent.change(share, { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().retrySharePercent).toBe(40);
  });

  /**
   * With nothing reserved the field is still the operator's only bound on a
   * herd of promises, and `retryConcurrency` defaults to 0 — so a form that
   * hid it there would hide it from almost every campaign, and a derivation
   * that collapsed it would throw the setting away on save.
   */
  it('offers the share with nothing reserved, and does not discard it', async () => {
    await renderTab({ retryConcurrency: 0, retrySharePercent: 60 });

    const share = screen.getByLabelText(/retries. share, percent/i) as HTMLInputElement;
    expect(share.value).toBe('60');

    touchDraft();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().retrySharePercent).toBe(60);
  });

  /**
   * The days ride on the draft body like every other window field. Worth its
   * own assertion because `dialDays` is the one the API defaults for you: a
   * body that dropped it would save cleanly and quietly widen the week.
   */
  it('sends the calling days with the rest of the draft', async () => {
    await renderTab();

    touchDraft();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().dialDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  /**
   * `[]` and the full seven are one state to the API — no restriction — so the
   * form shows the seven boxes ticked for both and sends the explicit list.
   * Loading `[]` as seven empty boxes would show every campaign created before
   * this field existed as dialing on no day at all.
   */
  it('loads a stored empty week as every day, and saves the seven', async () => {
    await renderTab({ dialDays: [] });

    for (const day of ['Monday', 'Saturday', 'Sunday']) {
      expect((screen.getByRole('checkbox', { name: day }) as HTMLInputElement).checked).toBe(true);
    }

    touchDraft();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().dialDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  /**
   * The case the `[]`-is-every-day reading must not swallow: a week somebody
   * actually restricted is loaded as itself and saved as itself. Without it,
   * a form that widened every campaign back to seven days would still pass
   * the two tests above.
   */
  it('loads and saves a restricted week as itself', async () => {
    await renderTab({ dialDays: [1, 2, 3, 4, 5] });

    expect((screen.getByRole('checkbox', { name: 'Monday' }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole('checkbox', { name: 'Sunday' }) as HTMLInputElement).checked).toBe(
      false,
    );

    touchDraft();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().dialDays).toEqual([1, 2, 3, 4, 5]);
  });

  /**
   * A campaign that dials on no day never dials, and the API cannot even hold
   * that — an empty list there means every day — so the form must not be able
   * to save the week the backend would read as its opposite.
   */
  it('refuses to save with no day ticked, and says which field', async () => {
    await renderTab();

    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      fireEvent.click(screen.getByRole('checkbox', { name: day }));
    }
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(screen.getByText(/Choose at least one day, or the campaign never dials\./)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });

  it('says nothing about locks — nothing has been dialed', async () => {
    await renderTab();

    expect(screen.queryByText(/settings are locked/i)).toBeNull();
    expect(screen.queryByText('Locked')).toBeNull();
  });

  it('points at the CSV uploader as the other way the variable map gets filled', async () => {
    await renderTab();

    expect(screen.getByText(/Uploading a CSV from the Contacts tab/i)).toBeTruthy();
  });

  /**
   * The map is editable by hand on a draft.
   *
   * The importer writes it on upload, and that is the common path — but it is
   * the one setting an operator routinely gets slightly wrong on the first
   * pass, and re-uploading a spreadsheet to correct one variable name is a
   * re-import rather than a correction.
   */
  it('edits the variable map by hand and sends it with the rest of the form', async () => {
    await renderTab({ variableMap: { city: 'lead_city' } });

    fireEvent.change(screen.getByLabelText(/uploaded column 1/i), { target: { value: 'Town' } });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    // Keyed by the LOWER-CASED heading: that is how the importer stored the
    // column, and it is what the dispatcher resolves the map against.
    expect(patched().variableMap).toEqual({ town: 'lead_city' });
  });

  it('offers the chosen agent’s declared variables in the picker', async () => {
    api.mockImplementation(async (path: string) => {
      if (path.endsWith('/agents/agent_1')) return { variables: ['first_name'], config: null };
      if (path.endsWith('/agents')) return [];
      if (path.endsWith('/phone-numbers?include=inbound_agent')) return [];
      if (path.endsWith('/campaigns?include=none')) return { campaigns: [] };

      return {};
    });
    await renderTab({ variableMap: { city: 'lead_city' } });

    const picker = screen.getByLabelText(/agent variable 1/i) as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => o.value)).toContain('first_name');
  });

  /** Emptied to nothing sends `null`, which CLEARS the mapping and returns the
   *  campaign to the agent's own declared variables. `{}` would stop the agent
   *  receiving anything at all. */
  it('sends null when the last mapping row is removed', async () => {
    await renderTab({ variableMap: { city: 'lead_city' } });

    fireEvent.click(screen.getByRole('button', { name: /remove mapping 1/i }));
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched().variableMap).toBeNull();
  });

  it('refuses to save a half-filled mapping row, and says which', async () => {
    await renderTab();

    fireEvent.change(screen.getByLabelText(/uploaded column 1/i), { target: { value: 'city' } });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(screen.getByText(/Choose the agent variable this column fills/i)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });

  it('refuses to save an inbound draft with no agent, and names the fix', async () => {
    // The backend refuses this with a 422 (an inbound-facing type needs an
    // agent with an inbound face, and no agent has none); the form must say
    // so before the save rather than after it, with a sentence about the agent.
    await renderTab({ type: 'INBOUND', agentId: null, agent: null });
    touchDraft();

    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(screen.getByText(/choose an agent with inbound on/i)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });

  it('refuses to save with no number to dial from, and says which field', async () => {
    await renderTab({ phoneNumberIds: [], phoneNumbers: [], phoneNumberId: null });

    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(screen.getByText(/at least one number/i)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });
});

describe.each(['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'] as CampaignStatus[])('a %s campaign', (status) => {
  it('locks the configuration but keeps the calls-per-contact editable', async () => {
    await renderTab({ status });

    expect(
      screen.getByText(
        /only affect calls that have not been placed yet/i,
      ),
    ).toBeTruthy();
    // The configuration is a fact, not a field.
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByLabelText('Number of retries')).toBeTruthy();
  });

  /**
   * Exactly seven fields: the retry settings, the two pacing knobs, the
   * retries' share and the rotation. Exhaustive rather than a spot check
   * because the gate refuses fields that CHANGE — a key that rides along and
   * happens to match today is a 400 on the day it stops matching — and because
   * the inert goal columns this build has no controls behind would otherwise
   * keep being written for nothing.
   */
  it('sends exactly the seven fields the API accepts', async () => {
    await renderTab({ status });

    touchMid();
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(Object.keys(patched()).sort()).toEqual([
      'concurrencyLimit',
      'cooldownMinutes',
      'followUpDelayHours',
      'maxDialsPerDay',
      'maxGoalFollowUps',
      'phoneNumberIds',
      'retryConcurrency',
      'retryCount',
      'retryDelaysMinutes',
      'retrySharePercent',
    ]);
    for (const key of [
      'goal',
      'goalEnabled',
      'maxTotalDials',
      'immediateCallbackMinutes',
    ]) {
      expect(key in patched()).toBe(false);
    }
  });

  /**
   * The two settings this shape gained. Both are re-read by the dispatcher on
   * its next pass, so neither contradicts a call already placed — which is
   * what makes them editable here and the agent not.
   */
  it('edits how many calls run at once, and sends the new number', async () => {
    await renderTab({ status });

    fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(patched().concurrencyLimit).toBe(6);
  });

  /**
   * The retries' share sits in the Pace panel beside the two knobs it divides,
   * and goes out with the same Save — exactly as the draft form carries it.
   * It used to be a card of its own below the form with its own button, which
   * put one pacing setting under a different Save from the other two, on the
   * one shape where an operator is re-pacing a live campaign in a hurry.
   */
  it('carries the retries’ share inside the Pace panel, and sends it with the rest', async () => {
    const { onSaved } = await renderTab({ status, retryConcurrency: 2, retrySharePercent: 60 });

    const pace = screen.getByRole('heading', { name: 'Pace' }).closest('section');
    expect(pace).toBeTruthy();

    const share = within(pace!).getByLabelText(/retries. share, percent/i) as HTMLInputElement;
    expect(share.value).toBe('60');
    // Right after the reservation, which is what the hint refers to.
    const reservation = within(pace!).getByLabelText('Slots reserved for retries');
    expect(reservation.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(pace!).getByText(/at least 2 of them/)).toBeTruthy();

    // No second Save: the field is on the form now.
    expect(screen.queryByRole('button', { name: /save share/i })).toBeNull();

    fireEvent.change(share, { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(patched().retrySharePercent).toBe(40);
    expect(patched().concurrencyLimit).toBe(2);
    expect(onSaved).toHaveBeenCalled();
  });

  /** An emptied box is 0, never NaN: an unreadable box must not become a
   *  payload field, and the browser's own min/max check does not cover empty. */
  it('sends the retries’ share as 0 when its box is emptied, never as nothing', async () => {
    await renderTab({ status, retrySharePercent: 60 });

    fireEvent.change(screen.getByLabelText(/retries. share, percent/i), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(patched().retrySharePercent).toBe(0);
  });

  it('offers the number rotation, and sends what it holds', async () => {
    await renderTab({ status });

    expect(screen.getByText('Numbers to dial from')).toBeTruthy();

    touchMid();
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(patched().phoneNumberIds).toEqual(['pn_1']);
  });

  /**
   * The client-side mirror of `CAMPAIGN_NEEDS_PHONE_NUMBER`. Left to the API,
   * this is a 409 after a save; caught here it is a sentence beside the
   * control, and the builder's omission rule means the request would have
   * silently dropped the field rather than carrying the mistake.
   */
  it('refuses to save with no number left to dial from, and says which field', async () => {
    await renderTab({ status });

    fireEvent.click(screen.getByRole('button', { name: /remove number 1/i }));
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(screen.getByText(/at least one number/i)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH'))
      .toBe(false);
  });

  /** There is no switch to turn off. The follow-ups move with the retry
   *  count, which this form does edit. */
  it('offers no follow-up switch, and moves the sentence with the retry count', async () => {
    await renderTab({ status, retryCount: 1 });

    expect(screen.queryByRole('switch', { name: /follow up until/i })).toBeNull();
    expect(screen.getByText(/up to 2 times in total/i)).toBeTruthy();
  });

  /**
   * The follow-up lane's three, editable mid-campaign for the reason the
   * pacing knobs are: the dispatcher re-reads all three on its next pass, so
   * each describes calls that have NOT been placed.
   */
  it('edits the follow-up budget inside the Pace panel and sends it', async () => {
    await renderTab({ status, maxGoalFollowUps: 2, followUpDelayHours: 24, maxDialsPerDay: 2 });

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText(/Wait before a follow-up/i), {
      target: { value: '48' },
    });
    fireEvent.change(screen.getByLabelText(/Max calls per contact per day/i), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(patched()).toMatchObject({
      maxGoalFollowUps: 1,
      followUpDelayHours: 48,
      maxDialsPerDay: 3,
    });
  });

  /** Lowering the follow-up budget sweeps contacts already waiting on a
   *  follow-up it no longer covers — server-side and immediate, exactly as
   *  lowering the retry budget does, so it is said before the click. */
  it('warns before saving a lowered follow-up budget', async () => {
    await renderTab({ status, maxGoalFollowUps: 3 });

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '1' },
    });
    await settle();

    expect(screen.getByText(/waiting on follow-up #2 or later/i)).toBeTruthy();
  });
});

/**
 * The follow-up boxes refuse an out-of-range or empty value rather than
 * clamping it. Until 2026-09-09 the draft and Pace forms showed the range
 * error and saved the clamped number anyway — and an emptied budget box was
 * read as 0, which is a save that sweeps every contact waiting on a follow-up.
 */
describe('the follow-up boxes', () => {
  /** An emptied box, not an out-of-range number: the boxes carry `max`, so
   *  the browser's own validation stops a 16 before the handler runs, and an
   *  empty box is the one bad value that reaches it. */
  it('refuses to save a draft with an emptied budget box, and says which field', async () => {
    await renderTab({ status: 'DRAFT', maxGoalFollowUps: 2 });

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(screen.getByText(/Follow-ups must be between 0 and 15\./)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });

  it('refuses to save an emptied budget box mid-campaign, rather than reading it as zero', async () => {
    await renderTab({ status: 'RUNNING', maxGoalFollowUps: 2 });

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(screen.getByText(/Follow-ups must be between 0 and 15\./)).toBeTruthy();
    expect(api.mock.calls.some(([, init]) => (init as { method?: string })?.method === 'PATCH')).toBe(
      false,
    );
  });
});

/**
 * The API that sends the three follow-up fields deploys minutes AFTER this
 * app does, so for those minutes every campaign arrives without them. The
 * error boundary is at the `(dash)` route group, and the one time a new field
 * was typed required (#41) it blanked every campaign page in production.
 */
describe('a campaign from a backend that does not send the follow-up lane', () => {
  const ABSENT: Partial<Campaign> = {
    maxGoalFollowUps: undefined,
    followUpDelayHours: undefined,
    maxDialsPerDay: undefined,
  };

  it('opens the draft form on the API defaults, never on "undefined"', async () => {
    await renderTab({ ...ABSENT, status: 'DRAFT' });

    expect(
      (screen.getByLabelText(/Follow-ups after a partial conversation/i) as HTMLInputElement).value,
    ).toBe('2');
    expect((screen.getByLabelText(/Wait before a follow-up/i) as HTMLInputElement).value).toBe('24');
    expect(
      (screen.getByLabelText(/Max calls per contact per day/i) as HTMLInputElement).value,
    ).toBe('2');
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
  });

  it('opens the Pace panel the same way', async () => {
    await renderTab({ ...ABSENT, status: 'RUNNING' });

    expect(
      (screen.getByLabelText(/Follow-ups after a partial conversation/i) as HTMLInputElement).value,
    ).toBe('2');
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
  });

  /** Absent is a fact about the deployment, not about the campaign, and the
   *  read-only shape says so instead of rendering a number nobody stored. */
  it('says the read-only values were not sent, and promises no cap it cannot read', async () => {
    await renderTab({ ...ABSENT, status: 'COMPLETED' });

    expect(screen.getAllByText('Not sent by this build').length).toBe(3);
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
    expect(document.body.textContent).not.toMatch(/a day/);
  });
});

describe('lowering the retry budget', () => {
  it('says what saving will do to the contacts already past the new ceiling', async () => {
    await renderTab({ status: 'PAUSED', retryCount: 4 });

    const count = screen.getByLabelText('Number of retries');
    fireEvent.change(count, { target: { value: '1' } });
    fireEvent.blur(count);
    await settle();

    const warning = screen.getByText(/waiting on an attempt above 1/i);
    expect(warning).toBeTruthy();
    // The exception is the half an operator must not miss.
    expect(warning.textContent).toMatch(/callback/i);
  });

  it('says nothing when the budget is raised', async () => {
    await renderTab({ status: 'PAUSED', retryCount: 2 });

    const count = screen.getByLabelText('Number of retries');
    fireEvent.change(count, { target: { value: '5' } });
    fireEvent.blur(count);
    await settle();

    expect(screen.queryByText(/marked skipped/i)).toBeNull();
  });
});

/**
 * The retry share is accepted in EVERY status — it re-paces the next claim and
 * contradicts no call already placed. Both forms carry it in their own body
 * now, so the card that saves it alone is left only on the locked shape, which
 * has no form at all.
 */
describe.each(['COMPLETED', 'STOPPED'] as CampaignStatus[])(
  'the retry share on a %s campaign',
  (status) => {
    it('opens on the stored value and saves it alone', async () => {
      const { onSaved } = await renderTab({ status, retryConcurrency: 2, retrySharePercent: 60 });

      const share = screen.getByLabelText(/retries. share, percent/i) as HTMLInputElement;
      expect(share.value).toBe('60');

      fireEvent.change(share, { target: { value: '40' } });
      fireEvent.click(screen.getByRole('button', { name: /save share/i }));
      await settle();

      // Alone: a body carrying a locked field alongside it would be refused
      // whatever this field said.
      expect(patched()).toEqual({ retrySharePercent: 40 });
      expect(onSaved).toHaveBeenCalled();
    });
  },
);

describe.each(['COMPLETED', 'STOPPED'] as CampaignStatus[])('a %s campaign', (status) => {
  it('is read-only, and explains each lock rather than greying a control', async () => {
    await renderTab({ status });

    expect(screen.getByText('Campaign settings are locked after the campaign starts.')).toBeTruthy();
    // The configuration offers no save of its own. The two cards below each
    // have one, and they are the deliberate exceptions on this shape: the
    // lead buckets because they re-read history rather than changing what any
    // call did, the retries' share because it re-paces only a claim that has
    // not happened yet. Both are accepted in every status.
    expect(screen.queryByRole('button', { name: /save settings/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /save retry settings/i })).toBeNull();
    expect(screen.getByText(/Switching mid-run would change what people hear/i)).toBeTruthy();
    expect(screen.getByText(/number shown on the recipient/i)).toBeTruthy();
  });

  /**
   * Callbacks are always on now, so there is nothing to state and nothing to
   * set. A row saying so would be a row about a setting that no longer exists,
   * and a stored `false` is not reachable any more either.
   *
   * Asserted over **everything the tab renders** rather than against a handful
   * of phrasings: what actually survived the removal was a panel titled
   * "Retries and callbacks" and a lock note promising callbacks were editable
   * again once paused, neither of which any narrow query was looking for.
   *
   * The follow-up sentence names one, though — "a callback time the person
   * asks for is honoured ahead of any retry, while the contact still has a call left in the budget" — which is a fact about what the engine does
   * and not a setting on this tab. So the match excludes that one clause.
   */
  it('offers no callback setting, and names one only as a fact', async () => {
    await renderTab({ status, goalEnabled: false });

    const text = (document.body.textContent ?? '')
      // The policy sentence names callbacks as the one thing the daily cap
      // does not hold back. That is a statement of what the campaign does,
      // not a control over whether callbacks happen.
      .replace(/No contact is called more than [^.]*, callbacks they asked for aside\./g, '')
      // The daily cap's own hint, for the same reason.
      .replace(/A callback somebody asked for is not counted and is never held back\./g, '')
      // The retry-share card describes what its number divides — callbacks
      // are one side of it — and is a control over the share, never over
      // whether callbacks happen. The switch query below is the real check.
      .replace(/Of the slots that go to contacts already called[\s\S]*?retries take what is left\./g, '');
    expect(text).not.toMatch(/callback/i);
    expect(screen.queryByRole('switch', { name: /callback/i })).toBeNull();
  });

  /**
   * The follow-up row is a fact and a lock note, never a control. The lock
   * note is the half that matters: told only that a row is locked, an operator
   * stops a campaign they did not need to stop, or gives up on a change that
   * was one pause away — and the change is the retry count, which is what the
   * note now names.
   */
  it('states the follow-ups as facts, and says when they open again', async () => {
    await renderTab({
      status,
      goalEnabled: true,
      maxGoalFollowUps: 3,
      followUpDelayHours: 48,
      maxDialsPerDay: 4,
    });

    const row = screen
      .getByText('After a partial conversation')
      .closest('div.border-b') as HTMLElement;

    expect(screen.queryByRole('switch', { name: /follow up until/i })).toBeNull();
    // The three stored values, read back as facts rather than as controls.
    expect(within(row).getByText('3 more calls')).toBeTruthy();
    expect(within(row).getByText('48 hours')).toBeTruthy();
    expect(within(row).getByText('4')).toBeTruthy();
    // Scoped to this row: the retries row above carries its own note, and an
    // unscoped match would pass on that one while this row said nothing.
    expect(within(row).getByText(/editable again once the campaign is paused/i)).toBeTruthy();
  });

  /** Zero is a real setting and reads as words, never as a bare "0" the
   *  reader has to interpret. */
  it('says in words when an unfinished conversation is not picked back up', async () => {
    await renderTab({ status, maxGoalFollowUps: 0 });

    expect(screen.getByText('Not picked back up')).toBeTruthy();
  });

  /** The stored switch is an inert column: a campaign holding `false` still
   *  follows conversations up, and the row must say so. */
  it('states the follow-ups even when the stored switch says false', async () => {
    await renderTab({ status, goalEnabled: false, retryCount: 2, maxGoalFollowUps: 2 });

    expect(screen.getByText('After a partial conversation')).toBeTruthy();
    expect(screen.getByText(/up to 3 times in total/i)).toBeTruthy();
    expect(screen.queryByText(/follow-ups are off/i)).toBeNull();
  });

  it('quotes the retry cost over the roster it actually has', async () => {
    await renderTab({ status, retryCount: 3, totalContacts: 120 });

    expect(screen.getByText(/up to 480 calls/i)).toBeTruthy();
  });
});

describe('the variable map', () => {
  it('offers a running campaign no control at all', async () => {
    await renderTab({ status: 'RUNNING', variableMap: { city: 'city_name' } });

    expect(screen.queryByLabelText(/uploaded column/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /add a mapping/i })).toBeNull();
  });

  it('lists each column beside the variable it fills', async () => {
    await renderTab({ status: 'RUNNING', variableMap: { city: 'city_name' } });

    expect(screen.getByText('city')).toBeTruthy();
    expect(screen.getByText('city_name')).toBeTruthy();
  });

  it('is an honest sentence when there is no map, never an empty card', async () => {
    await renderTab({ status: 'RUNNING', variableMap: null });

    expect(screen.getByText(/No contact fields are passed to the agent/i)).toBeTruthy();
    // The uploader hint belongs to drafts: the map is additive-only afterwards.
    expect(screen.queryByText(/Uploading a CSV/i)).toBeNull();
  });
});

describe('a member', () => {
  it('reads the settings and is offered no control at all', async () => {
    await renderTab({ status: 'DRAFT' }, false);

    expect(screen.getByText(/Only workspace admins can change these settings/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });
});

/**
 * The Save button, and the three things it used to get wrong.
 *
 * Every case here was a real complaint about this tab: pressing Save and
 * seeing nothing happen (the confirmation rendered at the top of a long form
 * while the button sat at the bottom), no way to tell whether there was
 * anything to save, and a tab change that discarded edits without asking.
 */
describe('the Save button', () => {
  it('is disabled with a reason while a valid form has nothing to save', async () => {
    await renderTab({ status: 'PAUSED' });

    const save = screen.getByRole('button', { name: /^save settings$/i });
    expect(save).toHaveProperty('disabled', true);
    expect(screen.getByText('No changes to save.')).toBeTruthy();
  });

  it('arms as soon as something changes', async () => {
    await renderTab({ status: 'PAUSED' });

    touchMid();

    expect(screen.getByRole('button', { name: /^save settings$/i })).toHaveProperty(
      'disabled',
      false,
    );
    expect(screen.queryByText('No changes to save.')).toBeNull();
  });

  /**
   * Clean is not the whole question. A campaign can LOAD invalid — here with
   * no number to dial from — and a button greyed on cleanliness alone would
   * leave the operator no way to ask why the campaign will not start, on the
   * one screen that can tell them.
   */
  it('stays pressable on a form that loaded invalid, so the refusal is reachable', async () => {
    await renderTab({ status: 'PAUSED', phoneNumberIds: [] });

    const save = screen.getByRole('button', { name: /^save settings$/i });
    expect(save).toHaveProperty('disabled', false);
    expect(screen.queryByText('No changes to save.')).toBeNull();

    fireEvent.click(save);
    await settle();

    expect(screen.getByText(/at least one number/i)).toBeTruthy();
  });

  /** Goes clean again once the save lands, or Save stays armed over a form
   *  that has just been written. */
  it('goes back to nothing-to-save once the save lands', async () => {
    await renderTab({ status: 'PAUSED' });

    touchMid();
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    expect(screen.getByText('No changes to save.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^save settings$/i })).toHaveProperty(
      'disabled',
      true,
    );
  });

  /**
   * The confirmation renders beside the button that produced it. It used to
   * render at the top of the form while Save sat at the bottom, so on a long
   * settings form the reader pressed Save and watched nothing happen.
   */
  it('answers beside the button rather than at the top of the form', async () => {
    await renderTab({ status: 'PAUSED' });

    touchMid();
    const save = screen.getByRole('button', { name: /^save settings$/i });
    fireEvent.click(save);
    await settle();

    const answer = screen.getByText('Saved.');
    const block = save.closest('div')?.parentElement;
    expect(block?.contains(answer)).toBe(true);
  });

  /** A save can re-bind the campaign's numbers on the voice platform, which
   *  takes seconds; the wait is said beside the spinning button. */
  it.each([
    ['a draft', 'DRAFT' as const, touchDraft],
    ['a running campaign', 'PAUSED' as const, touchMid],
  ])('says the save is in flight on %s', async (_, status, touch) => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') return new Promise(() => {});
      if (path.endsWith('/agents')) return [];
      if (path.endsWith('/phone-numbers?include=inbound_agent')) return [];
      if (path.endsWith('/campaigns?include=none')) return { campaigns: [] };
      return {};
    });
    await renderTab({ status });

    touch();
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));
    await settle();

    const saying = screen.getByText(/saving the settings/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
  });

  /** The one thing this button does not save, said on screen rather than
   *  left to be discovered by pressing it. */
  it('says that lead buckets save separately', async () => {
    await renderTab({ status: 'PAUSED' });

    expect(screen.getByText(/Lead buckets save separately/i)).toBeTruthy();
  });
});

describe('a refusal from the server', () => {
  it('is shown as the server’s own sentence, beside the control it names', async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') {
        throw new ApiError(
          'VALIDATION_ERROR',
          'cooldownMinutes must be an integer between 1 and 10080.',
          400,
        );
      }
      if (path.endsWith('/agents')) return [];
      if (path.endsWith('/phone-numbers?include=inbound_agent')) return [];

      return {};
    });

    await renderTab({ status: 'PAUSED' });
    touchMid();
    fireEvent.click(screen.getByRole('button', { name: /^save settings$/i }));

    await waitFor(() => {
      // Once in the banner, once against the field the message names.
      expect(screen.getAllByText(/cooldownMinutes must be an integer/i).length).toBeGreaterThan(1);
    });
  });
});

/**
 * The lead-bucket card, on every shape this tab has.
 *
 * It is the one setting a campaign accepts in every status, so it is also the
 * one card that must survive the shape the rest of the form takes — including
 * `locked`, which offers no Save button of its own.
 */
describe('the lead-bucket card', () => {
  it.each(['DRAFT', 'PAUSED', 'RUNNING', 'COMPLETED', 'STOPPED'] as CampaignStatus[])(
    'is editable while %s',
    async (status) => {
      await renderTab({ status });

      expect(screen.getByRole('button', { name: /save lead buckets/i })).toBeTruthy();
    },
  );

  it('is read-only for a member, like everything else here', async () => {
    await renderTab({ status: 'RUNNING', leadBucketKey: 'lead_stage' }, false);

    expect(screen.queryByRole('button', { name: /save lead buckets/i })).toBeNull();
    expect(screen.getByText('lead_stage')).toBeTruthy();
  });

  /** Its own request, not the form's: the form's Save is absent on a locked
   *  campaign, and these two fields are accepted there anyway. */
  it('saves on its own, carrying only its own two fields', async () => {
    await renderTab({ status: 'RUNNING', leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });

    fireEvent.click(screen.getByRole('button', { name: /save lead buckets/i }));
    await settle();

    expect(patched()).toEqual({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] });
  });
});

/**
 * The retired goal columns, which the API still sends.
 *
 * Every one of them is inert as of 2026-09-06 and this build has no control
 * behind any of them. What is left to assert is that they change nothing:
 * neither what the form opens on, nor what it sends, nor what the panel says.
 * A stored `goalEnabled: false` beside a `maxTotalDials: 3` is the shape most
 * likely to break the claim, so that is the fixture.
 */
describe('a draft carrying the retired goal columns', () => {
  const RETIRED: Partial<Campaign> = {
    goalEnabled: false,
    maxTotalDials: 3,
    immediateCallbackMinutes: 15,
    // The live three, at values the assertions below would notice.
    maxGoalFollowUps: 0,
    followUpDelayHours: 168,
    maxDialsPerDay: 2,
  };

  it('offers no control for any of the retired three', async () => {
    await renderTab(RETIRED);

    expect(screen.queryByRole('switch', { name: /follow up until/i })).toBeNull();
    expect(screen.queryByLabelText(/^calls per contact$/i)).toBeNull();
    expect(screen.queryByLabelText(/resume a dropped call after/i)).toBeNull();
  });

  /** The two lane budgets are what the sentence is computed from, and a stored
   *  ceiling of 3 must not lower the sentence a retryCount of 5 earns. */
  it('states the budget from the two lane budgets, not from the stored ceiling', async () => {
    await renderTab({ ...RETIRED, retryCount: 5 });

    expect(screen.getByText(/up to 6 times in total: the first call plus 5 more/i)).toBeTruthy();
    expect(screen.queryByText(/up to 3 times in total/i)).toBeNull();
  });

  /** The draft form owns the three live settings and sends them. */
  it('edits and sends the follow-up settings on a draft', async () => {
    await renderTab({ ...RETIRED, maxGoalFollowUps: 1 });

    fireEvent.change(screen.getByLabelText(/Follow-ups after a partial conversation/i), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    expect(patched()).toMatchObject({
      maxGoalFollowUps: 4,
      followUpDelayHours: 168,
      maxDialsPerDay: 2,
    });
  });

  it('sends none of them, nor the prose column they replaced', async () => {
    await renderTab(RETIRED);

    touchDraft();
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    await settle();

    for (const key of ['goal', 'goalEnabled', 'maxTotalDials', 'immediateCallbackMinutes']) {
      expect(key in patched()).toBe(false);
    }
  });

  /** The warning that used to live here had two budgets to compare. There is
   *  one now, so there is nothing left to disagree. */
  it('draws no conflict warning, because there is nothing left to conflict', async () => {
    await renderTab({ ...RETIRED, retryCount: 3 });

    expect(screen.queryByText(/retry policy allows/i)).toBeNull();
    expect(screen.queryByText(/this ceiling stops at/i)).toBeNull();
  });
});

/**
 * The save Start borrows.
 *
 * This form is keyed `id:status`, so the transition Start causes remounts it
 * and takes everything typed with it. That is honest when a colleague or a
 * schedule caused the transition and wrong when the reader pressed Start
 * themselves — it cost one operator a campaign's whole setup, discovered only
 * after the list had been dialled on the defaults it was created with. So
 * Start commits this form first, and has to be told whether the commit
 * landed.
 */
describe('committing the form on behalf of Start', () => {
  it('registers a save while the draft form is on screen', async () => {
    const { registered } = await renderTab({ status: 'DRAFT' });

    expect(typeof registered.save).toBe('function');
  });

  it('sends the form as it was left, and reports that it landed', async () => {
    const { registered } = await renderTab({ status: 'DRAFT' });

    fireEvent.change(screen.getByLabelText('Number of retries'), { target: { value: '4' } });
    fireEvent.blur(screen.getByLabelText('Number of retries'));

    let landed: boolean | undefined;
    await act(async () => {
      landed = await registered.save!();
    });

    expect(landed).toBe(true);
    expect(patched().retryCount).toBe(4);
  });

  /** The half that matters: a refused save must not report success, or Start
   *  would navigate and the campaign would dial without what was typed. */
  it('reports a refusal rather than letting a start through', async () => {
    const { registered } = await renderTab({ status: 'DRAFT' });

    api.mockRejectedValueOnce(new ApiError('VALIDATION_ERROR', 'No.', 400));

    let landed: boolean | undefined;
    await act(async () => {
      landed = await registered.save!();
    });

    expect(landed).toBe(false);
  });

  /** No form, nothing to commit. The mid-campaign shape has no Start beside
   *  it, so it deliberately registers nothing. */
  it('registers nothing for the mid-campaign shape', async () => {
    const { registered } = await renderTab({ status: 'PAUSED' });

    expect(registered.save).toBeNull();
  });
});

/**
 * A campaign that only answers, on all three settings shapes.
 *
 * The branch reads `form.type` on the draft — the picker is on that form, so a
 * panel on the saved value would keep drawing a retry ladder under a control
 * that now says INBOUND — and `campaign.type` on the two that have no picker.
 */
describe('settings for a campaign that never dials', () => {
  const chooseInbound = () => fireEvent.click(screen.getByRole('radio', { name: /Inbound/ }));

  /**
   * The panels leaving and the payload shrinking are ONE behaviour, so they
   * are one test. Two tests would each pass while the pair was broken — a form
   * that hid a panel and went on sending the field, or the reverse.
   */
  it('drops the dialing panels AND the dialing fields the moment the picker flips', async () => {
    await renderTab({ status: 'DRAFT', type: 'OUTBOUND' });

    expect(screen.getByText('Dialing window')).toBeTruthy();
    expect(screen.getByLabelText('Calls at once')).toBeTruthy();

    await act(async () => {
      chooseInbound();
    });

    // Gone from the screen…
    expect(screen.queryByText('Dialing window')).toBeNull();
    expect(screen.queryByLabelText('Calls at once')).toBeNull();
    // …and the variable map stays, because it is not a dialing setting: it is
    // how a known caller's fields reach the bot on an inbound answer.
    expect(screen.getByText('Contact fields the agent receives')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'touched' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    });

    const body = patched();
    expect(body.type).toBe('INBOUND');
    expect(body).toHaveProperty('variableMap');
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

  it('keeps every dialing panel on a BOTH draft, which still dials', async () => {
    await renderTab({ status: 'DRAFT', type: 'OUTBOUND' });

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Both/ }));
    });

    expect(screen.getByText('Dialing window')).toBeTruthy();
    expect(screen.getByLabelText('Calls at once')).toBeTruthy();
  });

  /**
   * After the API took the number rotation away from a live inbound campaign,
   * this shape has nothing left to edit: every other field it carries paces
   * dials this campaign never places. Showing the form and letting every save
   * 400 would teach the rule one refusal at a time.
   */
  it('renders no form at all on a RUNNING inbound campaign', async () => {
    await renderTab({ status: 'RUNNING', type: 'INBOUND' });

    // No dialing form: not one of its fields is on screen.
    expect(screen.queryByLabelText('Calls at once')).toBeNull();
    expect(screen.queryByLabelText(/Slots reserved for retries/)).toBeNull();
    expect(screen.queryByText('Dialing window')).toBeNull();
    expect(screen.getByText(/holds its agent and its numbers from the moment it starts/i)).toBeTruthy();
    // The lead buckets card is accepted in every status, carries its OWN Save
    // outside the form, and an inbound call counts toward its buckets — so it
    // stays, and its Save is the only one left on the shape.
    expect(screen.getAllByText(/lead/i).length).toBeGreaterThan(0);
  });

  it('still shows the mid-campaign form on a RUNNING OUTBOUND campaign', async () => {
    await renderTab({ status: 'RUNNING', type: 'OUTBOUND' });

    expect(screen.getByLabelText('Calls at once')).toBeTruthy();
  });

  /** A BOTH campaign dials its list, so it keeps the pace knobs — and its
   *  numbers are still refused by the API, which is the backend's business
   *  rather than this form's. */
  it('still shows the mid-campaign form on a RUNNING BOTH campaign', async () => {
    await renderTab({ status: 'RUNNING', type: 'BOTH' });

    expect(screen.getByLabelText('Calls at once')).toBeTruthy();
  });

  it('drops the dialing rows from the read-only shape', async () => {
    await renderTab({ status: 'COMPLETED', type: 'INBOUND' });

    expect(screen.queryByText('Dialing window')).toBeNull();
    expect(screen.queryByText('Pace')).toBeNull();
    expect(screen.queryByText('Calls per contact')).toBeNull();
    // What the campaign IS stays.
    expect(screen.getByText('Numbers to answer on')).toBeTruthy();
    expect(screen.getByText('Agent')).toBeTruthy();
  });

  it('keeps those rows on a read-only OUTBOUND campaign', async () => {
    await renderTab({ status: 'COMPLETED', type: 'OUTBOUND' });

    expect(screen.getByText('Dialing window')).toBeTruthy();
    expect(screen.getByText('Pace')).toBeTruthy();
    expect(screen.getByText('Calls per contact')).toBeTruthy();
  });
});

// Lead intake moved to a campaign tab of its own. Settings keeps a pointer
// where the section was, so a reader who looked here last week finds it.
describe('where lead intake went', () => {
  const intakeHeading = () => screen.queryByRole('heading', { name: 'Lead intake' });
  const pointer = () => screen.queryByRole('link', { name: 'Lead intake tab' });
  const askedForIntake = () =>
    api.mock.calls.some(([p]) => String(p).endsWith('/lead-intake'));

  it.each(['DRAFT', 'RUNNING', 'STOPPED'] as CampaignStatus[])(
    'points an admin to its tab, and reads nothing for it here (%s)',
    async (status) => {
      await renderTab({
        status,
        stoppedAt: status === 'STOPPED' ? '2026-08-02T00:00:00.000Z' : null,
      });

      expect(intakeHeading()).toBeNull();
      expect(pointer()?.getAttribute('href')).toContain('tab=intake');
      expect(askedForIntake()).toBe(false);
    },
  );

  it('says nothing about it to a member', async () => {
    await renderTab({ status: 'RUNNING' }, false);
    expect(pointer()).toBeNull();
  });

  it('says nothing about it on a campaign that only answers', async () => {
    await renderTab({ status: 'RUNNING', type: 'INBOUND' });
    expect(pointer()).toBeNull();
  });
});
