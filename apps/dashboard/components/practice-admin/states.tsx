'use client';

import { TabError } from '@/components/agents/tab-state';
import { ApiError } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';

/**
 * Loading-failure handling for every Sales Practice screen.
 *
 * Three refusals are facts about the workspace, the person or the deployment
 * rather than the request, and none is helped by asking again, so none of
 * them offers a retry:
 *
 * - `PRACTICE_NOT_ENABLED` (404): Pineyard has not switched the product on.
 * - `FORBIDDEN` (403): not a sales lead here and not an Pineyard admin.
 * - an unmounted route: a backend older than this dashboard.
 */

export const NOT_ENABLED_MESSAGE = "Sales Practice isn't turned on for this workspace. Contact Pineyard.";
export const FORBIDDEN_MESSAGE = 'Only sales leads and Pineyard admins can open Sales Practice.';

export function practiceNotEnabled(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'PRACTICE_NOT_ENABLED';
}

export function practiceForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'FORBIDDEN';
}

/**
 * The server's own sentence for a Sales Practice refusal. Every `PRACTICE_*`
 * code is backend-authored and names the one thing to do (a persona not ready
 * to publish, one with calls that cannot be deleted), so it is shown
 * verbatim.
 */
export function practiceMessage(error: unknown, fallback: string, overrides?: Record<string, string>): string {
  if (error instanceof ApiError && error.code.startsWith('PRACTICE_') && error.message.trim()) {
    return overrides?.[error.code] ?? error.message;
  }
  if (error instanceof ApiError && (error.code === 'VALIDATION_ERROR' || error.code === 'NOT_FOUND') && error.message.trim()) {
    return error.message;
  }
  return userMessage(error, fallback, overrides);
}

export function PracticeLoadError({
  error,
  what,
  onRetry,
}: {
  error: unknown;
  what: string;
  onRetry?: () => void;
}) {
  if (practiceNotEnabled(error)) {
    return <TabError title="Sales Practice is off" message={NOT_ENABLED_MESSAGE} />;
  }
  if (practiceForbidden(error) || (error instanceof ApiError && error.status === 403)) {
    return <TabError title="No access" message={FORBIDDEN_MESSAGE} />;
  }
  if (routeNotServed(error)) {
    return (
      <TabError
        title="Sales Practice needs a newer server"
        message="This environment's backend does not serve Sales Practice yet. Nothing needs doing on your side."
      />
    );
  }
  return (
    <TabError
      title={`Could not load ${what}`}
      message={practiceMessage(error, `Nothing about ${what} could be read, so nothing is shown rather than something that might be wrong.`)}
      onRetry={onRetry}
    />
  );
}
