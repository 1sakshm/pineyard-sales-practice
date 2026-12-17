'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, BookOpen, PencilLine } from 'lucide-react';
import { LibraryCopy } from '@/components/practice-admin/library-copy';
import { PersonaForm } from '@/components/practice-admin/persona-form';
import { draftFrom } from '@/components/practice-admin/persona-draft';
import { usePracticeContext } from '@/components/practice-admin/practice-context';
import { practiceMessage } from '@/components/practice-admin/states';
import { toast } from '@/components/ui/toast';
import { confirmDiscard } from '@/lib/unsaved';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { DIFFICULTY_LABEL } from '@/lib/practice/format';
import type { Persona, PersonaInput } from '@/lib/practice/types';

/**
 * Add a persona, two ways (PRD A5, A6): copy one from Pineyard's library (as is,
 * or edited before copying), or build one from scratch. Either way it starts
 * as a draft; the persona's own page has the test call and Publish (B25: the
 * copy promises only what that page does).
 *
 * Switching between the two paths, or leaving, asks first while a form holds
 * unsaved work.
 */
export default function NewPersonaPage() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const router = useRouter();
  const context = usePracticeContext();
  const [path, setPath] = useState<'library' | 'scratch' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const onDirtyChange = useCallback((next: boolean) => setDirty(next), []);

  const created = (persona: Persona) => {
    setDirty(false);
    toast.success(
      'Persona created',
      `${persona.name} (${DIFFICULTY_LABEL[persona.difficulty] ?? persona.difficulty}) is a draft. Make a test call, then publish it.`,
    );
    router.push(practicePath(workspaceId, `personas/${encodeURIComponent(persona.id)}`));
  };

  const build = async (input: PersonaInput): Promise<boolean> => {
    setError(null);
    try {
      created(await api.createPersona(input));
      return true;
    } catch (err) {
      setError(practiceMessage(err, 'The persona could not be created. Try again.'));
      return false;
    }
  };

  const choose = (value: 'library' | 'scratch' | null) => {
    if (value === path) return;
    if (!confirmDiscard(dirty)) return;
    setDirty(false);
    setError(null);
    setPath(value);
  };

  const choice = (value: 'library' | 'scratch', Icon: typeof BookOpen, title: string, body: string) => (
    <button
      type="button"
      aria-pressed={path === value}
      onClick={() => choose(value)}
      className={`flex flex-1 items-start gap-3 rounded-[var(--radius-lg)] border px-4 py-3.5 text-left transition-colors ${
        path === value ? 'border-[var(--accent)] bg-[var(--surface-hover)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'
      }`}
    >
      <Icon size={18} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden />
      <span>
        <span className="block text-[13.5px] font-medium">{title}</span>
        <span className="block text-[12.5px] text-[var(--text-muted)]">{body}</span>
      </span>
    </button>
  );

  return (
    <div className="flex flex-col gap-5">
      <Link
        href={practicePath(workspaceId, 'personas')}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} aria-hidden />
        Personas
      </Link>
      <div>
        <h2 className="text-[17px] font-semibold">Add persona</h2>
        <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
          It starts as a draft. On its page you can make a test call, then publish it to your agents.
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        {choice('library', BookOpen, 'From the library', 'Copy a ready-made persona with its brief, prompt and scorecard.')}
        {choice('scratch', PencilLine, 'Build from scratch', 'Describe the customer in five answers and write the scorecard.')}
      </div>

      {path === 'library' ? <LibraryCopy onCopied={created} onDirtyChange={onDirtyChange} /> : null}
      {path === 'scratch' ? (
        <PersonaForm
          workspaceId={workspaceId}
          initial={draftFrom(null, context?.settings.defaultPassScore ?? 70)}
          submitLabel="Create persona"
          pendingNotice="Creating the persona on the voice platform. This can take a few seconds."
          error={error}
          onSubmit={build}
          onDirtyChange={onDirtyChange}
          onCancel={() => {
            setDirty(false);
            setPath(null);
          }}
        />
      ) : null}
    </div>
  );
}
