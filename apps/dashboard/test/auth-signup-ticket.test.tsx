import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SignUpPage from '@/app/(auth)/sign-up/[[...sign-up]]/page';

/**
 * B3 for sales leads: the backend invites a lead with a Clerk invitation whose
 * redirect is `<dashboard>/sign-up`, so the page must redeem `__clerk_ticket`
 * (the ticket proves the email — no second verification step).
 */

const mocks = vi.hoisted(() => ({
  search: '',
  push: vi.fn(),
  replace: vi.fn(),
  setActive: vi.fn(),
  signIn: { create: vi.fn(), authenticateWithRedirect: vi.fn() },
  signUp: {
    create: vi.fn(),
    update: vi.fn(),
    prepareEmailAddressVerification: vi.fn(),
    attemptEmailAddressVerification: vi.fn(),
    authenticateWithRedirect: vi.fn(),
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
  usePathname: () => '/sign-up',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@clerk/nextjs/legacy', () => ({
  useSignIn: () => ({ isLoaded: true, signIn: mocks.signIn, setActive: mocks.setActive }),
  useSignUp: () => ({ isLoaded: true, signUp: mocks.signUp, setActive: mocks.setActive }),
}));
vi.mock('@/components/auth/auth-backdrop', () => ({
  AuthBackdrop: ({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
      {footer}
    </main>
  ),
}));

const clerkErr = (code: string) => Object.assign(new Error(code), { errors: [{ code, longMessage: 'Clerk raw text' }] });

beforeEach(() => {
  mocks.search = '';
  for (const fn of [mocks.push, mocks.replace, mocks.setActive]) fn.mockReset();
  for (const obj of [mocks.signIn, mocks.signUp]) for (const fn of Object.values(obj)) fn.mockReset();
  mocks.setActive.mockResolvedValue(undefined);
});

describe('sign-up with a lead invitation ticket (B3)', () => {
  it('redeems the ticket without a password or code and signs the lead in', async () => {
    mocks.search = '__clerk_ticket=tkt_1&__clerk_status=sign_up';
    mocks.signUp.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    render(<SignUpPage />);
    expect(screen.getByRole('heading', { name: 'Accepting your invitation…' })).toBeTruthy();
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signUp.create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 'tkt_1' });
    expect(mocks.setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    expect(mocks.signUp.prepareEmailAddressVerification).not.toHaveBeenCalled();
  });

  it('asks only for what the ticket sign-up still needs', async () => {
    mocks.search = '__clerk_ticket=tkt_1';
    mocks.signUp.create.mockResolvedValue({
      status: 'missing_requirements',
      createdSessionId: null,
      missingFields: ['password'],
      emailAddress: 'lead@acme.test',
    });
    mocks.signUp.update.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_2' });
    render(<SignUpPage />);
    const field = await screen.findByLabelText('Choose a password');
    expect(screen.getByText('lead@acme.test')).toBeTruthy();
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    fireEvent.change(field, { target: { value: 'longenough' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signUp.update).toHaveBeenCalledWith({ password: 'longenough' });
  });

  it('signs an existing account in with the ticket when Clerk says sign_in', async () => {
    mocks.search = '__clerk_ticket=tkt_9&__clerk_status=sign_in&redirect_url=%2Fsales-practice';
    mocks.signIn.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_9' });
    render(<SignUpPage />);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/sales-practice'));
    expect(mocks.signIn.create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 'tkt_9' });
    expect(mocks.signUp.create).not.toHaveBeenCalled();
  });

  it('falls back to signing in when the account already exists', async () => {
    mocks.search = '__clerk_ticket=tkt_3';
    mocks.signUp.create.mockRejectedValue(clerkErr('form_identifier_exists'));
    mocks.signIn.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_3' });
    render(<SignUpPage />);
    await waitFor(() => expect(mocks.signIn.create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 'tkt_3' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
  });

  it('never follows an off-site redirect_url', async () => {
    mocks.search = '__clerk_ticket=tkt_1&redirect_url=https%3A%2F%2Fevil.example';
    mocks.signUp.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    render(<SignUpPage />);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
  });

  it('shows the form with a sentence when the ticket cannot be redeemed', async () => {
    mocks.search = '__clerk_ticket=tkt_old';
    mocks.signUp.create.mockRejectedValue({ errors: [{ code: 'ticket_expired' }] });
    render(<SignUpPage />);
    expect(await screen.findByText(/invitation link has expired/)).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('without a ticket: the ordinary email + password form', () => {
    render(<SignUpPage />);
    expect(screen.getByRole('heading', { name: 'Create your Pineyard account' })).toBeTruthy();
    expect(mocks.signUp.create).not.toHaveBeenCalled();
  });
});
