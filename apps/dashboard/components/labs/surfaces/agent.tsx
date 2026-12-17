'use client';

import { useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronsUpDown, Mic, PhoneOff, Trash2 } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { Button, Input, Select } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { Button as UiButton } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { MicSelector } from '@/components/ui/mic-selector';
import { VoiceButton } from '@/components/ui/voice-button';
import { LiveWaveform } from '@/components/ui/live-waveform';
import { TranscriptViewerAudio, TranscriptViewerContainer, TranscriptViewerWords } from '@/components/ui/transcript-viewer';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { SettingsTab } from '@/components/agents/tab-settings';
import { TestPanel } from '@/components/agents/test-panel';
import { useDirtyForm } from '@/components/agents/use-dirty-form';
import { toFormValues } from '@/components/agents/agent-form';
import type { AgentType } from '@/components/agents/agent-form';
import { Sphere, VoiceTile } from '@/components/labs/voice-tile';
import { FlowField } from '@/components/labs/flow-tile';
import { SAMPLE_ALIGNMENT, SAMPLE_SRC } from '@/components/labs/voice-fixtures';
import type { AgentDetail, Voice } from '@/lib/types';
import { Decisions, Frame, LabPage, OrbSlot, Shell } from './agents';
import { AGENT_DETAIL, VOICES, hash, orbColors, paletteFor, sphereColors } from './agent-fixtures';

/*
 * Surface lab: the agent detail page. Current (Settings tab; the Test panel
 * as it ships) beside three Proposed frames: Settings with the Voice Picker,
 * the Test tab idle (H1 hero), and the Test tab live. Nothing here opens a
 * session: the panel's start is refused before it reaches the network, and
 * the proposed call button is inert.
 */

const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='128' height='128'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 1 0'/></filter><rect width='128' height='128' filter='url(%23n)'/></svg>\")";

/** What the shipping panel's `onBeforeTest` gets in the lab: a refusal, before any import or request. */
async function refuseInLab(): Promise<void> {
  throw new ApiError('VALIDATION_ERROR', 'This is a lab: no call is placed and no microphone is opened.', 0);
}

/* ------------------------------------------------------------------------ */
/* Detail chrome, as app/(dash)/agents/[agentId]/page.tsx draws it            */
/* ------------------------------------------------------------------------ */

const TABS = [
  { key: 'instructions', label: 'Instructions' },
  { key: 'settings', label: 'Settings' },
  { key: 'extraction', label: 'Extraction' },
  { key: 'tools', label: 'Tools' },
  { key: 'knowledge', label: 'Knowledge base' },
  { key: 'dictionary', label: 'Dictionary' },
  { key: 'functions', label: 'Functions' },
  { key: 'variables', label: 'Variables & actions' },
];

function DetailChrome({
  agent,
  tab,
  tabs = TABS,
  onTest,
  children,
}: {
  agent: AgentDetail;
  tab: string;
  tabs?: { key: string; label: string }[];
  onTest?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="px-8 py-7">
      <a href="#" onClick={(e) => e.preventDefault()} className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">
        <ArrowLeft size={14} /> Agents
      </a>
      <header className="mt-4 mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-[17px] font-semibold tracking-[-0.01em]">{agent.name}</h1>
            <StatusPill status={agent.status} />
          </div>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {[agent.agent_type, agent.voice, agent.language].filter(Boolean).join(' · ') || 'Not configured'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {onTest ? (
            <Button variant="secondary" onClick={onTest}>
              <Mic size={14} /> Test
            </Button>
          ) : null}
          <Button variant="primary" disabled>
            Saved
          </Button>
          <Button variant="danger">
            <Trash2 size={14} /> Remove
          </Button>
        </div>
      </header>
      <nav className="mb-5 flex flex-wrap gap-1 border-b border-[var(--border)]" aria-label="Agent sections">
        {tabs.map(({ key, label }) => {
          const active = key === tab;
          return (
            <a
              key={key}
              href="#"
              onClick={(e) => e.preventDefault()}
              aria-current={active ? 'page' : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] transition-colors ${
                active
                  ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </a>
          );
        })}
      </nav>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Current                                                                    */
/* ------------------------------------------------------------------------ */

function CurrentSettings({ agent }: { agent: AgentDetail }) {
  const form = useDirtyForm(toFormValues(agent));
  return (
    <DetailChrome agent={agent} tab="settings">
      <SettingsTab
        form={form}
        workspaceId="ws_lab"
        name={{ value: form.values.agent_name, onChange: (next) => form.set('agent_name', next) }}
      />
    </DetailChrome>
  );
}

/**
 * The Test button opens the shipping panel inside the frame (the frame is its
 * own containing block, so `fixed` stays inside). Its Start test button runs
 * the panel's real `start()`, which calls `onBeforeTest` first — here a
 * refusal — so nothing is imported, fetched, or opened.
 */
function CurrentTest({ agent }: { agent: AgentDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <DetailChrome agent={agent} tab="instructions" onTest={() => setOpen(true)}>
      <p className="text-[13px] text-[var(--text-muted)]">
        Press <strong>Test</strong> above: the panel that ships opens on the right. Its start button is refused in the lab
        before it reaches the network.
      </p>
      {open ? <TestPanel agent={agent} workspaceId="ws_lab" onClose={() => setOpen(false)} onBeforeTest={refuseInLab} /> : null}
    </DetailChrome>
  );
}

/** The panel's live body, as it ships: the Orb on white, in the panel's hardcoded pair. A replica, since the real one needs a session. */
function CurrentTestLive({ agent }: { agent: AgentDetail }) {
  return (
    <div className="flex justify-end">
      <aside aria-label={`Test ${agent.name} (live, replica)`} className="flex h-[520px] w-full max-w-[420px] flex-col border-l border-[var(--border)] bg-[var(--bg)]">
        <header className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em]">Talk to {agent.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" aria-hidden /> Live
          </p>
        </header>
        <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          <div className="mx-auto h-[240px] w-[240px] shrink-0">
            {/* The pair the shipping panel hardcodes (#818cf8 / #4f46e5): not tokens, and part of what the proposal replaces. */}
            <OrbSlot volumeMode="manual" manualInput={0.4} manualOutput={0.3} colors={['#818cf8', '#4f46e5']} />
          </div>
        </div>
        <footer className="border-t border-[var(--border)] px-5 py-4">
          <div className="flex gap-2">
            <Button variant="secondary">
              <Mic size={14} /> Mute
            </Button>
            <Button variant="danger" className="flex-1">
              <PhoneOff size={14} /> End call
            </Button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Proposed (a): Settings with the Voice Picker                               */
/* ------------------------------------------------------------------------ */

/** The voice tile at 40px: the F-series colour field in a ring, grain on the selected one. */
function VoiceMark({ name, size = 40, grain = false }: { name: string | null; size?: number; grain?: boolean }) {
  const { palette } = paletteFor(name);
  return (
    <span className="relative block shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-[var(--border-strong)]" style={{ width: size, height: size }}>
      <FlowField palette={palette} size={size} className="absolute inset-0" />
      {grain ? (
        <span
          aria-hidden="true"
          className="absolute inset-0 mix-blend-overlay opacity-50"
          style={{ backgroundImage: NOISE, backgroundSize: '128px 128px', imageRendering: 'pixelated' }}
        />
      ) : null}
    </span>
  );
}

const LANGUAGE: Record<string, string> = { en: 'English', hi: 'Hindi', mr: 'Marathi' };

/**
 * The ElevenLabs Voice Picker's structure — Popover, Command, trigger with the
 * selected voice — with the Orb it ships replaced by the voice tile: F1 style
 * (grain) on the trigger, F2 rows at 40px. Built on the vendored primitives
 * rather than `components/ui/voice-picker.tsx`, which hardcodes the Orb.
 */
export function LabVoicePicker({ voices, value, onChange }: { voices: Voice[]; value: string | null; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = voices.find((v) => v.id === value) ?? null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <UiButton variant="outline" role="combobox" aria-expanded={open} aria-label="Voice" className="h-14 w-full justify-between rounded-[var(--radius)] border-[var(--border-control)] px-3">
          {selected ? (
            <span className="flex min-w-0 items-center gap-3">
              <VoiceMark name={selected.name} grain />
              <span className="flex min-w-0 flex-col items-start leading-tight">
                <span className="truncate text-[13.5px] font-medium">{selected.name}</span>
                <span className="text-[12px] text-[var(--text-muted)]">
                  {[selected.language ? LANGUAGE[selected.language] ?? selected.language : null, selected.gender, selected.tier].filter(Boolean).join(' · ')}
                </span>
              </span>
            </span>
          ) : (
            <span className="text-[var(--text-faint)]">Select a voice…</span>
          )}
          <ChevronsUpDown className="ml-2 size-4 shrink-0 text-[var(--text-faint)]" />
        </UiButton>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command>
          <CommandInput placeholder="Search by name or language…" />
          <CommandList>
            <CommandEmpty>No voice found.</CommandEmpty>
            <CommandGroup>
              {voices.map((voice) => (
                <CommandItem
                  key={voice.id ?? ''}
                  value={voice.id ?? ''}
                  keywords={[voice.name, voice.language ? LANGUAGE[voice.language] : null, voice.gender].filter((k): k is string => Boolean(k))}
                  onSelect={() => {
                    if (voice.id) onChange(voice.id);
                    setOpen(false);
                  }}
                  className="flex items-center gap-3"
                >
                  <VoiceMark name={voice.name} />
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className="text-[13.5px] font-medium">{voice.name}</span>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {[voice.language ? LANGUAGE[voice.language] ?? voice.language : null, voice.gender, voice.tier].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <Check className={`ml-auto size-4 shrink-0 ${voice.id === value ? 'opacity-100' : 'opacity-0'}`} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A label/control row in the shape `tab-settings.tsx` uses (its `Row` is private). */
function Row({ label, hint, controlId, children }: { label: string; hint?: string; controlId: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-6 gap-y-1.5 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
      <div>
        <label htmlFor={controlId} className="block cursor-pointer text-[13.5px] font-medium">
          {label}
        </label>
        {hint ? <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">{hint}</p> : null}
      </div>
      <div className="flex min-w-0 items-center gap-2.5">{children}</div>
    </div>
  );
}

function ProposedSettings({ agent }: { agent: AgentDetail }) {
  const form = useDirtyForm(toFormValues(agent));
  const { values, set } = form;
  return (
    <DetailChrome agent={agent} tab="settings">
      <div className="flex flex-col gap-5">
        <Panel>
          <PanelHeader title="Identity" />
          <PanelBody className="divide-y divide-[var(--border)] py-0">
            <Row label="Name" controlId="lab-settings-name">
              <Input id="lab-settings-name" value={values.agent_name} maxLength={50} onChange={(e) => set('agent_name', e.target.value)} />
            </Row>
            <Row label="Type" controlId="lab-settings-type" hint="A label for your own filing — it does not control call direction.">
              <Select id="lab-settings-type" value={values.agent_type ?? ''} onChange={(e) => set('agent_type', (e.target.value || null) as AgentType)}>
                <option value="" disabled>
                  Not set
                </option>
                <option value="inbound">Inbound</option>
                <option value="outbound">Outbound</option>
              </Select>
            </Row>
            <Row label="Voice" controlId="lab-settings-voice" hint="The language the agent speaks follows the voice; search by either.">
              <LabVoicePicker voices={VOICES} value={values.voice_id} onChange={(id) => set('voice_id', id)} />
            </Row>
          </PanelBody>
        </Panel>
        <p className="text-[12.5px] text-[var(--text-faint)]">
          Call behaviour, Ending a call, Transfer and Voicemail are unchanged from Current above.
        </p>
      </div>
    </DetailChrome>
  );
}

/* ------------------------------------------------------------------------ */
/* Proposed (b): Test tab idle — the H1 hero, agent selector removed           */
/* ------------------------------------------------------------------------ */

const SHADOW = '0 0 1px rgba(0,0,0,0.4), 0 1px 1px rgba(0,0,0,0.04), 0 2px 4px rgba(0,0,0,0.04)';

/**
 * `CallHero` from the study, minus the agent selector and the "Open agent"
 * link: this page already is the agent. The call button is inert here.
 */
export function AgentCallHero({ agent }: { agent: AgentDetail }) {
  const [mode, setMode] = useState<'voice' | 'chat'>('voice');
  return (
    <div className="relative mx-auto flex h-[520px] w-full max-w-[900px] flex-col items-center justify-center rounded-[24px] border border-[var(--border)] bg-[var(--surface)]">
      <div className="relative">
        <VoiceTile colors={sphereColors(agent.id)} seed={hash(agent.id)} size={256} label={agent.name} showPlay={false} variant="sphere" />
        <button
          type="button"
          aria-label="Start call"
          title="Inert in the lab: nothing is placed"
          className="group absolute bottom-0 left-1/2 z-30 -translate-x-1/2 translate-y-8 rounded-full bg-[var(--surface)] p-2 outline-none"
        >
          <span
            className="flex size-12 items-center justify-center rounded-full bg-[var(--text)] text-[var(--accent-fg)] transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)] group-focus-visible:ring-offset-2"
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
      <p className="mt-14 text-[13px] text-[var(--text-faint)]">
        Press call to talk to {agent.name} from your browser. Billed at this agent&rsquo;s per-minute rate.
      </p>
      <div className="absolute inset-x-0 bottom-5 grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-5">
        <span />
        <div role="tablist" aria-label="Voice / Chat" className="grid h-10 grid-cols-2 rounded-full">
          {(['voice', 'chat'] as const).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`relative rounded-full px-4 text-[14px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                mode === m ? 'bg-[var(--bg)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
              }`}
              style={mode === m ? { boxShadow: SHADOW } : undefined}
            >
              {m === 'voice' ? 'Voice' : 'Chat'}
            </button>
          ))}
        </div>
        <span />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Proposed (c): Test tab live                                                */
/* ------------------------------------------------------------------------ */

export function AgentTestLive({ agent }: { agent: AgentDetail }) {
  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col items-center gap-6 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] px-6 py-8">
      <div className="relative size-[200px] overflow-hidden rounded-full ring-1 ring-inset ring-[var(--border)]">
        <Sphere colors={sphereColors(agent.id)} size={200} className="absolute inset-0" />
        {/* The Orb over the sphere at low opacity: it only moves the light. Listening, manual volumes. */}
        <div className="absolute inset-0 opacity-40 mix-blend-multiply" data-testid="live-orb">
          <OrbSlot colors={orbColors(agent.id)} seed={hash(agent.id)} agentState="listening" volumeMode="manual" manualInput={0.6} manualOutput={0.15} />
        </div>
      </div>
      <p role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" aria-hidden /> Listening · 4:12 left
      </p>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <MicSelector />
        <VoiceButton state="idle" label="Hold to talk" trailing="Space" />
        <div className="w-40 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2">
          <LiveWaveform active={false} height={36} barColor="var(--accent)" />
        </div>
        <Button variant="danger">
          <PhoneOff size={14} /> End call
        </Button>
      </div>

      <div className="w-full max-w-[640px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3">
        <p className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">Transcript</p>
        <TranscriptViewerContainer audioSrc={SAMPLE_SRC} audioType="audio/wav" alignment={SAMPLE_ALIGNMENT}>
          <TranscriptViewerAudio preload="none" />
          <TranscriptViewerWords className="text-[14px] leading-relaxed" />
        </TranscriptViewerContainer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Page                                                                       */
/* ------------------------------------------------------------------------ */

const PROPOSED_TABS = [...TABS.slice(0, 2), { key: 'test', label: 'Test' }, ...TABS.slice(2)];

export function AgentSurface() {
  const agent = AGENT_DETAIL;
  return (
    <LabPage
      title="Agent detail"
      note="The detail page as it ships (Settings tab, and the Test panel), then three proposed frames: Settings with the Voice Picker, and a Test tab in its idle and live states."
    >
      <Frame label="Current · Settings tab" testId="current-settings">
        <Shell>
          <CurrentSettings agent={agent} />
        </Shell>
      </Frame>

      <Frame label="Current · Test panel, as it ships (press Test)" testId="current-test" contain>
        <Shell minHeight={560}>
          <CurrentTest agent={agent} />
        </Shell>
      </Frame>

      <Frame label="Current · Test panel, live: the Orb on white (replica; the real one needs a session)" testId="current-test-live">
        <div className="bg-[var(--surface)]">
          <CurrentTestLive agent={agent} />
        </div>
      </Frame>

      <Frame
        label="Proposed (a) · Settings tab with the Voice Picker"
        testId="proposed-settings"
        after={
          <Decisions
            used={
              <ul>
                <li>
                  <code>Popover</code>, <code>Command</code> and <code>Button</code> (shadcn, vendored): the Voice Picker&rsquo;s own
                  structure. The trigger shows the selected voice as an F1-style tile at 40px (colour field with grain); every
                  row is an F2 tile at 40px.
                </li>
                <li>
                  <code>FlowField</code> (labs, 2D canvas) draws each tile from a <code>VOICE_PALETTES</code> entry: Priya → Hope,
                  Arjun → James, Meera → Jessica Anne Bogart, Kabir → Christopher, Anaya → Nassim. <strong>Dev has no
                  palette</strong>, so it gets one generated from the name hash (<code>generatedPalette</code>) — the state every
                  real voice is in until the catalogue carries artwork. Palettes are the second recorded exception to the token
                  block.
                </li>
              </ul>
            }
            changes={
              <ul>
                <li>The voice grid and its language chips become one row of the Identity panel: a combobox with typeahead over name and language.</li>
                <li>Preview play on hover needs a clip URL per voice, which <code>/voices</code> does not return today (see Endpoints wanted).</li>
                <li>Not <code>components/ui/voice-picker.tsx</code> as vendored: it hardcodes the Orb in the trigger and rows.</li>
              </ul>
            }
            stays={
              <ul>
                <li>Name and Type rows, the panels below them, the shared dirty form and the header&rsquo;s Save.</li>
                <li>The selected voice is always listed, whatever the search says; language still follows the voice.</li>
                <li><code>voice_id</code> on the form, the <code>/voices</code> catalogue load in <code>SettingsTab</code>.</li>
              </ul>
            }
          />
        }
      >
        <Shell>
          <ProposedSettings agent={agent} />
        </Shell>
      </Frame>

      <Frame
        label="Proposed (b) · Test tab, idle — the H1 hero"
        testId="proposed-test-idle"
        after={
          <Decisions
            used={
              <ul>
                <li>
                  <code>VoiceTile</code> in its <code>sphere</code> variant (CSS sphere with the Orb over it at low opacity), the
                  call button notched into its base, the Voice / Chat control — the H1 hero from the study.
                </li>
                <li>Sphere colours are the deeper pair of the agent&rsquo;s free hue, so the mark in the list and the hero here agree.</li>
              </ul>
            }
            changes={
              <ul>
                <li>Test becomes a tab beside Settings rather than a slide-over; the header&rsquo;s Test button opens it (Save &amp; test when dirty).</li>
                <li>The agent selector and the &ldquo;Open agent&rdquo; link are dropped: the page already knows the agent.</li>
                <li>Pre-call variables, when declared, take the left slot of the bottom bar; the hero is the <code>idle</code> and <code>ended</code> phases.</li>
                <li><code>CallHero</code> in labs needs a <code>selector={'{false}'}</code> prop (or the tile/button split out) before the product can reuse it.</li>
              </ul>
            }
            stays={
              <ul>
                <li>Everything <code>test-panel.tsx</code> does off-screen: the save-before-test contract, the server-set cap, the teardown on unmount.</li>
                <li>The billing sentence; the Chat mode is a control only (chat sandbox is a separate session type).</li>
              </ul>
            }
          />
        }
      >
        <Shell minHeight={640}>
          <DetailChrome agent={agent} tab="test" tabs={PROPOSED_TABS}>
            <AgentCallHero agent={agent} />
          </DetailChrome>
        </Shell>
      </Frame>

      <Frame
        label="Proposed (c) · Test tab, live"
        testId="proposed-test-live"
        after={
          <Decisions
            used={
              <ul>
                <li>
                  <code>Sphere</code> with <code>Orb</code> over it at 40% multiply, <code>agentState=&quot;listening&quot;</code>,{' '}
                  <code>volumeMode=&quot;manual&quot;</code> (input 0.6, output 0.15).
                </li>
                <li>
                  <code>MicSelector</code>, <code>VoiceButton</code> idle, <code>LiveWaveform</code> <code>active={'{false}'}</code>,{' '}
                  <code>TranscriptViewer</code> (words only) — all vendored ElevenLabs UI; the end-call button is Pineyard&rsquo;s{' '}
                  <code>Button variant=&quot;danger&quot;</code>.
                </li>
              </ul>
            }
            changes={
              <ul>
                <li>
                  <strong>Volumes:</strong> <code>inputLevel</code> / <code>outputLevel</code> refs in <code>test-panel.tsx</code>, fed
                  by <code>meter()</code> (AnalyserNode + <code>levelFrom</code>) from <code>onTrackStarted</code>, go to the Orb as{' '}
                  <code>getInputVolume</code> / <code>getOutputVolume</code> — the panel already does this.
                </li>
                <li>
                  <strong>agentState:</strong> not subscribed yet. <code>RTVIEvent.BotStartedSpeaking</code> /{' '}
                  <code>BotStoppedSpeaking</code> → <code>talking</code> / <code>listening</code>;{' '}
                  <code>UserStartedSpeaking</code> keeps <code>listening</code>. <code>Connected</code> / <code>Disconnected</code> /{' '}
                  <code>Error</code> drive the phase as today.
                </li>
                <li>
                  <strong>Transcript:</strong> <code>RTVIEvent.UserTranscript</code> / <code>BotTranscript</code> feed the viewer as
                  turns; the vendored viewer wants per-character alignment over an audio file, so a live variant renders words as
                  they arrive (Message / Response) and this component takes over for the recording afterwards.
                </li>
                <li>
                  <strong>Mic:</strong> <code>toggleMute</code> → <code>MicSelector muted/onMutedChange</code> and{' '}
                  <code>client.enableMic</code>; device choice is new and would need the transport&rsquo;s{' '}
                  <code>updateMic(deviceId)</code>.
                </li>
                <li><strong>Countdown:</strong> <code>deadlineRef</code> / <code>remaining</code>, shown in the status line as today (last minute only).</li>
              </ul>
            }
            stays={
              <ul>
                <li>Escape and the backdrop refused while live; the ✕ disabled, never hidden; teardown closes the AudioContext.</li>
                <li>The status is said in words (<code>role=&quot;status&quot;</code>); the Orb is decorative.</li>
              </ul>
            }
          />
        }
      >
        <Shell minHeight={640}>
          <DetailChrome agent={agent} tab="test" tabs={PROPOSED_TABS}>
            <AgentTestLive agent={agent} />
          </DetailChrome>
        </Shell>
      </Frame>
    </LabPage>
  );
}
