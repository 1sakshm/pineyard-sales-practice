import { createHash, randomBytes } from 'node:crypto';

/**
 * Workspace API keys for the public lead API.
 *
 * The key is 32 random bytes, so a plain SHA-256 is the right hash: there is
 * nothing to brute-force that a slow hash would protect. Only the hash is
 * stored; the key is shown once.
 */
export const API_KEY_PREFIX = 'pineyard_live_';

// 32 bytes of base64url is always 43 characters, unpadded.
const SHAPE = /^pineyard_live_[A-Za-z0-9_-]{43}$/;

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** A cheap shape check, so a malformed header never costs a database lookup. */
export function looksLikeApiKey(value: string): boolean {
  return SHAPE.test(value);
}

export function generateApiKey(): { key: string; keyHash: string; lastFour: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, keyHash: hashApiKey(key), lastFour: key.slice(-4) };
}

/**
 * A campaign's secret intake URL token: the same 32 random bytes as a key,
 * so the same plain SHA-256 and the same show-once rule.
 *
 * A prefix of its own, so neither credential is accepted where the other
 * belongs — a key pasted into a URL, or a token pasted into a header, fails
 * the shape check rather than reaching a lookup.
 */
export const HOOK_TOKEN_PREFIX = 'pineyard_hook_';

const HOOK_SHAPE = /^pineyard_hook_[A-Za-z0-9_-]{43}$/;

/** A cheap shape check, so a guessed URL never costs a database lookup. */
export function looksLikeHookToken(value: string): boolean {
  return HOOK_SHAPE.test(value);
}

export function generateHookToken(): { token: string; tokenHash: string; lastFour: string } {
  const token = HOOK_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, tokenHash: hashApiKey(token), lastFour: token.slice(-4) };
}
