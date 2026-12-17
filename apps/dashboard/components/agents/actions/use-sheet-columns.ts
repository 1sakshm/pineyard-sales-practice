'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, type useApi } from '@/lib/api';
import { useWorkspace } from '@/components/workspace-provider';
import { userMessage } from '@/lib/errors';

/**
 * What a spreadsheet has, for the form to offer rather than ask.
 *
 * Read through the backend's proxy, which spends this agent's own Google
 * token on the id the reader pasted. Nothing here is required for the form
 * to work: every refusal falls back to the text inputs exactly as they were
 * before the picker existed, with one line saying why there is nothing to
 * pick from. A picker that could take the form down with it would make a
 * spreadsheet the account cannot see into an action nobody can configure.
 */
export interface SheetChoices {
  /** The spreadsheet's tabs, for the sheet name. Empty when unread. */
  tabs: string[];
  /** The headers of the tab named (or the first), for the column fields. */
  columns: string[];
  /** One line under the spreadsheet field: why there is nothing to pick,
   *  or that the column list was cut short. */
  note: string | null;
}

const NONE: SheetChoices = { tabs: [], columns: [], note: null };

/** Long enough for a paste to land whole; short enough to feel live. */
const SETTLE_MS = 300;

export function useSheetColumns(params: {
  api: ReturnType<typeof useApi>;
  base: string;
  /** Only a Sheets source reads anything. */
  enabled: boolean;
  /** Whether the agent already has the Sheets tool bound. Before the first
   *  save there is nothing for the backend to read through, and its 404 then
   *  means "not yet" rather than "gone". */
  bound: boolean;
  /** Already normalised: the id, never the pasted link. */
  spreadsheetId: string;
  sheetName: string;
}): SheetChoices {
  const { api, base, enabled, bound, spreadsheetId, sheetName } = params;
  // The read spends the Google account an admin connected, on an id the
  // reader chose, so the backend answers it for ADMIN only. Checked here as
  // well as by every caller: a MEMBER's request can only ever be a 403.
  const admin = useWorkspace().activeWorkspace?.role === 'ADMIN';
  const [choices, setChoices] = useState<SheetChoices>(NONE);
  const issuedRef = useRef(0);

  useEffect(() => {
    const ticket = ++issuedRef.current;

    if (!enabled || !admin || spreadsheetId.trim() === '') {
      setChoices(NONE);
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        const query = new URLSearchParams({ spreadsheet_id: spreadsheetId.trim() });
        if (sheetName.trim() !== '') query.set('sheet_name', sheetName.trim());

        try {
          const data = await api<{
            columns?: unknown;
            sheet_name?: unknown;
            tabs?: unknown;
            truncated?: unknown;
          }>(`${base}/tools/google_sheets/sheet-columns?${query.toString()}`);
          if (issuedRef.current !== ticket) return;

          setChoices({
            tabs: strings(data?.tabs),
            columns: strings(data?.columns),
            note: data?.truncated === true ? 'Only the first columns are listed.' : null,
          });
        } catch (err) {
          if (issuedRef.current !== ticket) return;
          setChoices({ tabs: [], columns: [], note: noteFor(err, bound) });
        }
      })();
    }, SETTLE_MS);

    return () => clearTimeout(timer);
  }, [api, base, enabled, admin, bound, spreadsheetId, sheetName]);

  return choices;
}

/**
 * Why there is nothing to pick from, as one line.
 *
 * The refusals the backend maps name different next moves, and are told
 * apart here for that reason. Everything else — the platform down, a release
 * not out, a face not enabled — is the generic line, because the next move is
 * the same for all of them: type the names.
 */
function noteFor(err: unknown, bound: boolean): string {
  if (err instanceof ApiError) {
    if (err.code === 'INTEGRATION_NOT_CONNECTED' || err.code === 'NOT_CONNECTED') {
      return 'Connect Google Sheets first to pick a tab and its columns. Until then, type them.';
    }

    // Connected once, and the token has since been revoked or has expired.
    // Connecting "first" would be the wrong instruction.
    if (err.code === 'INTEGRATION_REAUTH_REQUIRED') {
      return 'Reconnect Google Sheets in Settings → Integrations to pick a tab and its columns.';
    }

    if (err.code === 'SHEET_NOT_FOUND') {
      return 'That spreadsheet was not found or is not shared with the connected account.';
    }

    // No tool is bound until this action is saved, so there is no Google
    // account yet to read the sheet with. The generic reading of a 404 —
    // "no longer available" — would describe something that never was.
    if (!bound && err.status === 404 && err.code === 'RESOURCE_NOT_FOUND') {
      return 'Pick from the sheet after this action is saved. Until then, type the names.';
    }

    if (err.code === 'TAB_NOT_FOUND') {
      const tabs = strings((err.details as { tabs?: unknown } | undefined)?.tabs);
      return tabs.length > 0
        ? `That tab is not in the spreadsheet. Its tabs: ${tabs.join(', ')}.`
        : 'That tab is not in the spreadsheet.';
    }
  }

  return userMessage(err, 'Could not read the spreadsheet; type the tab and column names instead.');
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    : [];
}
