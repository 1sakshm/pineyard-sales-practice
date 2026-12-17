import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

// No test may reach the real partner API or the supplier's storage.
vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  getSession: vi.fn(),
  fetchRecording: vi.fn(),
}));

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { env } = await import('../src/lib/env.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { as } = await import('./helpers.js');
const f = await import('./practice-features-fixtures.js');

/**
 * Practice recordings (v2 spec §5.9): a lead-scoped two-minute token, a
 * token-only stream that re-checks the call on every request, a fresh
 * presigned URL each time that never reaches the browser.
 */

const app = createApp();
const LEAD = as('user_lead', 'lead@acme.test');
const OTHER_LEAD = as('user_lead2', 'lead2@acme.test');
const PRESIGNED = 'https://storage.supplier.example/rec.wav?X-Amz-Signature=abc';

let owner: Account;
let workspace: Workspace;
let lead1: SalesLead;
let a1: PracticeAgent;
let p: PracticePersona;

if (!env.recordingTokenSecret) (env as { recordingTokenSecret: string }).recordingTokenSecret = 'x'.repeat(48);

beforeEach(async () => {
  await truncateAll();
  vi.mocked(client.getSession).mockReset();
  vi.mocked(client.fetchRecording).mockReset();
  vi.mocked(client.getSession).mockResolvedValue({ recording_url: PRESIGNED } as never);
  vi.mocked(client.fetchRecording).mockImplementation(
    async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 206,
        headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-3/4', 'content-length': '4' },
      }),
  );
  ({ owner, workspace } = await f.practiceWorkspace());
  lead1 = await f.lead(workspace, 'lead@acme.test');
  await f.lead(workspace, 'lead2@acme.test');
  a1 = await f.rep(workspace, 'rep1@acme.test', lead1.id);
  p = await f.persona(workspace, owner);
});

afterEach(truncateAll);

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;

describe('recording playback', () => {
  it('mints a short token for the call\'s lead and streams the audio with Range', async () => {
    const c = await f.call(workspace, p, { agent: a1 });
    const mint = await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...LEAD);
    expect(mint.status).toBe(200);
    expect(mint.headers['cache-control']).toBe('private, no-store');
    expect(mint.body.data.url).toMatch(new RegExp(`^/api/workspaces/${workspace.id}/practice/calls/${c.id}/recording\\?token=`));
    expect(JSON.stringify(mint.body)).not.toContain('supplier');
    const ttl = new Date(mint.body.data.expiresAt).getTime() - Date.now();
    expect(ttl).toBeLessThanOrEqual(120_000);

    const audio = await request(app).get(mint.body.data.url).set('Range', 'bytes=0-3');
    expect(audio.status).toBe(206);
    expect(audio.headers['content-type']).toBe('audio/wav');
    expect(audio.headers['accept-ranges']).toBe('bytes');
    expect(audio.headers['cache-control']).toBe('private, no-store');
    expect(vi.mocked(client.fetchRecording)).toHaveBeenLastCalledWith(PRESIGNED, 'bytes=0-3');
    // A fresh presigned URL per request: one getSession for the mint, one for the stream.
    expect(vi.mocked(client.getSession)).toHaveBeenCalledTimes(2);

    const download = await request(app).get(`${mint.body.data.url}&download=1`);
    expect(download.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('refuses another lead, a missing token, and a token for another call', async () => {
    const c = await f.call(workspace, p, { agent: a1 });
    const other = await f.call(workspace, p, { agent: a1 });
    expect((await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...OTHER_LEAD)).status).toBe(404);
    expect((await request(app).get(ws(`/calls/${c.id}/recording`))).status).toBe(401);
    const mint = await request(app).get(ws(`/calls/${other.id}/recording-token`)).set(...LEAD);
    const token = new URL(`http://x${mint.body.data.url}`).searchParams.get('token')!;
    expect((await request(app).get(ws(`/calls/${c.id}/recording?token=${encodeURIComponent(token)}`))).status).toBe(401);
    // A Clerk identity is not a credential on the stream.
    expect((await request(app).get(ws(`/calls/${c.id}/recording`)).set(...LEAD)).status).toBe(401);
  });

  it('answers RECORDING_NOT_AVAILABLE when there is no audio, the call is live, or its content was pruned', async () => {
    const c = await f.call(workspace, p, { agent: a1 });
    vi.mocked(client.getSession).mockResolvedValueOnce({} as never);
    const none = await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...LEAD);
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe('RECORDING_NOT_AVAILABLE');

    const live = await f.call(workspace, p, { agent: a1, status: 'LIVE', scoreStatus: 'PENDING' });
    expect((await request(app).get(ws(`/calls/${live.id}/recording-token`)).set(...LEAD)).body.error.code).toBe('RECORDING_NOT_AVAILABLE');

    // Pruned between mint and play: refused on the stream too.
    const mint = await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...LEAD);
    await prisma.practiceSession.update({ where: { id: c.id }, data: { contentPrunedAt: new Date() } });
    const play = await request(app).get(mint.body.data.url);
    expect(play.status).toBe(404);
    expect(play.body.error.code).toBe('RECORDING_NOT_AVAILABLE');
  });

  it('refuses a token minted moments before its workspace was deleted', async () => {
    const c = await f.call(workspace, p, { agent: a1 });
    const mint = await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...LEAD);
    expect(mint.status).toBe(200);
    await prisma.workspace.update({ where: { id: workspace.id }, data: { deletedAt: new Date() } });
    const play = await request(app).get(mint.body.data.url);
    expect(play.status).toBe(401);
    expect(play.body.error.code).toBe('UNAUTHORIZED');
  });

  it('is not a call-history token: a practice token cannot play an upstream call', async () => {
    const c = await f.call(workspace, p, { agent: a1 });
    const mint = await request(app).get(ws(`/calls/${c.id}/recording-token`)).set(...LEAD);
    const token = new URL(`http://x${mint.body.data.url}`).searchParams.get('token')!;
    const res = await request(app).get(`/api/workspaces/${workspace.id}/calls/${c.id}/recording?token=${encodeURIComponent(token)}`);
    expect([401, 403, 404]).toContain(res.status);
  });
});
