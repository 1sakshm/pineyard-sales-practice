'use client';

import dynamic from 'next/dynamic';
import { useState, type ReactNode } from 'react';
import {
  AudioPlayerButton,
  AudioPlayerDuration,
  AudioPlayerProgress,
  AudioPlayerProvider,
  AudioPlayerSpeed,
  AudioPlayerTime,
  useAudioPlayer,
  useAudioPlayerTime,
} from '@/components/ui/audio-player';
import {
  ScrubBarContainer,
  ScrubBarProgress,
  ScrubBarThumb,
  ScrubBarTimeLabel,
  ScrubBarTrack,
} from '@/components/ui/scrub-bar';
import { AudioScrubber } from '@/components/ui/waveform';
import {
  TranscriptViewerAudio,
  TranscriptViewerContainer,
  TranscriptViewerPlayPauseButton,
  TranscriptViewerScrubBar,
  TranscriptViewerWords,
} from '@/components/ui/transcript-viewer';
import { Conversation, ConversationContent } from '@/components/ui/conversation';
import { Message, MessageContent } from '@/components/ui/message';
import { Response } from '@/components/ui/response';
import { MicSelector } from '@/components/ui/mic-selector';
import { VoiceButton } from '@/components/ui/voice-button';
import { LiveWaveform } from '@/components/ui/live-waveform';
import { BarVisualizer, type AgentState } from '@/components/ui/bar-visualizer';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import {
  SAMPLE_ALIGNMENT,
  SAMPLE_DURATION,
  SAMPLE_SRC,
  SAMPLE_WAVEFORM,
  TURNS,
  VOICES,
} from '@/components/labs/voice-fixtures';

// VoicePicker renders the Orb (three/WebGL); keep the whole picker off the
// server so nothing touches WebGL during SSR.
const VoicePicker = dynamic(
  () => import('@/components/ui/voice-picker').then((m) => m.VoicePicker),
  { ssr: false },
);

const SAMPLE_ITEM = { id: 'sample', src: SAMPLE_SRC };
const BAR_STATES: AgentState[] = ['connecting', 'initializing', 'listening', 'speaking', 'thinking'];

function Section({ id, title, note, children }: { id: string; title: string; note: string; children: ReactNode }) {
  return (
    <section id={id} className="border-b border-[var(--border)] py-6 last:border-b-0">
      <h2 className="text-[13.5px] font-semibold text-[var(--text)]">{title}</h2>
      <p className="mt-0.5 mb-4 text-[13px] text-[var(--text-muted)]">{note}</p>
      {children}
    </section>
  );
}

/** Canvas waveform driven by the surrounding AudioPlayerProvider. */
function SampleScrubber() {
  const player = useAudioPlayer();
  const time = useAudioPlayerTime();
  return (
    <AudioScrubber
      data={SAMPLE_WAVEFORM}
      currentTime={time}
      duration={player.duration ?? SAMPLE_DURATION}
      onSeek={(t) => player.seek(t)}
      height={72}
      barColor="var(--accent)"
      className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3"
    />
  );
}

export function VoiceStudy() {
  const [voice, setVoice] = useState<string>('vc_priya');

  return (
    <main className="mx-auto max-w-[1040px] px-8 py-7 text-[var(--text)]">
      <h1 className="text-[15px] font-semibold">Voice components</h1>
      <p className="mb-2 text-[13px] text-[var(--text-muted)]">
        Vendored ElevenLabs UI, rendered with Pineyard tokens and static fixtures. Nothing here opens the microphone
        until you press it.
      </p>

      <AudioPlayerProvider>
        <Section id="audio" title="Audio Player" note="Provider + button, time, progress slider, duration, speed menu. Plays /labs/sample.wav (3 s, two tones).">
          <div className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
            <AudioPlayerButton item={SAMPLE_ITEM} variant="outline" size="icon" />
            <AudioPlayerTime className="text-[12px] tabular-nums text-[var(--text-muted)]" />
            <AudioPlayerProgress className="flex-1" />
            <AudioPlayerDuration className="text-[12px] tabular-nums text-[var(--text-muted)]" />
            <AudioPlayerSpeed />
          </div>
        </Section>

        <Section id="waveform" title="Waveform" note="Canvas AudioScrubber over the clip's RMS bars, synced to the player above; click to seek.">
          <SampleScrubber />
        </Section>
      </AudioPlayerProvider>

      <Section id="scrub" title="Scrub Bar" note="Static position: 30 s of 100 s. Drag does nothing here on purpose.">
        <ScrubBarContainer duration={100} value={30} className="w-full">
          <ScrubBarTrack>
            <ScrubBarProgress />
            <ScrubBarThumb />
          </ScrubBarTrack>
          <div className="mt-1.5 flex justify-between text-[12px] tabular-nums text-[var(--text-muted)]">
            <ScrubBarTimeLabel time={30} />
            <ScrubBarTimeLabel time={100} />
          </div>
        </ScrubBarContainer>
      </Section>

      <Section id="transcript" title="Transcript Viewer" note="Synthetic per-character timings spread evenly over the 3 s clip; words light up as it plays.">
        <TranscriptViewerContainer
          audioSrc={SAMPLE_SRC}
          audioType="audio/wav"
          alignment={SAMPLE_ALIGNMENT}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <TranscriptViewerAudio preload="metadata" />
          <TranscriptViewerWords className="text-[15px] leading-relaxed" />
          <div className="mt-4 flex items-center gap-3">
            <TranscriptViewerPlayPauseButton variant="outline" size="icon" />
            <TranscriptViewerScrubBar className="flex-1" />
          </div>
        </TranscriptViewerContainer>
      </Section>

      <Section id="conversation" title="Conversation" note="Four Message turns; assistant text goes through Response (streamdown markdown).">
        <Conversation className="h-[360px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <ConversationContent className="px-4">
            {TURNS.map((turn, i) => (
              <Message key={i} from={turn.from}>
                <MessageContent>
                  {turn.from === 'assistant' ? <Response>{turn.text}</Response> : turn.text}
                </MessageContent>
              </Message>
            ))}
          </ConversationContent>
        </Conversation>
      </Section>

      <Section id="mic" title="Mic Selector" note="Lists input devices without labels until permission is granted; asks for the microphone only when you open it and choose a device.">
        <MicSelector />
      </Section>

      <Section id="voice-button" title="Voice Button" note="Idle state. Recording/processing states would show the live waveform, which needs a mic.">
        <div className="flex items-center gap-3">
          <VoiceButton state="idle" label="Hold to talk" trailing="⌥Space" />
          <VoiceButton state="idle" size="icon" aria-label="Talk" />
        </div>
      </Section>

      <Section id="live-waveform" title="Live Waveform" note="active={false}: draws the resting bars and never opens a MediaStream.">
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3">
          <LiveWaveform active={false} height={56} barColor="var(--accent)" />
        </div>
      </Section>

      <Section id="bars" title="Bar Visualizer" note="One row per agent state, demo mode (fake volume); the real thing takes a MediaStream.">
        <div className="flex flex-col gap-3">
          {BAR_STATES.map((state) => (
            <div key={state} className="flex items-center gap-4">
              <span className="w-24 text-[12px] capitalize text-[var(--text-muted)]">{state}</span>
              <BarVisualizer state={state} demo barCount={12} className="h-10 w-48 rounded-[var(--radius)] bg-[var(--surface)] px-2" />
            </div>
          ))}
        </div>
      </Section>

      <Section id="shimmer" title="Shimmering Text" note="Loading copy for a transcript that is still arriving.">
        <ShimmeringText text="Transcript still being written…" className="text-[14px]" />
      </Section>

      <Section id="voice-picker" title="Voice Picker" note="Five fixture voices, controlled value; each preview plays the sample clip through the picker's own AudioPlayerProvider. The Orb is loaded client-side only.">
        <div className="max-w-[320px]">
          <VoicePicker voices={VOICES} value={voice} onValueChange={setVoice} />
        </div>
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">Selected: {voice}</p>
      </Section>
    </main>
  );
}
