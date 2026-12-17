'use client';

import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { useApi, useUpload } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Field } from '@/components/agents/panel';
import { Frozen } from '@/components/agents/tab-state';
import { Input, Textarea } from '@/components/ui/primitives';
import { fileSize } from '@/lib/format';
import { confirmDiscard } from '@/lib/unsaved';

/**
 * Adding a knowledge source.
 *
 * Three kinds behind one control, because they are the same act to the reader
 * — "give the agent something to read" — and differ only in where the text
 * comes from.
 */
export type SourceKind = 'file' | 'text' | 'link';

/** Mirrors the backend cap, which mirrors what this process can hold. */
const MAX_BYTES = 25 * 1024 * 1024;

/** The platform's accepted set. Checked here so the obvious rejection does not
 *  cost an upload; the backend still enforces it. */
const ACCEPTED = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

export function AddSourceModal({
  kind,
  base,
  onClose,
  onAdded,
}: {
  kind: SourceKind;
  base: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const api = useApi();
  const upload = useUpload();
  const fileInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title =
    kind === 'file' ? 'Upload a file' : kind === 'text' ? 'Paste text' : 'Add a web link';

  const chooseFile = (chosen: File | null) => {
    setError(null);
    if (!chosen) {
      setFile(null);
      return;
    }
    // Rejected here for speed and a readable message, not for safety — the
    // backend refuses the same file with the same status.
    if (chosen.size > MAX_BYTES) {
      setError(`That file is ${fileSize(chosen.size)}. The limit is 25MB.`);
      setFile(null);
      return;
    }
    if (chosen.type && !ACCEPTED.includes(chosen.type)) {
      setError('That file type cannot be used as a knowledge source.');
      setFile(null);
      return;
    }
    setFile(chosen);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      if (kind === 'file') {
        if (!file) throw new Error('Choose a file first.');
        await upload(`${base}/documents:upload`, file);
      } else if (kind === 'text') {
        await api(`${base}/documents:text`, { method: 'POST', body: { name, content } });
      } else {
        await api(`${base}/documents:link`, { method: 'POST', body: { name, url } });
      }
      onAdded();
    } catch (err) {
      setError(
        userMessage(err, 'Could not add that source.', {
          // Under the 25MB checked above, so this is the hop in front of the
          // API refusing the body, not the backend's cap. Quoting 25MB back at
          // a file that is under it would contradict the picker.
          UPLOAD_TOO_LARGE:
            'That file is too large to send. Try a smaller file, or paste the part the agent needs as text.',
        }),
      );
      setPending(false);
    }
  };

  const ready =
    kind === 'file'
      ? Boolean(file)
      : kind === 'text'
        ? name.trim().length > 0 && content.trim().length > 0
        : name.trim().length > 0 && /^https?:\/\//i.test(url.trim());

  // What a mis-aimed click would actually destroy — a chosen file or anything
  // typed. Passing `pending` here instead armed the guard only while a request
  // was already in flight, which is precisely when nothing is at risk and the
  // reader cannot leave anyway: a stray backdrop click would silently discard
  // up to 200,000 pasted characters.
  const dirty =
    Boolean(file) || name.trim().length > 0 || content.trim().length > 0 || url.trim().length > 0;

  /**
   * What is said while the platform takes the source. The slowest write on the
   * agent page — a 25MB upload, or a page the platform has to fetch and read —
   * and a spinner alone on the button reads as a dialog that hung.
   */
  const pendingNotice =
    kind === 'file'
      ? `Uploading ${file?.name ?? 'the file'}. A large file can take a minute.`
      : kind === 'text'
        ? 'Adding the text to the knowledge base.'
        : 'Reading the page at that address. This can take a few seconds.';

  // Cancel is an exit like any other, so it asks the same question the
  // backdrop, Escape and the ✕ ask.
  const cancel = () => {
    if (confirmDiscard(dirty)) onClose();
  };

  return (
    // No exit while the write is in flight: a dialog closed mid-upload leaves
    // the write running with nothing left on screen to say whether it landed.
    <FormModal title={title} onClose={pending ? () => {} : onClose} dirty={dirty && !pending}>
      <form onSubmit={(event) => void submit(event)}>
        {/* Held while pending: a file dropped or a field changed mid-upload is
            not what is being sent, and would read as though it were. */}
        <Frozen frozen={pending}>
          {kind === 'file' ? (
            <>
              {/* The one dashed border in the system. A solid empty box reads as
                  a container that is broken; a dashed one reads as a container
                  waiting for something, which is exactly the state. */}
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  chooseFile(event.dataTransfer.files[0] ?? null);
                }}
                className="w-full rounded-[var(--radius)] border border-dashed border-[var(--border-control)] px-5 py-8 text-center transition-colors hover:bg-[var(--surface)]"
              >
                <Upload size={18} className="mx-auto mb-2 text-[var(--text-faint)]" aria-hidden />
                <span className="block text-[13.5px] font-medium">
                  {file ? file.name : 'Drop a file, or click to choose'}
                </span>
                <span className="mt-1 block text-[12.5px] text-[var(--text-muted)]">
                  {file
                    ? fileSize(file.size)
                    : 'PDF, Word, Excel, text, Markdown or an image. Up to 25MB.'}
                </span>
              </button>
              {/* Out of the tab order deliberately: the drop zone above is the
                  control, and it opens this picker. */}
              <input
                ref={fileInput}
                type="file"
                tabIndex={-1}
                aria-hidden
                className="hidden"
                accept={ACCEPTED.join(',')}
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              />
            </>
          ) : null}

          {kind !== 'file' ? (
            <Field label="Name" htmlFor="source-name">
              <Input
                value={name}
                maxLength={100}
                autoFocus
                placeholder={kind === 'text' ? 'Refund policy' : 'Pricing page'}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          ) : null}

          {kind === 'text' ? (
            <Field label="Text" htmlFor="source-content" hint="What the agent should know.">
              <Textarea
                rows={8}
                maxLength={200_000}
                value={content}
                onChange={(event) => setContent(event.target.value)}
              />
            </Field>
          ) : null}

          {kind === 'link' ? (
            <Field
              label="Address"
              htmlFor="source-url"
              hint="The platform reads the page once, when you add it."
            >
              <Input
                value={url}
                placeholder="https://example.com/pricing"
                onChange={(event) => setUrl(event.target.value)}
              />
            </Field>
          ) : null}
        </Frozen>

        <FormError>{error}</FormError>

        <ModalFooter
          onCancel={cancel}
          confirmLabel="Add source"
          pending={pending}
          disabled={!ready}
          pendingNotice={pendingNotice}
        />
      </form>
    </FormModal>
  );
}
