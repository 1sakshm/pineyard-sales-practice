import { describe, expect, it } from 'vitest';
import { clamp01, levelFrom } from '@/lib/audio-level';

describe('levelFrom', () => {
  it('reads silence as exactly zero', () => {
    // 128 is the zero line of an unsigned 8-bit time-domain sample. A silent
    // stream that read as a small positive number would leave the orb moving
    // through a call nobody is on.
    expect(levelFrom(new Uint8Array(64).fill(128))).toBe(0);
  });

  it('reads a full-scale signal as one', () => {
    expect(levelFrom(new Uint8Array(64).fill(255))).toBe(1);
  });

  it('reads an empty window as zero rather than NaN', () => {
    // An analyser read before the track is flowing hands back a zero-length
    // buffer, and `sqrt(0/0)` is NaN — which reaches the shader as a uniform
    // and renders an invisible orb rather than an error anybody would notice.
    expect(levelFrom(new Uint8Array(0))).toBe(0);
  });

  it('never leaves 0..1, whatever the window holds', () => {
    for (let trial = 0; trial < 200; trial += 1) {
      const bytes = new Uint8Array(64);
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);

      const level = levelFrom(bytes);
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
      expect(Number.isFinite(level)).toBe(true);
    }
  });

  it('rises with loudness', () => {
    const quiet = levelFrom(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 132 : 124)));
    const loud = levelFrom(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 200 : 56)));

    expect(loud).toBeGreaterThan(quiet);
    expect(quiet).toBeGreaterThan(0);
  });
});

describe('clamp01', () => {
  it('turns a NaN into zero rather than passing it to a shader', () => {
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('bounds both ends', () => {
    expect(clamp01(-3)).toBe(0);
    expect(clamp01(4)).toBe(1);
    expect(clamp01(0.42)).toBe(0.42);
  });
});
