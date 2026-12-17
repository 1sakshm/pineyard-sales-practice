'use client';

import { useState } from 'react';
import { Sphere, VoiceTile } from '@/components/labs/voice-tile';

/**
 * A study of the ElevenLabs agents demo: the voice tile with a "Start call"
 * button hanging off its bottom edge, a Voice / Chat segmented control, an
 * agent selector with a round avatar, and a pill action. Here it is a
 * candidate for the agent Test tab's idle state, so the copy is ours.
 */

const SHADOW = '0 0 1px rgba(0,0,0,0.4), 0 1px 1px rgba(0,0,0,0.04), 0 2px 4px rgba(0,0,0,0.04)';

type Agent = { id: string; name: string; colors: [string, string]; deep: [string, string]; seed: number };

export function CallHero({ agents }: { agents: Agent[] }) {
  const [agent, setAgent] = useState(agents[0]);
  const [mode, setMode] = useState<'voice' | 'chat'>('voice');
  const [live, setLive] = useState(false);

  return (
    <div className="relative mx-auto flex h-[560px] w-full max-w-[900px] flex-col items-center justify-center rounded-[24px] border border-[var(--border)] bg-[var(--surface)]">
      {/* The tile, with the call button hanging 32px below its edge. */}
      <div className="relative">
        <VoiceTile colors={agent.deep} seed={agent.seed} size={256} label={agent.name} agentState={live ? 'listening' : null} showPlay={false} variant="sphere" />
        <button
          type="button"
          aria-label={live ? 'End call' : 'Start call'}
          aria-pressed={live}
          onClick={() => setLive((v) => !v)}
          className="group absolute bottom-0 left-1/2 z-30 -translate-x-1/2 translate-y-8 rounded-full bg-[var(--surface)] p-2 outline-none"
        >
          <span
            className={`flex size-12 items-center justify-center rounded-full text-white transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)] group-focus-visible:ring-offset-2 ${live ? 'bg-[var(--danger)]' : 'bg-[var(--text)]'}`}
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
      <p className="mt-14 text-[13px] text-[var(--text-faint)]" aria-live="polite">
        {live ? `Listening — talking to ${agent.name}` : `Press call to talk to ${agent.name} from your browser`}
      </p>

      {/* Bottom bar: selector · segmented control · action */}
      <div className="absolute inset-x-0 bottom-5 grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-5">
        <div className="relative min-w-0 justify-self-start">
          <label className="sr-only" htmlFor="hero-agent">Agent</label>
          <select
            id="hero-agent"
            value={agent.id}
            onChange={(e) => setAgent(agents.find((a) => a.id === e.target.value) ?? agents[0])}
            className="peer absolute inset-0 z-10 w-full cursor-pointer opacity-0"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <div className="flex h-10 items-center gap-2 rounded-full pl-0.5 pr-3 text-[14px] font-medium transition-colors peer-hover:bg-[var(--surface-hover)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]">
            <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg)] ring-1 ring-black/10" style={{ boxShadow: SHADOW }}>
              <Sphere colors={agent.deep} size={28} />
            </span>
            <span className="truncate">{agent.name}</span>
            <svg viewBox="0 0 24 24" fill="none" className="size-[18px] shrink-0 text-[var(--text-faint)]" aria-hidden="true">
              <path d="M8 10L11.2929 13.2929C11.6834 13.6834 12.3166 13.6834 12.7071 13.2929L16 10" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>

        <div role="tablist" aria-label="Voice / Chat" className="grid h-10 grid-cols-2 rounded-full">
          {(['voice', 'chat'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`relative rounded-full px-4 text-[14px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${mode === m ? 'bg-[var(--bg)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'}`}
              style={mode === m ? { boxShadow: SHADOW } : undefined}
            >
              {m === 'voice' ? 'Voice' : 'Chat'}
            </button>
          ))}
        </div>

        <a
          href="#"
          className="flex h-10 items-center justify-center justify-self-end rounded-full bg-[var(--text)] px-4 text-[14px] text-white outline-none transition-colors hover:bg-[#2f2f36] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2"
        >
          Open agent
        </a>
      </div>
    </div>
  );
}
