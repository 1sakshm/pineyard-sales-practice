'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import type { AgentState } from '@/components/ui/orb';
import { StatusPill } from '@/components/ui/status-pill';
import { GridCell, GridList, GridRow, RowLink } from '@/components/agents/grid-list';
import { VoiceTile } from '@/components/labs/voice-tile';
import { CallHero } from '@/components/labs/call-hero';
import { FlowField, FlowTile } from '@/components/labs/flow-tile';
import { VOICE_PALETTES } from '@/components/labs/voice-palettes';

const Orb = dynamic(() => import('@/components/ui/orb').then((m) => m.Orb), { ssr: false });

/**
 * Several Orbs mounting in the same tick race the shared noise-texture load:
 * the ones that suspend on the first request come back blank. Mounting them one
 * at a time sidesteps it; the product only ever mounts one per surface. Noted
 * for the design doc as a thing the list surface must handle.
 */
function Staggered({ index, children }: { index: number; children: React.ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    // Warm the shared noise texture first; the first Orb to request it cold
    // comes back blank (see the note above).
    import('@react-three/drei').then(({ useTexture }) => {
      useTexture.preload('/orb-perlin-noise.png');
      t = setTimeout(() => setShow(true), 400 + index * 180);
    });
    return () => clearTimeout(t);
  }, [index]);
  return show ? <>{children}</> : null;
}
let mountIndex = 0;
function OrbSlot(props: React.ComponentProps<typeof Orb>) {
  const [index] = useState(() => mountIndex++);
  return (
    <Staggered index={index}>
      <Orb {...props} />
    </Staggered>
  );
}

type Fixture = { id: string; name: string; type: string; status: string; voice: string };

const AGENTS: Fixture[] = [
  { id: 'agt_7f3a9c21', name: 'Sales — English', type: 'Outbound', status: 'ACTIVE', voice: 'Priya' },
  { id: 'agt_b81e04d6', name: 'Renewals — Hindi', type: 'Outbound', status: 'ACTIVE', voice: 'Arjun' },
  { id: 'agt_2c5d77e0', name: 'Support line', type: 'Inbound', status: 'INACTIVE', voice: 'Meera' },
  { id: 'agt_9a10f4bb', name: 'Collections', type: 'Outbound', status: 'DRAFT', voice: 'Kabir' },
  { id: 'agt_e4c2d158', name: 'Feedback survey', type: 'Outbound', status: 'ACTIVE', voice: 'Priya' },
];

function hash(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * The Orb's shader ramps black → colour 1 → colour 2 → white and flattens the
 * body toward the middle of that ramp, so the orb reads as a blend of the two
 * colours. Raw 600-weight tokens give a dark disc; the library's own defaults
 * are pastels. `tint` mixes a token toward white so the same token block still
 * owns the hue while the orb keeps its soft, glassy look.
 */
function tint(hex: string, toWhite: number): string {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  if (Number.isNaN(n)) return hex;
  const mix = (c: number) => Math.round(c + (255 - c) * toWhite);
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** Two tokens, each tinted: darker one first, as the shader expects. */
function pairOf(dark: string, light: string, t: [number, number] = [0.6, 0.86]): [string, string] {
  return [tint(token(dark), t[0]), tint(token(light), t[1])];
}
/** The CSS sphere carries colour itself, so it takes the tokens nearly raw. */
const DEEP: [number, number] = [0.1, 0.45];

export type Scheme = {
  key: string;
  title: string;
  note: string;
  colors: (a: Fixture) => [string, string];
  /** Deeper pair for the CSS sphere; defaults to `colors`. */
  deep?: (a: Fixture) => [string, string];
};

const CHART = ['--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--chart-7', '--chart-8'];

export const SCHEMES: Scheme[] = [
  {
    key: 'ref',
    title: 'Library default (reference)',
    note: 'The pair ElevenLabs ships: #A0B9D1 and #CADCFC. Not a candidate; here so the tints below can be judged against it.',
    colors: () => ['#A0B9D1', '#CADCFC'],
  },
  {
    key: 'A',
    title: 'Chart palette, seeded',
    note: 'Two neighbouring chart tokens picked by the agent id, tinted toward white for the shader. Every hue is one the token block owns; agents still differ.',
    colors: (a) => {
      const i = hash(a.id) % CHART.length;
      return pairOf(CHART[i], CHART[(i + 1) % CHART.length]);
    },
    deep: (a) => {
      const i = hash(a.id) % CHART.length;
      return pairOf(CHART[i], CHART[(i + 1) % CHART.length], DEEP);
    },
  },
  {
    key: 'B',
    title: 'Fixed teal and green',
    note: 'One pair for every agent (--chart-3, --chart-6). Uniform and calm; the Orb identifies nothing.',
    colors: () => pairOf('--chart-3', '--chart-6'),
    deep: () => pairOf('--chart-3', '--chart-6', DEEP),
  },
  {
    key: 'C',
    title: 'Free per-agent hue',
    note: 'A hue from the agent id, light and dark shade. Most distinct; introduces colours outside the token block.',
    colors: (a) => {
      const h = hash(a.id) % 360;
      return [`hsl(${h}, 55%, 70%)`, `hsl(${h}, 65%, 88%)`];
    },
    deep: (a) => {
      const h = hash(a.id) % 360;
      return [`hsl(${h}, 55%, 42%)`, `hsl(${h}, 60%, 70%)`];
    },
  },
  {
    key: 'D',
    title: 'Graphite',
    note: 'Neutral greys (--border-strong, --text-faint). No colour at all; identity comes from the seed alone.',
    colors: () => [token('--text-faint'), token('--border-strong')],
  },
  {
    key: 'E',
    title: 'Status-tinted',
    note: 'Active agents in the outcome greens, everything else in the undialed greys. Reinforces the pill; never the only signal.',
    colors: (a) =>
      a.status === 'ACTIVE'
        ? pairOf('--success', '--outcome-reached')
        : [token('--outcome-undialed-ring'), token('--outcome-undialed')],
    deep: (a) =>
      a.status === 'ACTIVE'
        ? pairOf('--success', '--outcome-reached', DEEP)
        : [token('--outcome-undialed-ink'), token('--outcome-undialed-ring')],
  },
];

const STATES: { state: AgentState; label: string; input: number; output: number }[] = [
  { state: null, label: 'Idle', input: 0, output: 0 },
  { state: 'listening', label: 'Listening', input: 0.7, output: 0 },
  { state: 'talking', label: 'Talking', input: 0, output: 0.75 },
];

function useResolved(scheme: Scheme) {
  const [pairs, setPairs] = useState<Record<string, [string, string]>>({});
  const [deep, setDeep] = useState<Record<string, [string, string]>>({});
  useEffect(() => {
    const next: Record<string, [string, string]> = {};
    const nextDeep: Record<string, [string, string]> = {};
    for (const a of AGENTS) {
      next[a.id] = scheme.colors(a);
      nextDeep[a.id] = (scheme.deep ?? scheme.colors)(a);
    }
    setPairs(next);
    setDeep(nextDeep);
  }, [scheme]);
  return { pairs, deep };
}

export function OrbStudy({ option, view }: { option: string; view: string }) {
  const scheme = SCHEMES.find((s) => s.key === option) ?? SCHEMES[0];
  const { pairs, deep } = useResolved(scheme);
  const ready = Object.keys(pairs).length === AGENTS.length;

  return (
    <div className="mx-auto max-w-[1040px] px-8 py-7" data-testid="orb-study">
      <header className="mb-5">
        <p className="text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]">
          Lab · Option {scheme.key}
        </p>
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">{scheme.title}</h1>
        <p className="mt-1 max-w-[70ch] text-[13px] text-[var(--text-muted)]">{scheme.note}</p>
      </header>

      {!ready ? null : view === 'list' ? (
        <ListStudy pairs={pairs} />
      ) : view === 'tile' ? (
        <TileStudy pairs={pairs} />
      ) : view === 'flow' ? (
        <FlowStudy />
      ) : view === 'call' ? (
        <Placement title="H1 · Test tab, idle" note="The agents demo hero rebuilt: tile, call button hanging off its edge, agent selector, Voice / Chat control, and an action. Press call to see the listening state.">
          <CallHero agents={AGENTS.map((a) => ({ id: a.id, name: a.name, colors: pairs[a.id], deep: deep[a.id], seed: hash(a.id) }))} />
        </Placement>
      ) : (
        <StateStudy pairs={pairs} />
      )}
    </div>
  );
}

function StateStudy({ pairs }: { pairs: Record<string, [string, string]> }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)]">
      <div className="grid grid-cols-[200px_repeat(3,1fr)] border-b border-[var(--border)] px-4 py-2 text-[12px] font-medium text-[var(--text-muted)]">
        <span>Agent</span>
        {STATES.map((s) => (
          <span key={s.label} className="text-center">
            {s.label}
          </span>
        ))}
      </div>
      {AGENTS.slice(0, 2).map((a) => (
        <div
          key={a.id}
          className="grid grid-cols-[200px_repeat(3,1fr)] items-center border-b border-[var(--border)] px-4 py-3 last:border-b-0"
        >
          <div>
            <p className="text-[13.5px] font-medium">{a.name}</p>
            <p className="font-mono text-[11px] text-[var(--text-faint)]">
              {pairs[a.id][0]} · {pairs[a.id][1]}
            </p>
          </div>
          {STATES.map((s) => (
            <div key={s.label} className="mx-auto h-[112px] w-[112px]">
              <OrbSlot
                colors={pairs[a.id]}
                seed={hash(a.id)}
                agentState={s.state}
                volumeMode="manual"
                manualInput={s.input}
                manualOutput={s.output}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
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

function ListStudy({ pairs }: { pairs: Record<string, [string, string]> }) {
  return (
    <div className="space-y-8">
      <Placement title="P1 · Inline mark, 22px" note="The current dense row; the Orb sits before the name like a favicon.">
        <GridList label="Agents" template={TEMPLATE} columns={COLUMNS}>
          {AGENTS.map((a) => (
            <GridRow key={a.id} template={TEMPLATE} interactive>
              <GridCell className="font-medium text-[13.5px]">
                <span className="flex items-center gap-2.5">
                  <span className="h-[22px] w-[22px] shrink-0">
                    <OrbSlot colors={pairs[a.id]} seed={hash(a.id)} volumeMode="manual" />
                  </span>
                  <RowLink href="#">{a.name}</RowLink>
                </span>
              </GridCell>
              <GridCell className="text-[var(--text-muted)]">{a.type}</GridCell>
              <GridCell><StatusPill status={a.status} /></GridCell>
              <GridCell className="text-[var(--text-muted)]">{a.voice}</GridCell>
              <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">3</GridCell>
              <GridCell align="end" className="text-[var(--text-muted)]">2 h ago</GridCell>
            </GridRow>
          ))}
        </GridList>
      </Placement>

      <Placement title="P2 · Stacked, 36px" note="Name over type in the first cell; the row grows to 52px and the type column goes.">
        <GridList label="Agents" template={'minmax(0,2.2fr) 0.7fr minmax(0,1fr) 0.6fr 0.9fr'} columns={COLUMNS.filter((c) => c.key !== 'type')}>
          {AGENTS.map((a) => (
            <GridRow key={a.id} template={'minmax(0,2.2fr) 0.7fr minmax(0,1fr) 0.6fr 0.9fr'} interactive>
              <GridCell className="py-1">
                <span className="flex items-center gap-3">
                  <span className="h-[36px] w-[36px] shrink-0">
                    <OrbSlot colors={pairs[a.id]} seed={hash(a.id)} volumeMode="manual" />
                  </span>
                  <span className="flex flex-col leading-tight">
                    <RowLink href="#"><span className="font-medium text-[13.5px]">{a.name}</span></RowLink>
                    <span className="text-[12px] text-[var(--text-muted)]">{a.type}</span>
                  </span>
                </span>
              </GridCell>
              <GridCell><StatusPill status={a.status} /></GridCell>
              <GridCell className="text-[var(--text-muted)]">{a.voice}</GridCell>
              <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">3</GridCell>
              <GridCell align="end" className="text-[var(--text-muted)]">2 h ago</GridCell>
            </GridRow>
          ))}
        </GridList>
      </Placement>

      <Placement title="P3 · No mark (today)" note="The list as it ships. Orb appears only on the agent's own page and in the Test tab.">
        <GridList label="Agents" template={TEMPLATE} columns={COLUMNS}>
          {AGENTS.map((a) => (
            <GridRow key={a.id} template={TEMPLATE} interactive>
              <GridCell className="font-medium text-[13.5px]"><RowLink href="#">{a.name}</RowLink></GridCell>
              <GridCell className="text-[var(--text-muted)]">{a.type}</GridCell>
              <GridCell><StatusPill status={a.status} /></GridCell>
              <GridCell className="text-[var(--text-muted)]">{a.voice}</GridCell>
              <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">3</GridCell>
              <GridCell align="end" className="text-[var(--text-muted)]">2 h ago</GridCell>
            </GridRow>
          ))}
        </GridList>
      </Placement>
    </div>
  );
}

function Placement({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[13.5px] font-semibold">{title}</h2>
      <p className="mb-3 text-[13px] text-[var(--text-muted)]">{note}</p>
      {children}
    </section>
  );
}

/**
 * The ElevenLabs voice-preview tile, at the three sizes it could take here:
 * hero (voice picker's selected voice), picker option, and list mark.
 */
function TileStudy({ pairs }: { pairs: Record<string, [string, string]> }) {
  const a = AGENTS[0];
  const b = AGENTS[1];
  return (
    <div className="space-y-8">
      <Placement title="T1 · Voice tile, 256px" note="Selected voice in the Voice Picker: colour field, Orb behind grain, hover ring, play button. Click to hear it; the Orb goes to talking.">
        <div className="flex items-end gap-10">
          <VoiceTile colors={pairs[a.id]} seed={hash(a.id)} label="Priya" />
          <VoiceTile colors={pairs[b.id]} seed={hash(b.id)} label="Arjun" grain={false} />
          <p className="max-w-[28ch] text-[13px] text-[var(--text-muted)]">Left with the grain overlay, right without it.</p>
        </div>
      </Placement>
      <Placement title="T2 · Picker option, 96px" note="One per voice in the catalogue; name and language sit under it.">
        <div className="flex gap-6">
          {AGENTS.slice(0, 4).map((x) => (
            <div key={x.id} className="flex flex-col items-center gap-2">
              <VoiceTile colors={pairs[x.id]} seed={hash(x.id)} size={96} label={x.voice} />
              <span className="text-[13px] font-medium">{x.voice}</span>
              <span className="-mt-2 text-[12px] text-[var(--text-muted)]">{x.type === 'Inbound' ? 'Hindi' : 'English'}</span>
            </div>
          ))}
        </div>
      </Placement>
      <Placement title="T3 · List mark, 40px" note="The same tile as an agent identity mark; the play button drops out below 64px.">
        <div className="flex items-center gap-4">
          {AGENTS.slice(0, 3).map((x) => (
            <div key={x.id} className="flex items-center gap-2.5">
              <div className="relative h-10 w-10 overflow-hidden rounded-full ring-1 ring-inset ring-black/10">
                <div className="absolute -inset-2" style={{ background: `radial-gradient(circle at 35% 30%, ${pairs[x.id][1]}, ${pairs[x.id][0]} 70%)`, filter: 'blur(6px)' }} />
                <div className="absolute inset-0"><OrbSlot colors={pairs[x.id]} seed={hash(x.id)} volumeMode="manual" manualOutput={0.25} /></div>
              </div>
              <span className="text-[13.5px] font-medium">{x.name}</span>
            </div>
          ))}
        </div>
      </Placement>
    </div>
  );
}

/** The voice tile with its own colour field and flow, copied from the site: all six decoded palettes. */
function FlowStudy() {
  const voices = Object.entries(VOICE_PALETTES);
  /** The four colours furthest apart in RGB, greedily, so the swatch list reads the palette's range. */
  const distinct = (colors: string[], n = 4) => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const dist = (a: string, b: string) => {
      const [x, y] = [rgb(a), rgb(b)];
      return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
    };
    const unique = Array.from(new Set(colors));
    const picked = [unique.reduce((best, c) => (rgb(c).reduce((s, v) => s + v, 0) > rgb(best).reduce((s, v) => s + v, 0) ? c : best))];
    while (picked.length < n && picked.length < unique.length) {
      let next = unique[0];
      let far = -1;
      for (const c of unique) {
        if (picked.includes(c)) continue;
        const d = Math.min(...picked.map((p) => dist(p, c)));
        if (d > far) { far = d; next = c; }
      }
      picked.push(next);
    }
    return picked;
  };

  return (
    <div className="space-y-8">
      <Placement title="F1 · Voice tiles, 256px" note="Six 8×8 palettes decoded from the site's tiles, blurred up and kept moving on a 2D canvas. Press play: the field speeds up and breathes.">
        <div className="flex flex-wrap" style={{ gap: 40 }}>
          {voices.map(([key, v]) => (
            <div key={key} className="flex flex-col items-start gap-2">
              <FlowTile palette={v.colors} label={v.name} />
              <span className="text-[13.5px] font-medium">{v.name}</span>
              <span className="-mt-1 font-mono text-[11px] text-[var(--text-faint)]">{distinct(v.colors).join(' ')}</span>
            </div>
          ))}
        </div>
      </Placement>
      <Placement title="F2 · Picker option, 96px" note="One per voice in the catalogue; the name sits under it.">
        <div className="flex flex-wrap gap-6">
          {voices.map(([key, v]) => (
            <div key={key} className="flex w-[120px] flex-col items-center gap-2 text-center">
              <FlowTile palette={v.colors} label={v.name} size={96} />
              <span className="text-[13px] font-medium">{v.name.split(' — ')[0]}</span>
            </div>
          ))}
        </div>
      </Placement>
      <Placement title="F3 · List mark, 40px" note="The same field as an agent identity mark; no play button below 64px.">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {voices.map(([key, v]) => (
            <div key={key} className="flex items-center gap-2.5">
              <div className="relative h-10 w-10 overflow-hidden rounded-full ring-1 ring-inset ring-black/10">
                <FlowField palette={v.colors} size={40} className="absolute inset-0" />
              </div>
              <span className="text-[13.5px] font-medium">{v.name}</span>
            </div>
          ))}
        </div>
      </Placement>
    </div>
  );
}
