'use client';

import type { ReactNode } from 'react';
import { Sphere } from '@/components/ui/sphere';
import { sphereColors } from '@/components/agents/agent-mark';
import type { AgentDetail } from '@/lib/types';

/**
 * The Test tab before a call: the sphere with the call button notched into
 * its base, and one line saying what pressing it does and that it costs.
 *
 * Decision recorded in the "Test Tab Idle" artifact
 * (claude.ai/code/artifact/5779cc4f-4946-4604-9917-2a1635fa5548) and built
 * from the lab hero (components/labs/call-hero.tsx, `AgentCallHero`). The
 * agent selector and the action pill from the study are dropped because the
 * page already knows the agent, and the Voice / Chat segmented control is
 * dropped because there is no chat option: the user said so.
 *
 * The sphere's colour is the one RECORDED EXCEPTION to the token block — the
 * free hue from the agent id, the same helper the agents list uses — so the
 * hero and the list mark agree about which agent this is.
 */

/** The lab's soft shadow under the call button; a shadow, not a colour. */
const SHADOW = '0 0 1px rgba(0,0,0,0.4), 0 1px 1px rgba(0,0,0,0.04), 0 2px 4px rgba(0,0,0,0.04)';

export function TestHero({
  agent,
  onStart,
  busy = false,
  blocked = null,
  status,
  children,
}: {
  agent: AgentDetail;
  onStart: () => void;
  /** A save or a connection in flight: the button waits rather than starting twice. */
  busy?: boolean;
  /**
   * Why a call cannot start right now — a required field the platform refuses
   * empty. The button is disabled with this as its title, and the status line
   * says it, as the header's Test button did before Test became a tab.
   */
  blocked?: string | null;
  /** The line under the sphere. Defaults to the invitation. */
  status?: ReactNode;
  /** Below the status line: the variables form, an error. */
  children?: ReactNode;
}) {
  return (
    <div
      data-testid="test-hero"
      className="relative mx-auto flex w-full max-w-[900px] flex-col items-center rounded-[24px] border border-[var(--border)] bg-[var(--surface)] px-6 pt-14 pb-10"
    >
      {/* The sphere, with the call button hanging 32px below its edge inside
          an 8px ring the colour of the panel, so it reads as notched in. */}
      <div className="relative">
        <Sphere colors={sphereColors(agent.id)} size={256} />
        <button
          type="button"
          aria-label="Start call"
          disabled={busy || !!blocked}
          title={blocked ?? undefined}
          onClick={onStart}
          className="group absolute bottom-0 left-1/2 z-30 -translate-x-1/2 translate-y-8 rounded-full bg-[var(--surface)] p-2 outline-none disabled:cursor-not-allowed"
        >
          <span
            className="flex size-12 items-center justify-center rounded-full bg-[var(--text)] text-[var(--accent-fg)] transition-opacity group-disabled:opacity-55 group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)] group-focus-visible:ring-offset-2"
            style={{ boxShadow: SHADOW }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
              <path
                fill="currentColor"
                d="M5.723 3C4.248 3 2.927 4.206 3.097 5.796c.251 2.36.993 4.662 2.19 6.723a17.1 17.1 0 0 0 6.195 6.195c2.075 1.205 4.348 1.913 6.69 2.172 1.598.177 2.829-1.143 2.829-2.636v-1.753a2.75 2.75 0 0 0-1.974-2.639l-1.682-.495a2.69 2.69 0 0 0-2.702.719c-.377.392-.914.452-1.285.212a12.3 12.3 0 0 1-3.652-3.651c-.24-.372-.18-.908.213-1.285a2.69 2.69 0 0 0 .718-2.702l-.494-1.682A2.75 2.75 0 0 0 7.504 3z"
              />
            </svg>
          </span>
        </button>
      </div>

      {/* Said in words, so the state is not left to be seen. */}
      <p role="status" className="mt-14 max-w-[52ch] text-center text-[13px] text-[var(--text-faint)]">
        {blocked ??
          status ?? (
          <>
            Press call to talk to {agent.name} from your browser. Billed at this agent&rsquo;s
            per-minute rate.
          </>
        )}
      </p>

      {children ? <div className="mt-6 w-full max-w-[480px]">{children}</div> : null}
    </div>
  );
}
