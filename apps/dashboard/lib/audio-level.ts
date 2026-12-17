/**
 * How loud a stream is right now, as a number the orb can be driven by.
 *
 * Kept out of the component on purpose. The reading happens inside an
 * animation frame callback that runs sixty times a second, which is the worst
 * place in a React tree to put a function nobody can test — and this one has
 * two properties worth pinning: silence is exactly zero, and nothing it returns
 * ever leaves 0..1, because the orb's shader takes it as a uniform and a NaN
 * there renders as an invisible orb rather than as an error.
 */

/** The zero line of an unsigned 8-bit time-domain sample. */
const ZERO = 128;

/**
 * Root-mean-square of one time-domain window, normalised to 0..1.
 *
 * RMS rather than peak: peak jumps on a single click and makes the orb twitch,
 * where RMS follows the envelope of a voice, which is what somebody watching it
 * is actually reading.
 *
 * The `* 2` is deliberate headroom, not a fudge. Speech at a comfortable
 * microphone level sits around 0.1–0.2 RMS, so a raw value would leave the orb
 * almost still through an entire conversation; doubling puts ordinary speech in
 * the middle of the range where the shader's response is visible. The clamp is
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
 *  propagate a NaN straight into a shader uniform. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;

  return Math.min(1, Math.max(0, value));
}
