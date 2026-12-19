import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SignInPage from '@/app/(auth)/sign-in/[[...sign-in]]/page';
import SignUpPage from '@/app/(auth)/sign-up/[[...sign-up]]/page';
import { AUTH_MESSAGES } from '@/components/auth/clerk-errors';
import { CONSENT } from '@/lib/messages';

const mocks = vi.hoisted(() => ({
  search: '',
  push: vi.fn(),
  replace: vi.fn(),
  setActive: vi.fn(),
  signIn: {
    create: vi.fn(),
    prepareFirstFactor: vi.fn(),
    attemptFirstFactor: vi.fn(),
    prepareSecondFactor: vi.fn(),
    attemptSecondFactor: vi.fn(),
    authenticateWithRedirect: vi.fn(),
    supportedSecondFactors: null as unknown,
  },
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

const clerkErr = (code: string) => Object.assign(new Error(code), { errors: [{ code, longMessage: 'Clerk raw text' }] });

const EMAIL_FACTOR = { supportedFirstFactors: [{ strategy: 'email_code', emailAddressId: 'idn_1' }, { strategy: 'password' }] };

beforeEach(() => {
  mocks.search = '';
  for (const fn of [mocks.push, mocks.replace, mocks.setActive]) fn.mockReset();
  for (const obj of [mocks.signIn, mocks.signUp]) {
    for (const v of Object.values(obj)) if (typeof v === 'function' && 'mockReset' in v) (v as ReturnType<typeof vi.fn>).mockReset();
  }
  mocks.signIn.supportedSecondFactors = null;
  mocks.setActive.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

async function enterEmail(email = 'rep@example.com') {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
}

describe('sign-in (Top#5, S1)', () => {
  it('emails a code by default, signs in with it and goes to a SAFE redirect', async () => {
    mocks.search = 'redirect_url=%2Fhistory';
    mocks.signIn.create.mockResolvedValue(EMAIL_FACTOR);
    mocks.signIn.prepareFirstFactor.mockResolvedValue({});
    mocks.signIn.attemptFirstFactor.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });

    render(<SignInPage />);
    expect(screen.getByText(CONSENT)).toBeTruthy();
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));

    expect(await screen.findByLabelText('Sign-in code')).toBeTruthy();
    expect(mocks.signIn.create).toHaveBeenCalledWith({ identifier: 'rep@example.com' });
    expect(mocks.signIn.prepareFirstFactor).toHaveBeenCalledWith({ strategy: 'email_code', emailAddressId: 'idn_1' });

    fireEvent.change(screen.getByLabelText('Sign-in code'), { target: { value: '12 34 56' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/history'));
    expect(mocks.signIn.attemptFirstFactor).toHaveBeenCalledWith({ strategy: 'email_code', code: '123456' });
    expect(mocks.setActive).toHaveBeenCalledWith({ session: 'sess_1' });
  });

  it.each([
    "javascript:fetch('https://atk.example/?t='+1)",
    'https://evil.example/session-expired',
    '//evil.example',
    '/\\evil.example',
  ])('never navigates to a hostile redirect_url (%s)', async (hostile) => {
    mocks.search = `redirect_url=${encodeURIComponent(hostile)}`;
    mocks.signIn.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });

    render(<SignInPage />);
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Use a password instead' }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));

    // And the OAuth completion URL is the same safe path.
    mocks.push.mockReset();
  });

  it('passes only a safe path as the Google redirectUrlComplete', async () => {
    mocks.search = 'redirect_url=https%3A%2F%2Fevil.example';
    mocks.signIn.authenticateWithRedirect.mockResolvedValue(undefined);
    render(<SignInPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    await waitFor(() =>
      expect(mocks.signIn.authenticateWithRedirect).toHaveBeenCalledWith({
        strategy: 'oauth_google',
        redirectUrl: '/sso-callback',
        redirectUrlComplete: '/',
      }),
    );
  });

  it('sends one code for a double click', async () => {
    let resolve!: (v: unknown) => void;
    mocks.signIn.create.mockReturnValue(new Promise((r) => (resolve = r)));
    mocks.signIn.prepareFirstFactor.mockResolvedValue({});
    render(<SignInPage />);
    await enterEmail();
    const send = screen.getByRole('button', { name: 'Email me a code' });
    fireEvent.click(send);
    fireEvent.click(send);
    fireEvent.submit(send.closest('form')!);
    await act(async () => resolve(EMAIL_FACTOR));
    await screen.findByLabelText('Sign-in code');
    expect(mocks.signIn.create).toHaveBeenCalledTimes(1);
    expect(mocks.signIn.prepareFirstFactor).toHaveBeenCalledTimes(1);
  });

  it('resends only after a 30-second cooldown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.signIn.create.mockResolvedValue(EMAIL_FACTOR);
    mocks.signIn.prepareFirstFactor.mockResolvedValue({});
    render(<SignInPage />);
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    const resend = (await screen.findByRole('button', { name: /Resend in \d+s/ })) as HTMLButtonElement;
    expect(resend.disabled).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    await waitFor(() => expect(mocks.signIn.prepareFirstFactor).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /Resend in \d+s/ })).toBeTruthy();
  });

  it('maps Clerk errors to the app sentences and offers sign-up for an unknown email', async () => {
    mocks.signIn.create.mockRejectedValue(clerkErr('form_identifier_not_found'));
    render(<SignInPage />);
    await enterEmail('new@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText(/couldn't find an account/)).toBeTruthy();
    expect(screen.queryByText('Clerk raw text')).toBeNull();
    const link = screen.getAllByRole('link', { name: 'Create an account' })[0] as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/sign-up?email=new%40example.com');
  });

  it('rejects a malformed email before calling Clerk, and marks the field invalid', async () => {
    render(<SignInPage />);
    await enterEmail('not-an-email');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText(AUTH_MESSAGES.emailInvalid)).toBeTruthy();
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBeTruthy();
    expect(mocks.signIn.create).not.toHaveBeenCalled();
  });

  it('handles needs_second_factor with an authenticator code instead of a dead end', async () => {
    const twoStep = { status: 'needs_second_factor', createdSessionId: null, supportedSecondFactors: [{ strategy: 'totp' }, { strategy: 'backup_code' }] };
    mocks.signIn.create.mockResolvedValue(twoStep);
    mocks.signIn.supportedSecondFactors = twoStep.supportedSecondFactors;
    mocks.signIn.attemptSecondFactor.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_2' });

    render(<SignInPage />);
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Use a password instead' }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByLabelText('Authenticator app code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use backup code instead' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Authenticator app code'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signIn.attemptSecondFactor).toHaveBeenCalledWith({ strategy: 'totp', code: '654321' });
  });

  it('forwards an invite ticket to sign-up', async () => {
    mocks.search = '__clerk_ticket=tkt_1&__clerk_status=sign_up';
    render(<SignInPage />);
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith('/sign-up?__clerk_ticket=tkt_1&__clerk_status=sign_up'),
    );
  });
});

describe('sign-up (B3)', () => {
  it('redeems an invite ticket without asking for a password or code', async () => {
    mocks.search = '__clerk_ticket=tkt_1&__clerk_status=sign_up';
    mocks.signUp.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_t' });
    render(<SignUpPage />);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signUp.create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 'tkt_1' });
    expect(mocks.signUp.create).toHaveBeenCalledTimes(1);
    expect(mocks.setActive).toHaveBeenCalledWith({ session: 'sess_t' });
  });

  it('asks only for what the ticket sign-up still needs', async () => {
    mocks.search = '__clerk_ticket=tkt_1';
    mocks.signUp.create.mockResolvedValue({
      status: 'missing_requirements',
      createdSessionId: null,
      missingFields: ['password'],
      emailAddress: 'rep@example.com',
    });
    mocks.signUp.update.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_p' });
    render(<SignUpPage />);
    fireEvent.change(await screen.findByLabelText('Choose a password'), { target: { value: 'longenough1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signUp.update).toHaveBeenCalledWith({ password: 'longenough1' });
    expect(screen.getByText('rep@example.com')).toBeTruthy();
  });

  it('signs an existing user in with the ticket', async () => {
    mocks.search = '__clerk_ticket=tkt_9&__clerk_status=sign_in';
    mocks.signIn.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_e' });
    render(<SignUpPage />);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
    expect(mocks.signIn.create).toHaveBeenCalledWith({ strategy: 'ticket', ticket: 'tkt_9' });
    expect(mocks.signUp.create).not.toHaveBeenCalled();
  });

  it('says plainly when the invite link is spent', async () => {
    mocks.search = '__clerk_ticket=tkt_old';
    mocks.signUp.create.mockRejectedValue(clerkErr('ticket_expired'));
    render(<SignUpPage />);
    expect(await screen.findByText(AUTH_MESSAGES.inviteInvalid)).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('without a ticket: email first, verified by a code, with resend', async () => {
    mocks.signUp.create.mockResolvedValue({});
    mocks.signUp.prepareEmailAddressVerification.mockResolvedValue({});
    mocks.signUp.attemptEmailAddressVerification.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_n' });
    render(<SignUpPage />);
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByLabelText('Verification code')).toBeTruthy();
    expect(mocks.signUp.create).toHaveBeenCalledWith({ emailAddress: 'rep@example.com' });
    expect(screen.getByRole('button', { name: /Resend in \d+s/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '111222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/'));
  });

  it('points an existing account to sign-in', async () => {
    mocks.signUp.create.mockRejectedValue(clerkErr('form_identifier_exists'));
    render(<SignUpPage />);
    await enterEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText(AUTH_MESSAGES.accountExists)).toBeTruthy();
  });
});
