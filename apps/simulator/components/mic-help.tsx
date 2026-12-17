import type { MicProblem } from '@/lib/microphone';

const TITLES: Record<MicProblem, string> = {
  blocked: 'Your microphone is blocked',
  missing: 'No microphone found',
  busy: 'Your microphone is in use by another app',
  unsupported: "This browser can't use a microphone here",
};

/** Shown instead of starting a call. No call was opened, so nothing counts toward today's limit. */
export function MicHelp({ problem }: { problem: MicProblem }) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-[13.5px]"
    >
      <p className="font-semibold text-[var(--warning)]">{TITLES[problem]}</p>
      <p className="mt-1 text-[var(--text-muted)]">
        The conversation did not start, so it doesn&apos;t count toward today&apos;s limit.
      </p>
      {problem === 'blocked' ? (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[var(--text)]">
          <li>
            <strong>Chrome or Edge:</strong> click the icon to the left of the web address, open{' '}
            <em>Site settings</em> (or <em>Permissions</em>) and set <em>Microphone</em> to <em>Allow</em>.
          </li>
          <li>
            <strong>Safari:</strong> open <em>Safari → Settings for This Website</em> and set <em>Microphone</em> to{' '}
            <em>Allow</em>.
          </li>
          <li>
            On a Mac, also check <em>System Settings → Privacy &amp; Security → Microphone</em> and turn your browser on.
          </li>
          <li>Reload this page and press Start Conversation again.</li>
        </ol>
      ) : null}
      {problem === 'missing' ? (
        <p className="mt-2">Plug in a headset or microphone, then press Start Conversation again.</p>
      ) : null}
      {problem === 'busy' ? (
        <p className="mt-2">Close other apps or tabs using the microphone (a video call, for example), then try again.</p>
      ) : null}
      {problem === 'unsupported' ? (
        <p className="mt-2">Open this page in an up-to-date Chrome, Edge or Safari over a secure (https) link.</p>
      ) : null}
    </div>
  );
}
