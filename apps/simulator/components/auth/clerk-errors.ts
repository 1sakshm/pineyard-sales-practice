/**
 * Clerk refusals, in this app's own words (Top#5, CLAUDE.md rule 2).
 *
 * Clerk's `longMessage` is written for developers ("Identifier is invalid",
 * "Couldn't find your account") and can change under us; a rep only ever sees
 * one of the sentences below, picked by the error CODE. An unknown code gets the
 * caller's fallback, never Clerk's text.
 */

export interface ClerkErrorEntry {
  code?: string;
  message?: string;
  longMessage?: string;
  meta?: { paramName?: string };
}

export function clerkErrors(err: unknown): ClerkErrorEntry[] {
  const errors = (err as { errors?: unknown })?.errors;
  return Array.isArray(errors) ? (errors as ClerkErrorEntry[]) : [];
}

export function clerkErrorCode(err: unknown): string | null {
  return clerkErrors(err)[0]?.code ?? null;
}

export const AUTH_MESSAGES = {
  emailInvalid: 'Enter a valid email address, like you@company.com.',
  emailRequired: 'Enter your email address.',
  noAccount: "We couldn't find an account for that email. If your manager added you, create one below.",
  accountExists: 'An account with this email already exists. Sign in instead.',
  passwordWrong: "That password isn't right. Try again, or email yourself a code.",
  passwordRequired: 'Enter your password.',
  passwordShort: 'Use at least 8 characters.',
  passwordWeak: 'Choose a stronger password: longer, and harder to guess.',
  passwordPwned: 'That password has appeared in a data breach elsewhere. Choose a different one.',
  codeWrong: "That code isn't right. Check the email and try again.",
  codeExpired: 'That code has expired. Send a new one.',
  codeRequired: 'Enter the 6-digit code.',
  tooMany: 'Too many attempts. Wait a minute and try again.',
  captcha: "We couldn't confirm you're a person. Refresh the page and try again.",
  inviteInvalid: 'This invite link has expired or was already used. Sign in, or ask your manager to send a new invite.',
  notAllowed: "This email isn't allowed to sign in here. Ask your manager.",
  methodUnavailable: "That sign-in method isn't set up for this account. Try another one.",
  alreadySignedIn: "You're already signed in.",
  network: 'Could not reach the sign-in service. Check your connection and try again.',
  generic: 'Something went wrong. Try again.',
} as const;

const BY_CODE: Record<string, string> = {
  form_identifier_not_found: AUTH_MESSAGES.noAccount,
  form_identifier_exists: AUTH_MESSAGES.accountExists,
  identification_exists: AUTH_MESSAGES.accountExists,
  form_password_incorrect: AUTH_MESSAGES.passwordWrong,
  form_password_length_too_short: AUTH_MESSAGES.passwordShort,
  form_password_pwned: AUTH_MESSAGES.passwordPwned,
  form_password_not_strong_enough: AUTH_MESSAGES.passwordWeak,
  form_password_validation_failed: AUTH_MESSAGES.passwordWeak,
  form_password_size_in_bytes_exceeded: AUTH_MESSAGES.passwordWeak,
  form_code_incorrect: AUTH_MESSAGES.codeWrong,
  verification_failed: AUTH_MESSAGES.codeWrong,
  verification_expired: AUTH_MESSAGES.codeExpired,
  form_code_expired: AUTH_MESSAGES.codeExpired,
  too_many_requests: AUTH_MESSAGES.tooMany,
  rate_limit_exceeded: AUTH_MESSAGES.tooMany,
  user_locked: AUTH_MESSAGES.tooMany,
  captcha_invalid: AUTH_MESSAGES.captcha,
  captcha_missing_token: AUTH_MESSAGES.captcha,
  captcha_unavailable: AUTH_MESSAGES.captcha,
  not_allowed_access: AUTH_MESSAGES.notAllowed,
  not_allowed_to_sign_up: AUTH_MESSAGES.notAllowed,
  strategy_for_user_invalid: AUTH_MESSAGES.methodUnavailable,
  session_exists: AUTH_MESSAGES.alreadySignedIn,
  identifier_already_signed_in: AUTH_MESSAGES.alreadySignedIn,
};

/** Clerk names the field when a parameter is badly shaped or missing. */
function byParam(entry: ClerkErrorEntry): string | null {
  const param = entry.meta?.paramName ?? '';
  const missing = entry.code === 'form_param_nil' || entry.code === 'form_param_missing';
  const invalid = entry.code === 'form_param_format_invalid' || entry.code === 'form_param_value_invalid';
  if (!missing && !invalid) return null;
  if (/ticket/i.test(param)) return AUTH_MESSAGES.inviteInvalid;
  if (/email|identifier/i.test(param)) return missing ? AUTH_MESSAGES.emailRequired : AUTH_MESSAGES.emailInvalid;
  if (/password/i.test(param)) return missing ? AUTH_MESSAGES.passwordRequired : AUTH_MESSAGES.passwordWeak;
  if (/code/i.test(param)) return missing ? AUTH_MESSAGES.codeRequired : AUTH_MESSAGES.codeWrong;
  return null;
}

/**
 * The sentence to show for a failed Clerk call. Network failures (a thrown
 * TypeError from fetch, no `errors` array) get their own sentence.
 */
export function clerkMessage(err: unknown, fallback: string = AUTH_MESSAGES.generic): string {
  const first = clerkErrors(err)[0];
  if (!first) {
    if (err instanceof TypeError) return AUTH_MESSAGES.network;
    return fallback;
  }
  const code = first.code ?? '';
  if (BY_CODE[code]) return BY_CODE[code];
  const param = byParam(first);
  if (param) return param;
  if (code.includes('ticket') || code.startsWith('invitation')) return AUTH_MESSAGES.inviteInvalid;
  return fallback;
}
