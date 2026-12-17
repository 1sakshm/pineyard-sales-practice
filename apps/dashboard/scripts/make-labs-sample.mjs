// Generates public/labs/sample.wav (3 s, two tones, 16-bit mono 22.05 kHz) and
// the matching waveform bars in components/labs/voice-fixtures.ts, so the
// /labs/voice page works offline. Run: node scripts/make-labs-sample.mjs
import { writeFileSync, readFileSync } from 'node:fs';

const RATE = 22050;
const SECONDS = 3;
const N = RATE * SECONDS;
const pcm = new Int16Array(N);

for (let i = 0; i < N; i++) {
  const t = i / RATE;
  // Tone A (440 Hz) for the first half, tone B (660 Hz) for the second, each
  // with a short attack/decay so the waveform has visible shape.
  const half = t < 1.5;
  const local = half ? t : t - 1.5;
  const freq = half ? 440 : 660;
  const env = Math.min(1, local / 0.05) * Math.exp(-local * 1.6);
  const tremolo = 0.75 + 0.25 * Math.sin(2 * Math.PI * 6 * local);
  pcm[i] = Math.round(0.6 * env * tremolo * Math.sin(2 * Math.PI * freq * t) * 32767);
}

const data = Buffer.from(pcm.buffer);
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);
writeFileSync('public/labs/sample.wav', Buffer.concat([header, data]));

// 96 RMS bars normalised to 0..1, for the canvas waveform.
const BARS = 96;
const per = Math.floor(N / BARS);
const bars = [];
for (let b = 0; b < BARS; b++) {
  let sum = 0;
  for (let i = b * per; i < (b + 1) * per; i++) sum += (pcm[i] / 32767) ** 2;
  bars.push(Math.sqrt(sum / per));
}
const max = Math.max(...bars);
const norm = bars.map((v) => Number((v / max).toFixed(3)));

const fixture = 'components/labs/voice-fixtures.ts';
const src = readFileSync(fixture, 'utf8');
const next = src.replace(
  /(\/\/ @generated-bars-start\n)[\s\S]*?(\/\/ @generated-bars-end)/,
  `$1export const SAMPLE_WAVEFORM: number[] = ${JSON.stringify(norm)};\n$2`,
);
writeFileSync(fixture, next);
console.log('wrote public/labs/sample.wav and', BARS, 'bars');
