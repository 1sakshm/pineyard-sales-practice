/**
 * Checks the microphone BEFORE a call is started, so a blocked mic never opens
 * a billed call. The stream is stopped straight away — the call opens its own.
 */
export type MicProblem = 'blocked' | 'missing' | 'busy' | 'unsupported';
export type MicResult = { ok: true } | { ok: false; problem: MicProblem };

export function micProblemOf(err: unknown): MicProblem {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'blocked';
}

/** `{ audio: true }`, or the chosen input when the agent picked one in the device check. */
export function audioConstraints(deviceId?: string | null): MediaStreamConstraints {
  return { audio: deviceId ? { deviceId: { exact: deviceId } } : true };
}

function mediaDevices(): MediaDevices | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
}

export async function checkMicrophone(deviceId?: string | null): Promise<MicResult> {
  const devices = mediaDevices();
  if (!devices?.getUserMedia) return { ok: false, problem: 'unsupported' };

  try {
    const stream = await devices.getUserMedia(audioConstraints(deviceId));
    stream.getTracks().forEach((track) => track.stop());
    return { ok: true };
  } catch (err) {
    // A remembered headset that is no longer plugged in: fall back to the default mic.
    if (deviceId && (err as { name?: string } | null)?.name === 'OverconstrainedError') return checkMicrophone(null);
    return { ok: false, problem: micProblemOf(err) };
  }
}

export interface AudioDevice {
  id: string;
  label: string;
}

export interface AudioDevices {
  inputs: AudioDevice[];
  outputs: AudioDevice[];
}

/**
 * The microphones and speakers the browser will name. Labels are only filled
 * once the page has microphone permission, so call this after getUserMedia.
 * Outputs are empty where the browser cannot route audio (Safari, Firefox).
 */
export async function listAudioDevices(): Promise<AudioDevices> {
  const devices = mediaDevices();
  if (!devices?.enumerateDevices) return { inputs: [], outputs: [] };
  const all = await devices.enumerateDevices();
  const name = (d: MediaDeviceInfo, i: number, kind: string) => d.label || `${kind} ${i + 1}`;
  const inputs = all
    .filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: name(d, i, 'Microphone') }));
  const outputs = canChooseSpeaker()
    ? all
        .filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: name(d, i, 'Speaker') }))
    : [];
  return { inputs, outputs };
}

/** `HTMLMediaElement.setSinkId` exists (Chrome, Edge). */
export function canChooseSpeaker(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

/** Routes an element to the chosen speaker. Best effort: a missing device plays on the default. */
export async function routeToSpeaker(element: HTMLMediaElement, speakerId: string | null | undefined): Promise<void> {
  if (!speakerId) return;
  const target = element as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
  try {
    await target.setSinkId?.(speakerId);
  } catch {
    // Unplugged since it was chosen; the default output still works.
  }
}

/** The devices an agent chose in the device check, remembered on this browser. */
export interface DeviceChoice {
  micId: string | null;
  speakerId: string | null;
}

const DEVICE_KEY = 'pineyard-practice:devices';

export function loadDeviceChoice(): DeviceChoice {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(DEVICE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<DeviceChoice>) : {};
    return {
      micId: typeof parsed.micId === 'string' ? parsed.micId : null,
      speakerId: typeof parsed.speakerId === 'string' ? parsed.speakerId : null,
    };
  } catch {
    return { micId: null, speakerId: null };
  }
}

export function saveDeviceChoice(choice: DeviceChoice): void {
  try {
    localStorage.setItem(DEVICE_KEY, JSON.stringify(choice));
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}
