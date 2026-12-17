'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    let res: Response;
    try {
      res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    } catch {
      setError('Could not reach this app’s server.');
      setSubmitting(false);
      return;
    }

    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      setError(payload?.error?.message ?? 'Sign-in failed.');
      setSubmitting(false);
      return;
    }

    // `refresh` as well as `push`: the layout above was rendered for a caller
    // with no session, and without it the console paints its signed-out shell.
    router.push(next);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="mt-5">
      <Label htmlFor="token">Staff token</Label>
      <Input
        id="token"
        type="password"
        value={token}
        autoComplete="off"
        autoFocus
        onChange={(event) => setToken(event.target.value)}
        placeholder="••••••••"
      />
      <FieldError>{error}</FieldError>
      <Button type="submit" variant="primary" loading={submitting} className="mt-3 w-full">
        Sign in
      </Button>
    </form>
  );
}
