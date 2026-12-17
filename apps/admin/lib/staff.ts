import 'server-only';

import { redirect } from 'next/navigation';
import { apiFetch, UnauthorizedError, type ApiRequest } from '@/lib/api';

/**
 * What every page uses to read the API.
 *
 * A rejected or missing token sends the reader to the login screen rather than
 * to an error page. A wrong token is a sign-in problem, and a console that
 * answers it with a red box teaches staff that red boxes are normal. Every
 * other failure is left to throw, and the nearest `error.tsx` renders it as
 * itself.
 */
export async function staffFetch<T>(path: string, options?: ApiRequest): Promise<T> {
  try {
    return await apiFetch<T>(path, options);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      redirect('/login');
    }
    throw err;
  }
}
