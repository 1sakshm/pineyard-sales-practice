import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Campaign, LeadMapping, LeadPreview, LeadSample } from '@/lib/types';

/**
 * The field mapper: a sample in, a mapping out.
 *
 * What it must get exactly right is the saved payload — the paths are saved
 * verbatim and read on every later lead, so a click that saves the wrong
 * spelling is a campaign that quietly finds no phone numbers. Around it: the
 * fallback order, the variable-name rule, skip rules, the preview reading as
 * sentences, the listen-for-a-test poll, and nothing painting after a
 * workspace switch.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const apiCalls: Array<{ path: string; method: string; body?: unknown }> = [];
let handler: (path: string, method: string, body?: unknown) => Promise<unknown>;

const stableApi = async (path: string, init?: { method?: string; body?: unknown }) => {
  const method = init?.method ?? 'GET';
  apiCalls.push({ path, method, body: init?.body });
  return handler(path, method, init?.body);
};

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { LeadMapper } = await import('@/components/campaigns/lead-intake/lead-mapper');
const { ApiError } = await import('@/lib/api');

/** Synthetic: shaped like a CRM webhook, holding nobody's details. */
const SAMPLE = {
  After: { Stage: 'New' },
  Current: {
    Phone: '+91-9000000001',
    Mobile: null,
    FirstName: 'Test Person',
    DoNotCall: '0',
    ProspectID: 'prospect-0001',
  },
};

const base = (ws: string) => `/api/workspaces/${ws}/campaigns/camp_1`;

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    status: 'RUNNING',
    stoppedAt: null,
    agentId: 'agent_1',
    ...over,
  } as Campaign;
}

let storedSample: LeadSample | null;
let previewResult: LeadPreview;

function backend() {
  return async (path: string, method: string, body?: unknown) => {
    if (path.endsWith('/agents/agent_1') && method === 'GET') {
      return { id: 'agent_1', variables: ['crm_id', 'first_name'] };
    }
    if (path === `${base('ws-1')}/lead-sample` && method === 'GET') return storedSample;
    if (path === `${base('ws-1')}/lead-mapping/preview` && method === 'POST') return previewResult;
    if (path === `${base('ws-1')}/lead-mapping` && method === 'PUT') {
      return { mapping: (body as { mapping: LeadMapping }).mapping };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
}

const onSaved = vi.fn();
const onDirtyChange = vi.fn();
const onTestReceived = vi.fn();

beforeEach(() => {
  apiCalls.length = 0;
  onSaved.mockClear();
  onDirtyChange.mockClear();
  onTestReceived.mockClear();
  storedSample = null;
  previewResult = { rows: [], invalid: [] };
  handler = backend();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const writes = () => apiCalls.filter((c) => c.method === 'PUT');

type Props = Parameters<typeof LeadMapper>[0];

function props(over: Partial<Props> = {}): Props {
  return {
    campaign: campaign(),
    workspaceId: 'ws-1',
    mapping: null,
    sampleReceivedAt: null,
    disabled: false,
    onSaved,
    onDirtyChange,
    onTestReceived,
    ...over,
  };
}

async function renderMapper(over: Partial<Props> = {}) {
  const result = render(<LeadMapper {...props(over)} />);
  await settle();
  return result;
}

function pasteSample(sample: unknown = SAMPLE) {
  fireEvent.click(screen.getByRole('button', { name: 'Paste a sample' }));
  fireEvent.change(screen.getByLabelText('Sample payload'), {
    target: { value: typeof sample === 'string' ? sample : JSON.stringify(sample) },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Use this sample' }));
}

const fields = () => screen.getByRole('region', { name: 'Fields in the sample' });
const slot = (name: string) => screen.getByRole('group', { name });

function assign(path: string, target: string) {
  fireEvent.click(within(fields()).getByRole('button', { name: new RegExp(`^${path.replace(/\./g, '\\.')}\\b`) }));
  fireEvent.click(within(fields()).getByRole('button', { name: target }));
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
  });
  await settle();
}

const saveButton = () => screen.getByRole('button', { name: 'Save mapping' }) as HTMLButtonElement;

describe('the field list', () => {
  it('lists a pasted sample’s fields with their values, filled ones first', async () => {
    await renderMapper();
    pasteSample();

    const list = fields();
    expect(within(list).getByText('Current.Phone')).toBeTruthy();
    expect(within(list).getByText('+91-9000000001')).toBeTruthy();
    // Mobile is null: tucked under the toggle until asked for.
    expect(within(list).queryByText('Current.Mobile')).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: '1 empty field' }));
    expect(within(list).getByText('Current.Mobile')).toBeTruthy();
  });

  it('searches by path or by value', async () => {
    await renderMapper();
    pasteSample();

    fireEvent.change(screen.getByLabelText('Search fields'), { target: { value: 'test person' } });
    expect(within(fields()).getByText('Current.FirstName')).toBeTruthy();
    expect(within(fields()).queryByText('Current.Phone')).toBeNull();
  });

  // Truncated leaves are not in the list at all, so search cannot find them;
  // the note says the list is cut and at what, and offers the one way in.
  it('says the list is cut short at the limit, and that a cut field can still be typed', async () => {
    const big: Record<string, number> = {};
    for (let i = 0; i < 2050; i += 1) big[`k${i}`] = i;
    await renderMapper();
    pasteSample(big);

    const note = within(fields()).getByText(/Only the first 2,000 fields are listed/);
    expect(note.textContent).toMatch(/type its path/i);
    expect(note.textContent).not.toMatch(/search/i);
  });

  it('says what is wrong with pasted text that is not JSON, and keeps no sample', async () => {
    await renderMapper();
    pasteSample('{ "Current": ');

    expect(screen.getByRole('alert').textContent).toMatch(/not valid JSON/i);
    expect(screen.queryByRole('region', { name: 'Fields in the sample' })).toBeNull();
  });
});

describe('a sample carrying a list of leads', () => {
  const listPathBox = () => screen.getByLabelText('Leads are in a list at…') as HTMLInputElement;

  it('lists the fields of the first lead of a bare array, as each lead reads them', async () => {
    await renderMapper();
    pasteSample([
      { Phone: '+91-9000000001', Name: 'Test Person' },
      { Phone: '+91-9000000002', Name: 'Other Person' },
    ]);

    expect(within(fields()).getByText('Phone')).toBeTruthy();
    expect(within(fields()).queryByText('0.Phone')).toBeNull();
    expect(within(fields()).queryByText('Other Person')).toBeNull();

    assign('Phone', 'Phone');
    await save();
    const sent = (writes()[0].body as { mapping: LeadMapping }).mapping;
    expect(sent.listPath).toBeNull();
    expect(sent.fields.phone).toEqual(['Phone']);
  });

  it('offers a list it finds, and reads fields inside it once chosen', async () => {
    await renderMapper();
    pasteSample({ data: { leads: [{ phone: '+91-9000000001', name: 'Test Person' }] } });

    expect(within(fields()).getByText(/Leads might be in a list at/)).toBeTruthy();
    fireEvent.click(within(fields()).getByRole('button', { name: 'Use the list at data.leads' }));

    expect(listPathBox().value).toBe('data.leads');
    expect(within(fields()).getByText('phone')).toBeTruthy();
    expect(within(fields()).queryByText('data.leads.0.phone')).toBeNull();
    expect(within(fields()).queryByRole('button', { name: 'Use the list at data.leads' })).toBeNull();

    assign('phone', 'Phone');
    fireEvent.click(screen.getByRole('button', { name: 'Add skip rule' }));
    const suggested = [...document.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));
    expect(suggested).toContain('name');
    expect(suggested).not.toContain('data.leads.0.name');
    fireEvent.change(screen.getByLabelText('Rule 1 field'), { target: { value: 'name' } });
    fireEvent.change(screen.getByLabelText('Rule 1 value'), { target: { value: 'x' } });

    await save();
    const sent = (writes()[0].body as { mapping: LeadMapping }).mapping;
    expect(sent.listPath).toBe('data.leads');
    expect(sent.fields.phone).toEqual(['phone']);
    expect(sent.skipIf).toEqual([{ path: 'name', op: 'equals', value: 'x' }]);
  });

  it('says so when the list path finds no list, and lists no fields', async () => {
    await renderMapper();
    pasteSample();

    fireEvent.change(listPathBox(), { target: { value: 'Current' } });
    expect(within(fields()).getByText('No list of leads found at that path.')).toBeTruthy();
    expect(within(fields()).queryByText('Phone')).toBeNull();
    expect(within(fields()).queryByText('Current.Phone')).toBeNull();
    expect(document.querySelector('datalist')).toBeNull();

    fireEvent.change(listPathBox(), { target: { value: '' } });
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
  });
});

describe('assigning and saving', () => {
  it('assigns the phone from a pasted sample and saves the mapping shape', async () => {
    await renderMapper();
    expect(saveButton().disabled).toBe(true);

    pasteSample();
    assign('Current.Phone', 'Phone');
    assign('Current.FirstName', 'Name');

    expect(within(slot('Phone')).getByText('Current.Phone')).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(saveButton().disabled).toBe(false);

    await save();

    const expected: LeadMapping = {
      listPath: null,
      fields: { phone: ['Current.Phone'], name: ['Current.FirstName'], email: [], tags: [] },
      variables: {},
      skipIf: [],
    };
    expect(writes()).toEqual([
      { path: `${base('ws-1')}/lead-mapping`, method: 'PUT', body: { mapping: expected } },
    ]);
    expect(onSaved).toHaveBeenCalledWith(expected);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // The pasted sample went nowhere but the preview route, which this did not call.
    expect(apiCalls.some((c) => JSON.stringify(c.body ?? null).includes('Test Person'))).toBe(false);
  });

  // A CRM sends tags as a list. Mapped whole, every tag lands; the entries
  // alone could only ever carry the first. Only Tags can read a list — the
  // backend passes one over in any other slot — so nothing else is offered.
  it('maps a whole list as the tags, and offers a list nothing but Tags', async () => {
    await renderMapper();
    pasteSample({ Current: { Phone: '+91-9000000001', Tags: ['website', 'hot'] } });

    fireEvent.click(within(fields()).getByRole('button', { name: /^Current\.Tags, / }));
    const bar = within(fields()).getByRole('group', { name: 'Use Current.Tags as' });
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Tags']);
    // One button where its neighbours have five would look broken without a reason.
    expect(within(bar).getByText('A list can only fill Tags.')).toBeTruthy();
    // The entries are still there beneath it, for a reader who wants one.
    const rows = within(fields())
      .getAllByRole('button', { name: /^Current\.Tags/ })
      .map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
    expect(rows.findIndex((r) => r.startsWith('Current.Tags, '))).toBeLessThan(
      rows.findIndex((r) => r.startsWith('Current.Tags.0, ')),
    );
    fireEvent.click(within(bar).getByRole('button', { name: 'Tags' }));
    assign('Current.Phone', 'Phone');

    await save();

    expect(onSaved).toHaveBeenCalledWith({
      listPath: null,
      fields: { phone: ['Current.Phone'], name: [], email: [], tags: ['Current.Tags'] },
      variables: {},
      skipIf: [],
    });
  });

  // The section switches formats by unmounting the mapper, so it has to be
  // told when there is a draft worth asking about.
  it('reports unsaved changes to its owner, and their absence once saved', async () => {
    await renderMapper();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    pasteSample();
    assign('Current.Phone', 'Phone');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    await save();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps fallbacks in the order chosen, and reorders them', async () => {
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');
    fireEvent.click(within(fields()).getByRole('button', { name: '1 empty field' }));
    assign('Current.Mobile', 'Phone');

    const phone = slot('Phone');
    expect(within(phone).getByText(/first one with a value is used/i)).toBeTruthy();
    fireEvent.click(within(phone).getByRole('button', { name: 'Move Current.Mobile up' }));
    await save();

    const sent = (writes()[0].body as { mapping: LeadMapping }).mapping;
    expect(sent.fields.phone).toEqual(['Current.Mobile', 'Current.Phone']);

    fireEvent.click(within(slot('Phone')).getByRole('button', { name: 'Remove Current.Mobile' }));
    expect(within(slot('Phone')).queryByText('Current.Mobile')).toBeNull();
  });

  it('refuses a bad variable name, then takes a good one', async () => {
    await renderMapper();
    pasteSample();

    fireEvent.click(within(fields()).getByRole('button', { name: /^Current\.ProspectID\b/ }));
    fireEvent.click(within(fields()).getByRole('button', { name: 'Agent variable…' }));
    const nameBox = within(fields()).getByLabelText('Variable name');

    fireEvent.change(nameBox, { target: { value: '9lives' } });
    fireEvent.click(within(fields()).getByRole('button', { name: 'Add' }));
    expect(within(fields()).getByRole('alert').textContent).toMatch(/letter or underscore/i);

    fireEvent.change(nameBox, { target: { value: 'pineyard_id' } });
    fireEvent.click(within(fields()).getByRole('button', { name: 'Add' }));
    expect(within(fields()).getByRole('alert').textContent).toMatch(/pineyard_/);

    fireEvent.change(nameBox, { target: { value: 'crm_id' } });
    fireEvent.click(within(fields()).getByRole('button', { name: 'Add' }));

    expect(within(slot('Variable crm_id')).getByText('Current.ProspectID')).toBeTruthy();
    assign('Current.Phone', 'Phone');
    await save();
    const sent = (writes()[0].body as { mapping: LeadMapping }).mapping;
    expect(sent.variables).toEqual({ crm_id: ['Current.ProspectID'] });
  });

  it('warns about a variable the campaign’s agent does not declare', async () => {
    await renderMapper();
    pasteSample();

    fireEvent.click(within(fields()).getByRole('button', { name: /^Current\.ProspectID\b/ }));
    fireEvent.click(within(fields()).getByRole('button', { name: 'Agent variable…' }));
    fireEvent.change(within(fields()).getByLabelText('Variable name'), { target: { value: 'lead_ref' } });
    fireEvent.click(within(fields()).getByRole('button', { name: 'Add' }));

    // A fact about the agent, not a claim about what calls will do with it.
    expect(within(slot('Variable lead_ref')).getByText('The agent does not declare this variable yet.')).toBeTruthy();
  });

  it('saves a skip rule as written', async () => {
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');

    fireEvent.click(screen.getByRole('button', { name: 'Add skip rule' }));
    expect(screen.getByText(/Leads matching any rule are skipped and listed in Recent deliveries/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Rule 1 field'), { target: { value: 'Current.DoNotCall' } });
    fireEvent.change(screen.getByLabelText('Rule 1 condition'), { target: { value: 'equals' } });
    fireEvent.change(screen.getByLabelText('Rule 1 value'), { target: { value: '1' } });

    await save();
    const sent = (writes()[0].body as { mapping: LeadMapping }).mapping;
    expect(sent.skipIf).toEqual([{ path: 'Current.DoNotCall', op: 'equals', value: '1' }]);
  });

  it('says beside the box when a skip rule value is too long, and does not save it', async () => {
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');

    fireEvent.click(screen.getByRole('button', { name: 'Add skip rule' }));
    fireEvent.change(screen.getByLabelText('Rule 1 field'), { target: { value: 'Current.DoNotCall' } });
    fireEvent.change(screen.getByLabelText('Rule 1 value'), { target: { value: 'x'.repeat(201) } });

    const rules = screen.getByRole('region', { name: 'Skip rules' });
    expect(within(rules).getByText('At most 200 characters.')).toBeTruthy();
    await save();
    expect(writes()).toEqual([]);
  });

  // The backend's path grammar, refused beside the box it names rather than
  // as a 400 naming a field path the reader has to decode.
  it('refuses a malformed list path or rule path beside its box, and does not save it', async () => {
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');

    const listPathBox = screen.getByLabelText('Leads are in a list at…') as HTMLInputElement;
    fireEvent.change(listPathBox, { target: { value: 'data..leads' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add skip rule' }));
    fireEvent.change(screen.getByLabelText('Rule 1 field'), { target: { value: 'Current.' } });
    fireEvent.change(screen.getByLabelText('Rule 1 value'), { target: { value: '1' } });
    await save();

    expect(writes()).toEqual([]);
    expect(listPathBox.getAttribute('aria-invalid')).toBe('true');
    const slots = screen.getByRole('region', { name: 'What each field fills' });
    expect(within(slots).getByText(/The list path cannot have an empty part/)).toBeTruthy();
    const rules = screen.getByRole('region', { name: 'Skip rules' });
    expect(within(rules).getByText(/Skip rule 1 field cannot have an empty part/)).toBeTruthy();
    expect((screen.getByLabelText('Rule 1 field') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');

    // Corrected, the mark goes and the save goes through.
    fireEvent.change(listPathBox, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Rule 1 field'), { target: { value: 'Current.DoNotCall' } });
    expect(listPathBox.getAttribute('aria-invalid')).toBeNull();
    await save();
    expect(writes()).toHaveLength(1);
  });

  it('starts from the saved mapping, list path included', async () => {
    const saved: LeadMapping = {
      listPath: 'items',
      fields: { phone: ['Current.Phone'], name: [], email: [], tags: [] },
      variables: { crm_id: ['Current.ProspectID'] },
      skipIf: [{ path: 'Current.DoNotCall', op: 'isNotEmpty' }],
    };
    await renderMapper({ mapping: saved });

    expect(within(slot('Phone')).getByText('Current.Phone')).toBeTruthy();
    expect((screen.getByLabelText('Leads are in a list at…') as HTMLInputElement).value).toBe('items');
    expect((screen.getByLabelText('Rule 1 field') as HTMLInputElement).value).toBe('Current.DoNotCall');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('keeps Save off without a phone field, and when the campaign is stopped', async () => {
    await renderMapper();
    pasteSample();
    assign('Current.FirstName', 'Name');
    expect(saveButton().disabled).toBe(true);

    cleanup();
    await renderMapper({
      disabled: true,
      mapping: {
        listPath: null,
        fields: { phone: ['Current.Phone'], name: [], email: [], tags: [] },
        variables: {},
        skipIf: [],
      },
    });
    expect(saveButton().disabled).toBe(true);
  });

  it('shows a refused save in words and calls nothing saved', async () => {
    handler = async (path, method) => {
      if (method === 'PUT') throw new ApiError('CAMPAIGN_CONTACTS_LOCKED', 'locked', 409);
      return backend()(path, method);
    };
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');
    await save();

    expect(screen.getByRole('alert').textContent).toMatch(/stopped/i);
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });
});

describe('preview', () => {
  it('posts the mapping with the pasted sample and renders rows and reasons', async () => {
    previewResult = {
      rows: [
        {
          phone: '+919000000001',
          name: 'Test Person',
          email: null,
          tags: ['web'],
          variables: { crm_id: 'prospect-0001' },
        },
      ],
      invalid: [
        { index: 1, reason: 'SKIPPED_BY_RULE', rule: 0 },
        { index: 2, reason: 'PHONE_NOT_FOUND' },
      ],
    };
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await settle();

    const call = apiCalls.find((c) => c.path.endsWith('/lead-mapping/preview'));
    expect(call?.method).toBe('POST');
    expect((call?.body as { sample: unknown }).sample).toEqual(SAMPLE);
    expect((call?.body as { mapping: LeadMapping }).mapping.fields.phone).toEqual(['Current.Phone']);

    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(within(preview).getByText('+919000000001')).toBeTruthy();
    expect(within(preview).getByText('Test Person')).toBeTruthy();
    expect(within(preview).getByText(/crm_id/)).toBeTruthy();
    expect(within(preview).getByText(/A skip rule matched.*rule 1/)).toBeTruthy();
    expect(within(preview).getByText(/None of the phone fields had a value/)).toBeTruthy();
  });

  it('previews the received sample on screen, not whatever arrived since', async () => {
    storedSample = { body: SAMPLE, receivedAt: new Date().toISOString() };
    await renderMapper({ sampleReceivedAt: storedSample.receivedAt });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use the last received sample' }));
    });
    await settle();
    assign('Current.Phone', 'Phone');

    // A newer test lands on the server after this one was loaded.
    storedSample = { body: { Current: { Phone: '+91-9000000002' } }, receivedAt: new Date().toISOString() };
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await settle();

    const call = apiCalls.find((c) => c.path.endsWith('/lead-mapping/preview'));
    expect((call?.body as { sample: unknown }).sample).toEqual(SAMPLE);
  });

  // The preview route answers a sample with no list of leads as a 400 whose
  // message is the reader's sentence and whose code rides in `details.reason`.
  // NO_LEADS is the list path being wrong, so the sentence is drawn beside
  // that box as well as in the preview.
  it('shows the backend’s sentence as sent, and marks the list path when there were no leads at it', async () => {
    handler = async (path, method) => {
      if (path.endsWith('/preview')) {
        throw new ApiError(
          'VALIDATION_ERROR',
          'This campaign reads its leads from "items", and the request has no list there.',
          400,
          { reason: 'NO_LEADS' },
        );
      }
      return backend()(path, method);
    };
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');
    const listPathBox = screen.getByLabelText('Leads are in a list at…') as HTMLInputElement;
    fireEvent.change(listPathBox, { target: { value: 'items' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await settle();

    const alert = within(screen.getByRole('region', { name: 'Preview' })).getByRole('alert');
    expect(alert.textContent).toBe('This campaign reads its leads from "items", and the request has no list there.');
    expect(listPathBox.getAttribute('aria-invalid')).toBe('true');
    expect(listPathBox.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(listPathBox.getAttribute('aria-describedby') as string)?.textContent).toBe(
      'This campaign reads its leads from "items", and the request has no list there.',
    );
    // Any other refusal says nothing about the list path.
    expect(screen.queryByText(/Choose at least one field/)).toBeNull();
  });

  it('does not mark the list path for a refusal that is not about it', async () => {
    handler = async (path, method) => {
      if (path.endsWith('/preview')) {
        throw new ApiError('VALIDATION_ERROR', 'A request may carry at most 1000 leads; this one has 1200.', 400, {
          reason: 'TOO_MANY_LEADS',
        });
      }
      return backend()(path, method);
    };
    await renderMapper();
    pasteSample();
    assign('Current.Phone', 'Phone');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await settle();

    const alert = within(screen.getByRole('region', { name: 'Preview' })).getByRole('alert');
    expect(alert.textContent).toBe('A request may carry at most 1000 leads; this one has 1200.');
    expect(
      (screen.getByLabelText('Leads are in a list at…') as HTMLInputElement).getAttribute('aria-invalid'),
    ).toBeNull();
  });

  it('asks for a sample when there is none anywhere', async () => {
    handler = async (path, method) => {
      if (path.endsWith('/preview')) throw new ApiError('NO_SAMPLE', 'no sample', 404);
      return backend()(path, method);
    };
    await renderMapper({
      mapping: {
        listPath: null,
        fields: { phone: ['Current.Phone'], name: [], email: [], tags: [] },
        variables: {},
        skipIf: [],
      },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await settle();

    const call = apiCalls.find((c) => c.path.endsWith('/preview'));
    expect(call?.body).not.toHaveProperty('sample');
    expect(screen.getByText('Send a test lead or paste a sample first.')).toBeTruthy();
  });
});

describe('listen for a test', () => {
  const samplePolls = () => apiCalls.filter((c) => c.path.endsWith('/lead-sample')).length;

  async function pressListen() {
    fireEvent.click(screen.getByRole('button', { name: 'Listen for a test' }));
    // The read at the press, which sets the line a new sample must beat.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it('takes only a sample the server received after the one already there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));
    storedSample = { body: { old: true }, receivedAt: '2026-10-21T09:58:00.000Z' };

    render(<LeadMapper {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await pressListen();
    expect(screen.getByText(/Waiting for a test lead… send one from your tool now/)).toBeTruthy();
    expect(samplePolls()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(samplePolls()).toBe(2);
    // The sample that was already there is not the test.
    expect(screen.queryByRole('region', { name: 'Fields in the sample' })).toBeNull();
    expect(onTestReceived).not.toHaveBeenCalled();

    storedSample = { body: SAMPLE, receivedAt: '2026-10-21T09:58:05.000Z' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(samplePolls()).toBe(3);
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
    expect(screen.queryByText(/Waiting for a test lead/)).toBeNull();
    // The test that landed is a delivery, and the owner is told so it can re-read the log.
    expect(onTestReceived).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(samplePolls()).toBe(3);
  });

  it('pays no attention to the browser’s clock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    // An hour ahead of every stamp the server writes.
    vi.setSystemTime(new Date('2026-10-21T11:00:00.000Z'));
    storedSample = { body: { old: true }, receivedAt: '2026-10-21T09:58:00.000Z' };

    render(<LeadMapper {...props({ sampleReceivedAt: '2026-10-21T09:58:00.000Z' })} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await pressListen();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByRole('region', { name: 'Fields in the sample' })).toBeNull();

    storedSample = { body: SAMPLE, receivedAt: '2026-10-21T09:59:00.000Z' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
  });

  it('takes the first sample when none was there at the press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));

    render(<LeadMapper {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await pressListen();

    storedSample = { body: SAMPLE, receivedAt: '2026-10-21T09:00:00.000Z' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
  });

  it('takes a newer receipt from the page as the line to beat, even when the press read fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));
    const known = '2026-10-21T09:58:00.000Z';
    let reads = 0;
    handler = async (path, method, body) => {
      if (path.endsWith('/lead-sample')) {
        reads += 1;
        // The read at the press fails; the page's own stamp must stand in.
        if (reads === 1) throw new ApiError('INTERNAL_ERROR', 'down', 500);
        return storedSample;
      }
      return backend()(path, method, body);
    };

    const { rerender } = render(<LeadMapper {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // The intake read reports a receipt after the mapper first rendered.
    rerender(<LeadMapper {...props({ sampleReceivedAt: known })} />);
    expect(screen.getByRole('button', { name: 'Use the last received sample' })).toBeTruthy();

    storedSample = { body: { old: true }, receivedAt: known };
    await pressListen();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByRole('region', { name: 'Fields in the sample' })).toBeNull();

    storedSample = { body: SAMPLE, receivedAt: '2026-10-21T09:59:00.000Z' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
  });

  it('stops on cancel', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));

    render(<LeadMapper {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Listen for a test' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const before = apiCalls.filter((c) => c.path.endsWith('/lead-sample')).length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(apiCalls.filter((c) => c.path.endsWith('/lead-sample')).length).toBe(before);
    expect(screen.queryByText(/Waiting for a test lead/)).toBeNull();
  });

  it('gives up after two minutes and says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));

    render(<LeadMapper {...props()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Listen for a test' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(121_000);
    });
    expect(screen.getByText(/No test lead arrived/)).toBeTruthy();
    const count = apiCalls.filter((c) => c.path.endsWith('/lead-sample')).length;
    // The read at the press, then one every two seconds.
    expect(count).toBeLessThanOrEqual(61);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(apiCalls.filter((c) => c.path.endsWith('/lead-sample')).length).toBe(count);
  });

  it('offers the last received sample when one exists', async () => {
    storedSample = { body: SAMPLE, receivedAt: new Date().toISOString() };
    await renderMapper({ sampleReceivedAt: storedSample.receivedAt });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use the last received sample' }));
    });
    await settle();
    expect(within(fields()).getByText('Current.Phone')).toBeTruthy();
    // Loading a sample that was already there is not a new delivery.
    expect(onTestReceived).not.toHaveBeenCalled();
  });
});

describe('a workspace switch', () => {
  it('ignores a preview and a save that come back after it', async () => {
    let releasePreview: (v: LeadPreview) => void = () => {};
    let releaseSave: (v: unknown) => void = () => {};
    handler = async (path, method, body) => {
      if (path.endsWith('/preview')) return new Promise((r) => (releasePreview = r));
      if (method === 'PUT') return new Promise((r) => (releaseSave = r));
      return backend()(path, method, body);
    };

    const { rerender } = render(<LeadMapper {...props()} />);
    await settle();
    pasteSample();
    assign('Current.Phone', 'Phone');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
    });

    rerender(<LeadMapper {...props({ workspaceId: 'ws-2' })} />);
    await settle();

    await act(async () => {
      releasePreview({
        rows: [{ phone: '+919000000001', name: 'Test Person', email: null, tags: [], variables: {} }],
        invalid: [],
      });
      releaseSave({ mapping: null });
    });
    await settle();

    expect(screen.queryByText('+919000000001')).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    // The pasted sample belonged to the workspace that was left.
    expect(screen.queryByRole('region', { name: 'Fields in the sample' })).toBeNull();
  });
});
