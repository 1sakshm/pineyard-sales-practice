import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

/**
 * The badge in the shell is the one thing on screen that says whether the
 * balances a reader is about to change are real. Every branch of the inference
 * is pinned, including the one that cannot read `API_URL` at all.
 */

async function environmentFor(apiUrl: string | undefined) {
  vi.resetModules();
  if (apiUrl === undefined) delete process.env.API_URL;
  else process.env.API_URL = apiUrl;

  const { environment } = await import('@/lib/environment');
  return environment();
}

afterEach(() => {
  delete process.env.API_URL;
  vi.resetModules();
});

describe('environment', () => {
  it('reads a loopback origin as local, port and all', async () => {
    const env = await environmentFor('http://localhost:3021');

    expect(env.tier).toBe('local');
    expect(env.label).toBe('Local');
    // The port is kept: two local backends on different ports is the ordinary
    // way to be looking at the wrong data.
    expect(env.host).toBe('localhost:3021');
  });

  it.each(['http://127.0.0.1:3001', 'http://0.0.0.0:8080', 'http://api.local'])(
    'reads %s as local',
    async (origin) => {
      expect((await environmentFor(origin)).tier).toBe('local');
    },
  );

  it.each([
    'https://staging-api.pineyard-voice.com',
    'https://api-staging.pineyard-voice.com',
    'https://dev.pineyard-voice.com',
    'https://api.preview.pineyard-voice.com',
  ])('reads %s as staging', async (origin) => {
    expect((await environmentFor(origin)).tier).toBe('staging');
  });

  it('reads anything else as production', async () => {
    const env = await environmentFor('https://api.pineyard-voice.com');

    expect(env.tier).toBe('production');
    expect(env.label).toBe('Production');
    expect(env.host).toBe('api.pineyard-voice.com');
  });

  /**
   * A hostname that merely contains "dev" is not a dev environment.
   * `api.devonshire.example` is somebody's production, and quietly badging it
   * as staging is the exact mistake this badge exists to prevent.
   */
  it('does not read a substring as a staging marker', async () => {
    expect((await environmentFor('https://api.devonshire.example')).tier).toBe('production');
    expect((await environmentFor('https://testudo.example')).tier).toBe('production');
  });

  /**
   * A TLD is a registry's name, not a deployment's. `api.pineyard-voice.dev` is
   * somebody's production on the `.dev` registry, and STAGING over a
   * production host is the exact lie the badge exists to prevent.
   */
  it('does not read the TLD as a staging marker', async () => {
    expect((await environmentFor('https://api.pineyard-voice.dev')).tier).toBe('production');
    expect((await environmentFor('https://pineyard-voice.test')).tier).toBe('production');
    // Anywhere left of the TLD, the tokens still count.
    expect((await environmentFor('https://staging.pineyard-voice.dev')).tier).toBe('staging');
    // A bare single-label host has no registry suffix to discount.
    expect((await environmentFor('http://dev:3001')).tier).toBe('staging');
  });

  /**
   * Fail closed. An origin nobody can resolve gets the loudest badge, not the
   * quietest: the reader is told to look, and the raw value is shown so they
   * can see what is wrong with it.
   */
  it('treats an unparseable origin as production, and shows it verbatim', async () => {
    const env = await environmentFor('not a url');

    expect(env.tier).toBe('production');
    expect(env.label).toBe('Unknown');
    expect(env.host).toBe('not a url');
  });

  it('falls back to the local default when API_URL is unset', async () => {
    expect((await environmentFor(undefined)).tier).toBe('local');
  });
});
