import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SyncStatusPill } from '@/components/agents/sync-status-pill';

/**
 * A source the platform calls synced while also reporting an indexing error.
 *
 * Seen on production on 2026-09-24: `sync_status: "synced"` beside
 * `sync_error: "vertex: 7 PERMISSION_DENIED: …"`. The error is the platform's
 * Vertex store, which knowledge-base retrieval does not use (operator,
 * 2026-09-24), so the document works. The pill must stay Ready and must not
 * print the raw Google error, GCP project path included, next to it.
 */

const VERTEX_ERROR =
  "vertex: 7 PERMISSION_DENIED: Permission 'discoveryengine.dataStores.create' denied on " +
  "resource '//discoveryengine.googleapis.com/projects/pineyard-prod-123/locations/eu/collections/" +
  "default_collection' (or it may not exist). Remediate access with this Troubleshooter URL - " +
  'https://console.cloud.google.com/iam-admin/troubleshooter;permissions=x .';

afterEach(() => cleanup());

describe('a synced source that also carries an error', () => {
  it('stays Ready, because the platform can answer from it', () => {
    render(<SyncStatusPill status="synced" error={VERTEX_ERROR} />);

    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.queryByText('Error')).toBeNull();
  });

  it('shows nothing beside Ready when the error is internal infrastructure', () => {
    const { container } = render(<SyncStatusPill status="synced" error={VERTEX_ERROR} />);

    expect(container.innerHTML).not.toContain('projects/pineyard-prod-123');
    expect(container.innerHTML).not.toContain('googleapis.com');
    // A "could not index" sentence beside Ready would contradict it.
    expect(screen.queryByText('The voice platform could not index this source.')).toBeNull();
    expect(container.textContent).toBe('Ready');
  });

  it('still shows a plain reason beside Ready', () => {
    render(<SyncStatusPill status="synced" error="2 pages skipped" />);

    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText('2 pages skipped')).toBeTruthy();
  });
});

describe('an error that names internal infrastructure', () => {
  it('is replaced with a sentence rather than shown to the customer', () => {
    const { container } = render(<SyncStatusPill status="failed" error={VERTEX_ERROR} />);

    // Neither the text nor the hover title may carry the resource path.
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(container.innerHTML).not.toContain('projects/pineyard-prod-123');
    expect(container.innerHTML).not.toContain('googleapis.com');
    expect(container.innerHTML).not.toContain('https://');
    expect(screen.getByText('The voice platform could not index this source.')).toBeTruthy();
  });

  it("keeps the customer's own link, which they can act on", () => {
    const reason = 'could not fetch https://customer.example/faq (404)';
    render(<SyncStatusPill status="failed" error={reason} />);

    expect(screen.getByText(reason)).toBeTruthy();
  });

  it('keeps a plain reason as the platform wrote it', () => {
    render(<SyncStatusPill status="failed" error="unreadable" />);

    expect(screen.getByText('unreadable')).toBeTruthy();
  });
});
