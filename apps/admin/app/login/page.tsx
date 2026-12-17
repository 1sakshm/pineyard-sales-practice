import { EnvironmentBadge } from '@/components/shell/environment-badge';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in — Pineyard staff console' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-[340px]">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wide uppercase">
          <span aria-hidden className="h-3 w-[3px] rounded-full bg-[var(--staff)]" />
          <span className="text-[var(--staff)]">Pineyard staff</span>
        </p>
        <h1 className="mt-2 text-[15px] font-semibold">Staff console</h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          Platform operations. Enter the staff token to continue.
        </p>

        {/* Shown before the token is typed, not after. Which backend a token is
            being handed to is the thing worth knowing first. */}
        <div className="mt-4">
          <EnvironmentBadge />
        </div>

        {/* Only a same-origin path is carried through, so a crafted `?next=`
            cannot turn the sign-in into a redirect somewhere else. */}
        <LoginForm next={next?.startsWith('/') && !next.startsWith('//') ? next : '/'} />
      </div>
    </main>
  );
}
