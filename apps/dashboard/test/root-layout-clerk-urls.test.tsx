import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

/**
 * Without signInUrl / signUpUrl, ClerkJS falls back to the instance's hosted
 * Account Portal whenever it routes a user to "the sign-up page" (for one, a
 * Google sign-up Clerk Protect wants to challenge), which leaves the app for
 * <instance>.accounts.dev. The provider must name the app's own pages.
 */

function ClerkProviderStub({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}
vi.mock('@clerk/nextjs', () => ({ ClerkProvider: ClerkProviderStub }));
vi.mock('@/components/workspace-provider', () => ({
  WorkspaceProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const { default: RootLayout } = await import('@/app/layout');

function findProvider(node: ReactNode): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null;
  if (node.type === ClerkProviderStub) return node as ReactElement<Record<string, unknown>>;
  const children = (node.props as { children?: ReactNode }).children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const hit = findProvider(child);
    if (hit) return hit;
  }
  return null;
}

describe('the root layout', () => {
  it("points ClerkProvider at the app's own sign-in and sign-up pages", () => {
    const provider = findProvider(RootLayout({ children: null }));
    expect(provider).not.toBeNull();
    expect(provider!.props).toMatchObject({ signInUrl: '/sign-in', signUpUrl: '/sign-up' });
  });
});
