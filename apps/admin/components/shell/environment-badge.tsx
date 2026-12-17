import { environment } from '@/lib/environment';

/**
 * Which backend the console is talking to, always on screen.
 *
 * The word comes first and the colour second. Production is the reserved staff
 * accent — a colour used nowhere else in the app, so the one place carrying
 * "this is live" cannot be confused with anything inside a page. But it reads
 * "Production" whether or not anyone can see the difference between rust and
 * amber, which is this console's standing rule about status.
 *
 * The host is shown beside it because the tier is an inference and the host is
 * the fact. Two local backends on different ports is the ordinary way to be
 * looking at the wrong data.
 */
const TONE = {
  local: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-muted)]',
  staging: 'border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]',
  production: 'border-[var(--staff)] bg-[var(--staff-soft)] text-[var(--staff)]',
} as const;

export function EnvironmentBadge() {
  const env = environment();

  return (
    <div
      className={`flex flex-col gap-0.5 rounded-[var(--radius)] border px-2 py-1.5 ${TONE[env.tier]}`}
      title={env.origin}
    >
      <span className="text-[10.5px] font-semibold tracking-[0.08em] uppercase">
        {env.label}
      </span>
      {/* `break-all`, not truncation: a host the reader cannot finish reading is
          a host they cannot check. */}
      <span className="text-[11px] break-all text-[var(--text-muted)]">{env.host}</span>
      <span className="sr-only">is the API this console is signed in to.</span>
    </div>
  );
}
