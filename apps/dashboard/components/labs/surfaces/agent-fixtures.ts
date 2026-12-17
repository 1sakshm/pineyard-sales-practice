/**
 * Fixture data for the agents-surface labs (`/labs/surfaces/agents`,
 * `/labs/surfaces/agent`).
 *
 * Nothing here is fetched. The shapes are the dashboard's own (`lib/types`),
 * so the real list, detail tabs and test panel render from them unchanged.
 */

import type { Agent, AgentDetail, Me, Voice, Workspace } from '@/lib/types';
import { generatedPalette, type Palette8 } from '@/components/ui/flow-tile';
import { VOICE_PALETTES } from '@/components/ui/voice-palettes';

export const WORKSPACE: Workspace = {
  id: 'ws_lab',
  name: 'Acme Renewals',
  slug: 'acme-renewals',
  color: null,
  role: 'ADMIN',
  isOwner: true,
  createdAt: '2026-06-01T09:00:00.000Z',
};

export const ME: Me = {
  account: { id: 'acc_lab', email: 'dev@vocobase.com', name: 'Dev', imageUrl: null, credits: '0', createdAt: WORKSPACE.createdAt },
  workspaces: [WORKSPACE],
  pendingInvites: [],
};

/** Stable "now" so relative times read the same on every visit. */
const NOW = Date.parse('2026-09-02T10:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

export const AGENTS: Agent[] = [
  { id: 'agt_7f3a9c21', name: 'Sales — English', agent_type: 'outbound', status: 'active', voice: 'Priya', language: 'en', document_count: 3, last_synced_at: ago(120) },
  { id: 'agt_b81e04d6', name: 'Renewals — Hindi', agent_type: 'outbound', status: 'active', voice: 'Arjun', language: 'hi', document_count: 1, last_synced_at: ago(125) },
  { id: 'agt_2c5d77e0', name: 'Support line', agent_type: 'inbound', status: 'inactive', voice: 'Meera', language: 'en', document_count: 0, last_synced_at: ago(1440) },
  { id: 'agt_9a10f4bb', name: 'Collections', agent_type: 'outbound', status: 'draft', voice: null, language: null, document_count: null, last_synced_at: null },
  { id: 'agt_e4c2d158', name: 'Feedback survey', agent_type: 'outbound', status: 'active', voice: 'Priya', language: 'en', document_count: 2, last_synced_at: ago(130) },
];

/** Sixteen rows: enough to show the mark cap (12 live Orbs, then CSS spheres). */
export const MANY_AGENTS: Agent[] = Array.from({ length: 16 }, (_, i) => {
  const base = AGENTS[i % AGENTS.length];
  return { ...base, id: `${base.id}_${i}`, name: i < AGENTS.length ? base.name : `${base.name} ${i + 1}` };
});

export const AGENT_DETAIL: AgentDetail = {
  ...AGENTS[0],
  variables: [],
  config: {
    voice_id: 'vc_priya',
    prompt: 'You are Priya from Pineyard, calling about a renewal.',
    intro_message: 'Hi, this is Priya from Pineyard.',
    enable_recording: true,
    user_idle_enabled: true,
    max_call_duration_secs: 600,
    end_call_enabled: true,
    end_call_message: 'Thanks for your time, goodbye.',
    end_call_instructions: 'When the caller has confirmed or declined the renewal.',
    transfer_enabled: false,
    voicemail_detection_enabled: true,
    screener_handling_enabled: false,
    voicemail_message: 'Hi, this is Priya from Pineyard about your renewal. We will try again later.',
  },
};

/** The `/voices` catalogue shape the Settings tab loads. */
export const VOICES: Voice[] = [
  { id: 'vc_priya', name: 'Priya', description: 'Warm, measured; the default for renewals.', language: 'hi', gender: 'female', tier: 'premium' },
  { id: 'vc_arjun', name: 'Arjun', description: 'Direct, mid-tempo.', language: 'hi', gender: 'male', tier: 'premium' },
  { id: 'vc_meera', name: 'Meera', description: 'Bright, quick.', language: 'en', gender: 'female', tier: 'standard' },
  { id: 'vc_kabir', name: 'Kabir', description: 'Low, unhurried.', language: 'en', gender: 'male', tier: 'standard' },
  { id: 'vc_anaya', name: 'Anaya', description: 'Soft, conversational.', language: 'mr', gender: 'female', tier: 'standard' },
  { id: 'vc_dev', name: 'Dev', description: 'Neutral narrator.', language: 'en', gender: 'male', tier: 'standard' },
];

export function hash(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * The approved P1 mark colours: a free hue from the agent id (scheme C in the
 * Orb study). Recorded exception — these are generated, not tokens.
 */
export function orbColors(id: string): [string, string] {
  const h = hash(id) % 360;
  return [`hsl(${h}, 55%, 70%)`, `hsl(${h}, 65%, 88%)`];
}

/** The deeper pair the CSS sphere takes, since it carries colour itself. */
export function sphereColors(id: string): [string, string] {
  const h = hash(id) % 360;
  return [`hsl(${h}, 55%, 42%)`, `hsl(${h}, 60%, 70%)`];
}

/**
 * Fixture voice → decoded site palette. Voices without a row get a palette
 * generated from the name hash (see `generatedPalette`), which is the state
 * every real voice is in until the catalogue carries artwork.
 */
const PALETTE_OF: Record<string, keyof typeof VOICE_PALETTES> = {
  Priya: 'hope-social-media',
  Arjun: 'husky-storyteller',
  Meera: 'jessica-anne-bogart-eloquent-villain',
  Kabir: 'christopher-smooth-deep-engaging',
  Anaya: 'nassim-corporate-narrator',
};

/** Moved to components/ui/flow-tile.tsx with the Voice Picker; re-exported for the labs. */
export { generatedPalette };

export function paletteFor(name: string | null): { palette: Palette8; generated: boolean } {
  const key = name ? PALETTE_OF[name] : undefined;
  if (key) return { palette: VOICE_PALETTES[key].colors, generated: false };
  return { palette: generatedPalette(name ?? 'voice'), generated: true };
}

/** The Test tab's live-frame transcript, as turns. */
export const LIVE_TURNS: { from: 'agent' | 'caller'; text: string }[] = [
  { from: 'agent', text: 'Hi, this is Priya from Pineyard. Is now a good time to talk about your renewal?' },
  { from: 'caller', text: 'Sure, I have a couple of minutes.' },
  { from: 'agent', text: 'Great. Your plan renews on the 14th and the price stays the same.' },
];
