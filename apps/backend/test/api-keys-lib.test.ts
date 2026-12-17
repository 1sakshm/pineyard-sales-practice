import { describe, expect, it } from 'vitest';
import {
  generateApiKey,
  generateHookToken,
  hashApiKey,
  looksLikeApiKey,
  looksLikeHookToken,
} from '../src/lib/apiKeys.js';

describe('api keys', () => {
  it('mints a prefixed key whose hash is stable and whose last four match', () => {
    const { key, keyHash, lastFour } = generateApiKey();
    expect(key.startsWith('pineyard_live_')).toBe(true);
    expect(key.length).toBeGreaterThan(40);
    expect(hashApiKey(key)).toBe(keyHash);
    expect(key.endsWith(lastFour)).toBe(true);
    expect(keyHash).not.toContain(key);
  });

  it('never mints the same key twice', () => {
    expect(generateApiKey().key).not.toBe(generateApiKey().key);
  });

  it('recognises only the shape it mints', () => {
    expect(looksLikeApiKey(generateApiKey().key)).toBe(true);
    expect(looksLikeApiKey('rg_live_abc')).toBe(false);
    expect(looksLikeApiKey('pineyard_live_')).toBe(false);
  });
});

describe('intake hook tokens', () => {
  it('mints a prefixed token whose hash is stable and whose last four match', () => {
    const { token, tokenHash, lastFour } = generateHookToken();
    expect(token).toMatch(/^pineyard_hook_[A-Za-z0-9_-]{43}$/);
    expect(hashApiKey(token)).toBe(tokenHash);
    expect(token.endsWith(lastFour)).toBe(true);
    expect(lastFour).toHaveLength(4);
  });

  it('never mints the same token twice', () => {
    expect(generateHookToken().token).not.toBe(generateHookToken().token);
  });

  it('recognises only the shape it mints, and keeps keys and tokens apart', () => {
    expect(looksLikeHookToken(generateHookToken().token)).toBe(true);
    expect(looksLikeHookToken('pineyard_hook_')).toBe(false);
    expect(looksLikeHookToken(`${generateHookToken().token}x`)).toBe(false);
    // Neither credential is accepted where the other belongs.
    expect(looksLikeHookToken(generateApiKey().key)).toBe(false);
    expect(looksLikeApiKey(generateHookToken().token)).toBe(false);
  });
});
