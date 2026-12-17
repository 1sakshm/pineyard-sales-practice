import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';

// jsdom has no WebGL, so the Orb (three) never gets to mount here.
vi.mock('@/components/ui/orb', () => ({
  Orb: () => <div data-testid="orb-stub" />,
}));
// next/dynamic wraps the import in React.lazy + Suspense; in jsdom that
// resolves through the mocked Orb above.
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>>>) => {
      const Lazy = React.lazy(() => loader().then((C) => ({ default: C })));
      return (props: Record<string, unknown>) => (
        <React.Suspense fallback={null}><Lazy {...props} /></React.Suspense>
      );
    },
  };
});

const SECTION_IDS = [
  'audio',
  'scrub',
  'waveform',
  'transcript',
  'conversation',
  'mic',
  'voice-button',
  'live-waveform',
  'bars',
  'shimmer',
  'voice-picker',
];

const getUserMedia = vi.fn(async () => {
  throw new Error('getUserMedia must not run on mount');
});

beforeEach(() => {
  // jsdom reports NaN for media duration; the player feeds that into the
  // slider's max, and the resulting calc(NaN%) crashes jsdom's CSS parser.
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get: () => 3 });
  // No canvas in jsdom: every waveform draws into a null context.
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  class FakeAudioContext {
    state = 'running';
    createAnalyser() {
      return { fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 16, getByteFrequencyData: () => {} };
    }
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    close() {}
  }
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => []),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 16)) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!window.IntersectionObserver) {
    window.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = '';
      thresholds = [];
    } as unknown as typeof IntersectionObserver;
  }
});

afterEach(() => {
  cleanup();
  getUserMedia.mockClear();
});

describe('VoiceStudy', () => {
  it('renders every section and never touches the microphone on mount', async () => {
    const { VoiceStudy } = await import('@/components/labs/voice-study');
    const { container, findByRole } = render(<VoiceStudy />);

    // The dynamic voice picker resolves asynchronously; wait for its trigger.
    await findByRole('combobox');

    for (const id of SECTION_IDS) {
      expect(container.querySelector(`section#${id}`), `section#${id}`).not.toBeNull();
    }
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
