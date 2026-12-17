'use client';

import { useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { Voice } from '@/lib/types';

/**
 * Choosing a voice.
 *
 * **There is no language control, deliberately.** An agent's `language` is
 * read-only upstream and follows the voice it is given, so a separate language
 * field would be a control the platform ignores — and two pickers that can
 * disagree about what the agent speaks. The language is the *filter* instead,
 * which makes the relationship between the two visible rather than something
 * the reader has to be told.
 *
 * The voices are passed in rather than fetched here. Both surfaces that use
 * this — the create page and Settings — already load an agent's worth of data,
 * and a component that owned the request would repeat it on every re-render of
 * a form the reader is typing into.
 */

const ALL = '__all__';

export function VoicePicker({
  voices,
  error,
  value,
  onChange,
}: {
  /** `null` while loading or after a failure — see `error` for which. */
  voices: Voice[] | null;
  error: string | null;
  value: string | null;
  onChange: (voiceId: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);

  const selected = useMemo(
    () => (voices ?? []).find((entry) => entry.id === value) ?? null,
    [voices, value],
  );

  /**
   * Derived from the catalogue, never hardcoded. The platform adds languages
   * on its own schedule, and a fixed list would leave a new one's voices in
   * the grid but unreachable by filter — visible only to whoever scrolled far
   * enough.
   */
  const languages = useMemo(() => {
    const seen = new Set<string>();
    for (const entry of voices ?? []) {
      if (entry.language) seen.add(entry.language);
    }
    return [...seen].sort();
  }, [voices]);

  // Opens on the selected voice's language rather than on All, so an agent
  // that already has a voice lands the reader among the alternatives to it.
  // An explicit choice always wins.
  const language = chosen ?? selected?.language ?? ALL;

  const shown = useMemo(() => {
    const list = voices ?? [];
    if (language === ALL) return list;

    // The selected voice is always rendered, whatever the filter says. A
    // picker that hides the current selection reads as having lost it.
    return list.filter((entry) => entry.language === language || entry.id === value);
  }, [voices, language, value]);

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
      <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-8 text-center">
        <p className="text-[13px] text-[var(--text-muted)]">
          There are no voices in the catalogue yet.
        </p>
        <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">
          The Pineyard team adds them; an agent cannot be given one until they do.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {languages.length > 1 ? (
        <div
          role="radiogroup"
          aria-label="Filter voices by language"
          className="flex flex-wrap gap-1"
        >
          <FilterChip
            label="All"
            count={voices.length}
            active={language === ALL}
            onSelect={() => setChosen(ALL)}
          />
          {languages.map((code) => (
            <FilterChip
              key={code}
              label={code}
              count={voices.filter((entry) => entry.language === code).length}
              active={language === code}
              onSelect={() => setChosen(code)}
            />
          ))}
        </div>
      ) : null}

      <div
        role="radiogroup"
        aria-label="Voice"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
      >
        {shown.map((entry) => (
          <VoiceCard
            key={entry.id ?? ''}
            voice={entry}
            selected={entry.id === value}
            onSelect={() => entry.id && onChange(entry.id)}
          />
        ))}
      </div>
    </div>
  );
}

function FilterChip({
  label,
  count,
  active,
  onSelect,
}: {
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onSelect}
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius)] border px-2.5 py-1 text-[12.5px] transition-colors ${
        active
          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
          : 'border-[var(--border-control)] text-[var(--text-muted)] hover:text-[var(--text)]'
      }`}
    >
      {label}
      <span className={active ? 'opacity-70' : 'text-[var(--text-faint)]'}>{count}</span>
    </button>
  );
}

/**
 * `data-voice-name` carries the name for tests and for anything that needs to
 * identify a card without parsing its rendered text, which also holds the
 * language and tier.
 */
function VoiceCard({
  voice,
  selected,
  onSelect,
}: {
  voice: Voice;
  selected: boolean;
  onSelect: () => void;
}) {
  const name = voice.name ?? voice.id ?? 'Unnamed voice';

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-voice-name={name}
      onClick={onSelect}
      className={`flex flex-col items-start gap-1 rounded-[var(--radius)] border px-3 py-2.5 text-left transition-colors ${
        selected
          ? 'border-[var(--accent)] bg-[var(--surface)]'
          : 'border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--surface)]'
      }`}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="truncate text-[13.5px] font-medium">{name}</span>
        {selected ? <Check size={14} className="shrink-0 text-[var(--accent)]" /> : null}
      </span>

      <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
        {voice.language ? <span>{voice.language}</span> : null}
        {voice.gender ? <span>· {voice.gender}</span> : null}
        {voice.tier ? (
          <span className="rounded bg-[var(--surface)] px-1.5 py-0.5 font-mono">{voice.tier}</span>
        ) : null}
      </span>

      {voice.description ? (
        <span className="line-clamp-2 text-[12px] text-[var(--text-muted)]">
          {voice.description}
        </span>
      ) : null}
    </button>
  );
}
