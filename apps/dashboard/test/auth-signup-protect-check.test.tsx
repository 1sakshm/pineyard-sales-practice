import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SignUpPage from '@/app/(auth)/sign-up/[[...sign-up]]/page';

/**
 * Clerk Protect ("Challenge suspicious sign-ups") can stop a sign-up for a
 * challenge. The custom form here is built on the legacy hooks, which cannot
 * run that challenge, so Clerk hands the sign-up to the sign-up URL, under a
 * sub-path such as /sign-up/protect-check. Only Clerk's own <SignUp /> can
 * show the challenge, so the page renders it there, and whenever the sign-up
 * in progress is waiting on `protect_check`. /sign-up itself keeps the form.
 */

const mocks = vi.hoisted(() => ({
  pathname: '/sign-up',
  signUp: { missingFields: [] as string[] },
  clerkSignUpProps: null as Record<string, unknown> | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => mocks.pathname,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@clerk/nextjs/legacy', () => ({
  useSignIn: () => ({ isLoaded: true, signIn: {}, setActive: vi.fn() }),
  useSignUp: () => ({ isLoaded: true, signUp: mocks.signUp, setActive: vi.fn() }),
}));
vi.mock('@clerk/nextjs', () => ({
  SignUp: (props: Record<string, unknown>) => {
    mocks.clerkSignUpProps = props;
    return <div data-testid="clerk-sign-up" />;
  },
}));
vi.mock('@/components/auth/auth-backdrop', () => ({
  AuthBackdrop: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

beforeEach(() => {
  mocks.pathname = '/sign-up';
  mocks.signUp.missingFields = [];
  mocks.clerkSignUpProps = null;
});

describe('the sign-up route and Clerk Protect', () => {
  it("renders Clerk's <SignUp /> on /sign-up/protect-check, routed under /sign-up", () => {
    mocks.pathname = '/sign-up/protect-check';
    render(<SignUpPage />);
    expect(screen.getByTestId('clerk-sign-up')).toBeTruthy();
    expect(mocks.clerkSignUpProps).toMatchObject({ routing: 'path', path: '/sign-up', signInUrl: '/sign-in' });
  });

  it("renders Clerk's <SignUp /> when the sign-up in progress waits on protect_check", () => {
    mocks.signUp.missingFields = ['protect_check'];
    render(<SignUpPage />);
    expect(screen.getByTestId('clerk-sign-up')).toBeTruthy();
  });

  it('keeps the custom form on /sign-up otherwise', () => {
    render(<SignUpPage />);
    expect(screen.queryByTestId('clerk-sign-up')).toBeNull();
    expect(screen.getByLabelText(/email/i)).toBeTruthy();
  });
});
