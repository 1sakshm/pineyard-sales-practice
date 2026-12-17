'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { API_BASE } from '@/lib/api';
import { WorkspaceProvider } from '@/components/workspace-provider';
import { Sidebar } from '@/components/shell/sidebar';
import { Button, buttonClass } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { AgentsList, NoAgents } from '@/components/agents/agents-list';
import { GridCell, GridList, GridRow, RowLink } from '@/components/agents/grid-list';
import { NotSet } from '@/components/agents/panel';
import { Sphere } from '@/components/labs/voice-tile';
import { absoluteTime, relativeTime } from '@/lib/format';
import type { Agent } from '@/lib/types';
import { AGENTS, ME, VOICES, hash, orbColors, sphereColors } from './agent-fixtures';

/*
 * Surface lab: the agents list, Current beside Proposed, from the real
 * components with fixture data. Dev only; the page 404s in production.
 *
 * The shell pieces below (`LabPage`, `Frame`, `Decisions`, `OrbSlot`) are
 * shared with the agent-detail lab in ./agent.tsx.
 */

/* ------------------------------------------------------------------------ */
/* Network: nothing leaves the browser                                       */
/* ------------------------------------------------------------------------ */

type Route = { match: RegExp; data: unknown };

/** What the lab answers for. Anything else under `API_BASE` is refused loudly. */
const ROUTES: Route[] = [
  { match: /^\/api\/me$/, data: ME },
  { match: /^\/api\/workspaces\/ws_lab\/agents$/, data: AGENTS },
  { match: /^\/api\/workspaces\/ws_lab\/voices$/, data: VOICES },
];

let restore: (() => void) | null = null;

/**
 * Answers `useApi` from fixtures while a lab is mounted.
 *
 * `useApi` reads the Clerk context and calls `fetch(API_BASE + path)`; the
 * hook cannot be given a fixture from outside, and the pages that call it
 * (the Settings tab loads `/voices` on mount, the nested WorkspaceProvider
 * loads `/me`) are the real ones. So the lab answers at the one seam they all
 * pass through. A path with no fixture throws rather than falling through to
 * the backend: a lab that quietly reached production data would be worse than
 * one that shows an error.
 *
 * Installed during the first render, before any child effect can fire, and
 * again from an effect so strict mode's cleanup/re-run cycle is covered.
 */
function installFetchShim(): void {
  if (typeof window === 'undefined' || restore) return;
  const original = window.fetch;
  const shimmed: typeof window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(API_BASE)) return original(input, init);
    const path = url.slice(API_BASE.length).split('?')[0];
    const route = ROUTES.find((r) => r.match.test(path));
    if (!route) throw new TypeError(`[lab] refused a request to ${path}; the lab never calls the backend.`);
    return new Response(JSON.stringify({ success: true, data: route.data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  window.fetch = shimmed;
  restore = () => {
    if (window.fetch === shimmed) window.fetch = original;
    restore = null;
  };
}

function useLabNetwork(): void {
  useState(() => installFetchShim());
  useEffect(() => {
    installFetchShim();
    return () => restore?.();
  }, []);
}

/* ------------------------------------------------------------------------ */
/* Shell                                                                      */
/* ------------------------------------------------------------------------ */

/**
 * The page a lab is laid out on. Wraps everything in a second, real
 * `WorkspaceProvider`, which loads `/api/me` through the shim above and so
 * resolves the fixture workspace for the real sidebar and switcher. (Signed
 * out, Clerk reports no session, the provider loads nothing and the sidebar
 * renders its nav without the switcher — still the real component.)
 */
export function LabPage({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  useLabNetwork();
  return (
    <WorkspaceProvider>
      <div className="mx-auto max-w-[1180px] px-8 py-7 text-[var(--text)]">
        <header className="mb-6">
          <p className="text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]">Lab · Surface</p>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h1>
          <p className="mt-1 max-w-[80ch] text-[13px] text-[var(--text-muted)]">{note}</p>
        </header>
        <div className="space-y-10">{children}</div>
      </div>
    </WorkspaceProvider>
  );
}

/** The dashboard chrome the page sits in: real sidebar, slim top bar, main. */
export function Shell({ children, minHeight = 520 }: { children: ReactNode; minHeight?: number }) {
  return (
    <div className="flex bg-[var(--bg)]" style={{ minHeight }}>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-end border-b border-[var(--border)] px-8" />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

/** One framed composition, labelled above. */
export function Frame({
  label,
  children,
  after,
  contain,
  testId,
}: {
  label: string;
  children: ReactNode;
  after?: ReactNode;
  /** Gives the frame its own containing block, so a `fixed` panel inside stays inside. */
  contain?: boolean;
  testId?: string;
}) {
  return (
    <section data-testid={testId}>
      <p className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{label}</p>
      <div
        className="relative max-w-[1100px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
        style={contain ? { transform: 'translateZ(0)' } : undefined}
      >
        {children}
      </div>
      {after}
    </section>
  );
}

/** The decision list under a Proposed composition. */
export function Decisions({ used, changes, stays }: { used: ReactNode; changes: ReactNode; stays: ReactNode }) {
  const rows: [string, ReactNode][] = [
    ['Components used', used],
    ['What changes', changes],
    ['What stays', stays],
  ];
  return (
    <dl className="mt-3 grid max-w-[1100px] grid-cols-[160px_minmax(0,1fr)] gap-x-6 gap-y-2 text-[13px]" data-testid="decisions">
      {rows.map(([term, detail]) => (
        <div key={term} className="contents">
          <dt className="font-medium text-[var(--text-muted)]">{term}</dt>
          <dd className="text-[var(--text)] [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-4">{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------------ */
/* The Orb, staggered — as orb-study does it                                  */
/* ------------------------------------------------------------------------ */

const Orb = dynamic(() => import('@/components/ui/orb').then((m) => m.Orb), { ssr: false });

/**
 * Several Orbs mounting in the same tick race the shared noise-texture load:
 * the ones that suspend on the first request come back blank. The texture is
 * preloaded and the mounts staggered, exactly as components/labs/orb-study.tsx
 * does; the product list must do the same.
 */
function Staggered({ index, children }: { index: number; children: ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    import('@react-three/drei').then(({ useTexture }) => {
      useTexture.preload('/orb-perlin-noise.png');
      t = setTimeout(() => setShow(true), 400 + index * 180);
    });
    return () => clearTimeout(t);
  }, [index]);
  return show ? <>{children}</> : null;
}
let mountIndex = 0;
export function OrbSlot(props: React.ComponentProps<typeof Orb>) {
  const [index] = useState(() => mountIndex++);
  return (
    <Staggered index={index}>
      <Orb {...props} />
    </Staggered>
  );
}

/* ------------------------------------------------------------------------ */
/* Agents list                                                                */
/* ------------------------------------------------------------------------ */

/** The page's own header, as `app/(dash)/agents/page.tsx` draws it. Controls are inert here. */
function AgentsHeader() {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Agents</h1>
        <p className="mt-1 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          Voice agents in this workspace. Open one to edit its instructions, settings, tools and knowledge base.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button aria-label="Refresh agent configuration">
          <RefreshCw size={14} /> Sync
        </Button>
        <Link href="#" onClick={(e) => e.preventDefault()} className={buttonClass('primary')}>
          <Plus size={14} /> New agent
        </Link>
      </div>
    </header>
  );
}

function Count({ n }: { n: number }) {
  return (
    <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">
      {n} {n === 1 ? 'agent' : 'agents'}. Sync refreshes what is shown here; it does not change how an agent behaves.
    </p>
  );
}

const TEMPLATE = 'minmax(0,1.6fr) 0.8fr 0.7fr minmax(0,1fr) 0.6fr 0.9fr';
const COLUMNS = [
  { key: 'name', label: 'Agent' },
  { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' },
  { key: 'voice', label: 'Voice' },
  { key: 'docs', label: 'Sources', align: 'end' as const },
  { key: 'synced', label: 'Last synced', align: 'end' as const },
];

/** Live WebGL marks stop here; Chrome drops contexts past 16 per page, and strict mode doubles them. */
export const ORB_ROWS = 12;

/**
 * P1: the 22px mark before the name. Idle only, manual volumes at zero, free
 * hue from the agent id. Past `ORB_ROWS` it is the CSS sphere, which costs
 * nothing and reads the same at 22px.
 */
export function AgentMark({ agent, live }: { agent: Agent; live: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-testid={live ? 'agent-mark-orb' : 'agent-mark-sphere'}
      className="h-[22px] w-[22px] shrink-0"
    >
      {live ? (
        <OrbSlot colors={orbColors(agent.id)} seed={hash(agent.id)} volumeMode="manual" />
      ) : (
        <Sphere colors={sphereColors(agent.id)} size={22} />
      )}
    </span>
  );
}

/** `AgentsList` with the mark added to the first cell; every other cell is the shipping markup. */
export function ProposedAgentsList({ agents }: { agents: Agent[] }) {
  return (
    <GridList label="Agents" template={TEMPLATE} columns={COLUMNS}>
      {agents.map((agent, i) => (
        <GridRow key={agent.id} template={TEMPLATE} interactive>
          <GridCell className="font-medium text-[13.5px]">
            <span className="flex items-center gap-2.5">
              <AgentMark agent={agent} live={i < ORB_ROWS} />
              <RowLink href={`/agents/${agent.id}`}>{agent.name}</RowLink>
            </span>
          </GridCell>
          <GridCell className="text-[var(--text-muted)]">{agent.agent_type ?? <NotSet />}</GridCell>
          <GridCell>
            <StatusPill status={agent.status} />
          </GridCell>
          <GridCell className="text-[var(--text-muted)]">{agent.voice ?? <NotSet />}</GridCell>
          <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">
            {agent.document_count ?? <NotSet />}
          </GridCell>
          <GridCell align="end" className="text-[var(--text-muted)]">
            {agent.last_synced_at ? (
              <time dateTime={agent.last_synced_at} title={absoluteTime(agent.last_synced_at)} aria-label={absoluteTime(agent.last_synced_at)}>
                {relativeTime(agent.last_synced_at)}
              </time>
            ) : (
              <NotSet />
            )}
          </GridCell>
        </GridRow>
      ))}
    </GridList>
  );
}

export function AgentsSurface() {
  return (
    <LabPage
      title="Agents list"
      note="The list as it ships, and the same list with the approved P1 mark. Five fixture agents, mixed statuses; the empty state is unchanged."
    >
      <Frame label="Current · Agents, 5 in the workspace" testId="current-list">
        <Shell>
          <div className="px-8 py-7">
            <AgentsHeader />
            <AgentsList agents={AGENTS} />
            <Count n={AGENTS.length} />
          </div>
        </Shell>
      </Frame>

      <Frame label="Current · Empty state" testId="current-empty">
        <Shell minHeight={420}>
          <div className="px-8 py-7">
            <AgentsHeader />
            <NoAgents />
          </div>
        </Shell>
      </Frame>

      <Frame
        label="Proposed · P1 mark, 22px, free hue per agent"
        testId="proposed-list"
        after={
          <Decisions
            used={
              <ul>
                <li>
                  <code>Orb</code> (ElevenLabs UI, vendored) at 22px before the name, <code>agentState</code> idle,{' '}
                  <code>volumeMode=&quot;manual&quot;</code> with both volumes at zero — it never moves in the list.
                </li>
                <li>
                  Colours <code>hsl(hash(id), 55%, 70%)</code> / <code>hsl(hash(id), 65%, 88%)</code> — the recorded
                  exception: generated per agent, not from the token block.
                </li>
                <li>
                  Loaded with <code>next/dynamic</code> <code>ssr:false</code>; <code>/orb-perlin-noise.png</code> preloaded
                  and mounts staggered 180ms apart, as orb-study does.
                </li>
                <li>
                  Live marks capped at the first {ORB_ROWS} rows; rows past that take <code>Sphere</code> from voice-tile
                  (CSS only) in the deeper pair of the same hue.
                </li>
              </ul>
            }
            changes={
              <ul>
                <li>The first cell of <code>AgentsList</code> gains the mark; nothing else in the row moves.</li>
                <li>The list must own the preload + stagger (a <code>Mark</code> component next to <code>AgentsList</code>).</li>
                <li>The mark is <code>aria-hidden</code>; the link text stays the agent&rsquo;s name.</li>
              </ul>
            }
            stays={
              <ul>
                <li>Grid roles, the stretched <code>RowLink</code>, <code>StatusPill</code>, <code>NotSet</code>, the count line.</li>
                <li>The page header, Sync and New agent, the notice and error states, the empty state (below).</li>
                <li>No new data: the hue derives from <code>agent.id</code>, which the list already has.</li>
              </ul>
            }
          />
        }
      >
        <Shell>
          <div className="px-8 py-7">
            <AgentsHeader />
            <ProposedAgentsList agents={AGENTS} />
            <Count n={AGENTS.length} />
          </div>
        </Shell>
      </Frame>

      <Frame label="Proposed · Empty state (unchanged)" testId="proposed-empty">
        <Shell minHeight={420}>
          <div className="px-8 py-7">
            <AgentsHeader />
            <NoAgents />
          </div>
        </Shell>
      </Frame>
    </LabPage>
  );
}
