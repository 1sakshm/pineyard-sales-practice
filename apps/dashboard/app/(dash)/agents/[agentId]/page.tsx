'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Loader2, Mic, Trash2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useUnsavedGuard } from '@/lib/unsaved';
import { Button } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { TestTab } from '@/components/agents/test-panel';
import { useDirtyForm } from '@/components/agents/use-dirty-form';
import {
  missingRequired,
  extractionKeyNames,
  missingRequiredInbound,
  toFormValues,
  toInboundFormValues,
  toUpdate,
  type AgentFormValues,
  type InboundFormValues,
} from '@/components/agents/agent-form';
import { InstructionsTab } from '@/components/agents/tab-instructions';
import { SettingsTab } from '@/components/agents/tab-settings';
import { DirectionBar, type PreviewAnswer, type Side } from '@/components/agents/direction-bar';
import { RestoreSetup } from '@/components/agents/restore-setup';
import { Frozen, PendingNotice } from '@/components/agents/tab-state';
import { readDirection } from '@/lib/agents/direction';
import { applyTabValues } from '@/lib/agents/face-copy';
import { readPreview } from '@/lib/agents/direction-preview';
import { ExtractionTab } from '@/components/agents/tab-extraction';
import { ToolsTab } from '@/components/agents/tab-tools';
import { KnowledgeTab } from '@/components/agents/tab-knowledge';
import { DictionaryTab } from '@/components/agents/tab-dictionary';
import { FunctionsTab } from '@/components/agents/tab-functions';
import { VariablesTab } from '@/components/agents/tab-variables';
import { useLiveList } from '@/components/agents/use-live-list';
import { buildRegistry } from '@/lib/variables/registry';
import { planDeclaration } from '@/lib/variables/declare';
import type {
  AgentDetail,
  AgentDirection,
  DirectionChange,
  KeptPersona,
  LifecycleHook,
} from '@/lib/types';

const TABS = [
  { key: 'instructions', label: 'Instructions' },
  { key: 'settings', label: 'Settings' },
  { key: 'test', label: 'Test' },
  { key: 'extraction', label: 'Extraction' },
  { key: 'tools', label: 'Tools' },
  { key: 'knowledge', label: 'Knowledge base' },
  { key: 'dictionary', label: 'Dictionary' },
  { key: 'functions', label: 'Functions' },
  { key: 'variables', label: 'Variables & actions' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function isTab(value: string | null): value is TabKey {
  return TABS.some((tab) => tab.key === value);
}

/**
 * The variable names the face declares, off an `?include=inbound` response.
 *
 * Its own list, not the parent's: the two are copied apart at enable and
 * diverge from that moment, so registering an inbound placeholder against the
 * parent's list would declare it on the wrong configuration and leave the
 * placeholder rendering empty on every inbound call.
 *
 * An unreadable shape is no declared names rather than a throw — the value is
 * upstream's, and a page that cannot render an agent because one field of its
 * snapshot is malformed is worse than one that offers an empty picker.
 */
function readFaceVariables(config: unknown): string[] {
  if (typeof config !== 'object' || config === null) return [];
  const variables = (config as { variables?: unknown }).variables;
  if (!Array.isArray(variables)) return [];
  return variables.filter((entry): entry is string => typeof entry === 'string');
}

/** Tabs that edit the agent record itself, and so share the header's Save. */
const FORM_TABS = new Set<TabKey>(['instructions', 'settings', 'extraction']);

/**
 * Tabs the persona actually scopes — the three form tabs, plus the actions
 * tab, whose lists the platform copies into the face when it is created and
 * which therefore genuinely differ per side.
 *
 * Deliberately a SECOND set rather than a widened `FORM_TABS`: the two
 * `useDirtyForm`s and the header's Save belong to the three form tabs alone,
 * and the actions tab has no Save of its own. Folding the two would arm the
 * header over a tab it cannot write.
 */
const SCOPED_TABS = new Set<TabKey>([...FORM_TABS, 'variables']);

/**
 * `useSearchParams` opts a component out of static rendering unless it sits
 * under a Suspense boundary. This route is dynamic today so it builds either
 * way, but adding generateStaticParams or enabling PPR would turn that into a
 * build failure — the boundary makes the page independent of that choice.
 */
export default function AgentDetailPage() {
  return (
    <Suspense fallback={<LoadingAgent />}>
      <AgentDetailView />
    </Suspense>
  );
}

/** Why the inbound persona cannot be edited right now. */
function FaceUnavailable({
  loading,
  error,
  missing,
}: {
  loading: boolean;
  error: string | null;
  /** The mode says bi-directional but the platform holds no face — so there
   *  is nothing to read, and the reader needs the way back rather than a read
   *  error. */
  missing: boolean;
}) {
  if (missing) {
    return (
      <p
        role="alert"
        className="rounded-[var(--radius)] border border-[var(--border-control)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]"
      >
        This agent has no inbound configuration on the platform — it was turned off there. Switch it
        to uni-directional and back to bi-directional to create one again.
      </p>
    );
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" /> Loading the inbound configuration…
      </p>
    );
  }

  return (
    <p
      role="alert"
      className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
    >
      {error ?? 'The inbound configuration could not be loaded.'}
    </p>
  );
}

function LoadingAgent() {
  return (
    <div className="px-8 py-7">
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" /> Loading agent…
      </p>
    </div>
  );
}

/**
 * One agent, as a workspace to work in.
 *
 * **One form across every tab.** Instructions, Settings and Extraction edit
 * different fields of the same agent, so they share a single dirty form and
 * the single Save in the header. A form per tab would let two be dirty at once
 * and make the reader save twice for what they experienced as one edit.
 */
function AgentDetailView() {
  const { agentId } = useParams<{ agentId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { activeWorkspace } = useWorkspace();
  const api = useApi();

  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  /**
   * True while a write that rewrites a persona on the server — a direction
   * move or a restore — is in flight, INCLUDING the re-read that follows it.
   *
   * Both end by re-baselining both forms from the server, and going up has the
   * platform build a whole inbound face first: long enough that a reader who
   * saw nothing change started typing, and lost it to the reload with nothing
   * said. So the tabs are frozen and every control that would act on a form
   * about to be replaced — Save, Test, Remove, Copy, the other persona write —
   * is held for the whole span.
   */
  const [personaBusy, setPersonaBusy] = useState(false);
  /** Bumped by every persona write, and by leaving the agent, so a write
   *  that settles late cannot unfreeze a page a newer one froze. */
  const personaSeq = useRef(0);

  /**
   * Where the reader is put after the page changes under them.
   *
   * The App Router moves the URL without moving focus, so arriving from
   * "Create agent" — or switching tab — leaves focus on a control that no
   * longer exists and drops it to the body. A screen reader announces nothing
   * and starts from the top of a document its user did not ask for. Focusing
   * the heading names the page and puts the next Tab in the right place.
   */
  const headingRef = useRef<HTMLHeadingElement>(null);

  const workspaceId = activeWorkspace?.id;
  const requested = searchParams.get('tab');
  const tab: TabKey = isTab(requested) ? requested : 'instructions';

  const form = useDirtyForm(toFormValues(EMPTY_AGENT));

  /**
   * The inbound face, as a second dirty form.
   *
   * A second form rather than more keys on the first, because the face is a
   * separate object upstream written by a different endpoint — and because it
   * is read lazily. Folded into one form with empty defaults, an agent whose
   * Inbound tab was never opened would carry a blank face in its patch.
   *
   * There is still ONE Save, in the header, armed by either. That is the
   * page's rule and it is kept: the reader experienced one edit.
   */
  /**
   * Which persona the form tabs are editing. Component state rather than the
   * query string: `?tab=` is the addressable thing on this page, and a second
   * key would make two links to "the agent" that render differently. It resets
   * with the agent, below.
   */
  const [side, setSide] = useState<Side>('outbound');


  const inboundForm = useDirtyForm(toInboundFormValues(null));
  const [inboundLoaded, setInboundLoaded] = useState(false);
  const [inboundLoading, setInboundLoading] = useState(false);
  const [inboundError, setInboundError] = useState<string | null>(null);
  /** Whether a face read is in flight. A ref rather than state — see the
   *  effect below, where depending on it cancelled its own request. */
  const inboundInFlight = useRef(false);
  /**
   * Bumped whenever the face should be read again although `inboundLoaded` is
   * already false — which is every re-read after a read that FAILED, where
   * setting that flag false again changes nothing and the effect never re-runs.
   */
  const [inboundEpoch, setInboundEpoch] = useState(0);
  /** Bumped after every write that saved a persona first, so the restore
   *  list is read again. */
  const [snapshotEpoch, setSnapshotEpoch] = useState(0);
  /** The epoch the face was last read at. */
  const readEpoch = useRef(0);
  /** The FACE's declared variables — a different list from the parent's. */
  const [inboundFaceVariables, setInboundFaceVariables] = useState<string[]>([]);

  // Switching workspaces does not navigate, so this view survives it and a
  // cleanup flag alone would not cover a response already in flight.
  const shownRef = useRef({ workspaceId, agentId });
  shownRef.current = { workspaceId, agentId };

  const isCurrent = useCallback(
    () => shownRef.current.workspaceId === workspaceId && shownRef.current.agentId === agentId,
    [workspaceId, agentId],
  );

  const base = workspaceId
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}`
    : null;

  /**
   * The agent's pre-call actions, read here rather than only in the Variables
   * tab, because the prompt editor needs them: they decide whether a
   * `{{placeholder}}` resolves to something or renders empty, and whether
   * saving should register it.
   */
  const hooks = useLiveList<LifecycleHook>(
    base ? `${base}/lifecycle-hooks` : null,
    'Could not load this agent\u2019s actions.',
  );

  /**
   * `null` until the actions are actually known — a failed or in-flight read
   * is NOT an agent with no actions. Rendering pills off a half-built registry
   * would flag every working action reference as a typo on page load, and
   * declaring off one would register a name an action already supplies.
   */
  const registry = useMemo(
    () =>
      hooks.loading || hooks.error !== null
        ? null
        : buildRegistry({ variables: agent?.variables ?? [], hooks: hooks.rows ?? [] }),
    [hooks.loading, hooks.error, hooks.rows, agent?.variables],
  );

  /** Decided once and used twice: the notice under the prompt, and the save. */
  const plan = useMemo(
    () =>
      planDeclaration(
        [form.values.prompt, form.values.intro_message],
        agent?.variables ?? [],
        registry,
      ),
    [form.values.prompt, form.values.intro_message, agent?.variables, registry],
  );

  /**
   * The same two derivations, for the face.
   *
   * The lifecycle actions are the AGENT's and apply to both configurations, so
   * the hooks are shared — but the declared variables are the face's own list,
   * so a name the face has not declared is registered against the face.
   */
  const inboundRegistry = useMemo(
    () =>
      hooks.loading || hooks.error !== null
        ? null
        : buildRegistry({ variables: inboundFaceVariables, hooks: hooks.rows ?? [] }),
    [hooks.loading, hooks.error, hooks.rows, inboundFaceVariables],
  );

  const inboundPlan = useMemo(
    () =>
      planDeclaration(
        [inboundForm.values.prompt, inboundForm.values.intro_message],
        inboundFaceVariables,
        inboundRegistry,
      ),
    [
      inboundForm.values.prompt,
      inboundForm.values.intro_message,
      inboundFaceVariables,
      inboundRegistry,
    ],
  );

  /**
   * Whether the face's configuration is worth fetching.
   *
   * `?include=inbound` costs an upstream round trip, so it is spent only for a
   * `BI` agent — the one mode with a second persona to edit. A `UNI` agent has
   * one editor whose contents the backend writes to both sides when a face
   * exists, and no face at all when it does not.
   */
  const wantsFace =
    readDirection(agent?.direction, agent?.inbound_enabled) === 'BI' &&
    (agent?.inbound_enabled ?? false);

  /**
   * Whether the form tabs are editing the face right now.
   *
   * The MODE comes from `direction` — Pineyard's column — but the editor is gated
   * on `inbound_enabled`, the platform's fact about whether a face EXISTS.
   * Staff can disable a face upstream directly, and the two then disagree; the
   * fail-closed reading offers no editor for a configuration that is gone.
   *
   * It also waits for the read: an unread face would render empty boxes, and
   * the header's Save would write them over a real configuration.
   */
  const editingFace = wantsFace && side === 'inbound' && inboundLoaded && !inboundError;

  /**
   * The switcher says inbound and the face is not editable.
   *
   * Without this the scoped tabs fall back to the outbound configuration
   * while the switcher reads "inbound" — the reader edits the agent's own
   * prompt believing they are editing the face, and the header's Save writes
   * it there. Saying why is the only honest rendering: loading, or the read
   * failed and here is the reason.
   *
   * Gated on `direction`, NOT on `wantsFace`. The switcher above the tabs is
   * drawn from the mode alone, so a `BI` agent whose `inbound_enabled` has
   * gone false — staff disabling a face upstream, or `PATCH .../inbound` —
   * still offers an inbound persona. Reusing `wantsFace` here would make this
   * guard false in exactly that state and hand the reader the fallback it
   * exists to prevent.
   */
  const faceUnavailable =
    readDirection(agent?.direction, agent?.inbound_enabled) === 'BI' &&
    side === 'inbound' &&
    !editingFace;

  /**
   * Whether the Copy button has anything to do.
   *
   * It fills the persona on screen with ONE tab's fields from the other
   * persona's form, so it needs both forms to be real: a `BI` agent (read
   * through `readDirection`, never the raw column — for one release the wire
   * still says `BOTH`), one of the three tabs a persona scopes, and a face that
   * has actually been read. That last holds on BOTH sides. Editing the face,
   * `editingFace` already says so; editing the base, the face is the SOURCE,
   * and copying an unread face would fill the agent's own settings with the
   * empty defaults the form was seeded with.
   */
  const canCopyFace =
    readDirection(agent?.direction, agent?.inbound_enabled) === 'BI' &&
    FORM_TABS.has(tab) &&
    inboundLoaded &&
    !inboundError &&
    (side === 'outbound' || editingFace);

  /**
   * The extraction keys the two directions disagree on.
   *
   * Only a `BI` agent can have any: a `UNI` agent writes one configuration, or
   * writes the same body to both sides. Computed from the forms
   * rather than the stored rows so it tracks an edit in progress — the moment
   * a key is added on one side is the moment the drift begins.
   */
  const extractionDrift = useMemo(() => {
    if (!wantsFace || !inboundLoaded) return undefined;

    const outbound = new Set(extractionKeyNames(form.values.extraction_config));
    const inbound = new Set(extractionKeyNames(inboundForm.values.extraction_config));
    const differing = [
      ...[...outbound].filter((name) => !inbound.has(name)),
      ...[...inbound].filter((name) => !outbound.has(name)),
    ];

    return differing.length > 0 ? differing : undefined;
  }, [wantsFace, inboundLoaded, form.values.extraction_config, inboundForm.values.extraction_config]);

  const { reset } = form;
  const { reset: resetInbound } = inboundForm;

  const load = useCallback(
    async (guard: () => boolean) => {
      if (!base) return;
      setError(null);
      try {
        // `agentId` comes from useParams already decoded, so a URL of
        // `/agents/%2e%2e%2fmembers` reaches here as `../members` and fetch
        // would resolve the dot segments against a different endpoint than
        // this line reads as. Backend authorisation still applies; the request
        // simply has no business being shaped by the path bar.
        const data = await api<AgentDetail>(base);
        if (guard()) {
          setAgent(data);
          reset(toFormValues(data));
        }
      } catch (err) {
        if (guard()) {
          setError(err instanceof Error ? err : new Error('Could not load this agent.'));
        }
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, base, reset],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setAgent(null);
    setSaveError(null);
    // The face belongs to the agent being left, so it is dropped with it —
    // otherwise switching agents leaves one agent's inbound configuration in
    // the form while the header names another.
    setInboundLoaded(false);
    setInboundError(null);
    setSide('outbound');
    resetInbound(toInboundFormValues(null));
    // A persona write still in flight is the agent being left's; this one
    // starts unfrozen, and the old write's release is stranded by the bump.
    personaSeq.current += 1;
    setPersonaBusy(false);
    void load(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [load, isCurrent, resetInbound]);

  /**
   * The face is fetched for a `BI` agent, and for no other.
   *
   * `?include=inbound` costs an upstream round trip, while `direction` and
   * `inbound_enabled` are mirrored columns — so the Direction column, the
   * header badge and the switcher itself are free. A `UNI` agent has one
   * editor whose contents the backend writes to both sides when a face exists,
   * so it never pays for a read it would not use.
   *
   * It also means an agent with one persona can never have a dirty face form,
   * which is what stops a save writing an empty configuration over a real one.
   */
  useEffect(() => {
    if (!wantsFace || !base || inboundInFlight.current) return;
    // A face already read is read again only when the epoch moved since —
    // which is a save whose response could not be believed. The form stays
    // on screen meanwhile: it holds what was just written.
    if (inboundLoaded && readEpoch.current === inboundEpoch) return;
    readEpoch.current = inboundEpoch;

    // In a ref, not in the dependency list. As state it cancelled its own
    // request: setting it re-ran the effect, whose cleanup flipped the guard
    // on the read still in flight, so the tab sat on "Loading…" for ever.
    inboundInFlight.current = true;
    let active = true;
    const guard = () => active && isCurrent();

    setInboundLoading(true);
    setInboundError(null);
    void (async () => {
      try {
        const data = await api<AgentDetail>(`${base}?include=inbound`);
        if (!guard()) return;
        // Neither an absent key nor a null one is a face.
        //
        // An ABSENT key is a backend that does not serve `?include=inbound`
        // saying nothing at all about the face — and this dashboard deploys
        // ahead of the backend, so that is a state of the ordinary deploy
        // rather than an exotic one.
        //
        // A NULL one cannot mean "the face was never enabled" here, however it
        // reads elsewhere: this effect runs only for a `BI` agent, and that
        // already required `inbound_enabled`. So the mirror says a face exists
        // and this read returned none of it.
        //
        // Both render as an empty editor if believed, which is the failure
        // this whole surface is arranged against: every switch reads "Not
        // set", every message box is blank, and the first one the reader
        // corrects is written from a false picture of what the face holds.
        if (!('inbound' in data) || data.inbound == null) {
          setInboundError('Could not load the inbound configuration.');
          return;
        }

        /**
         * A third way to have no face, and the one that got through.
         *
         * A face can read as present and hold nothing: the backend read it
         * from the wrong level of the payload, and the serializer returned a
         * well-formed object with every field absent. Not `null`, so the
         * check above passed it, and the editor opened blank over a
         * 27,000-character live persona — then offered to save the blanks.
         *
         * An enabled face ALWAYS has a system prompt. Enabling deep-copies
         * the agent's own configuration, and that cannot be saved without
         * one, so there is no route to an enabled face with an empty prompt.
         * A prompt-less face is therefore never a real configuration; it is
         * this service failing to read one, and the honest rendering is to
         * say so rather than to hand over an editor full of blanks.
         *
         * Checked here rather than trusted from the backend on purpose. The
         * read is what has been wrong twice, and this is the last place
         * before the value reaches a form whose Save overwrites a persona.
         */
        if (typeof data.inbound.prompt !== 'string' || data.inbound.prompt.trim() === '') {
          setInboundError(
            'The inbound configuration came back empty. An enabled inbound agent always ' +
              'has a system prompt, so this is a read that did not work rather than a ' +
              'configuration with nothing in it. Nothing has been changed — reload to try again.',
          );
          return;
        }

        resetInbound(toInboundFormValues(data.inbound));
        setInboundFaceVariables(readFaceVariables(data.inbound));
        setInboundLoaded(true);
      } catch (err) {
        if (guard()) {
          setInboundError(
            userMessage(err, 'Could not load the inbound configuration.'),
          );
        }
      } finally {
        inboundInFlight.current = false;
        if (guard()) setInboundLoading(false);
      }
    })();

    return () => {
      active = false;
      // Released here as well as in the `finally`, because the two run in the
      // opposite order to the one that matters. Leaving the tab mid-read and
      // coming back re-runs this effect BEFORE the abandoned request settles,
      // so the guard above was still true, the effect returned early, and the
      // request that then resolved skipped `setInboundLoading(false)` for
      // having been abandoned — a tab stuck on "Loading…" with nothing in
      // flight and no dependency left to change. React runs a cleanup before
      // the next effect body, so releasing it here is what the re-run reads.
      inboundInFlight.current = false;
      setInboundLoading(false);
    };
  }, [wantsFace, base, api, inboundLoaded, inboundEpoch, isCurrent, resetInbound]);

  /**
   * Losing a half-written prompt to a mis-click is the worst thing this
   * surface can do, so leaving with unsaved work is interrupted. The guard is
   * declared once for the whole page rather than attached to individual links:
   * it has to cover the "← Agents" link, the sidebar and the workspace
   * switcher, not just the tabs directly under the reader's cursor.
   */
  // The face's prompt is no less worth keeping than the parent's, and this
  // guard exists so a half-written one survives a mis-click.
  useUnsavedGuard(form.dirty || inboundForm.dirty);

  const loadedId = agent?.id;
  useEffect(() => {
    if (!loadedId) return;
    headingRef.current?.focus();
  }, [loadedId, tab]);

  /**
   * Only while the outbound form is actually being edited, for the reason
   * `inboundBlocked` is: Save is now armed by either form, so an untouched
   * outbound form that fails validation — an agent whose mirror snapshot
   * carries no prompt, say — would otherwise disable Save for ever, over a
   * field on a tab the reader is not on, and strand the Inbound tab with it.
   */
  const blocked = form.dirty ? missingRequired(form.values) : null;

  /** Save is armed by either form: the reader experienced one edit. */
  const dirty = form.dirty || inboundForm.dirty;

  /** Only while the face is actually being edited: an untouched face cannot
   *  block a save of the outbound side. */
  const inboundBlocked = inboundForm.dirty
    ? missingRequiredInbound(inboundForm.values)
    : null;

  /**
   * Returns whether the write landed.
   *
   * The header's own Save ignores it — the error is already on screen — but the
   * Test button cannot: opening a live call after a failed save would test the
   * stored prompt while the screen shows the new one.
   */
  const save = async (): Promise<boolean> => {
    const outboundDirty = form.dirty && !blocked;
    const inboundDirty = inboundForm.dirty && !inboundBlocked;
    if (!base || (!outboundDirty && !inboundDirty)) return false;

    // Taken before the requests go out. Anything typed after this point is
    // the reader's and survives the response.
    const issuedAt = form.version();
    const inboundIssuedAt = inboundForm.version();

    setSaving(true);
    setSaveError(null);

    // Outbound first, and a failed outbound skips the face entirely. The two
    // configurations are independent upstream, but the reader experienced one
    // edit: writing the face after the parent rejected the same prompt would
    // leave the two directions disagreeing about a change that never landed.
    if (outboundDirty && !(await saveOutbound(issuedAt))) {
      if (isCurrent()) setSaving(false);
      return false;
    }

    if (inboundDirty && !(await saveInbound(inboundIssuedAt, outboundDirty))) {
      if (isCurrent()) setSaving(false);
      return false;
    }

    if (isCurrent()) setSaving(false);
    return true;
  };

  /** The agent itself. Returns whether the write landed. */
  const saveOutbound = async (issuedAt: number): Promise<boolean> => {
    if (!base) return false;

    try {
      const body = toUpdate(form.patch());

      /**
       * Registered on the way out, so the placeholders somebody wrote become
       * variables the platform actually fills. Sent only when there is
       * something to add: an unchanged list is not a change, and a write that
       * carried it anyway would replace the agent's variables with a copy of
       * themselves on every unrelated save.
       */
      if (plan.added.length > 0) body.variables = plan.variables;

      const updated = await api<AgentDetail>(base, { method: 'PATCH', body });
      // The write may well have landed; this view is simply no longer showing
      // the agent it was for. `false` is the honest answer to the only question
      // the caller is asking — whether to open a session against what is on
      // screen — and the answer is no, because what is on screen has changed.
      if (!isCurrent()) return false;

      // Re-baselined from the server's own response, so the screen and the
      // backend cannot quietly disagree about what was stored — while keeping
      // any field edited while the save was in flight, which a plain reset
      // would silently discard.
      setAgent(updated);
      form.settle(toFormValues(updated), issuedAt);

      return true;
    } catch (err) {
      if (isCurrent()) setSaveError(userMessage(err, 'Could not save your changes.'));

      return false;
    }
  };

  /**
   * The inbound face, written by its own endpoint.
   *
   * A failure here rolls nothing back and claims no success: the outbound
   * write did land, and the two sides now disagree until somebody retries. So
   * the banner says which half went — the pattern the backend's own extraction
   * mirror already uses with `inboundConfigSynced: false` — and the face's
   * form stays dirty, which is what makes that retry one press away.
   */
  const saveInbound = async (issuedAt: number, outboundLanded: boolean): Promise<boolean> => {
    if (!base) return false;

    try {
      const body = toUpdate(inboundForm.patch());
      // What the form held when the write went out: the old baseline plus
      // every changed key, all of which are in `body`. If the write landed,
      // this IS what the face now stores.
      // A copy, not the form's own object: settling to the object the form
      // already holds is a state update React skips, and the dirty flag,
      // measured on render, would stay armed over a baseline that moved.
      const sent = { ...inboundForm.values };

      // The face declares its own variables, so a placeholder written into the
      // inbound prompt is registered against the FACE's list, never the
      // parent's. Sent only when something is added, for the reason the
      // outbound side sends it only then.
      if (inboundPlan.added.length > 0) body.variables = inboundPlan.variables;

      const config = await api<Record<string, unknown> | null>(`${base}/inbound/config`, {
        method: 'PUT',
        body,
      });
      if (!isCurrent()) return false;

      /**
       * The same rule the read holds, on the write's answer.
       *
       * The inbound `PUT` has answered an almost empty object for a write
       * that landed, and settling to it re-baselined the tab to extraction
       * off, no fields and no prompt — a face that does not exist. An enabled
       * face always has a prompt, so a prompt-less answer is the response
       * being wrong, not the face. The write is taken as landed: the sent
       * values become the baseline (so the tab is clean and keeps what the
       * reader typed), and the face is read again through the ordinary load
       * to find out what it actually holds.
       */
      if (typeof config?.prompt !== 'string' || config.prompt.trim() === '') {
        inboundForm.settle(sent, issuedAt);
        setInboundEpoch((n) => n + 1);
        return true;
      }

      inboundForm.settle(toInboundFormValues(config), issuedAt);
      setInboundFaceVariables(readFaceVariables(config));

      return true;
    } catch (err) {
      if (isCurrent()) {
        setSaveError(
          outboundLanded
            ? `Your changes were saved, but the inbound configuration was not: ${userMessage(
                err,
                'the write did not go through.',
              )}`
            : userMessage(err, 'Could not save the inbound configuration.'),
        );
      }

      return false;
    }
  };

  /**
   * Fills the tab on screen from the other persona's CURRENT form values —
   * unsaved edits included, because that is what the reader just saw on the
   * other side. A form write and nothing more: the tab turns dirty and the
   * header's Save carries the copied keys in its own body. No request, no
   * confirmation — the reader has not lost anything until they save, and the
   * unsaved-work guard covers leaving.
   */
  const copyFromOtherSide = () => {
    if (!canCopyFace) return;
    // The type argument names the TARGET form's shape; it cannot be inferred
    // from a generic `set`, and without it the outbound form's `set` is
    // refused for carrying two keys the face does not.
    if (editingFace) {
      applyTabValues<InboundFormValues>(form.values, tab, inboundForm.set);
    } else {
      applyTabValues<AgentFormValues>(inboundForm.values, tab, form.set);
    }
  };

  /**
   * Re-reads the agent and marks the face unread, after a write that changed
   * a persona on the server: a direction change or a restore.
   *
   * The badge, the Direction column and the face's own configuration all
   * change, so the agent is re-read rather than patched locally — and the
   * face is marked unread so the tab fetches whatever the copy now is. The
   * restore list is read again too: the write saved what it replaced.
   */
  const reloadBothForms = async () => {
    setInboundLoaded(false);
    // Not redundant with the line above. After a read that failed the flag is
    // already false, so setting it again changes no dependency and the effect
    // does not re-run — while clearing the error below removes the one thing
    // keeping the editor off screen. The epoch is what actually re-reads.
    setInboundEpoch((n) => n + 1);
    setInboundError(null);
    resetInbound(toInboundFormValues(null));
    setInboundFaceVariables([]);
    // Re-read either way: when the face was the persona kept or restored, the
    // form must show it, not the configuration on screen before the write.
    await load(isCurrent);
    setSnapshotEpoch((n) => n + 1);
  };

  /**
   * Freezes the page for one persona write and returns its release. Released
   * in a `finally` by every caller, so the page can never stay frozen after a
   * refusal; a release whose write is no longer the latest does nothing.
   */
  const beginPersonaWrite = useCallback(() => {
    const seq = ++personaSeq.current;
    setPersonaBusy(true);
    return () => {
      if (seq === personaSeq.current) setPersonaBusy(false);
    };
  }, []);

  /**
   * Moving the agent between one persona and two.
   *
   * Not part of the form: going up enables a face upstream when there is none
   * (a deep copy of the base) and coming down keeps one persona and writes it
   * over the other, so it applies on the press rather than on Save. Nothing
   * here disables a face. `BI → UNI` is confirmed before the press — the bar
   * shows what each choice replaces, asks which persona to keep, then sends
   * `confirm: true`, `keep` and that choice's preview `fingerprint` — because the backend answers that move with a 409 `CONFIRM_REQUIRED`
   * otherwise, face or no face. The route's answer is returned so the bar can
   * say what the move did not do (`kept`, `inboundActionsSynced`); the
   * `ApiError` is rethrown so the bar can report a refusal beside the control.
   *
   * A refusal that may have changed something is re-read before it is
   * rethrown: any 5xx — a keep that half landed, a failure that saved a
   * snapshot first — and a 409 `DIRECTION_CHANGED`, where another reader moved
   * the agent. The actions are re-read too, and after a move that kept the
   * inbound persona, which copies the face's actions over the base's: a stale
   * list feeds the registries a Save declares from.
   */
  const changeDirection = async (
    next: AgentDirection,
    confirm?: boolean,
    keep?: KeptPersona,
    fingerprint?: string,
  ): Promise<DirectionChange | void> => {
    if (!base) return;

    // Held across the write AND the re-read below: the forms are re-baselined
    // by the reload, not by the PATCH, so an edit typed between the two would
    // be wiped all the same.
    const release = beginPersonaWrite();
    try {
      return await moveDirection(next, confirm, keep, fingerprint);
    } finally {
      release();
    }
  };

  const moveDirection = async (
    next: AgentDirection,
    confirm?: boolean,
    keep?: KeptPersona,
    fingerprint?: string,
  ): Promise<DirectionChange | void> => {
    if (!base) return;

    let result: DirectionChange | null;
    try {
      result = await api<DirectionChange | null>(`${base}/direction`, {
        method: 'PATCH',
        body: {
          direction: next,
          ...(confirm ? { confirm } : {}),
          ...(keep ? { keep } : {}),
          ...(fingerprint ? { fingerprint } : {}),
        },
      });
    } catch (err) {
      const mayHaveChanged =
        err instanceof ApiError && (err.status >= 500 || err.code === 'DIRECTION_CHANGED');
      if (mayHaveChanged && isCurrent()) {
        await Promise.all([reloadBothForms(), hooks.reload()]);
      }
      throw err;
    }

    if (!isCurrent()) return;
    await Promise.all([reloadBothForms(), ...(keep === 'inbound' ? [hooks.reload()] : [])]);
    return result ?? undefined;
  };

  /**
   * What the move to one persona would replace, for the bar's dialog.
   *
   * `null` is a backend without the route — the dashboard deploys ahead of
   * it — and it answers 404 as JSON or as an HTML page depending on what sits
   * in front of it, so the STATUS is what is read, never the code. A 409
   * `VALIDATION_ERROR` is a `BI` agent with no inbound setup to compare,
   * `'no-inbound'`. Anything else that goes wrong, a shape that cannot be read
   * included, is thrown: the dialog then refuses to confirm rather than
   * confirming blind.
   */
  const loadDirectionPreview = async (): Promise<PreviewAnswer> => {
    if (!base) return null;
    let raw: unknown;
    try {
      raw = await api<unknown>(`${base}/direction/preview?to=UNI`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      // A `BI` agent whose inbound setup staff turned off upstream has no
      // second side to compare, and the move overwrites nothing on it.
      if (err instanceof ApiError && err.status === 409 && err.code === 'VALIDATION_ERROR') {
        return 'no-inbound';
      }
      throw err;
    }
    const preview = readPreview(raw);
    if (!preview) throw new Error('The preview could not be read.');
    return preview;
  };

  /**
   * Takes the reader to the Test tab. The save, when the form is dirty,
   * happens there — when the call button is pressed, through `onBeforeTest`
   * below — so the tab's label and the header's "Save & test" keep one story.
   */
  const openTest = () => {
    setSaveError(null);
    router.push(`/agents/${agentId}?tab=test`);
  };

  /**
   * What the Test tab runs before opening a session, when there is something
   * to save. It is given the *rejection* rather than a boolean, because that
   * is what its `onBeforeTest` contract is: a promise that must not resolve if
   * the session should not open. `save` has already put its own sentence on
   * screen, so this message is never read — the tab keeps whatever the page
   * showed.
   */
  const saveBeforeTest = async () => {
    if (!(await save())) throw new Error('The save did not go through.');
  };

  const remove = async () => {
    if (!base) return;
    await api(base, { method: 'DELETE' });
    // The agent is gone, so nothing on this form is worth guarding any more —
    // cleared before navigating so the guard does not challenge a departure
    // the reader just asked for.
    form.reset(toFormValues(EMPTY_AGENT));
    if (isCurrent()) router.push('/agents');
  };

  if (!activeWorkspace) return null;
  if (loading) return <LoadingAgent />;

  // An agent in another workspace answers 404 exactly as a nonexistent one
  // does, so this single branch covers both and the page never needs to know
  // which it was.
  if (error instanceof ApiError && error.code === 'NOT_FOUND') {
    return (
      <Shell>
        <Notice title="Agent not found">
          This agent does not exist in {activeWorkspace.name}. It may have been removed from
          the workspace.
        </Notice>
      </Shell>
    );
  }

  if (error || !agent || !workspaceId) {
    return (
      <Shell>
        <Notice title="Could not load this agent">
          {userMessage(error, 'Something went wrong.')}
        </Notice>
      </Shell>
    );
  }

  const tabHref = (key: TabKey) => `/agents/${agentId}?tab=${key}`;

  return (
    <Shell>
      <header className="mt-4 mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="truncate text-[17px] font-semibold tracking-[-0.01em] outline-none"
            >
              {agent.name}
            </h1>
            <StatusPill status={agent.status} />
            {/* The capability, not the filing label: this agent has an inbound
                face and will answer a call on a number bound to it. Stated
                beside the status because both are facts about what the agent
                is doing rather than settings somebody chose. */}
            {agent.inbound_enabled ? (
              <span className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[12px] text-[var(--text-muted)]">
                Answers inbound
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            {[agent.voice, agent.language].filter(Boolean).join(' · ') || 'Not configured'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* On every tab but its own, unlike Save. Tools, Knowledge base,
              Dictionary and Functions all change how the agent behaves in a
              call, and a Test button that vanished on exactly the tabs where a
              knowledge source was just attached would read as the feature
              being broken. On the Test tab the call button is the control. */}
          {tab !== 'test' ? (
            <Button
              variant="secondary"
              disabled={!!blocked || personaBusy}
              title={blocked ?? undefined}
              onClick={openTest}
            >
              <Mic size={14} /> {form.dirty ? 'Save & test' : 'Test'}
            </Button>
          ) : null}
          {/* Disabled while clean, never hidden — a control that vanishes
              makes the reader wonder where it went. */}
          {FORM_TABS.has(tab) ? (
            <Button
              variant="primary"
              loading={saving}
              disabled={!dirty || !!blocked || !!inboundBlocked || personaBusy}
              title={blocked ?? inboundBlocked ?? undefined}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
            </Button>
          ) : null}
          <Button variant="danger" disabled={personaBusy} onClick={() => setRemoving(true)}>
            <Trash2 size={14} /> Remove
          </Button>
        </div>
      </header>

      {/* A field the platform will not accept empty. Said here rather than
          discovered by pressing Save, which is disabled while it holds. */}
      {blocked && form.dirty ? (
        <p className="mb-4 rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
          {blocked}
        </p>
      ) : null}

      {inboundBlocked ? (
        <p className="mb-4 rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
          {inboundBlocked}
        </p>
      ) : null}

      {/* The form is NOT frozen for a save: it settles against the version it
          sent, so an edit typed meanwhile survives. What is said is only that
          the wait is expected. */}
      {saving ? (
        <PendingNotice className="mb-4">
          Saving your changes to the voice platform. This can take a few seconds.
        </PendingNotice>
      ) : null}

      {saveError ? (
        <p
          role="alert"
          className="mb-4 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {saveError}
        </p>
      ) : null}

      {/* One row above the tabs: what the agent is for, and — only when it is
          for both — which persona is on screen. In a uni mode the switcher is
          absent and every tab below reads as it did before agents had a
          direction. */}
      <DirectionBar
        /* Remounted per agent, so a move still in flight for the agent being
           left cannot go on saying it is moving this one. */
        key={agentId}
        direction={readDirection(agent.direction, agent.inbound_enabled)}
        side={side}
        /* The switcher belongs to the tabs it scopes. Tools, Knowledge base,
           Dictionary and Functions attach to the agent id upstream, so they
           cannot differ by persona — leaving it on screen above them says they
           can. The mode dropdown stays: how many personas the agent has is
           true on every tab. */
        scoped={SCOPED_TABS.has(tab)}
        onSide={setSide}
        onChange={changeDirection}
        loadPreview={loadDirectionPreview}
        restore={
          base ? (
            <RestoreSetup
              base={base}
              direction={readDirection(agent.direction, agent.inbound_enabled)}
              inboundEnabled={agent.inbound_enabled ?? false}
              /* Held for the direction control's reason: a restore re-reads
                 and re-baselines both forms, so an unsaved edit or a save in
                 flight would be lost with nothing said. */
              dirty={dirty}
              saving={saving}
              busy={personaBusy}
              onRestoreStart={beginPersonaWrite}
              epoch={snapshotEpoch}
              /* Both forms, the saved setups and the actions: an OUTBOUND
                 restore puts the base's actions back, and a refusal the
                 component passes on may have changed any of them. */
              onRestored={async () => {
                if (isCurrent()) await Promise.all([reloadBothForms(), hooks.reload()]);
              }}
            />
          ) : null
        }
        disabled={saving || personaBusy}
        /* A direction change re-reads the agent and re-baselines both forms,
           and one of the two moves carries no confirmation at all — so an
           unsaved prompt would go with nothing said. The change waits instead:
           `useUnsavedGuard` covers navigation, and this control is not one. */
        blockedReason={
          dirty ? 'Save or discard your changes before changing the direction.' : undefined
        }
        /* Named for where the values COME FROM, so the label says what will
           land in the form the reader is looking at. */
        copy={
          canCopyFace
            ? {
                label: `Copy ${editingFace ? 'outbound' : 'inbound'} ${tab}`,
                onCopy: copyFromOtherSide,
              }
            : undefined
        }
      />

      {/* Tabs are links, not local state, so each one is addressable and the
          browser's back button behaves as the reader expects. */}
      <nav className="mb-5 flex flex-wrap gap-1 border-b border-[var(--border)]" aria-label="Agent sections">
        {TABS.map(({ key, label }) => {
          const active = key === tab;
          return (
            <Link
              key={key}
              href={tabHref(key)}
              scroll={false}
              aria-current={active ? 'page' : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] transition-colors ${
                active
                  ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      {/* Everything a persona write will re-read, frozen until it has. */}
      <Frozen frozen={personaBusy}>
        {faceUnavailable && SCOPED_TABS.has(tab) ? (
          <FaceUnavailable
            loading={inboundLoading}
            error={inboundError}
            missing={!(agent.inbound_enabled ?? false)}
          />
        ) : null}

        {tab === 'instructions' && !faceUnavailable ? (
          editingFace ? (
            <InstructionsTab
              form={inboundForm}
              variables={inboundFaceVariables}
              registry={inboundRegistry}
              plan={inboundPlan}
            />
          ) : (
            <InstructionsTab
              form={form}
              variables={agent.variables}
              registry={registry}
              plan={plan}
            />
          )
        ) : null}
        {tab === 'settings' && !faceUnavailable ? (
          editingFace ? (
            <SettingsTab form={inboundForm} workspaceId={workspaceId} idPrefix="inbound" />
          ) : (
            <SettingsTab
              form={form}
              workspaceId={workspaceId}
              name={{ value: form.values.agent_name, onChange: (next) => form.set('agent_name', next) }}
            />
          )
        ) : null}
        {tab === 'test' ? (
          <TestTab
            agent={agent}
            workspaceId={workspaceId}
            onBeforeTest={form.dirty ? saveBeforeTest : undefined}
            blocked={blocked}
          />
        ) : null}
        {tab === 'extraction' && !faceUnavailable ? (
          <ExtractionTab form={editingFace ? inboundForm : form} drift={extractionDrift} />
        ) : null}
        {tab === 'tools' ? <ToolsTab workspaceId={workspaceId} agentId={agentId} /> : null}
        {tab === 'knowledge' ? <KnowledgeTab workspaceId={workspaceId} agentId={agentId} /> : null}
        {tab === 'dictionary' ? <DictionaryTab workspaceId={workspaceId} agentId={agentId} /> : null}
        {tab === 'functions' ? <FunctionsTab workspaceId={workspaceId} agentId={agentId} /> : null}
        {/* Scoped by persona: on a bi-directional agent each side holds its own
            declared variables, because the platform copies them into the face
            when it creates one. The tab's own reads are the actions-editor
            stream's to scope — this page passes it the right list. */}
        {tab === 'variables' && !faceUnavailable ? (
          <VariablesTab
            workspaceId={workspaceId}
            agentId={agentId}
            side={editingFace ? 'inbound' : 'outbound'}
            variables={editingFace ? inboundFaceVariables : agent.variables}
            /* Through the form's own reader, not a second parse of the config:
               the tab's picker offers `{{extraction.<key>}}` and must offer the
               keys as this page currently holds them, including edits not yet
               saved — and the persona's own, since a face extracts its own
               keys and the outbound ones would render empty on its calls. */
            extractionKeys={extractionKeyNames(
              (editingFace ? inboundForm : form).values.extraction_config,
            )}
          />
        ) : null}
      </Frozen>

      {removing ? (
        <ConfirmDialog
          title="Remove from workspace"
          confirmLabel="Remove from workspace"
          tone="danger"
          onConfirm={remove}
          onClose={() => setRemoving(false)}
          pendingNotice="Removing the agent from this workspace."
        >
          <p>
            <strong>{agent.name}</strong> will be removed from {activeWorkspace.name} and
            returned to the Pineyard team&rsquo;s pool.
          </p>
          <p className="mt-2">
            Its configuration is not deleted, and past calls keep their history. The Pineyard team
            can assign it again.
          </p>
        </ConfirmDialog>
      ) : null}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-8 py-7">
      <Link
        href="/agents"
        className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} /> Agents
      </Link>
      {children}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-5 rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
      <p className="text-[13.5px] font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

/**
 * A blank agent, used only to give the form hook a shape before the real one
 * arrives. Hooks cannot be called conditionally, and the alternative — moving
 * the form into each tab — is what would allow two tabs to be dirty at once.
 */
const EMPTY_AGENT: AgentDetail = {
  id: '',
  name: '',
  agent_type: null,
  status: null,
  voice: null,
  language: null,
  document_count: null,
  last_synced_at: null,
  variables: [],
  config: null,
};
