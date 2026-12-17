import { describe, expect, it } from 'vitest';
import { createGate } from '../src/lib/requestGate.js';

describe('request gate', () => {
  it('admits up to the limit immediately', async () => {
    const gate = createGate({ maxInFlight: 2, queueMs: 50 });
    const a = await gate.acquire();
    const b = await gate.acquire();
    expect(gate.inFlight()).toBe(2);
    a(); b();
    expect(gate.inFlight()).toBe(0);
  });

  it('queues the next caller until a slot frees', async () => {
    const gate = createGate({ maxInFlight: 1, queueMs: 1000 });
    const release = await gate.acquire();
    const waiting = gate.acquire();
    expect(gate.queued()).toBe(1);
    release();
    const second = await waiting;
    expect(gate.inFlight()).toBe(1);
    expect(gate.queued()).toBe(0);
    second();
    expect(gate.inFlight()).toBe(0);
  });

  it('rejects with GateTimeout when no slot frees within queueMs', async () => {
    const gate = createGate({ maxInFlight: 1, queueMs: 10 });
    const release = await gate.acquire();
    await expect(gate.acquire()).rejects.toMatchObject({ name: 'GateTimeout' });
    expect(gate.queued()).toBe(0);
    release();
    expect(gate.inFlight()).toBe(0);
  });

  it('a release is idempotent', async () => {
    const gate = createGate({ maxInFlight: 1, queueMs: 10 });
    const release = await gate.acquire();
    release(); release();
    expect(gate.inFlight()).toBe(0);
  });
});
