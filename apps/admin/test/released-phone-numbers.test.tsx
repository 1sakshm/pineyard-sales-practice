import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ReleasedView } from '@/app/(console)/phone-numbers/released-view';
import { SortableTh } from '@/components/ui/sortable-th';
import { PlatformStatus } from '@/components/ui/status-pill';
import { matchesInventory, onboardableNumbers, releaseReasonLabel } from '@/lib/phone-numbers';
import type { PhoneNumberRow, ReleasedPhoneNumberRow } from '@/lib/types';

const row = (over: Partial<ReleasedPhoneNumberRow>): ReleasedPhoneNumberRow => ({
  id: 'r1',
  phone_number_id: 'p1',
  did: '+911111',
  number_type: 'Landline',
  workspace: { id: 'w1', name: 'Acme', slug: 'acme' },
  rented_at: '2026-01-01T00:00:00Z',
  released_at: '2026-02-01T00:00:00Z',
  reason: 'RELEASED_BY_WORKSPACE',
  ...over,
});

const ROWS = [
  row({}),
  row({
    id: 'upstream:p2',
    phone_number_id: 'p2',
    did: '+912222',
    workspace: null,
    rented_at: null,
    released_at: '2026-03-01T00:00:00Z',
    reason: 'RELEASED_UPSTREAM',
  }),
  row({ id: 'r3', did: '+913333', released_at: '2026-01-15T00:00:00Z', reason: 'NONPAYMENT' }),
];

function bodyRows() {
  const [, ...rows] = screen.getAllByRole('row');
  return rows;
}

describe('release reasons', () => {
  it('labels every reason and renders an unknown one as itself', () => {
    expect(releaseReasonLabel('RELEASED_BY_WORKSPACE')).toBe('Released by workspace');
    expect(releaseReasonLabel('NONPAYMENT')).toBe('Payment failed');
    expect(releaseReasonLabel('RELEASED_UPSTREAM')).toBe('Released by carrier (VoiceLink)');
    expect(releaseReasonLabel('STAFF')).toBe('Removed by staff');
    expect(releaseReasonLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });

  it('labels the inventory status RELEASED_UPSTREAM', () => {
    render(<PlatformStatus status="RELEASED_UPSTREAM" />);
    expect(screen.getByText('Released by carrier')).toBeInTheDocument();
  });
});

describe('ReleasedView', () => {
  const view = (props: Partial<Parameters<typeof ReleasedView>[0]> = {}) =>
    render(
      <table>
        <tbody>
          <tr>
            <td>
              <ReleasedView
                rows={ROWS}
                pending={null}
                chips={null}
                search={undefined}
                sortParam={undefined}
                page={undefined}
                {...props}
              />
            </td>
          </tr>
        </tbody>
      </table>,
    );

  it('lists newest release first, with workspace links and a dash when there is none', () => {
    view();
    const rows = bodyRows().filter((r) => within(r).queryByText(/^\+91/));
    expect(rows.map((r) => within(r).getByText(/^\+91/).textContent)).toEqual([
      '+912222',
      '+911111',
      '+913333',
    ]);
    expect(within(rows[0]).getAllByText('—')).toHaveLength(2);
    expect(within(rows[0]).getByText('Released by carrier (VoiceLink)')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('link', { name: 'Acme' })).toHaveAttribute(
      'href',
      '/workspaces/w1',
    );
  });

  it('sorts by number on request', () => {
    view({ sortParam: 'number' });
    const dids = screen.getAllByText(/^\+91\d+$/).map((el) => el.textContent);
    expect(dids).toEqual(['+911111', '+912222', '+913333']);
  });

  it('searches by number and by workspace', () => {
    view({ search: 'acme' });
    expect(screen.queryByText('+912222')).not.toBeInTheDocument();
    expect(screen.getByText('+911111')).toBeInTheDocument();
    expect(screen.getByText('+913333')).toBeInTheDocument();
  });

  it('says when nothing matches the search', () => {
    view({ search: 'nobody' });
    expect(screen.getByText('No released number matches “nobody”')).toBeInTheDocument();
  });

  it('says a page past the end is past the end, not a failed search', () => {
    view({ page: '9' });
    expect(screen.getByText('No released numbers on page 9')).toBeInTheDocument();
    expect(screen.queryByText(/matches/)).not.toBeInTheDocument();
  });

  it('says when nothing has been released', () => {
    view({ rows: [] });
    expect(screen.getByText('No number has been released yet')).toBeInTheDocument();
  });

  it('names the endpoint when the API does not serve it', () => {
    view({ rows: null, pending: 'Not served' });
    expect(screen.getByText('GET /api/admin/phone-numbers/released')).toBeInTheDocument();
  });
});

describe('SortableTh', () => {
  const header = (sort: { key: 'number'; dir: 'asc' | 'desc' } | null) =>
    render(
      <table>
        <thead>
          <tr>
            <SortableTh column="number" sort={sort} href={(s) => `/x?sort=${s}`}>
              Number
            </SortableTh>
          </tr>
        </thead>
      </table>,
    );

  it('marks the active column and links to the flipped order', () => {
    header({ key: 'number', dir: 'asc' });
    expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/x?sort=-number');
  });

  it('starts an inactive column ascending', () => {
    header(null);
    expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'none');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/x?sort=number');
  });
});

describe('onboardableNumbers', () => {
  it('drops carrier-released numbers and keeps reserved ones', () => {
    const rows = [
      { id: 'a', status: 'UNASSIGNED', reserved: false },
      { id: 'b', status: 'RELEASED_UPSTREAM', reserved: false },
      { id: 'c', status: 'UNASSIGNED', reserved: true },
      { id: 'd', status: 'RELEASED_NONPAYMENT', reserved: false },
    ];
    expect(onboardableNumbers(rows).map((r) => r.id)).toEqual(['a', 'c', 'd']);
  });
});

describe('matchesInventory', () => {
  const number = (over: Partial<PhoneNumberRow>): PhoneNumberRow => ({
    id: 'p1',
    did: '+911111',
    country_code: 'IN',
    number_type: 'Landline',
    status: 'UNASSIGNED',
    monthly_price_credits: '100',
    rented_at: null,
    next_renewal_at: null,
    past_due_since: null,
    external_id: 'ext-1',
    provider: 'voicelink',
    provider_status: null,
    provider_expires_at: null,
    last_synced_at: null,
    price_is_default: true,
    rented_price_credits: null,
    workspace: null,
    reserved: false,
    ...over,
  });
  const now = Date.UTC(2026, 10, 3);

  it('keeps a carrier-released number out of the pool', () => {
    expect(matchesInventory(number({}), 'pool', '', now)).toBe(true);
    expect(matchesInventory(number({ status: 'RELEASED_UPSTREAM' }), 'pool', '', now)).toBe(false);
  });

  it('keeps a reserved number out of the pool', () => {
    expect(matchesInventory(number({ reserved: true }), 'pool', '', now)).toBe(false);
  });

  it('keeps a rented number out of the pool', () => {
    expect(
      matchesInventory(
        number({ workspace: { id: 'w1', name: 'Acme', slug: 'acme' } }),
        'pool',
        '',
        now,
      ),
    ).toBe(false);
  });

  it('counts only reserved === true as Reserved, not an API that cannot say', () => {
    expect(matchesInventory(number({ reserved: true }), 'reserved', '', now)).toBe(true);
    expect(matchesInventory(number({ reserved: false }), 'reserved', '', now)).toBe(false);
    expect(matchesInventory(number({ reserved: undefined }), 'reserved', '', now)).toBe(false);
  });

  it('searches the DID, the external id and the workspace name, lower-cased', () => {
    const row = number({
      did: '+911234',
      external_id: 'VL-99',
      workspace: { id: 'w1', name: 'Acme Corp', slug: 'acme' },
    });
    expect(matchesInventory(row, 'all', '1234', now)).toBe(true);
    expect(matchesInventory(row, 'all', 'vl-99', now)).toBe(true);
    expect(matchesInventory(row, 'all', 'acme c', now)).toBe(true);
    expect(matchesInventory(row, 'all', 'nope', now)).toBe(false);
    expect(matchesInventory(number({ workspace: null }), 'all', 'acme', now)).toBe(false);
  });

  it('applies the search inside a filter', () => {
    expect(matchesInventory(number({ did: '+91555' }), 'pool', '555', now)).toBe(true);
    expect(matchesInventory(number({ did: '+91555' }), 'pool', '777', now)).toBe(false);
  });

  it('matches rented, renewing-soon and past-due as the page does', () => {
    const rented = number({ workspace: { id: 'w1', name: 'Acme', slug: 'acme' } });
    expect(matchesInventory(rented, 'rented', '', now)).toBe(true);
    expect(matchesInventory(number({}), 'rented', '', now)).toBe(false);
    expect(
      matchesInventory(number({ next_renewal_at: '2026-11-05T00:00:00Z' }), 'expiring', '', now),
    ).toBe(true);
    expect(
      matchesInventory(number({ next_renewal_at: '2027-01-05T00:00:00Z' }), 'expiring', '', now),
    ).toBe(false);
    expect(
      matchesInventory(number({ past_due_since: '2026-10-01T00:00:00Z' }), 'past-due', '', now),
    ).toBe(true);
    expect(matchesInventory(number({}), 'past-due', '', now)).toBe(false);
    expect(matchesInventory(number({ status: 'RELEASED_UPSTREAM' }), 'all', '', now)).toBe(true);
  });
});
