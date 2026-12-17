'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { IntegrationCard } from '@/components/settings/integration-card';
import type { IntegrationList, IntegrationTool } from '@/lib/types';

/**
 * Settings → Integrations: the Google accounts this workspace has connected.
 *
 * Connecting leaves the product — the platform hosts the consent screen and
 * sends the reader back here — so this page's job is narrow: say what is
 * connected, start the round trip, and end one. Everything it knows comes from
 * one read, and the three ways that read can come back short are deliberately
 * three different renderings:
 *
 *   - **failed** — retryable, so it carries a Try again;
 *   - **not set up** — a 404: this dashboard deployed in front of a backend
 *     that does not serve the route. Nothing to press: pressing is what is
 *     missing. This is what makes the page safe to deploy before its backend.
 *     Keyed on the status, less the platform's own 404, which the backend
 *     relays as `RESOURCE_NOT_FOUND` (see `notConfigured`). The read never answers
 *     `INTEGRATIONS_NOT_CONFIGURED` — that code is minted by the connect
 *     POST — and a backend without a platform key answers the read with a
 *     502, which is the **failed** rendering above, because it is retryable;
 *   - **nothing to connect** — the route answered, with an empty list.
 *
 * Collapsing any two of those would tell the reader something false about
 * their workspace at the moment they are deciding whether to click Connect.
 */

/**
 * The tool names this page can put in a sentence before it has read anything.
 *
 * The return leg lands here with a slug in the URL and the list still in
 * flight, so the flash cannot wait for the platform's own name. A slug this
 * map does not carry falls back to a sentence with no name in it — printing
 * `some_new_tool` at the reader would be worse than saying less.
 */
const TOOL_NAMES: Record<string, string> = {
  google_sheets: 'Google Sheets',
  google_calendar: 'Google Calendar',
  gmail: 'Gmail',
};

/**
 * What each way back means, in the reader's terms.
 *
 * `denied` is the reader's own choice and needs no apology; `expired` is the
 * only one worth inviting a retry on; `not_ours` is neither — clicking Connect
 * again with the same Google account will fail the same way, so the sentence
 * names the account rather than the button. `unavailable` is the platform
 * declining the tool for this workspace, which no second click fixes, so it
 * points at support. Anything else is a code this dashboard has not been
 * taught, and one honest sentence beats a guess.
 */
const RETURN_ERRORS: Record<string, string> = {
  denied: 'Google did not grant access. Nothing was connected.',
  expired: 'That link expired before it was used — try connecting again.',
  not_ours: 'That account belongs to a different workspace, so it was not connected here.',
  unavailable: "That integration isn't available for this workspace right now. Contact support.",
  failed: 'Could not finish connecting that account.',
};

/**
 * A lookup that answers only for keys the map itself carries.
 *
 * Both keys come off the URL, which anybody can write. A plain index finds
 * whatever the prototype holds — `constructor` is `Object`, a function that
 * `setFlash` would run as an updater, and `__proto__` an object React refuses
 * to render — so a crafted link would unmount the page.
 */
function own(map: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

function returnFlash(connected: string | null, failed: string | null): string | null {
  if (connected) {
    const name = own(TOOL_NAMES, connected);
    return name ? `${name} connected.` : 'That account is connected.';
  }
  if (failed) return own(RETURN_ERRORS, failed) ?? 'Could not finish connecting that account.';
  return null;
}

/**
 * Whether a failed read means "not set up" rather than "broken".
 *
 * A 404 covers both shapes the missing route can take: the backend's own
 * envelope, and Express's HTML fallback when the router is not mounted at all,
 * which `useApi` reports as an unparseable body carrying the status it saw.
 * Keying on the status rather than the code catches both.
 *
 * One 404 is excluded: the backend relays the voice platform's own 404s as
 * `RESOURCE_NOT_FOUND` — the platform customer deleted upstream, or an
 * endpoint the platform does not serve. That is a live problem worth a retry,
 * not a fact about this deployment, and it gets the failed rendering.
 */
function notConfigured(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.code !== 'RESOURCE_NOT_FOUND';
}

function IntegrationsPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const params = useSearchParams();
  const router = useRouter();

  const [tools, setTools] = useState<IntegrationTool[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  /**
   * How the last round trip ended, held in state rather than read from the URL
   * on every render — because the next thing this page does is strip the
   * parameters, and a sentence sourced from the URL would vanish in the same
   * tick it appeared.
   */
  const [flash, setFlash] = useState<string | null>(null);
  const announced = useRef(false);

  const connectedSlug = params.get('connected');
  const returnError = params.get('error');

  useEffect(() => {
    if (announced.current) return;
    const said = returnFlash(connectedSlug, returnError);
    if (!said) return;

    announced.current = true;
    setFlash(said);
    // Stripped so that a reload, or a visit from the sidebar hours later, does
    // not re-announce an event that is long over. `replace` rather than
    // `push`: the consent redirect is not a place the back button should
    // return to.
    router.replace('/settings/integrations');
  }, [connectedSlug, returnError, router]);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';
  const base = `/api/workspaces/${encodeURIComponent(workspaceId ?? '')}/integrations`;

  // Switching workspaces does not navigate, so this component is never
  // unmounted by it and a slow read for the workspace the reader has left
  // would otherwise paint another workspace's connections under this one.
  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;

  const load = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      setError(null);
      setUnavailable(false);
      setLoading(true);
      try {
        const data = await api<IntegrationList>(base);
        if (!guard()) return;
        setTools(data.tools ?? []);
      } catch (err) {
        if (!guard()) return;
        if (notConfigured(err)) {
          setUnavailable(true);
          setTools(null);
          return;
        }
        // Not a restatement of the heading below it. An uncurated code
        // falls back to this sentence, and a fallback that repeats the title
        // renders the same words twice with nothing added.
        setError(userMessage(err, 'The request did not come back with an answer.'));
        setTools(null);
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, base, workspaceId],
  );

  useEffect(() => {
    let active = true;
    setTools(null);
    void load(() => active && shownRef.current === workspaceId);
    return () => {
      active = false;
    };
  }, [load, workspaceId]);

  if (!activeWorkspace) return null;

  const retry = () => void load(() => shownRef.current === workspaceId);

  /**
   * The two refusals connect and disconnect share. Both routes are
   * ADMIN-gated and write-limited on the backend. FORBIDDEN here is an admin
   * demoted while the page was open, who is still a member, so the shared
   * "no access to this workspace" sentence would be false. The shared
   * RATE_LIMITED sentence talks about a refresh, which is not what was pressed.
   */
  const WRITE_REFUSALS: Record<string, string> = {
    FORBIDDEN: 'Only workspace admins can connect or disconnect integrations.',
    RATE_LIMITED: 'Too many attempts — wait a moment and try again.',
  };

  /**
   * Mints a consent link and hands the browser to it.
   *
   * The refusals are curated here rather than left to the generic fallback
   * because each names a different thing to fix, and the first one is the one
   * that will actually happen: until the partner user's allowed redirect
   * hosts include this backend, every attempt is refused — and "that did not
   * work" would send the reader looking at their own Google account for a
   * cause that is not there.
   *
   * Throws so the card can render the sentence where the click happened.
   */
  const connect = async (slug: string) => {
    let url: string | undefined;
    try {
      const link = await api<{ url?: string }>(`${base}/${encodeURIComponent(slug)}/connect`, {
        method: 'POST',
      });
      url = link?.url;
    } catch (err) {
      throw new Error(
        userMessage(err, 'Could not start connecting that account.', {
          ...WRITE_REFUSALS,
          INTEGRATIONS_NOT_CONFIGURED:
            'Google is not set up for this environment yet. Ask the Pineyard team to enable it.',
          // The tool was listed a moment ago and has since been withdrawn or
          // switched off upstream. Naming the platform keeps the reader from
          // looking for the cause in their own Google account.
          INTEGRATION_UNAVAILABLE:
            'That integration is not available on the voice platform right now.',
        }),
      );
    }

    // A response with no url is not a redirect. Handing `undefined` to
    // `assign` navigates to the literal string and loses the page, which is
    // a worse failure than the one it came from. Nor is a url of any other
    // scheme: the link is relayed from the platform, `assign` runs whatever
    // it is given, and only http(s) can be a consent screen.
    if (!url || !/^https?:\/\//i.test(url)) {
      throw new Error('The connection link came back empty. Try again in a moment.');
    }

    window.location.assign(url);
  };

  const disconnect = async (connectionId: string) => {
    try {
      await api(`${base}/connections/${encodeURIComponent(connectionId)}`, { method: 'DELETE' });
    } catch (err) {
      throw new Error(
        userMessage(err, 'Could not disconnect that account.', {
          ...WRITE_REFUSALS,
          // The backend's code for a connection this workspace does not hold.
          // The shared sentence for it says "that"; in a dialog about one
          // named account, naming the connection says more.
          RESOURCE_NOT_FOUND: 'That connection is no longer held by this workspace.',
        }),
      );
    }
    await load(() => shownRef.current === workspaceId);
  };

  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Integrations</h1>
        <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Google accounts this workspace has connected. Agents use them mid-call —
          to read a sheet, book a slot or send a mail — and can only reach what is
          connected here.
        </p>
      </header>

      {/* One line, whatever happened. A failure here is a report on a round
          trip that has already finished rather than something going wrong on
          this screen, so it is `status` and not `alert`: it does not interrupt
          a reader who is already reading the list below it. */}
      {flash ? (
        <p
          role="status"
          className="mb-5 rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]"
        >
          {flash}
        </p>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading integrations…
        </p>
      ) : null}

      {/* A failed read is retryable. It never renders as an empty list: telling
          a reader nothing is connected when the request merely failed is a
          false statement about their workspace, and they would act on it. */}
      {!loading && error ? (
        <div
          role="alert"
          className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center"
        >
          <p className="text-[13.5px] font-medium">Could not load integrations</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-4" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : null}

      {/* Deliberately carries no Try again: there is nothing on this side to
          retry, and a button that can only fail invites the reader to keep
          pressing it. */}
      {!loading && unavailable ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">Integrations are not set up yet</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            This workspace cannot connect Google accounts until the Pineyard team enables
            it. Nothing is connected, and nothing an agent does depends on it.
          </p>
        </div>
      ) : null}

      {!loading && !error && !unavailable && tools?.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">There is nothing to connect here</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            No integrations are offered to this workspace yet. They appear here as
            soon as they are.
          </p>
        </div>
      ) : null}

      {!loading && !error && !unavailable && tools && tools.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {tools.map((tool) => (
            <IntegrationCard
              key={tool.slug}
              tool={tool}
              isAdmin={Boolean(isAdmin)}
              onConnect={() => connect(tool.slug)}
              onDisconnect={disconnect}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary to keep the route statically
 *  renderable; without one the whole page opts into dynamic rendering. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <IntegrationsPage />
    </Suspense>
  );
}
