'use client';

import { useMemo, useState } from 'react';
import { ChevronsUpDown, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FlowMark } from '@/components/ui/flow-tile';
import type { Voice } from '@/lib/types';

/**
 * Choosing a voice: a combobox whose trigger shows the chosen voice as a 40px
 * flowing tile, and whose list shows every catalogue voice the same way with
 * typeahead over name and language.
 *
 * **There is no language control, deliberately.** An agent's `language` is
 * read-only upstream and follows the voice it is given, so a separate language
 * field would be a control the platform ignores. Language is searchable here
 * instead — typing "hi" or "Hindi" narrows to the voices that speak it.
 *
 * The voices are passed in rather than fetched: Settings already loads an
 * agent's worth of data, and a component that owned the request would repeat
 * it on every re-render of a form the reader is typing into.
 *
 * Only the trigger's tile animates. The list tiles are drawn once (`static`),
 * so opening the list costs one canvas draw per voice, not one animation
 * loop per voice.
 *
 * TODO: no preview playback. The catalogue carries no clip URL — see
 * "Endpoints wanted" in docs/plans/2026-09-02-dashboard-component-wave-design.md.
 * Built on the vendored Popover and Command rather than
 * components/ui/voice-picker.tsx, which hardcodes the Orb.
 */

const NAMES = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;

/** "hi" → "Hindi"; an unknown or malformed code stays as it came. */
function languageName(code: string): string {
  try {
    return NAMES?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The `language · gender · tier` line under a voice's name. */
function meta(voice: Voice): string {
  return [voice.language ? languageName(voice.language) : null, voice.gender, voice.tier].filter(Boolean).join(' · ');
}

/** What typeahead matches against: name, language code, language name, gender. */
function searchTerms(voice: Voice): string[] {
  return [voice.name, voice.language, voice.language ? languageName(voice.language) : null, voice.gender]
    .filter((term): term is string => Boolean(term))
    .map((term) => term.toLowerCase());
}

export function VoiceCombobox({
  voices,
  error,
  value,
  onChange,
  id,
  'aria-describedby': describedBy,
}: {
  /** `null` while loading or after a failure — see `error` for which. */
  voices: Voice[] | null;
  error: string | null;
  value: string | null;
  onChange: (voiceId: string) => void;
  id?: string;
  'aria-describedby'?: string;
}) {
  const [open, setOpen] = useState(false);

  const selected = useMemo(() => (voices ?? []).find((entry) => entry.id === value) ?? null, [voices, value]);

  /**
   * Plain substring matching, not cmdk's fuzzy scoring: "en" must mean
   * English and not light up every voice with an e followed by an n. The
   * selected voice always passes — a picker that hides the current selection
   * reads as having lost it.
   */
  const terms = useMemo(
    () => new Map((voices ?? []).map((entry) => [(entry.id ?? entry.name ?? '').toLowerCase(), searchTerms(entry)])),
    [voices],
  );
  const filter = (itemValue: string, search: string): number => {
    const item = itemValue.toLowerCase();
    if (value && item === value.toLowerCase()) return 1;
    const needle = search.trim().toLowerCase();
    if (!needle) return 1;
    return (terms.get(item) ?? []).some((term) => term.includes(needle)) ? 1 : 0;
  };

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
      >
        {error}
      </p>
    );
  }

  if (!voices) {
    return (
      <p className="flex items-center gap-2 py-3 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" /> Loading voices…
      </p>
    );
  }

  if (voices.length === 0) {
    return (
      <div className="w-full rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-6 text-center">
        <p className="text-[13px] text-[var(--text-muted)]">There are no voices in the catalogue yet.</p>
        <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">
          The Pineyard team adds them; an agent cannot be given one until they do.
        </p>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label="Voice"
          aria-describedby={describedBy}
          data-voice-name={selected?.name ?? undefined}
          className="h-14 w-full justify-between rounded-[var(--radius)] border-[var(--border-control)] bg-[var(--bg)] px-3 text-[var(--text)] hover:bg-[var(--surface)] aria-expanded:bg-[var(--surface)]"
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-3">
              <FlowMark voice={selected} grain />
              <span className="flex min-w-0 flex-col items-start leading-tight">
                <span className="truncate text-[13.5px] font-medium">{selected.name ?? selected.id}</span>
                <span className="text-[12px] font-normal text-[var(--text-muted)]">{meta(selected)}</span>
              </span>
            </span>
          ) : (
            <span className="font-normal text-[var(--text-faint)]">Select a voice…</span>
          )}
          <ChevronsUpDown className="ml-2 size-4 shrink-0 text-[var(--text-faint)]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0">
        <Command filter={filter} defaultValue={value ?? undefined}>
          {/* No search bar: the catalogue is short and the user asked for a plain list. */}
          <CommandList>
            <CommandEmpty>No voice matches.</CommandEmpty>
            <CommandGroup className="[&_[cmdk-group-items]]:space-y-1">
              {voices.map((voice) => {
                const name = voice.name ?? voice.id ?? 'Unnamed voice';
                const chosen = voice.id === value;
                return (
                  <CommandItem
                    key={voice.id ?? name}
                    value={voice.id ?? name}
                    data-voice-name={name}
                    data-checked={chosen ? 'true' : undefined}
                    onSelect={() => {
                      if (voice.id) onChange(voice.id);
                      setOpen(false);
                    }}
                    className={`flex items-center gap-3 rounded-[var(--radius)] px-2 py-1.5 bg-transparent data-[selected=true]:bg-[var(--surface)] [&>svg:last-child]:text-[var(--accent)] ${
                      chosen ? 'bg-[var(--surface-hover)]! data-[selected=true]:bg-[var(--surface-hover)]!' : ''
                    }`}
                  >
                    <FlowMark voice={voice} static />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13.5px] font-medium text-[var(--text)]">{name}</span>
                      <span className="text-[12px] text-[var(--text-muted)]">{meta(voice)}</span>
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
