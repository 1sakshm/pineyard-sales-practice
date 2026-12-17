import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES, clerkErrorCode, clerkMessage } from '@/components/auth/clerk-errors';

const clerkErr = (code: string, extra: Record<string, unknown> = {}) => ({
  errors: [{ code, message: 'raw clerk message', longMessage: 'Raw Clerk long message', ...extra }],
});

describe('clerkMessage (Top#5)', () => {
  it.each([
    ['form_identifier_not_found', AUTH_MESSAGES.noAccount],
    ['form_password_incorrect', AUTH_MESSAGES.passwordWrong],
    ['form_code_incorrect', AUTH_MESSAGES.codeWrong],
    ['verification_expired', AUTH_MESSAGES.codeExpired],
    ['too_many_requests', AUTH_MESSAGES.tooMany],
    ['form_identifier_exists', AUTH_MESSAGES.accountExists],
    ['form_password_pwned', AUTH_MESSAGES.passwordPwned],
    ['captcha_invalid', AUTH_MESSAGES.captcha],
  ])('maps %s to the app sentence', (code, sentence) => {
    expect(clerkMessage(clerkErr(code))).toBe(sentence);
  });

  it('maps parameter errors by the field Clerk names', () => {
    expect(clerkMessage(clerkErr('form_param_format_invalid', { meta: { paramName: 'email_address' } }))).toBe(
      AUTH_MESSAGES.emailInvalid,
    );
    expect(clerkMessage(clerkErr('form_param_nil', { meta: { paramName: 'code' } }))).toBe(AUTH_MESSAGES.codeRequired);
    expect(clerkMessage(clerkErr('form_param_format_invalid', { meta: { paramName: 'ticket' } }))).toBe(
      AUTH_MESSAGES.inviteInvalid,
    );
  });

  it('never shows Clerk wording: unknown codes get the fallback', () => {
    expect(clerkMessage(clerkErr('something_new'), 'Fallback.')).toBe('Fallback.');
    expect(clerkMessage(clerkErr('something_new'))).toBe(AUTH_MESSAGES.generic);
    expect(clerkMessage({})).toBe(AUTH_MESSAGES.generic);
  });

  it('words a network failure as one', () => {
    expect(clerkMessage(new TypeError('Failed to fetch'))).toBe(AUTH_MESSAGES.network);
  });

  it('reads the first code', () => {
    expect(clerkErrorCode(clerkErr('form_code_incorrect'))).toBe('form_code_incorrect');
    expect(clerkErrorCode(null)).toBeNull();
  });

  it('no sentence mentions the platform supplier', () => {
    for (const s of Object.values(AUTH_MESSAGES)) expect(s).not.toMatch(/vocobase|clerk/i);
  });
});
