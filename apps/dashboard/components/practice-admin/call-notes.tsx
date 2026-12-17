'use client';

import { useId, useState } from 'react';
import { EmptyRow } from '@/components/agents/grid-list';
import { Button, Textarea } from '@/components/ui/primitives';
import { usePracticeApi } from '@/lib/practice/api';
import { formatDate } from '@/lib/practice/format';
import type { CallNote } from '@/lib/practice/types';
import { practiceMessage } from './states';

/**
 * Coaching notes on one call (bigger bet, PRD C11): what the lead wants to
 * say about it, for the leads who read the call after them. Notes are for
 * leads only — reps never see them (reps stay blind), and the panel says so
 * rather than leaving a lead to wonder whether a note was sent.
 *
 * The author (or a super admin, per `canEdit`) may edit or delete a note;
 * everyone else reads it.
 */

const BODY_MAX = 2000;

function NoteEditor({
  initial,
  label,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: string;
  label: string;
  submitLabel: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [body, setBody] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = body.trim();
    if (!text) {
      setError('Write the note first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(text);
      setBody('');
    } catch (err) {
      setError(practiceMessage(err, 'The note could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[12px] font-medium text-[var(--text-muted)]">
        {label}
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={BODY_MAX}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder="What went well, and what to try next time"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] text-[var(--text-faint)] tabular-nums">
          {body.length}/{BODY_MAX}
        </span>
        <span className="flex gap-2">
          {onCancel ? (
            <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          ) : null}
          <Button variant="primary" type="submit" loading={busy}>
            {submitLabel}
          </Button>
        </span>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function CallNotes({
  callId,
  notes,
  onNotesChange,
}: {
  callId: string;
  notes: CallNote[];
  onNotesChange: (notes: CallNote[]) => void;
}) {
  const api = usePracticeApi();
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (note: CallNote) => {
    if (!window.confirm('Delete this note? This cannot be undone.')) return;
    setDeleting(note.id);
    setError(null);
    try {
      await api.deleteCallNote(callId, note.id);
      onNotesChange(notes.filter((n) => n.id !== note.id));
    } catch (err) {
      setError(practiceMessage(err, 'The note could not be deleted. Try again.'));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="flex flex-col">
      {notes.length === 0 ? (
        <EmptyRow>No coaching notes on this call yet.</EmptyRow>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {notes.map((note) => (
            <li key={note.id} className="px-4 py-3 text-[13px]">
              {editing === note.id ? (
                <NoteEditor
                  initial={note.body}
                  label="Edit note"
                  submitLabel="Save note"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body) => {
                    const saved = await api.editCallNote(callId, note.id, body);
                    onNotesChange(notes.map((n) => (n.id === note.id ? saved : n)));
                    setEditing(null);
                  }}
                />
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words">{note.body}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--text-muted)]">
                    <span>
                      {note.authorEmail} · {formatDate(note.createdAt)}
                      {note.updatedAt && note.updatedAt !== note.createdAt ? ' · edited' : ''}
                    </span>
                    {note.canEdit ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditing(note.id)}
                          className="rounded-[var(--radius)] px-1 hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(note)}
                          disabled={deleting === note.id}
                          className="rounded-[var(--radius)] px-1 hover:bg-[var(--surface-hover)] hover:text-[var(--danger)] disabled:opacity-60"
                        >
                          {deleting === note.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </>
                    ) : null}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-[var(--border)] px-4 py-3">
        <NoteEditor
          initial=""
          label="Add a coaching note"
          submitLabel="Add note"
          onSubmit={async (body) => {
            const created = await api.addCallNote(callId, body);
            onNotesChange([...notes, created]);
          }}
        />
        <p className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">Only sales leads see notes. The rep never does.</p>
        {error ? (
          <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
