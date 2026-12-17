'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText, Globe, Plus, Type } from 'lucide-react';
import { useApi } from '@/lib/api';
import { GridCell, GridList, GridRow } from '@/components/agents/grid-list';
import { NotSet } from '@/components/agents/panel';
import { Button } from '@/components/ui/primitives';
import { SyncStatusPill } from '@/components/agents/sync-status-pill';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { AddSourceModal, type SourceKind } from '@/components/agents/add-source-modal';
import { TabEmpty, TabError, TabLoading } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import { absoluteTime, fileSize, relativeTime } from '@/lib/format';
import type { AgentDocument } from '@/lib/types';

const TEMPLATE = 'minmax(0,1.5fr) 0.6fr 0.7fr minmax(0,1fr) 90px';

const COLUMNS = [
  { key: 'source', label: 'Source' },
  { key: 'size', label: 'Size', align: 'end' as const },
  { key: 'added', label: 'Added', align: 'end' as const },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: '', srLabel: 'Actions', align: 'end' as const },
];

/** The kind is inferred from the platform's own type, so the icon says what
 *  the source is without spending a column on it. */
function KindIcon({ type }: { type: string | null }) {
  const kind = (type ?? '').toLowerCase();
  if (kind === 'web_link' || kind === 'weblink') return <Globe size={14} aria-label="Web link" />;
  if (kind === 'paragraph') return <Type size={14} aria-label="Pasted text" />;
  return <FileText size={14} aria-label="File" />;
}

/**
 * What the agent can read from.
 *
 * Sync state is the column that matters: a source the agent cannot read looks
 * exactly like one it can if that state is lost, and the reader would go on
 * believing the agent knows something it does not.
 */
export function KnowledgeTab({ workspaceId, agentId }: { workspaceId: string; agentId: string }) {
  const api = useApi();
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}`;

  const documents = useLiveList<AgentDocument>(
    `${base}/documents`,
    'Could not load knowledge sources.',
  );
  const [adding, setAdding] = useState<SourceKind | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Clicking anywhere else dismisses it. Without this the menu stays open over
  // the content the reader moved on to, and the only way to close it is to pick
  // an item — which opens a modal they did not want.
  useEffect(() => {
    if (!menuOpen) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);
  const [removing, setRemoving] = useState<AgentDocument | null>(null);

  const addButton = (
    <div
      ref={menuRef}
      className="relative"
      // Escape closes, from anywhere inside — a menu that can only be dismissed
      // by picking something from it makes the reader commit to an action they
      // opened it to reconsider.
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menuOpen) {
          event.stopPropagation();
          setMenuOpen(false);
        }
      }}
    >
      <Button
        variant="primary"
        onClick={() => setMenuOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <Plus size={14} /> Add source
      </Button>
      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1.5 w-44 overflow-hidden rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] shadow-[var(--shadow-menu)]"
        >
          {(
            [
              ['file', 'Upload a file'],
              ['text', 'Paste text'],
              ['link', 'Add a web link'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setAdding(kind);
              }}
              className="block w-full border-b border-[var(--border)] px-3.5 py-2.5 text-left text-[13px] last:border-b-0 hover:bg-[var(--surface-hover)]"
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const body = () => {
    if (documents.loading) return <TabLoading what="knowledge sources" />;

    if (documents.error) {
      return (
        <TabError
          title="Could not load knowledge sources"
          message={documents.error}
          onRetry={() => void documents.reload()}
        />
      );
    }

    if (!documents.rows || documents.rows.length === 0) {
      return (
        <TabEmpty title="No sources yet">
          Add a file, some text, or a web page, and the agent can answer from it.
        </TabEmpty>
      );
    }

    return (
      <GridList label="Knowledge sources" template={TEMPLATE} columns={COLUMNS}>
        {documents.rows.map((document, index) => (
          <GridRow key={document.id ?? index} template={TEMPLATE}>
            <GridCell className="flex min-w-0 items-center gap-2 font-medium">
              <span className="shrink-0 text-[var(--text-faint)]">
                <KindIcon type={document.type} />
              </span>
              <span className="truncate">{document.name ?? <NotSet />}</span>
            </GridCell>

            <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">
              {document.file_size === null ? <NotSet /> : fileSize(document.file_size)}
            </GridCell>

            <GridCell align="end" className="text-[var(--text-muted)]">
              {document.linked_at ? (
                <time
                  dateTime={document.linked_at}
                  title={absoluteTime(document.linked_at)}
                  aria-label={absoluteTime(document.linked_at)}
                >
                  {relativeTime(document.linked_at)}
                </time>
              ) : (
                <NotSet />
              )}
            </GridCell>

            <GridCell>
              <SyncStatusPill status={document.sync_status} error={document.sync_error} />
            </GridCell>

            <GridCell align="end" raised>
              {/* A source attached outside this workspace is shown but not
                  removable — hiding it would make the knowledge base look
                  smaller than it is. */}
              {document.removable ? (
                <button
                  type="button"
                  onClick={() => setRemoving(document)}
                  className="text-[12.5px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  Delete
                </button>
              ) : (
                <span className="text-[12px] text-[var(--text-faint)]" title="Added by the Pineyard team">
                  Managed
                </span>
              )}
            </GridCell>
          </GridRow>
        ))}
      </GridList>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          Files, text and pages this agent can answer from. A source is only usable once it
          reads <strong>Ready</strong>.
        </p>
        {addButton}
      </div>

      {body()}

      {adding ? (
        <AddSourceModal
          kind={adding}
          base={base}
          onClose={() => setAdding(null)}
          onAdded={() => {
            setAdding(null);
            void documents.reload();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Delete source"
          confirmLabel="Delete source"
          tone="danger"
          onConfirm={async () => {
            await api(`${base}/documents/${encodeURIComponent(removing.id ?? '')}`, {
              method: 'DELETE',
            });
            await documents.reload();
          }}
          onClose={() => setRemoving(null)}
          pendingNotice="Deleting the source from the knowledge base."
        >
          {/* Worded as deletion because that is what happens: the source is
              detached from the agent and then deleted. Calling it "remove"
              would understate it, and the reader would expect to get it back. */}
          <p>
            <strong>{removing.name ?? 'This source'}</strong> will be deleted. The agent will
            no longer be able to answer from it.
          </p>
          <p className="mt-2">This cannot be undone — you would need to add the source again.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
