import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * The auth pages changed layout and backdrop only. What these tests guard:
 * both pages render the sky with the decided palette (S2, full-bleed), every
 * line of copy is the one that shipped before, and Clerk's form — captcha slot
 * included — sits inside the frosted panel. jsdom has no WebGL, so the sky is
 * a mock that records its props; SkyHero's own behaviour is covered by the
 * sky-study tests.
 */

const sky = vi.fn(
  ({ palette, children }: { palette?: string; children?: React.ReactNode }) => (
    <div data-testid="sky-hero" data-palette={palette}>{children}</div>
  ),
);
vi.mock('@/components/ui/sky-hero', () => ({ SkyHero: (p: never) => sky(p) }));

const push = vi.fn();
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/sign-up',
}));

const signIn = {
  authenticateWithRedirect: vi.fn(async () => {}),
  create: vi.fn(),
  attemptFirstFactor: vi.fn(),
};
const signUp = {
  authenticateWithRedirect: vi.fn(async () => {}),
  create: vi.fn(async () => ({})),
  prepareEmailAddressVerification: vi.fn(async () => ({})),
  attemptEmailAddressVerification: vi.fn(),
};
const setActive = vi.fn(async () => {});
vi.mock('@clerk/nextjs/legacy', () => ({
  useSignIn: () => ({ isLoaded: true, signIn, setActive }),
  useSignUp: () => ({ isLoaded: true, signUp, setActive }),
}));

beforeEach(() => {
  search = '';
  sky.mockClear();
  push.mockClear();
  for (const fn of Object.values(signIn)) fn.mockClear();
  for (const fn of Object.values(signUp)) fn.mockClear();
});
afterEach(() => cleanup());

async function renderSignIn() {
  const Page = (await import('@/app/(auth)/sign-in/[[...sign-in]]/page')).default;
  await act(async () => { render(<Page />); });
}
async function renderSignUp() {
  const Page = (await import('@/app/(auth)/sign-up/[[...sign-up]]/page')).default;
  await act(async () => { render(<Page />); });
}

function skyProps() {
  expect(sky).toHaveBeenCalled();
  return sky.mock.calls[sky.mock.calls.length - 1][0] as {
    palette?: string; count?: number; speed?: number;
  };
}

describe('sign-in page, full-bleed', () => {
  it('renders one full-page SkyHero with palette S2 at the lab count and speed', async () => {
    await renderSignIn();
    expect(screen.getAllByTestId('sky-hero')).toHaveLength(1);
    expect(screen.getByTestId('sky-hero').dataset.palette).toBe('A0');
    expect(skyProps()).toMatchObject({ palette: 'A0', count: 5, speed: 0.7 });
  });

  it('keeps the wordmark, heading, subtitle and footer copy', async () => {
    await renderSignIn();
    const hero = screen.getByTestId('sky-hero');
    expect(within(hero).getByText('Pineyard')).toBeTruthy();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toBe('Sign in to Pineyard');
    expect(within(hero).getByText('Manage your voice agents and workspaces.')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Create an account' });
    expect(link.getAttribute('href')).toBe('/sign-up');
    expect(link.parentElement?.textContent).toBe('New to Pineyard? Create an account');
  });

  it('draws the scrim and puts Clerk’s form, captcha slot and footer inside the frosted panel', async () => {
    await renderSignIn();
    const hero = screen.getByTestId('sky-hero');
    const scrim = within(hero).getByTestId('auth-scrim');
    expect(scrim.style.background).toContain('linear-gradient(to bottom, transparent 35%, var(--bg) 92%)');
    expect(scrim.getAttribute('aria-hidden')).toBe('true');

    const panel = within(hero).getByTestId('auth-panel');
    expect(panel.className).toContain('bg-[var(--bg)]/80');
    expect(panel.className).toContain('backdrop-blur-[10px]');
    expect(panel.className).toContain('max-w-[380px]');
    expect(within(panel).getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(within(panel).getByText('or')).toBeTruthy();
    expect(within(panel).getByLabelText('Email')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(panel.querySelector('#clerk-captcha')).not.toBeNull();
    expect(within(panel).getByRole('link', { name: 'Create an account' })).toBeTruthy();
    // heading and subtitle sit on the sky, not in the panel
    expect(within(panel).queryByRole('heading')).toBeNull();
    expect(panel.contains(screen.getByText('Manage your voice agents and workspaces.'))).toBe(false);
  });

  it('still walks email → password and honours redirect_url', async () => {
    search = 'redirect_url=%2Fcampaigns';
    signIn.create.mockResolvedValueOnce({ status: 'complete', createdSessionId: 'sess_1' });
    await renderSignIn();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText('Password')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
    expect(signIn.create).toHaveBeenCalledWith({ identifier: 'a@b.co', password: 'hunter22' });
    expect(setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    expect(push).toHaveBeenCalledWith('/campaigns');
    // still one sky, still S2, across steps
    expect(screen.getAllByTestId('sky-hero')).toHaveLength(1);
    expect(screen.getByTestId('sky-hero').dataset.palette).toBe('A0');
  });
});

describe('sign-up page, full-bleed', () => {
  it('renders one full-page SkyHero with palette S2 at the lab count and speed', async () => {
    await renderSignUp();
    expect(screen.getAllByTestId('sky-hero')).toHaveLength(1);
    expect(screen.getByTestId('sky-hero').dataset.palette).toBe('A0');
    expect(skyProps()).toMatchObject({ palette: 'A0', count: 5, speed: 0.7 });
  });

  it('keeps the wordmark, heading, subtitle and footer copy', async () => {
    await renderSignUp();
    const hero = screen.getByTestId('sky-hero');
    expect(within(hero).getByText('Pineyard')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Create your Pineyard account');
    expect(within(hero).getByText('You can invite your team once you are in.')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link.getAttribute('href')).toBe('/sign-in');
    expect(link.parentElement?.textContent).toBe('Already have an account? Sign in');
  });

  it('puts Clerk’s form, captcha slot and footer inside the frosted panel', async () => {
    await renderSignUp();
    const panel = within(screen.getByTestId('sky-hero')).getByTestId('auth-panel');
    expect(panel.className).toContain('bg-[var(--bg)]/80');
    expect(panel.className).toContain('backdrop-blur-[10px]');
    expect(within(panel).getByRole('button', { name: 'Sign up with Google' })).toBeTruthy();
    expect(within(panel).getByText('or')).toBeTruthy();
    expect(within(panel).getByLabelText('Email')).toBeTruthy();
    expect(within(panel).getByLabelText('Password')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Create account' })).toBeTruthy();
    expect(panel.querySelector('#clerk-captcha')).not.toBeNull();
    expect(within(panel).getByRole('link', { name: 'Sign in' })).toBeTruthy();
    expect(within(panel).queryByRole('heading')).toBeNull();
  });

  it('keeps the verify step: "Check your email" on the sky, no subtitle, no footer', async () => {
    await renderSignUp();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create account' })); });
    expect(signUp.create).toHaveBeenCalledWith({ emailAddress: 'a@b.co', password: 'hunter22' });
    expect(signUp.prepareEmailAddressVerification).toHaveBeenCalledWith({ strategy: 'email_code' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check your email');
    expect(screen.queryByText('You can invite your team once you are in.')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    const panel = screen.getByTestId('auth-panel');
    expect(within(panel).getByText('Enter the 6-digit code we sent to a@b.co.')).toBeTruthy();
    expect(within(panel).getByLabelText('Verification code')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Verify email' })).toBeTruthy();
    expect(panel.querySelector('#clerk-captcha')).not.toBeNull();
    expect(screen.getByTestId('sky-hero').dataset.palette).toBe('A0');
  });
});
