import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Campaign, LeadDelivery, LeadIntake, LeadMapping } from '@/lib/types';

/**
 * Campaign → Settings → Lead intake.
 *
 * The claim that matters most is the secret URL's: it is on screen exactly
 * once, in the dialog that made it, and gone the moment that dialog closes.
 * Around it: who sees the section at all, which route each write reaches (and
 * in which workspace), the confirmation in front of each write that cannot be
 * taken back, and the delivery log reading as sentences rather than codes.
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

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/**
 * The mapper is its own piece of work with its own tests. Stood in for here by
 * something that shows the props it was given and can report a save, which is
 * all this section asks of it.
 */
vi.mock('@/components/campaigns/lead-intake/lead-mapper', () => ({
  LeadMapper: ({
    mapping,
    disabled,
    onSaved,
    onDirtyChange,
    onTestReceived,
  }: {
    mapping: LeadMapping | null;
    disabled: boolean;
    onSaved: (mapping: LeadMapping) => void;
    onDirtyChange: (dirty: boolean) => void;
    onTestReceived: () => void;
  }) => (
    <div data-testid="lead-mapper" data-has-mapping={mapping ? 'yes' : 'no'} data-disabled={String(disabled)}>
      <button type="button" onClick={() => onDirtyChange(true)}>
        Stand-in edit
      </button>
      <button type="button" onClick={onTestReceived}>
        Stand-in test received
      </button>
      <button
        type="button"
        onClick={() => {
          onSaved(MAPPING);
          onDirtyChange(false);
        }}
      >
        Stand-in save
      </button>
    </div>
  ),
}));

const { LeadIntakeSection } = await import('@/components/campaigns/lead-intake/lead-intake-section');

const MAPPING: LeadMapping = {
  listPath: null,
  fields: { phone: ['Current.Phone'], name: [], email: [], tags: [] },
  variables: {},
  skipIf: [],
};

const SECRET_URL = 'https://api.example.test/api/v1/hooks/pineyard_hook_s3cr3t000000000000000000000wxyz';
const NEW_SECRET_URL = 'https://api.example.test/api/v1/hooks/pineyard_hook_n3wsecret00000000000000000lmno';

const base = (ws: string) => `/api/workspaces/${ws}/campaigns/camp_1`;

function campaign(over: Partial<Campaign> = {}): Campaign {
  return { id: 'camp_1', name: 'Q3 outreach', status: 'RUNNING', stoppedAt: null, ...over } as Campaign;
}

let intake: LeadIntake;
let deliveries: LeadDelivery[];

function backend() {
  return async (path: string, method: string, body?: unknown) => {
    const b = base('ws-1');
    // Workspace two holds the same campaign id with nothing set up, so a
    // section that has moved there renders — and could wrongly show ws-1's URL.
    if (path.startsWith(base('ws-2')) && method === 'GET') {
      return path.endsWith('/lead-deliveries')
        ? { deliveries: [] }
        : { mapping: null, hook: null, sampleReceivedAt: null };
    }
    if (path === `${b}/lead-intake` && method === 'GET') return intake;
    if (path === `${b}/lead-deliveries` && method === 'GET') return { deliveries };
    if (path === `${b}/lead-hook` && method === 'POST') {
      const url = intake.hook ? NEW_SECRET_URL : SECRET_URL;
      const lastFour = url.slice(-4);
      intake = {
        ...intake,
        hook: { lastFour, createdAt: new Date().toISOString(), lastUsedAt: null },
      };
      return { url, lastFour };
    }
    if (path === `${b}/lead-hook` && method === 'DELETE') {
      intake = { ...intake, hook: null };
      return null;
    }
    if (path === `${b}/lead-mapping` && method === 'PUT') {
      intake = { ...intake, mapping: (body as { mapping: LeadMapping | null }).mapping };
      return { mapping: intake.mapping };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
}

function delivery(over: Partial<LeadDelivery> = {}): LeadDelivery {
  return {
    id: 'd1',
    via: 'HOOK',
    receivedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    leads: 1,
    added: 1,
    duplicates: 0,
    skipped: 0,
    invalid: 0,
    firstReason: null,
    maskedPhones: ['0001'],
    ...over,
  };
}

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  apiCalls.length = 0;
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
  intake = { mapping: null, hook: null, sampleReceivedAt: null };
  deliveries = [];
  handler = backend();
});

afterEach(cleanup);

const writes = () => apiCalls.filter((c) => c.method !== 'GET');

async function renderSection(
  props: Partial<{ campaign: Campaign; workspaceId: string; canEdit: boolean }> = {},
) {
  const result = render(
    <LeadIntakeSection
      campaign={props.campaign ?? campaign()}
      workspaceId={props.workspaceId ?? 'ws-1'}
      canEdit={props.canEdit ?? true}
    />,
  );
  await settle();
  return result;
}

describe('who sees it', () => {
  it('renders nothing for a member, and asks the backend nothing', async () => {
    const { container } = await renderSection({ canEdit: false });

    expect(container.innerHTML).toBe('');
    expect(apiCalls).toEqual([]);
  });

  it('reads the campaign’s intake and deliveries for an admin', async () => {
    await renderSection();

    expect(apiCalls.map((c) => `${c.method} ${c.path}`).sort()).toEqual([
      `GET ${base('ws-1')}/lead-deliveries`,
      `GET ${base('ws-1')}/lead-intake`,
    ]);
    expect(screen.getByRole('heading', { name: 'Lead intake' })).toBeTruthy();
  });
});

describe('the steps', () => {
  // Setting up a CRM is a sequence: choose the shape, get the URL, watch the
  // lead arrive. The page reads in that order.
  it('lays the section out as three numbered steps, in the order they are done', async () => {
    await renderSection();

    // The number is a badge to the eye and "Step N" to a screen reader: not
    // "1How". The space after the colon is optional only because jsdom's name
    // computation trims each inline text node where a browser keeps it.
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(3);
    ['How leads arrive', 'Your secret URL', 'Recent deliveries'].forEach((title, i) => {
      const name = new RegExp(`^Step ${i + 1}:\\s?${title}$`);
      expect(screen.getByRole('heading', { level: 3, name })).toBe(headings[i]);
    });
  });
});

describe('the secret URL', () => {
  it('says what it is for before one exists, and points at API keys', async () => {
    await renderSection();

    expect(screen.getByText(/can’t send an authorization header/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Create URL' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('link', { name: /API key/i }).getAttribute('href')).toBe('/settings/api-keys');
  });

  it('shows a new URL once, only Done closes it, and closing removes it', async () => {
    await renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create URL' }));
    });
    await settle();

    expect(writes()).toEqual([{ path: `${base('ws-1')}/lead-hook`, method: 'POST', body: undefined }]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(SECRET_URL)).toBeTruthy();
    expect(within(dialog).getByText(/won’t see this URL again/i)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
    await settle();
    expect(writeText).toHaveBeenCalledWith(SECRET_URL);

    // Neither Escape nor the backdrop throws it away.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(SECRET_URL);
    expect(document.body.textContent).not.toContain('pineyard_hook_');
    expect(screen.getByText('…wxyz')).toBeTruthy();
    expect(screen.getByText('Never used')).toBeTruthy();
  });

  // The one moment the dashboard holds the URL is the moment to hand over a
  // command that uses it, shaped the way this campaign reads leads.
  it('offers a ready-to-run command with the new URL, shaped by the saved mapping', async () => {
    intake = { ...intake, mapping: MAPPING };
    await renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create URL' }));
    });
    await settle();

    const dialog = screen.getByRole('dialog');
    const command = within(dialog).getByLabelText('Command to send a test lead').textContent ?? '';
    expect(command).toContain(`curl -X POST '${SECRET_URL}'`);
    expect(command).toContain('{"Current":{"Phone":"9876543210"}}');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy command' }));
    await settle();
    expect(writeText).toHaveBeenCalledWith(command);
  });

  // `createdAt` is the server's stamp on the new URL; the browser's clock is
  // not it, and could be hours off. The response carries no stamp, so the
  // intake is read again.
  it('re-reads the intake after a create rather than guessing when the URL was made', async () => {
    const made = new Date(Date.now() - 3 * 86400_000).toISOString();
    const one = backend();
    handler = async (path, method, body) => {
      const result = await one(path, method, body);
      if (method === 'POST') intake = { ...intake, hook: { lastFour: 'wxyz', createdAt: made, lastUsedAt: null } };
      return result;
    };
    await renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create URL' }));
    });
    await settle();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    await settle();

    const reads = apiCalls.filter((c) => c.method === 'GET' && c.path === `${base('ws-1')}/lead-intake`);
    expect(reads).toHaveLength(2);
    expect(screen.getByText('…wxyz')).toBeTruthy();
    expect(screen.getByText('3 days ago')).toBeTruthy();
  });

  it('keeps the dialog open with the reason when the create is refused', async () => {
    handler = async (path, method) => {
      if (method === 'POST') {
        const { ApiError } = await import('@/lib/api');
        throw new ApiError('RATE_LIMITED', 'slow down', 429);
      }
      return backend()(path, method);
    };
    await renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create URL' }));
    });
    await settle();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toMatch(/too many attempts/i);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create URL' })).toBeTruthy();
  });

  // Right after a URL is made, the question is "did my CRM's test arrive?".
  // The card answers it without anyone pressing Refresh.
  describe('waiting for the first lead', () => {
    const intakeReads = () =>
      apiCalls.filter((c) => c.method === 'GET' && c.path === `${base('ws-1')}/lead-intake`).length;
    const deliveryReads = () =>
      apiCalls.filter((c) => c.method === 'GET' && c.path === `${base('ws-1')}/lead-deliveries`).length;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('waits on a URL never used, and says so when the first lead lands', async () => {
      intake = { ...intake, hook: { lastFour: 'ab12', createdAt: new Date().toISOString(), lastUsedAt: null } };
      await renderSection();

      expect(screen.getByRole('status').textContent).toMatch(/Waiting for your first lead/);
      expect(intakeReads()).toBe(1);

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();
      expect(intakeReads()).toBe(2);

      intake = { ...intake, hook: { ...intake.hook!, lastUsedAt: new Date().toISOString() } };
      deliveries = [delivery()];
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();

      // "Request", not "lead": the backend stamps the URL as used before it
      // reads the body, so the first thing through may have been refused.
      expect(screen.getByRole('status').textContent).toMatch(/First request arrived/);
      expect(deliveryReads()).toBe(2);
      expect(screen.getByText('Added 1 lead')).toBeTruthy();

      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      await settle();
      expect(intakeReads()).toBe(3);
    });

    // "New" is by the server's stamp on the URL, so a reload right after one is
    // made still watches, and a URL made long ago is not watched on every
    // visit: the command it points the reader at was shown once, long gone.
    it('does not wait on a URL made long ago and never used', async () => {
      intake = {
        ...intake,
        hook: { lastFour: 'ab12', createdAt: new Date(Date.now() - 3600_000).toISOString(), lastUsedAt: null },
      };
      await renderSection();

      expect(screen.queryByText(/Waiting for your first lead/)).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      await settle();
      expect(intakeReads()).toBe(1);
    });

    // The watch is bounded, and when it ends the card must stop saying it is
    // watching: a lead that lands later is nobody's to notice but Refresh.
    it('stops watching after ten minutes, and stops saying it is waiting', async () => {
      intake = { ...intake, hook: { lastFour: 'ab12', createdAt: new Date().toISOString(), lastUsedAt: null } };
      await renderSection();
      expect(screen.getByRole('status').textContent).toMatch(/Waiting for your first lead/);

      await act(async () => {
        vi.advanceTimersByTime(10 * 60_000);
      });
      await settle();
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();

      expect(screen.queryByText(/Waiting for your first lead/)).toBeNull();
      expect(screen.getByText('Never used')).toBeTruthy();
      const readsWhenEnded = intakeReads();
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await settle();
      expect(intakeReads()).toBe(readsWhenEnded);
    });

    it('does not wait on a URL already used', async () => {
      intake = {
        ...intake,
        hook: { lastFour: 'ab12', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() },
      };
      await renderSection();

      expect(screen.queryByText(/Waiting for your first lead/)).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      await settle();
      expect(intakeReads()).toBe(1);
    });
  });

  describe('an existing URL', () => {
    beforeEach(() => {
      intake = {
        ...intake,
        hook: {
          lastFour: 'ab12',
          createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(),
          lastUsedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
        },
      };
    });

    it('shows its last four and when it was created and last used', async () => {
      await renderSection();

      expect(screen.getByText('…ab12')).toBeTruthy();
      expect(screen.getByText('3 days ago')).toBeTruthy();
      expect(screen.getByText('2 hours ago')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Create URL' })).toBeNull();
    });

    it('regenerates only after a confirmation, then shows the new URL once', async () => {
      await renderSection();

      fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
      const confirm = screen.getByRole('dialog');
      expect(confirm.textContent).toContain('The current URL stops working immediately.');
      expect(writes()).toEqual([]);

      await act(async () => {
        fireEvent.click(within(confirm).getByRole('button', { name: 'Regenerate URL' }));
      });
      await settle();

      expect(writes()).toEqual([{ path: `${base('ws-1')}/lead-hook`, method: 'POST', body: undefined }]);
      const shown = screen.getByRole('dialog');
      expect(within(shown).getByText(NEW_SECRET_URL)).toBeTruthy();
      fireEvent.click(within(shown).getByRole('button', { name: 'Done' }));
      expect(screen.getByText('…lmno')).toBeTruthy();
      expect(document.body.textContent).not.toContain(NEW_SECRET_URL);
    });

    it('does nothing when the regenerate is cancelled', async () => {
      await renderSection();

      fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(writes()).toEqual([]);
    });

    it('turns the URL off after a confirmation', async () => {
      await renderSection();

      fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
      const confirm = screen.getByRole('dialog');
      expect(confirm.textContent).toMatch(/ending in ab12 stops working/i);

      await act(async () => {
        fireEvent.click(within(confirm).getByRole('button', { name: 'Turn off URL' }));
      });
      await settle();

      expect(writes()).toEqual([{ path: `${base('ws-1')}/lead-hook`, method: 'DELETE', body: undefined }]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByText('…ab12')).toBeNull();
      expect(screen.getByRole('button', { name: 'Create URL' })).toBeTruthy();
    });

    it('keeps the turn-off dialog open with the reason when it fails', async () => {
      handler = async (path, method) => {
        if (method === 'DELETE') {
          const { ApiError } = await import('@/lib/api');
          throw new ApiError('FORBIDDEN', 'nope', 403);
        }
        return backend()(path, method);
      };
      await renderSection();

      fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
      await act(async () => {
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Turn off URL' }));
      });
      await settle();

      expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain('Only workspace admins can change how leads arrive.');
      expect(screen.getByText('…ab12')).toBeTruthy();
    });
  });
});

describe('a workspace switch', () => {
  beforeEach(() => {
    intake = {
      ...intake,
      hook: { lastFour: 'ab12', createdAt: new Date().toISOString(), lastUsedAt: null },
    };
  });

  it('withdraws an open confirmation rather than posting to the new workspace', async () => {
    const { rerender } = await renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    rerender(<LeadIntakeSection campaign={campaign()} workspaceId="ws-2" canEdit />);
    await settle();

    expect(screen.queryByRole('dialog', { name: /regenerate/i })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('lets a create already in flight finish where it started, and keeps its URL on screen', async () => {
    let release: () => void = () => {};
    handler = async (path, method, body) => {
      if (method === 'POST') await new Promise<void>((r) => (release = r));
      return backend()(path, method, body);
    };
    intake = { ...intake, hook: null };
    const { rerender } = await renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create URL' }));
    });
    rerender(<LeadIntakeSection campaign={campaign()} workspaceId="ws-2" canEdit />);
    await act(async () => release());
    await settle();

    expect(writes()).toEqual([{ path: `${base('ws-1')}/lead-hook`, method: 'POST', body: undefined }]);
    expect(writes().some((c) => c.path.includes('ws-2'))).toBe(false);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(SECRET_URL)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    // The URL was made in ws-1; the section now shows ws-2 and must not claim it.
    expect(screen.queryByText('…wxyz')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create URL' })).toBeTruthy();
  });
});

describe('the payload format', () => {
  const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLButtonElement;

  it('reads Standard when nothing is mapped, and says what the standard format is', async () => {
    await renderSection();

    expect(radio('Standard').getAttribute('aria-checked')).toBe('true');
    expect(radio('Custom').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('{ "leads": [...] }')).toBeTruthy();
    expect(screen.queryByTestId('lead-mapper')).toBeNull();
  });

  it('opens the mapper on Custom without writing anything, and closes it again freely', async () => {
    await renderSection();

    fireEvent.click(radio('Custom'));
    expect(radio('Custom').getAttribute('aria-checked')).toBe('true');
    const mapper = screen.getByTestId('lead-mapper');
    expect(mapper.getAttribute('data-has-mapping')).toBe('no');
    expect(mapper.getAttribute('data-disabled')).toBe('false');

    // Nothing saved yet, so going back discards nothing the server holds.
    fireEvent.click(radio('Standard'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('lead-mapper')).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('reads Custom when a mapping is saved, and hands it to the mapper', async () => {
    intake = { ...intake, mapping: MAPPING };
    await renderSection();

    expect(radio('Custom').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('lead-mapper').getAttribute('data-has-mapping')).toBe('yes');
  });

  it('asks before leaving a saved mapping, and a cancel keeps it', async () => {
    intake = { ...intake, mapping: MAPPING };
    await renderSection();

    fireEvent.click(radio('Standard'));
    const confirm = screen.getByRole('dialog');
    expect(confirm.textContent).toMatch(/saved field mapping is removed/i);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(radio('Custom').getAttribute('aria-checked')).toBe('true');
    expect(writes()).toEqual([]);
  });

  it('saves null on confirming Standard', async () => {
    intake = { ...intake, mapping: MAPPING };
    await renderSection();

    fireEvent.click(radio('Standard'));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Use standard format' }),
      );
    });
    await settle();

    expect(writes()).toEqual([
      { path: `${base('ws-1')}/lead-mapping`, method: 'PUT', body: { mapping: null } },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(radio('Standard').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByTestId('lead-mapper')).toBeNull();
  });

  // Choosing Standard unmounts the mapper, and with it a draft and a pasted
  // sample nobody saved; nothing on the server is lost, but the reader's
  // work is, so it asks first.
  it('asks before leaving a custom draft with unsaved changes, and a cancel keeps it', async () => {
    await renderSection();

    fireEvent.click(radio('Custom'));
    fireEvent.click(screen.getByRole('button', { name: 'Stand-in edit' }));
    fireEvent.click(radio('Standard'));

    const confirm = screen.getByRole('dialog');
    expect(confirm.textContent).toMatch(/unsaved changes/i);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(radio('Custom').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('lead-mapper')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('discards the draft and switches only on confirm, writing nothing', async () => {
    await renderSection();

    fireEvent.click(radio('Custom'));
    fireEvent.click(screen.getByRole('button', { name: 'Stand-in edit' }));
    fireEvent.click(radio('Standard'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard changes' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(radio('Standard').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByTestId('lead-mapper')).toBeNull();
    expect(writes()).toEqual([]);

    // Saved, the draft is no longer unsaved: Standard switches freely again.
    fireEvent.click(radio('Custom'));
    fireEvent.click(screen.getByRole('button', { name: 'Stand-in edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stand-in save' }));
    fireEvent.click(radio('Standard'));
    expect(screen.getByRole('dialog').textContent).toMatch(/saved field mapping is removed/i);
  });

  it('asks before leaving a mapping the mapper has just saved', async () => {
    await renderSection();

    fireEvent.click(radio('Custom'));
    fireEvent.click(screen.getByRole('button', { name: 'Stand-in save' }));
    fireEvent.click(radio('Standard'));

    expect(screen.getByRole('dialog').textContent).toMatch(/saved field mapping is removed/i);
  });
});

describe('recent deliveries', () => {
  it('says nothing has arrived when the log is empty', async () => {
    await renderSection();

    expect(screen.getByText(/Nothing has arrived yet/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('renders each delivery with its door, what happened in words, and masked phones', async () => {
    deliveries = [
      delivery({
        id: 'd1',
        via: 'HOOK',
        receivedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        leads: 3,
        added: 1,
        duplicates: 1,
        skipped: 1,
        invalid: 0,
        firstReason: 'SKIPPED_BY_RULE',
        maskedPhones: ['0001', '******0002', '+91…0003'],
      }),
      delivery({
        id: 'd2',
        via: 'KEY',
        receivedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
        leads: 1,
        added: 0,
        invalid: 1,
        firstReason: 'SOMETHING_NEW',
        maskedPhones: [],
      }),
    ];
    await renderSection();

    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);

    const first = rows[0];
    expect(first.textContent).toContain('Secret URL');
    expect(within(first).getByText('5 minutes ago').getAttribute('title')).toBeTruthy();
    // No rules are saved, so the skip is not named; the counts are one hover away.
    expect(within(first).getByText('Added 1 lead · 1 already on the campaign · 1 skipped by a rule')).toBeTruthy();
    expect(first.getAttribute('title')).toBe('3 leads: 1 added, 1 duplicate, 1 skipped, 0 invalid');
    // The skip is already said; its reason sentence would say it twice.
    expect(first.textContent).not.toContain('A skip rule matched');
    expect(within(first).getByText('…0001, …0002, …0003')).toBeTruthy();
    expect(first.textContent).not.toContain('SKIPPED_BY_RULE');

    const second = rows[1];
    expect(second.textContent).toContain('API key');
    expect(within(second).getByText('1 invalid')).toBeTruthy();
    expect(second.textContent).toContain('This lead could not be added.');
    expect(second.textContent).not.toContain('SOMETHING_NEW');
  });

  it('reads the log again on Refresh', async () => {
    await renderSection();
    deliveries = [delivery({ maskedPhones: ['9876'] })];

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });
    await settle();

    expect(apiCalls.filter((c) => c.path.endsWith('/lead-deliveries'))).toHaveLength(2);
    expect(screen.getByText('…9876')).toBeTruthy();
  });

  // A test lead the mapper listened for is a delivery, so the log it reads
  // from is stale the moment the listen lands.
  it('reads the log again when the mapper receives a test lead', async () => {
    await renderSection();
    const logReads = () => apiCalls.filter((c) => c.path.endsWith('/lead-deliveries')).length;
    expect(logReads()).toBe(1);
    deliveries = [delivery({ maskedPhones: ['4321'] })];

    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stand-in test received' }));
    });
    await settle();

    expect(logReads()).toBe(2);
    expect(screen.getByText('…4321')).toBeTruthy();
  });

  it('reports a failed read rather than an empty log', async () => {
    handler = async (path, method) => {
      if (path.endsWith('/lead-deliveries')) throw new Error('boom');
      return backend()(path, method);
    };
    await renderSection();

    expect(screen.getByRole('alert').textContent).toMatch(/Could not load recent deliveries/);
    expect(screen.queryByText(/Nothing has arrived yet/)).toBeNull();
  });
});

describe('a stopped campaign', () => {
  const stopped = () => campaign({ status: 'STOPPED', stoppedAt: new Date().toISOString() });
  const disabled = (name: string, role: 'button' | 'radio' = 'button') =>
    (screen.getByRole(role, { name }) as HTMLButtonElement).disabled;

  it('says why, and offers no write', async () => {
    intake = {
      ...intake,
      mapping: MAPPING,
      hook: { lastFour: 'ab12', createdAt: new Date().toISOString(), lastUsedAt: null },
    };
    await renderSection({ campaign: stopped() });

    expect(screen.getByText(/This campaign was stopped/)).toBeTruthy();
    expect(disabled('Regenerate')).toBe(true);
    expect(disabled('Turn off')).toBe(true);
    expect(disabled('Standard', 'radio')).toBe(true);
    expect(disabled('Custom', 'radio')).toBe(true);
    expect(screen.getByTestId('lead-mapper').getAttribute('data-disabled')).toBe('true');
    // Reading is still allowed.
    expect(disabled('Refresh')).toBe(false);
  });

  it('cannot create a URL', async () => {
    await renderSection({ campaign: stopped() });

    expect(disabled('Create URL')).toBe(true);
  });
});

describe('a backend without the routes', () => {
  it('renders nothing rather than an error about this campaign', async () => {
    handler = async () => {
      const { ApiError } = await import('@/lib/api');
      throw new ApiError('INTERNAL_ERROR', 'Not Found', 404);
    };
    const { container } = await renderSection();

    expect(container.innerHTML).toBe('');
  });
});
