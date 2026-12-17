/**
 * How loud a stream is right now, as a number the level bar can be driven by.
 *
 * Kept out of the component on purpose. The reading happens inside an
 * animation frame callback that runs sixty times a second, which is the worst
 * place in a React tree to put a function nobody can test — and this one has
 * two properties worth pinning: silence is exactly zero, and nothing it returns
 * ever leaves 0..1, because it becomes a CSS width and a NaN there renders as
 * an empty bar rather than as an error.
 */

/** The zero line of an unsigned 8-bit time-domain sample. */
const ZERO = 128;

/**
 * Root-mean-square of one time-domain window, normalised to 0..1.
 *
 * RMS rather than peak: peak jumps on a single click and makes the bar twitch,
 * where RMS follows the envelope of a voice, which is what somebody watching it
 * is actually reading.
 *
 * The `* 2` is deliberate headroom, not a fudge. Speech at a comfortable
 * microphone level sits around 0.1–0.2 RMS, so a raw value would leave the bar
 * almost still through an entire conversation; doubling puts ordinary speech in
 * the middle of the range where the bar visibly moves. The clamp is
 * what keeps that honest at the top.
 */
export function levelFrom(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;

  let sum = 0;

  for (let i = 0; i < bytes.length; i += 1) {
    const deviation = (bytes[i]! - ZERO) / ZERO;
    sum += deviation * deviation;
  }

  return clamp01(Math.sqrt(sum / bytes.length) * 2);
}

/** 0..1, and never NaN. `Number.isFinite` first, because `Math.min/max` happily
 *  propagate a NaN straight into a style. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;

  return Math.min(1, Math.max(0, value));
}

/** Above this the agent is talking ("You're speaking"); below it is room noise. */
export const SPEAKING_LEVEL = 0.06;
/** How long the call may hear nothing from the agent before saying so. */
export const NO_INPUT_AFTER_MS = 20_000;

/**
 * The no-input watchdog: "We can't hear you." Only once the customer has
 * picked up, never while the agent muted themselves on purpose, and only when
 * there is a meter to trust — without one, silence is unknown, not proven.
 */
export function cantHearYou(s: {
  now: number;
  lastHeardAt: number | null;
  muted: boolean;
  meterReady: boolean;
}): boolean {
  if (s.muted || !s.meterReady || s.lastHeardAt === null) return false;
  return s.now - s.lastHeardAt >= NO_INPUT_AFTER_MS;
}

/**
 * Feeds `into.current` with the loudness of `stream` on every animation
 * frame until the returned stop function is called or the context closes.
 */
export function startMeter(context: AudioContext, stream: MediaStream, into: { current: number }): () => void {
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const source = context.createMediaStreamSource(stream);
  source.connect(analyser);
  const buffer = new Uint8Array(analyser.frequencyBinCount);
  let stopped = false;
  const read = () => {
    if (stopped || context.state === 'closed') return;
    analyser.getByteTimeDomainData(buffer);
    into.current = levelFrom(buffer);
    requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
  return () => {
    stopped = true;
    into.current = 0;
    try {
      source.disconnect();
    } catch {
      // Already disconnected with its context.
    }
  };
}

/**
 * A short, quiet two-note chime (the one-minute warning, the device check's
 * test sound). Best effort: a context that cannot play stays silent.
 */
export function playCue(context: AudioContext, destination: AudioNode = context.destination): void {
  try {
    const gain = context.createGain();
    gain.gain.value = 0.06;
    gain.connect(destination);
    [880, 660].forEach((freq, i) => {
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      const at = context.currentTime + i * 0.18;
      osc.start(at);
      osc.stop(at + 0.15);
    });
  } catch {
    // No audio output available.
  }
}
