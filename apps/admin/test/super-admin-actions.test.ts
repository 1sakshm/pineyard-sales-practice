import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The action behind the super admin flag.
 *
 * The typed email is the stated safety mechanism of the widest permission this
 * console hands out — "the one check that a misaimed click cannot pass". Until
 * now it lived entirely in the client component, while `actions.ts` is a public
 * POST endpoint that took an account id and a boolean. That is not an auth
 * bypass — the staff cookie is the real control, and anyone holding it can
 * click through the dialog — but it is the only mutation in the repo whose
 * safety mechanism was outside the mutation, and the comment claimed otherwise.
 */

const apiFetch = vi.fn();
const revalidatePath = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { ApiError, UnauthorizedError } = await import('@/lib/api');
const { setSuperAdmin } = await import('@/app/(console)/accounts/[id]/actions');

/** The account read the grant path checks against, then the PATCH's answer. */
function serve(email = 'alice@pineyard.test') {
  apiFetch.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (!options) return { id: 'acc-1', email };
    return { id: 'acc-1', email, is_super_admin: options.method === 'PATCH' };
  });
}

function patches() {
  return apiFetch.mock.calls.filter(([, options]) => options?.method === 'PATCH');
}

beforeEach(() => {
  apiFetch.mockReset();
  revalidatePath.mockReset();
});

describe('setSuperAdmin', () => {
  it('grants when the typed email is this account’s', async () => {
    serve();

    await expect(setSuperAdmin('acc-1', true, 'alice@pineyard.test')).resolves.toEqual({
      ok: true,
      message: 'Super admin granted.',
    });
    expect(patches()).toEqual([
      ['/api/admin/accounts/acc-1/super-admin', { method: 'PATCH', body: { enabled: true } }],
    ]);
  });

  /**
   * The account is re-read here rather than trusted from the caller: the point
   * of the check is that the request has to name the account it is about, and a
   * comparison against an email the same request supplied would check nothing.
   */
  it('reads the account from the API rather than believing the request', async () => {
    serve();

    await setSuperAdmin('acc/1', true, 'alice@pineyard.test');

    // Escaped, like every other id this file puts in a path.
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/accounts/acc%2F1');
  });

  it('refuses a grant whose typed email is a different account’s', async () => {
    serve();

    const result = await setSuperAdmin('acc-1', true, 'bob@pineyard.test');

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/does not match/i);
    // Nothing was sent: the refusal is before the write, not after it.
    expect(patches()).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refuses a grant that names no email at all', async () => {
    serve();

    const result = await setSuperAdmin('acc-1', true, '   ');

    expect(result.ok).toBe(false);
    expect(patches()).toEqual([]);
  });

  /** Same rule as the dialog: an email is the same mailbox in any case, and
   *  surrounding whitespace is a paste artefact rather than an answer. */
  it('accepts the email in any case, with whitespace around it', async () => {
    serve('Alice@Pineyard.test');

    await expect(setSuperAdmin('acc-1', true, '  alice@pineyard.test ')).resolves.toMatchObject({
      ok: true,
    });
    expect(patches()).toHaveLength(1);
  });

  /** Revoking is the safe direction and takes a click, so there is no word to
   *  check and nothing to re-read before the write. */
  it('revokes without a typed email and without a second request', async () => {
    serve();

    await expect(setSuperAdmin('acc-1', false, '')).resolves.toEqual({
      ok: true,
      message: 'Super admin revoked.',
    });
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(patches()).toHaveLength(1);
  });

  it('reports a refusal from the account read instead of granting anyway', async () => {
    apiFetch.mockRejectedValue(new ApiError('NOT_FOUND', 'Account not found.', 404));

    await expect(setSuperAdmin('acc-1', true, 'alice@pineyard.test')).resolves.toEqual({
      ok: false,
      message: 'Account not found.',
    });
    expect(patches()).toEqual([]);
  });

  it('turns an expired session into a sign-in instruction, not a stack trace', async () => {
    apiFetch.mockRejectedValue(new UnauthorizedError());

    await expect(setSuperAdmin('acc-1', true, 'alice@pineyard.test')).resolves.toEqual({
      ok: false,
      message: 'Your session has expired. Sign in again.',
    });
  });

  it('revalidates the account, the listing and the audit page', async () => {
    serve();

    await setSuperAdmin('acc-1', true, 'alice@pineyard.test');

    const paths = revalidatePath.mock.calls.map(([path]) => path);
    expect(paths).toContain('/accounts/acc-1');
    expect(paths).toContain('/accounts');
    expect(paths).toContain('/super-admin-activity');
  });
});
