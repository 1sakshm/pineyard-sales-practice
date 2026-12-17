# CLAUDE.md — pineyard-voice-dashboard

Customer-facing dashboard for the Pineyard voice-agent platform, built on Vocobase infrastructure. Next.js (App Router) + TypeScript + Tailwind. All data comes from the `pineyard-voice-backend` API.

**Tenancy model:** Accounts (Clerk-authenticated users) own Workspaces; other accounts join a workspace as members with role `ADMIN` (same powers as the owner) or `MEMBER` (can use the workspace but cannot manage billing, invite members, or change roles).

## Stack & commands

```bash
npm install
npm run dev      # port 3000
npm run build && npm run start
npm run lint
```

## Auth & workspace context

- **Clerk** (`@clerk/nextjs`) handles sign-up/sign-in and session; `middleware.ts` protects everything except auth pages. Clerk is authentication only — workspace membership and roles come from our backend.
- After sign-in, the app loads the account's workspaces from the backend. A **workspace switcher** in the shell sets the active workspace; every data request targets `/api/workspaces/:workspaceId/...`.
- UI gates by role from the backend (`ADMIN` vs `MEMBER`): members never see billing management, member invites, or role controls. Gate in the UI for UX, but the backend is the enforcement point.
- **Super admin** (`me.account.isSuperAdmin`, Pineyard staff only): may open *any* workspace on the platform, not just their memberships. The switcher's "Switch workspace" submenu gains an **All accounts…** row that opens a search palette (`components/shell/super-admin-picker.tsx`, `GET /api/super-admin/workspaces?q=`, grouped under the owner's email); picking one calls `switchWorkspace(id)`, which fetches `GET /api/workspaces/:id` on demand and holds it as `activeWorkspace` with `isVisiting: true` (`components/workspace-provider.tsx`). Inside, the backend reports the workspace as `ADMIN` + `isOwner`, so every existing role gate simply opens; the **visiting banner** (`components/shell/visiting-banner.tsx`) stays above every page, and "Back to my workspaces" returns to the first *own* workspace. A foreign open that fails (deleted, 404) toasts and leaves the active workspace alone; a remembered id that has since gone is restored silently, ends the visit, and falls through to the own list — it has to end the visit, or staff with no workspaces of their own are left with a null `activeWorkspace`, which renders nothing, *and* a set `visiting`, which suppresses the onboarding redirect that is the only way out. Because a foreign open is a round trip, the provider also exposes **`switching: string | null`** (the id being fetched, never an own workspace): the picker holds itself open with that row marked "Opening…" and closes only once `activeWorkspace` has actually moved, so a failure toast arrives over the menu the reader is still looking at. Two rules the picker keeps about its own result list: a search that **fails clears the rows** (a stale list under a red line is still clickable, and Enter takes its first row), and **Enter acts only on a settled list for the query on screen** — not while debouncing, not while a request is in flight, not on an errored one. `load()` snapshots `switchSeq` before awaiting `/api/me` so a background `refresh()` cannot discard a pick made while it was out. Two more things worth knowing: the field is **optional on the type** (absent = `false`) because the dashboard deploys ahead of the backend, so on an older backend the whole feature is inert with no row, no banner and no fetch; and the banner does not print the owner's email, because the workspace payload does not carry it.

## Talking to the backend

All data comes from `pineyard-voice-backend` (`NEXT_PUBLIC_API_URL`, default `http://localhost:3001`), JSON envelope `{ success, data | error }`. The Clerk session token goes in the `Authorization: Bearer` header. No direct DB or Vocobase access from this app — the Vocobase partner key must never reach the browser.

## Product surfaces (build order roughly)

1. Auth pages + onboarding (first workspace creation)
2. Workspace shell: nav, switcher, members & invites (ADMIN only)
3. Agents ✅ — create and fully manage agents
4. Campaigns ✅ — create/manage outbound campaigns, contact upload
5. Calls ✅ — history, transcripts, recordings
6. Billing (credit balance, transaction history — ADMIN only) — partially landed: the balance and DID ledger back the phone-numbers page
5. Sessions/calls (history, transcripts, recordings)
6. Billing ✅ — balance, upcoming renewals and transaction history (ADMIN only)
7. Settings

## Pages

| Route | Who | What |
|---|---|---|
| `/agents` | any member | The workspace's agents, as grid rows. **New agent** (a link to `/agents/new`) and **Sync**. |
| `/agents/new` | any member | Full-page create: identity and the voice picker in a left rail, the instructions as the body — the detail view's layout. Exactly the platform's create fields, nothing more. |
| `/agents/[id]` | any member | The agent workspace. Tabs via `?tab=`: Instructions, Settings, Extraction, Tools, Knowledge base, Dictionary, Functions, Variables & actions (declared variables with provenance, plus the pre/post-call actions editor — see *Actions on an agent*). Header carries **Test** (every tab — a live browser call to this agent), Save (form tabs only) and **Remove from workspace**. |
| `/campaigns` | any member | List of the active workspace's campaigns, filtered by status tabs, with an outcome bar and a **Leads** chip row per campaign that sorts them. ADMIN also gets **New campaign**, a link to `/campaigns/new`. The rows come from `GET …/campaigns?include=outcomes`; the chips from `GET …/campaigns/lead-buckets` (shared per workspace, 60 s timeout, silent on failure; asked again every 15 s, three times at most, while it answers `refreshing`; aborted on a workspace switch or leaving the page) and never hold the rows up. Every other page that reads the list for a picker, a timezone seed or a count asks for `?include=none` — never the bare list, whose lead buckets run past the request timeout on a busy workspace. |
| `/campaigns/new` | **ADMIN only** | Full-page create: four numbered sections — basics, dialing window, retry policy, contacts — posting the whole configuration and routing to `/campaigns/:id?tab=contacts`. A MEMBER is told who can create one rather than shown a disabled form. |
| `/calls` | any member | The call log: every campaign dial and inbound call, newest first, from `GET .../call-log`. Server search, URL filters (campaign, agent, status, dates, and **call duration** — presets or a custom min–max in seconds, `?minDur=`/`?maxDur=` → `minDurationSecs`/`maxDurationSecs`, `lib/duration-filter.ts`; a bound hides calls still in flight), a 12 s poll on page 1, rows that expand in place. Read-only — there is no action on this page beyond looking. |
| `/leads` | any member | Every campaign lead in the workspace, one row per lead at its best-ever bucket, from `GET .../leads`. Bucket tabs with counts, server search, campaign filter, a **Longest call** filter (the same duration control, against the lead's longest answered call — a lead nobody reached is in no range; like the search it narrows the tab, never its count, and both exports carry it), paging, rows that expand into the best call's detail. Two authenticated CSV exports under the page's own search and campaign: this tab, and **every bucket** (labelled so, not "every lead" — under a filter it is not the whole workspace). A bucket belongs to a campaign scope: changing the campaign drops `?bucket=`, and a bucket the server refuses (400 `Unknown bucket`, e.g. a stale link) falls back to the default tab once, by `replace`. A failed request keeps the search, the campaign select and that scope's last tabs. A workspace switch clears rows, tabs, campaigns, details and uncommitted typing, and drops `bucket`, `campaignId` and `page` from the URL before workspace B is asked anything (`q` and the duration stay — both are just words and numbers, not that workspace's things). |
| `/settings/general` | any member | The workspace's own name and its danger zone. ADMIN renames it; **the OWNER alone** deletes it, behind a confirm dialog that takes the workspace name typed back and states what becomes unreachable. A non-owner sees the delete disabled with the reason rather than hidden. A delete the backend refuses (a rented number, a live campaign, a call still connected, a running test session) renders the server's own sentence and the offending list from the response's `details` — a sibling of `error`, never inside it — and leaves the dialog open. |
| `/settings/phone-numbers` | any member | Numbers rented to the active workspace, the pool they come from, and the ones it gave back. Tabs via `?tab=`: **Your numbers**, **Get a number**, **Released** (closed rentals from `GET .../phone-numbers/released`, fetched only while that tab is open, read-only; reasons read *Released by you* / *Payment failed* / *Released by the carrier* / *Removed by Pineyard* — never the supplier's name). Every table sorts by column, searches the number (spaces and `+` ignored) and is client-side over the whole list (`use-number-table.ts`); Your numbers also filters by status. ADMIN also gets per-row **Rent** and **Release**, checkboxes with a select-all over the rows on screen, **Release selected** (`POST .../release { ids }`, at most 500, per-id, toast counts failures), **Rent selected** (`POST .../rent { ids }`, at most 100; a `PHONE_NUMBER_TAKEN` closes the dialog). A selection survives search and filter, so the bar says how many ticked rows are hidden and **Rent several** (`{ count }`, the first N by number, capped at 100 and the pool) — all behind confirm dialogs that list the numbers and total the price against the owner's balance with `sumCredits`/`compareCredits`. Bulk rent is all-or-nothing; `PHONE_NUMBER_TAKEN`, `NOT_ENOUGH_NUMBERS` and `INSUFFICIENT_CREDITS` each get their own sentence from `details` and refresh the list. |
| `/settings/api-keys` | **ADMIN only** | Keys the workspace's own systems use to push leads into campaigns (`/api/v1/...`, `Authorization: Bearer`). List (name, last four, creator, last use, Revoked), **Create key** — the full key is shown once in the create dialog, held only in that dialog's state and gone on close; never in storage, a URL or a log — and **Revoke** behind a confirm dialog. A *Push leads* panel carries a `curl` example (with Copy) built on `publicApiUrl` from the key list — the backend's public address, never `API_BASE`, which is a proxy path in production; with none configured it reads `<API_URL>` and says so. Above it, a card sends CRM webhooks to a campaign's secret URL instead. A MEMBER is told only admins manage keys and nothing is requested; the nav link is hidden from them. |
| `/settings/billing` | **ADMIN only** | The owner's credit balance, the renewals due in the next 30 days with a shortfall warning, and the transaction history. Filters via `?type=`, `?from=`, `?to=`, `?page=`. |
| `/campaigns/[id]` | any member | Detail page. Header carries the status pill, the meta line and the lifecycle cluster — **one** forward action plus an overflow menu and Duplicate, ADMIN only, and only what the current status allows. Tabs via `?tab=`: **Overview** (read-only report: metric strip, the two contact panels — *Where contacts are* and *How calls landed* — lead buckets, retry policy, pace, dialer banner, account figures, attempts feed), **Contacts** (the roster, the add panel and the CSV importer), **Queue** (what each waiting contact is waiting for), **Analytics**, **Lead intake** (ADMIN only, not on an inbound-only campaign: three numbered steps — how leads arrive, the secret URL, recent deliveries — from `components/campaigns/lead-intake/`; the one-time URL dialog carries a ready-to-run `curl` from `lib/lead-intake/example.ts` (placeholders, never the stored sample); for ten minutes after a URL is made the card shows *Waiting for your first lead…* and re-reads `GET …/lead-intake` every 5 s through `useRunPolling` until `hook.lastUsedAt` is set, then re-reads the deliveries — after that, or for an older unused URL, it says nothing and Refresh is the way; and each delivery reads as a sentence from `lib/lead-intake/deliveries.ts`; **Replay rejected leads** beside Refresh (not on a stopped campaign, `replay-rejected.tsx`) counts the window's refused requests (24 h / 7 d / 30 d, `GET …/lead-replay`), re-runs them through the current mapping (`POST`, 200 a click) and says in words what came of them (a failed or timed-out replay re-reads the count and the log, since the server may have run it; the window is kept across a close so *replay again* takes the same requests) — the backend keeps every request body 30 days for this; Settings keeps a one-line pointer and an empty Contacts tab offers *Connect your CRM*), **Settings** (status-shaped; ADMIN edits, MEMBER reads). The journey dialog opens over the Contacts and Queue tabs alike. **An INBOUND campaign** (`isInboundOnly`, `lib/campaigns/inbound.ts`) gets **Overview** (is the line being answered, and what just came through it — see *The inbound Overview* below), **Calls** (the calls received, newest first, from `GET .../inbound-calls`, `?ipage=`), **Callers** (the contacts endpoint read as people: calls, last call, talk time, journey — no pips, no next action, no upload; callers are enrolled by the backend after their first call), and **Settings**. Contacts, Queue and Analytics are not offered and a link naming one falls back to Overview; the header counts callers. On the list, its row says "N calls · M callers", the last call, and "Answers calls" in place of a retry policy — `Not available` when `outcomes.inbound` is absent. |
| `/evals` | any member | **Evals**, one title block and five route tabs (`app/(dash)/evals/layout.tsx`). **Overview**: KPIs (calls scored, average score, pass rate, must-pass failures, AI–human agreement), score trend by day, *Where calls fail*, per-agent table, lowest-scoring calls. **Calls** (`/evals/calls`): every scored call, filters in the URL (`agent`, `scorecard`, `result`, `days` or `from`/`to`, `page`; default 7 days) → `/evals/calls/[sessionId]` (score header, must-pass banner, summary, answers by section with reason and evidence; a quote scrolls to and highlights its transcript line; recording only when `call_id` and `has_recording`, through `/calls/:id/recording-token`). **Scorecards** (`/evals/scorecards`, `/new`, `/[id]`): list, templates, builder with live weight shares and attached agents. **Test callers**: suites per agent (`?agent=&suite=&run=`), scenario editor, Run tests polls `GET .../test-runs/:id` every 2 s while running. **Reports**: schedules, sandboxed preview, Send now (`reason: not_configured` is said as an environment fact). ADMIN only (hidden for MEMBER, `useCanManageEvals`): scorecard/suite/report writes, answer overrides, Send now. All requests go through `lib/evals/api.ts` (`/api/workspaces/:id/evals/...`), types in `lib/evals/types.ts`, pure rules in `lib/evals/format.ts`. A 501 `EVALS_UNAVAILABLE` (or an unmounted route) renders "Evals isn't enabled on this environment yet" with no retry. |
| `/sales-practice/[workspaceId]` | **sales leads and super admins only** (workspace ADMIN/MEMBER does not grant it) | **Sales Practice** (Combined PRD, 23 Nov 2026; contract in the backend's `docs/2026-11-24-sales-practice-v2.md`, the v2 contract that supersedes the v1 `2026-11-23-sales-practice-api.md`. A lead is invited by a Clerk invitation that lands on `/sign-up` with `__clerk_ticket`: the middleware (`lib/auth-routing.ts`) keeps the whole query string and sends a signed-out ticket holder to `/sign-up`, which redeems it with the ticket strategy (no second email check) and signs an existing account in with the ticket when `__clerk_status=sign_in`). Who sees it comes from `GET /api/me` `products` (`lib/practice/access.ts`): a lead with no workspace role gets a shell with Sales Practice only and is never sent to onboarding; a sales agent with nothing else gets "This account is for practice only" + a link to `practiceAppUrl` (agents practise in pineyard-agent-simulator, never here). The workspace is in the URL, never `activeWorkspace`; `/sales-practice` redirects to the active workspace (super admin, or lead there) else the first lead workspace, and a lead of several gets a picker. The layout reads `GET …/practice/context` once (`PRACTICE_NOT_ENABLED` / `FORBIDDEN` render a sentence with no retry). Tabs: **Personas** (list; *Add* = copy from the library or build from scratch — difficulty, voice via the agent `VoicePicker`, five prompt fields, scorecard of 1–30 points, must-pass on yes/no only; edit sends only changed fields, Publish/Unpublish/Duplicate/Delete show `PRACTICE_*` sentences verbatim; scorecard templates, guidance, an advisory lint when a point asks about the customer rather than the rep, and a score preview in the criteria editor; the lead's **test call is in the editor itself** (`persona-test-call.tsx`, an `isLeadTest` session billed like any call and left out of every report): a persona not tested since its prompt, voice or scorecard changed says so, and once the call ends the lead sees how the scorecard answered; a **Performance** tab (`?tab=performance`, `persona-performance.tsx`) shows calls, distribution, per-point pass share, versions side by side and a too-hard / too-easy flag), **Reps** (URL keeps `/agents`; search, sort with `aria-sort`, hide removed, cards below `sm`, add by paste/CSV with names and live counts — invites are queued server-side (S24) — resend only INVITED, add back / erase REMOVED, bulk remind / assign / move), **Overview** (setup checklist until the team is going, 8 tiles, Top/Bottom 3, *Needs a nudge*, gaps), **Leaderboard** (Mix column and a like-for-like banner; name search never changes ranks), **Gaps**, **Calls** → call view (FAILED = "Not scored" + Retry; while a call is live or PENDING the view polls the cheap `GET /calls/:id/status` (S23, `use-call-polling.ts`) with backoff, pauses in a hidden tab, stops after the score window, and re-reads the whole call only when the status moved; per-point **overrides** with a note and revert, **notes**, Mark reviewed), **Review** (the queue, each row labelled with why it is waiting, plus AI–lead agreement), **Assignments** (+ `/assignments/[id]` progress), **Settings**. Tab order and the section banners (setup mode, platform pause, out of / low on credits) live in `components/practice-admin/section-chrome.tsx`; "Rep" is the word for a human salesperson throughout the section, since "Agent" means an AI voice agent elsewhere. Every report filters by date (presets, custom range, the last choice remembered per workspace in localStorage), persona, difficulty, rep, and lead for super admins, in the URL, with removable chips; a filter change keeps the figures on screen, dimmed (`useReportLoad`). Per-route tab titles via `lib/use-document-title.ts`. A lead with no workspace role gets a top bar with an account menu (email, Sign out, WhatsApp support, pending workspace invitations — S27) and no side rail; below `md` everyone else gets the rail as a drawer. Client `lib/practice/api.ts`, types `lib/practice/types.ts`, parts in `components/practice-admin/`. |

### The inbound Overview

`app/(dash)/campaigns/[id]/inbound-overview-tab.tsx`. It was five figures and
then a blank page, and **the blank was the defect**: every one of those five is
a lifetime total of calls that already came in, so all five read exactly the
same whether the line is answering or has been ringing out since Tuesday. The
page an operator opens to check the line is working could not tell them whether
it was.

The tab answers **is it working, and what just happened**; the Analytics tab
beside it keeps **how has it been going**. That split is why **nothing here
takes a date range** — the moment this page grows a picker it is a second
Analytics tab, and an operator has two places to read one number.

Above the five tiles, which are unchanged:

- **The answering banner** (`inbound-line-banner.tsx`) — the inbound
  counterpart of `DialerNote`. Answering / paused / stopped / **nothing is
  answering**, that last being the state the tiles cannot express at all: a
  RUNNING campaign whose number was released or whose agent left the workspace,
  with every figure healthy and the phone ringing out. `haltReason` is printed
  verbatim — every writer of PAUSED and STOPPED sets it, and a second
  status-keyed sentence here is how the two come to disagree. Every state has a
  **word**, never a colour alone.
- **When calls arrive** (`inbound-arrivals.tsx`) — today hour by hour **over
  yesterday's same hours as a ghost**, or the fortnight day by day. The ghost is
  the point: eleven calls by nine in the morning means nothing on its own, and a
  part-finished day compared against nothing reads as a collapse every morning.
  The caption compares against yesterday **up to the same hour**, never
  yesterday's whole day.
- **Latest calls** (`inbound-latest-calls.tsx`) — seven rows into the Calls tab.
  Every other figure on the page is an aggregate, and an aggregate cannot say
  that the last four callers all hung up inside ten seconds. "On the line now"
  is `endedAt === null`, never a guess from the duration: a settle writes zero
  seconds on a call nobody answered.
- **How conversations went**, **Lead buckets** and **Goal**. The last two were
  already in the `/stats` response this tab fetched and discarded.

**Three reads, `Promise.allSettled`, never `all`.** Two of them postdate the
backend a shipped build may be talking to, and under `all` a 404 from
`/inbound-activity` takes the five figures down with it and reports a failure
about a campaign that is answering calls perfectly well. Both newer reads fail
**quietly**: an absent chart is a missing section, never a fortnight of empty
bars claiming nobody rang. Each call is also individually wrapped, because
`allSettled` catches a rejected promise and not a client that throws on its way
to returning one.

`/inbound-activity` rides its own cadence — five minutes against the figures'
ten seconds. A fortnight of bars does not move on a ten-second tick and
re-reading it at one spends six grouped queries a minute redrawing the same
shape; loading it **once** is equally wrong, because a page left open overnight
then goes on calling yesterday "today". A skipped pass resolves `null`, which is
not an empty grid and leaves what is on screen alone.

#### Folding the activity grid

`lib/campaigns/inbound-activity.ts`, pure and tested without a DOM. The backend
sends a **UTC quarter-hour grid carrying no time zone** — one series serving
both charts, where a server-side fold into local days would answer the second
and not the first — and every IANA offset is a whole multiple of fifteen
minutes, so a local hour is exactly four buckets and a local day exactly
ninety-six, for every zone including the half-hour ones.

- **Nothing here "corrects" a zone name.** `Intl` and Postgres canonicalise in
  opposite directions — `Intl` maps `Asia/Kolkata` to `Asia/Calcutta`, and
  `pg_timezone_names` carries only the reverse — so a name normalised for one is
  wrong for the other. A name is used exactly as given, or replaced wholesale
  when `Intl` will not take it at all. The backend has `resolvePgTimeZone` for
  its half; this half must not try to help it.
- **The campaign's zone, not the browser's**, falling back to the reader's when
  the stored one is unreadable. "When do calls come in" is a question about the
  business's day, and the chart says which zone it drew.
- **`hour12: false` reports midnight as `24` in some engines**, which would index
  an hour that does not exist and drop every midnight call off the chart. The
  modulo is why the hour is read out of `formatToParts` rather than parsed from a
  formatted string.
- **The backend sends `days + 1` days.** Assembling `days` whole LOCAL days out
  of a UTC grid needs up to fourteen hours of slack either side; the extra day is
  that slack and is not drawn.
- **A quiet day is a row of zeroes that is present**, seeded from the calendar
  rather than from the buckets — a sparse series drawn as bars silently closes
  over its own gaps, and a quiet Sunday then reads as a week one day shorter.

### The number a campaign dials from

Every form that chooses one uses the **ordered rotation picker**
(`number-list-picker.tsx`, below): a campaign dials from a list, in the order
it is saved, and the single-number `<select>` this surface began with is gone
— it could express which number and nothing about which first, and it was
orphaned the moment the create page and the Settings tab both moved to the
rotation. `Campaign.phoneNumberId` survives as the backend's legacy pointer and
is read as a rotation of one.

What is left of the old control is the **rendering** of a chosen number, which
the list column and the detail header still need.

**Four states, none of them blank** (`phoneState()` in
`components/campaigns/phone-cell.tsx`, used by the list column and the detail
header):

| State | Shows | Means |
|---|---|---|
| `set` | the DID | chosen, still this workspace's |
| `unavailable` | "Unavailable", in danger | released or moved; the pointer remains |
| `unset` | "Not set" | none chosen — legal, start does not require one |
| `unknown` | the raw id | the API omitted the field |

`unknown` is the deploy-ordering case and is why `Campaign.phoneNumber` is typed
**optional**. Read as "unavailable", it would paint every campaign in the
product red until the backend caught up. `phoneState` is a sibling of
`agentState`, not a generalisation of it: they agree today because the payload
shapes agree, and one helper over both would make that agreement a requirement.

A load failure is reported **inside the field**, with a retry, and nowhere else
— a campaign's retry settings must not become uneditable because one request
failed. A workspace with no numbers gets no dropdown at all: an empty one is a
dead end, so the field links to Settings → Phone numbers instead.

### The dialing window

`components/campaigns/dialing-window.tsx` — one card: a row of weekday
checkboxes, then a sentence — *call between [start] and [end] in [zone]* — with
presets for both halves, a live summary and inline validation. It replaced two bare `<input type="time">` boxes and a lone
timezone select whose first option was "Not set".

Native `<select>`s at 30-minute steps. **A native control here and a
hand-built listbox for agents is not an inconsistency to apologise for** — the
control follows the data: 48 fixed options
need no search, and `type="time"` renders differently in every browser (several
offer a seconds field the API rejects).

Three rules that look like details and are not:

- **An off-grid stored value survives.** A campaign saved with `09:15` keeps it
  — the value is injected into the option list in its sorted position and stays
  selected. The grid is a display decision; loading a page must never rewrite
  what it is showing.
- **A preset writes both ends in one change**, and a day preset writes the
  whole week in one. Two changes would let a render land between them and
  briefly hold a half window that fails its own check.
- **`[]` from the API is every day, never none.** Read the other way, every
  campaign in the product would draw as dialing on no day at all. The form
  cannot express "no days" — that is a paused campaign said in the wrong
  vocabulary, and the API has no spelling for it either — so it is refused.
  It is one click away all the same, so `windowSummary` states the missing
  choice ("No calling days selected — pick at least one day") rather than
  narrating an empty week back as a window with hours in it. Both forms send
  the explicit list, whole week included; `[]` is only ever what the API stores
  for a campaign created without one.
- **A restricted week requires a timezone**, because the dispatcher calls that
  combination incomplete and PAUSES the campaign. A form able to save it would
  be a form that stops a campaign by being filled in.
- **Validation appears only after a save is attempted.** A form that turns red
  the moment somebody clears one end, on their way to clearing the other, is
  scolding them for a state they are passing through.

The rules live in `lib/dialing-window.ts` as pure functions — the grid, the
presets, `windowError`, `windowSummary`, `seedTimezone` — so they are testable
without a DOM. Inside the JSX they would only be reachable through a render,
which is how a validation rule acquires a second, different copy.

**None of it is enforced by the API**, which validates the three fields
independently and asserts no cross-field rule. That is deliberate on the backend
side; here it means the form blocks its own submit and the API remains the
authority on everything it does assert.

**The timezone seed.** A campaign with no timezone opens on the workspace's own
most recent choice — read from the campaigns list — else `Asia/Kolkata`. Never
the browser's zone: `Intl.DateTimeFormat().resolvedOptions()` reports the
operator's laptop, and somebody in Dubai configuring an India campaign would be
handed Asia/Dubai and might not notice. It applies only when the campaign has
none, it never overrides a stored value, and it is a **form default, not a
write** — persisted on save like any field left alone. Its request failing is
silent: the operator did not ask for it, and the field already has a sensible
value.

The zone's short name in the summary (`IST`, `GST`, `EDT`) asks `en-IN` before
`en-US`, because no single locale names every zone — the first is the only one
that says `IST` rather than `GMT+5:30`, and the second is the one that says
`EDT` rather than `GMT-4`.

### Creating a campaign

`app/(dash)/campaigns/new/page.tsx` — a page, on the `/agents/new` precedent.
The dialog it replaces asked for a name and left everything with a
consequence — how many lines the campaign holds, how many times a stranger's
phone rings, which hours it may ring in — to be discovered afterwards on a
settings form.

Four numbered `Panel` sections in the order the decisions are made, submit-
gated validation naming each missing decision beside its own control, and the
unsaved-work guard the create-agent page carries for the same reason: this is
a page a stray sidebar click can leave.

Two payload rules are claims rather than plumbing:

- **The retry reservation collapses to 0 at one line, never clamps to 1.** The
  control is hidden below two lines, so clamping would reserve the campaign's
  only slot for retries — a setting nobody chose and nobody can see to undo.
- **A flat cadence sends `retryDelaysMinutes: []`.** An omitted key would leave
  a stored ladder in place, still governing attempts nobody can see.

### The retry policy

`components/campaigns/retry-policy-editor.tsx` over
`lib/campaigns/retry-policy.ts` and `lib/campaigns/retry-schedule.ts` — the
dialing window's template again: pure rules in a testable lib, a live sentence
that is never blank, validation that waits for a save to be attempted.

- **Gaps are entered in minutes, with no unit selector.** A retry gap is tuned
  against how a list is actually answering, and "30 minutes" beside "2 hours"
  beside "1 day" are three numbers you have to normalise before you can tell
  which ladder is steeper. The stored value was always minutes, so the selector
  was a display of it and nothing on the wire changed; a gap somebody set in
  days is shown as the minutes it always was, and the ceiling is unchanged at a
  week. `formatMinutes` and `formatMinutesCompact` still read in the largest
  unit that fits, because those describe a *served* or *projected* gap inside a
  sentence rather than asking for one.
- **A typed count commits on blur or Enter; a stepper click and an arrow key
  commit at once.** Committing every prefix of what was typed meant selecting
  "1" and typing "12" truncated eleven hand-typed gaps between the keystrokes,
  then padded them back from the flat gap with nothing on screen to say so. A
  box with no number in it commits *nothing*: it is on its way to being
  retyped, not a request for zero retries.
- **Every resize lands in the same state update as the change that caused it**,
  never in an effect — an effect leaves one render in which a trailing row
  nobody can see is still part of what submit would send. The longest
  hand-tuned ladder is kept in a ref, so a shrink and a grow restore what was
  typed and a live edit after the shrink still wins.
- **The flat gap is restored to a usable value by any transition that hides
  its control.** It is submitted even off-screen — it is the fallback for
  every custom row — so a value the API refuses would block the save with
  nothing highlighted to fix.
- **A projected time outside the campaign's own window is marked, never
  moved.** Shifting the shown time to the next open hour would claim a
  precision the dispatcher does not have. The day is a calendar day in the
  campaign's timezone, not elapsed hours: twenty hours after 10am is tomorrow.
- **The cost sentence counts calls, not credits**, and its tone is per-contact.
  A credit figure needs an average call length that does not exist before a
  campaign has run; and twenty-one calls to one person is the fact worth
  stopping for, where fifty thousand calls across fifty thousand contacts is
  one call each.

### The numbers a campaign rotates through

`components/campaigns/number-list-picker.tsx` over
`lib/campaigns/number-rotation.ts`. An ordered `<ol>` rather than a
multi-select, because the order is data: the dispatcher rotates through the
list as saved. The arrows are absent for a single number rather than present
and useless, a number the workspace no longer holds is named rather than
dropped, and the 20 cap replaces the add control instead of failing on save.
Eligibility is `ASSIGNED`/`PAST_DUE`, mirroring the backend exactly: a
past-due DID still belongs to the workspace and still rings, so hiding it would
create a state this control cannot reproduce on a campaign that is working, and
pool or released numbers are not this workspace's to dial from at all.

**This is the only number control on the surface.** The create page and both
editable shapes of the Settings tab use it, and the single-number `<select>` it
replaced is gone rather than kept for the simple case — two pickers writing the
same field is how a campaign comes to dial from a number its own form does not
show.

On a campaign that has started the picker **refuses to empty the list**, which
the draft shape also does but for a different reason: there, an empty rotation
is a form on its way to a choice and the builder simply omits it. Here the API
answers an empty list with `CAMPAIGN_NEEDS_PHONE_NUMBER`, because a live
campaign with no number holds its queue — it stays RUNNING, places no calls,
and nothing on the page says why. Since the builder omits an empty rotation on
this shape too, an unguarded save would drop the field and report success over
a change that never happened.

**On an inbound-facing campaign, a number another agent already answers is
offered disabled** — "+91… — Answers inbound for Front Desk", or "…for another
agent" when the agent is not this workspace's. The backend refuses that start
with `CAMPAIGN_INBOUND_DID_IN_USE` (it used to take the number over silently,
and on 2026-10-19 that left a support line answering for nobody), so the forms
fetch `GET .../phone-numbers?include=inbound_agent` and pass `inbound={{
agentId }}` — the form's own agent, so a number bound to the campaign's own
agent stays selectable. `inboundInUseLabel` (`lib/campaigns/inbound.ts`) is
the rule. A number already on the list keeps its row and gains the label.
Absent `inbound_agent` is unknown (the platform could not be read) and is not
treated as taken: the start gate is the enforcement, this is the hint. An
outbound-only campaign passes no `inbound` and the picker behaves as before.

### The agent a campaign dials with

The campaign settings form picks the agent from `components/campaigns/agent-picker.tsx`,
a searchable listbox over the workspace's agents. A native `<select>` cannot
hold a status pill in an option or filter as you type, so the accessibility is
built rather than inherited: `role="combobox"` over a `listbox`, a **single tab
stop** (options carry `tabIndex={-1}` and `role="option"` sits on the `<li>`
itself, so the listbox owns them directly), `aria-activedescendant` naming a row
**that is actually rendered**, focus returned to the trigger on every close, and
arrow keys, Home, End, Enter and Escape behaving as they would natively.
Dismissal handles `focusout` as well as an outside click — pointer-only leaves a
keyboard user tabbing away from a popup that stays open. ADMIN-only, disabled by
the same `canEdit` prop as every other field on the form, not a second gate that
can drift from the first.

Two rules that look like details and are not:

- **The popup renders exactly one of four branches** — loading, error, no-match,
  options — computed once and read by both the markup and the keyboard handler.
  Derived separately, `rows` stayed non-empty while no options were in the
  document, so Enter selected row 0 ("No agent") and silently cleared the
  campaign's agent, and `aria-activedescendant` named an id that was not there.
- **Typing highlights the first agent, not row 0**, and opening highlights what
  is already selected. Otherwise the obvious gesture — filter to one match,
  press Enter — clears the field instead of picking it.

Retired agents are not offered: the API refuses to assign one, and the agents
endpoint does not filter them itself.

The options load once when the tab opens. A failure is reported **inside the
field**, with a retry, and nowhere else — a campaign's retry settings should
not become uneditable because one request failed.

**Four agent states** (`agentState()` in `components/campaigns/agent-cell.tsx`,
the single reader of the field — never test `campaign.agent` for truthiness):

| Shown | State | Meaning |
|---|---|---|
| The agent's name, linked to `/agents/:id` | `assigned` | `agent` is a summary |
| `Unavailable` | `unavailable` | `agent` is `null` and `agentId` is set |
| `Not set` | `unset` | no agent chosen yet |
| The raw `agentId` | `unknown` | `agent` is **absent** — the API predates the field |

Never blank — a blank cell reads as a rendering fault.

`unavailable` is real and reachable: staff unassign an agent by clearing its
workspace and sync retires one by setting its status, both UPDATEs, so the
campaign keeps a valid `agentId` while the backend withholds the name.
Collapsing it into `Not set` would hide the reason Start is refused.

`unknown` is the **deploy-ordering** case, and why `Campaign.agent` is optional
in `lib/types.ts`. `undefined` and `null` are both falsy: read by truthiness,
shipping this dashboard before the backend paints every campaign in the product
red and disables Start on all of them, with no type error to warn of it. While
the field is absent we claim nothing and block nothing — the API is still the
enforcement point and refuses on its own terms. **Backend first, then dashboard.**

Start and Resume are gated whenever the campaign has no usable agent, with the
reason stated beside the button rather than in a tooltip — a disabled control
whose explanation needs a hover is unreadable on a touchscreen. The button uses
`aria-disabled` with `aria-describedby`, not `disabled`: a disabled button
leaves the tab order, so a screen-reader user never reaches it and never hears
why it cannot be used.

The workspace switcher groups the list: workspaces this account owns
(`isOwner`) come first under **Your workspaces**, the rest under **Shared with
you**. Both headings appear only when both groups are non-empty — a lone
heading labels nothing. The digit shortcuts index into that same display order,
so the number printed beside a row is always the key that selects it. They
ignore Cmd/Ctrl/Alt, which belong to the browser — that is how people reach
their other tabs.

**Theme: light only.** There is no dark variant and none is planned — do not
add `prefers-color-scheme` blocks or `dark:` variants. All colour lives in the
token block at the top of `app/globals.css`; components reference tokens
(`var(--surface)`) and never hardcode a colour. `--border-control` exists
separately from `--border` because an interactive control's boundary needs
3:1 contrast, which the decorative separator colour does not meet on white.

Design language: precise, calm, operational — dense scannable tables over decorative cards; read-only surfaces unmistakably read-only; WCAG AA contrast; no status encoded by color alone.

### Agents surface

`app/(dash)/agents/` — a list and a per-agent workspace, both **fully
editable**. Every workspace member may create an agent, edit every part of it,
and remove it from the workspace. That is a deliberate deviation from the ADMIN
gate campaigns and members use, recorded in the backend `CLAUDE.md` alongside
its reasoning; do not "fix" the inconsistency without reading that first.

**One form across the tabs.** Instructions, Settings and Extraction edit
different fields of the same agent, so they share one `useDirtyForm` and the
single Save in the header. A form per tab would let two be dirty at once and
make the reader save twice for what they experienced as one edit. Tools,
Knowledge base, Dictionary and Functions act immediately and have no Save.

**Creating is a page, not a dialog.** `/agents/new` — creating an agent is the
start of writing its prompt, and a dialog gives a prompt a five-row box with a
Cancel button beside it. It carries the unsaved-work guard for the same reason
the detail page does, and more urgently: a page can be left by a stray sidebar
click, where a dialog had to be dismissed deliberately.

**The voice control is a card picker filtered by language**
(`components/agents/voice-picker.tsx`), shared by the create page and Settings
so the two cannot drift. There is deliberately **no language control**: an
agent's `language` is read-only upstream and follows its voice, so a separate
field would be one the platform ignores and two pickers that can disagree. The
filter is derived from the catalogue that came back, never hardcoded — the
platform adds languages on its own schedule. The selected voice is always
rendered whatever the filter says, and the filter opens on its language; a
picker that hides the current selection reads as having lost it.

**Transfer is a catalogue, and one destination stays the simple case.**
`components/agents/transfer-destinations.tsx`. A workspace with a single number
sees one number field and never meets the array shape. Once a named destination
exists the platform prefers the catalogue, so the single field is **hidden, not
cleared** — emptying the catalogue brings the stored number back. The `key` is
slugified from the label and stops tracking it once edited directly; it stays
editable behind a disclosure because it is the value the model sees. A freshly
added row shows **no** errors — each waits for its own field to be visited —
except the duplicate key, which is a fact about two rows.

**The analysis prompt has no editor.** The fields beneath it already say what to
pull out of a call, so what was left for the prompt to do was name the task —
the same sentence for every agent, asked for in a 50,000-character box.
`DEFAULT_EXTRACTION_PROMPT` is that sentence, and a config whose prompt is blank
gets it. Not because the platform refuses a blank — its schema is a string with
a maximum and no minimum, and an empty prompt saves cleanly — but because it
would then be handed to the extraction model as the whole of its task line, in a
field the reader has no box to notice it in. Blank is decided after a trim: a
prompt of spaces is an empty prompt to everybody except a truthiness check. A
prompt somebody already wrote is kept and sent back untouched, down to its own
spacing — there is no box to correct it in, and rewriting stored words because a
page was opened is the edit nobody notices.

**Extraction has its own tab** (`components/agents/tab-extraction.tsx`), with
**two toggles that are never collapsed**: `extraction_enabled` (the feature is
on for this agent) and `extraction_config.inlineEnabled` (it runs at the end of
each call). One switch would make on-but-not-running-yet unexpressible, and
that is the state an agent is in while its config is being written. The pinned
answer list is offered only on a field marked for lead buckets, because that is
the only place it is read; leaving it empty is a real and different choice and
the hint says so.

**Both structured fields are held in the form as serialized JSON**, read with
`readDestinations`/`readExtraction` and written with the matching writers.
`useDirtyForm` compares arrays one level deep with `Object.is` — right for the
string arrays it was written for, wrong for arrays of objects, where every
render would report a change and arm Save with nothing to save. Deepening that
comparison would touch every form in the app. An emptied catalogue sends `[]`,
never `null` and never omission: omitting it would let a reader delete every
destination, press Save, and have the agent keep routing by them.

**Settings holds four cards and no dead rows.** Status is the header pill;
the knowledge-source count belongs to the Knowledge base tab; there is no
language row because there is no language field; and the knowledge-base tuning
controls (match strictness, include summaries, result format) are **gone**, no
longer sent upstream. Each was a row somebody had to read past.

- **Dirtiness is computed against the loaded value, never flagged.** Typing a
  character and deleting it leaves the form clean, because it is clean. A flag
  leaves Save armed with nothing to save, which teaches people to ignore it.
- **Only changed keys are sent.** The backend applies a partial update; sending
  the whole form would make every save a full overwrite and two people editing
  different fields a lost update. After a save the form re-baselines from the
  server's own response, so the screen and the backend cannot disagree quietly.
- **Save is disabled when clean, never hidden**, and is also disabled when a
  field the platform refuses empty (name, prompt) has been cleared — that is
  said on screen rather than discovered by pressing it.
- **Leaving with unsaved work is interrupted, from one place.** `lib/unsaved.ts`
  owns it: `beforeunload` for the browser, plus a capture-phase click guard
  that sees any in-app anchor before the router does. It is deliberately *not*
  attached to individual links — guarding the tabs while the "← Agents" link
  directly above them discarded silently is worse than no guard, because it
  teaches the reader the prompt is decorative. Navigations that lose nothing
  (a tab switch: same path, different query, component stays mounted) are not
  interrupted, for the same reason. The browser Back button cannot be
  intercepted this way and is not claimed to be.
- **A save that lands while the reader is still typing keeps what they typed.**
  `useDirtyForm.settle(next, since)` re-baselines to the server's response but
  preserves every key edited after the request went out. A plain reset here was
  a silent data loss with no error and no undo — the save is two upstream round
  trips, so the window is seconds.
- **Never on blur.** A prompt is long-form writing, and autosaving a
  half-written sentence is worse than not saving.

Fail-closed, and where each rule bites:

- **Empty and failed are different claims.** Every live tab owns its own
  loading, empty and error state (`tab-state.tsx`, `use-live-list.ts`). A 502
  renders as "the voice platform is temporarily unavailable" with a retry —
  telling a reader their agent has no documents when the platform is merely
  unreachable is a false statement about their agent, and they act on it. **A
  retry is itself a load**: `reload()` raises `loading` as well as clearing
  `error`, or the failed attempt's null rows fall straight through to the empty
  state and answer "nothing here" on the one path taken when the platform is
  known to be down.
- **A failed read never arms a destructive write.** "Change attached" is
  disabled while the attached dictionaries are unread: seeding that picker from
  an unread set shows every box unticked, and the upstream call is a
  set-replace, so saving would detach everything the agent had.
- **Unknown counts are not zero.** `term_count`/`char_count` of `null` render as
  absent, and a selection containing one says the budget total is a lower
  bound.
- **Absent values are shown, never hidden.** A field with no value renders
  `Not set`. A boolean the platform never sent reads `Not set`, never `No`.
- **Sync status is never optimistic.** An unknown state reads `Unknown`, not
  `Ready`; a failed source reads `Failed` and carries its reason.
- **A fact is stated once.** Rows that restated the header pill or another
  tab's contents were removed rather than left read-only — a fact stated twice
  will eventually be stated two different ways. Where a read-only field does
  remain, it says why; disabled and silent reads as a bug.
- **Destructive and replace actions confirm**, and the dialog stays **open** on
  failure — closing it makes the reader repeat the action to learn the reason,
  which on removal is the point (it names the campaigns still using the agent).
- **Remove means unassign.** The wording is "Remove from workspace" everywhere,
  and the dialog says the configuration is not deleted. There is no
  delete-upstream control in this app, not even a disabled one.
- Every fetch and every mutation response carries the workspace-currency check,
  so a response landing after a switch is discarded rather than painted.
  `useLiveList` carries it for the list it owns (`shownRef` for the path,
  `issuedRef` so a retry cannot lose to the request it replaced). **A tab that
  fetches anything else fetches it under the same guard, by hand** — the Tools
  tab's connection picker is the one that does. These tabs do not unmount when
  the agent or workspace changes, so an unguarded second request repaints the
  previous agent's data under the current one, and a picker populated that way
  writes another agent's connection id. Extracting an effect body into a
  `useCallback` so a retry can reuse it is exactly where the cleanup that used
  to carry the guard goes missing; carry the guard over deliberately.

Lists are `role="grid"`/`gridcell`, not `role="table"`/`cell`: every cell on
this surface can hold a link, a switch or a button, and the table pattern is
defined for static content. A row is never itself the link either — `role="row"`
on an `<a>` *replaces* its link role, so the only way into an agent would stop
being announced as a link at all. `RowLink` puts a real anchor in the first cell
and stretches it over the row, keeping both the whole-row target and the link.

Dialogs (`form-modal.tsx`): focus moves in on open (respecting a field that
asked for it), is trapped while open, and returns to the opener on close; the
page behind stops scrolling; and Escape, the ✕, Cancel and the backdrop all
route through one `requestClose`, so the unsaved-work guard covers every exit
or none of them.

Design: the panel-and-row system, the shared grid template between a list's
header and its rows, the uppercase letter-spaced column headers, the
switch/checkbox split by question asked, and the single dashed border on the
upload drop zone. All colour, radius, weight and typeface come from
`app/globals.css` — no new tokens were added for this surface, and none should
be. Full reference lock and decision ledger:
`docs/plans/2026-08-27-agent-editing-design.md`.

Components live in `components/agents/`: `panel`, `grid-list`, `switch`,
`writing-field`, `form-modal`, `confirm-dialog`, `sync-status-pill`,
`tab-state`, `use-dirty-form`, `use-live-list`, `agent-form`, `voice-picker`,
`tab-variables` (variables with provenance + lifecycle actions),
`transfer-destinations`, and one `tab-*.tsx` per tab.


### Writing a prompt that references variables

The prompt and greeting are edited in `components/agents/variable-mention-editor.tsx`
rather than a textarea. Typing `@` opens a list of what this agent can actually
reference; choosing one inserts a pill; `{{name}}` already in the field is
parsed into the same pills. **The wire format is unchanged** — what comes out
is plain text with `{{name}}` intact — so nothing downstream knows the control
exists. `@` is an authoring affordance and is consumed by the insertion; it can
never reach the API.

This exists because a placeholder naming something undeclared **is not an error
anywhere**. The platform renders it as an empty string, on every call, with no
validation error and no log line: `Hi {{name}}!` becomes `Hi !` forever. The
old field could not say that, and the old picker made it worse — it offered
only the agent's declared per-call variables, so a field a pre-call action
produced could not be inserted at all. The author typed it by hand, it resolved
to nothing, and the obvious fix (declaring it as a per-call variable) silenced
the warning without supplying a value.

#### What a placeholder resolves to

`lib/variables/registry.ts`, pure and tested without a DOM. Its whole job is to
avoid **naming the wrong source**: a confident pill is what stops somebody
looking further, so crediting a source that loses at call time is worse than
crediting none.

Every branch is ordered by the precedence the platform actually applies when it
assembles the call scope, not by what seems likely:

| Rank | Source | Pill |
|---|---|---|
| 1 | the whole result of an action (`{{lead}}`) | that action's colour, dashed |
| 2 | a platform key (`pre_call`, `pre_call_degraded`) | neutral |
| 3 | a field an action declares, flattened to the top level | that action's colour |
| 4 | a call-time field (`agent_name`, `session_id`, …) | neutral |
| 5 | a declared per-call variable | amber |
| 6 | nothing | dashed, `--danger`, "renders empty" |

Two rankings look arbitrary and are not. A **call-time field ranks below** an
action's declared column, because it is written first and the column overwrites
it — so an agent whose sheet maps a column to `agent_name` would otherwise get a
confident "Built-in" pill while the call renders the sheet value. A **platform
key ranks above** one, because those are written last. And the platform's names
exist *only when a pre-call action runs at all*, so on an agent with none they
are `unknown` rather than built-in.

`hook-unverified` is a third state, and collapsing it either way loses real
information: into `hook` hides genuine typos, into `unknown` flags every working
reference to a source that cannot enumerate its output. The backend says which
is which through `declares_fields` on the lifecycle-hook row. **Absent reads as
false**, i.e. "cannot confirm" — this app deploys ahead of the backend, and that
is the one direction that neither hides a typo nor paints working references
red.

`supplies` arrives with `expose_as` folded into it, so the flattened columns are
recovered by subtracting one from the other — which is what keeps `{{lead}}`
(the whole result, as JSON) distinct from `{{business_name}}` (one column).

**Colour never carries the meaning.** Action pills take a slot from the existing
`--chart-1..8` categorical palette — no token was added for this surface — but
their *text* stays `--text` whatever the slot, because that palette is checked
for fills rather than for type. What a pill means is in its tooltip; the
undefined pill is also dashed, so it survives without colour at all. The colours
arrive as inline style rather than utility classes, because Tailwind cannot see
a class it does not find as a literal, and because a node decoration *appends*
its class rather than replacing one — a coloured base class would tie and be
settled by stylesheet order.

#### What a save registers

`lib/variables/declare.ts`. On save, every placeholder that is flat, a legal
variable name, and resolves to **nothing** is added to `Agent.variables`. The
notice under the prompt and the payload read the same function, so the screen
cannot promise something the request does not do.

**This deliberately lives here and not on the backend.** The server sees no
lifecycle actions, so it would declare every flat placeholder — including the
ones an action already supplies, which converts a visible "renders empty"
warning into a confident per-call pill that nothing ever fills. Only this side
can tell those apart, which is why a `null` registry (actions unread) registers
nothing at all rather than guessing. On the **create** page there are no actions
*by construction*, so that caller passes a real empty registry: absent and empty
are different claims and only one is safe to act on.

The 200-variable ceiling is applied before the write, not discovered from it:
exceeding it fails the whole payload, so a plan that added its way past would
turn a prompt edit into a rejected save naming variables the author never typed.
What fits is registered and what did not is named on the page.

`variables` is sent **only when something is added**. The write replaces the
whole list, so carrying it on every save would rewrite the agent's variables
with a copy of themselves and overwrite anything added elsewhere since the page
loaded.

That guard narrows the window; it does not close it. `plan.variables` is
`[...agent.variables, ...added]`, and `agent.variables` is the backend's mirror
as it stood when `load()` ran — refreshed on a fifteen-minute timer and then held
for as long as the tab stays open. It is also **not** only the Instructions tab
that sends it: `save()` is shared by Settings, Extraction and Save & test, and
`plan.added` is non-empty on load for any agent whose stored prompt already
contains an undeclared placeholder. So a Settings-only save, with no prompt edit
and no notice on screen, carries a `variables` array built from a stale base.

**The backend closes it, and must keep closing it.** `unionWithUpstreamVariables`
re-reads the platform's list for that write and unions this list onto it, so a
name added elsewhere survives a save from here. The consequence to remember when
reading this page: **omitting a name from `variables` does not remove it.**
Removal is an explicit `null` (clear the list) or a full replacement sent
deliberately — there is no per-name removal UI, and the alternative was deleting
somebody's variable every time this page saved.

#### The cost

Static imports, unlike the Test panel's five. The editor is the primary control
of both pages — everyone who opens an agent lands on Instructions — so deferring
it would trade a second round trip for a placeholder nobody wanted.

First Load JS: **`/agents/[agentId]` 228 kB → 352 kB**, **`/agents/new` 144 kB →
274 kB**. The actions editor later took the agent page to **405 kB** — its
modals are static imports on the one tab that opens them, which is the same
trade the mention editor made and for the same reason. The four core nodes are named individually rather than taking
`StarterKit`, which ships headings, lists, quotes, code blocks and rules however
they are configured — about 25 kB of that difference. **If either number moves
by another hundred kilobytes, something else has become a static import.**

### Testing an agent from the browser

A **Test** button in the agent header opens a right panel and puts the reader in
a live WebRTC call with the agent on screen — the loop the surface exists for:
change a sentence in the prompt, press Test, hear the difference.

`components/agents/test-panel.tsx`, over the backend's
`POST .../agents/:agentId/test-session`. The session **spends credits at the
same per-minute rate a phone call does**, and two things on this surface follow
from that rather than from taste.

**A live session cannot be dismissed by a stray key.** Escape, the backdrop and
the ✕ all stop working while the microphone is open — `useModalFocus` is passed
`null` instead of `onClose`, which is the same rule the phone-numbers confirm
dialog applies mid-request. It matters more here: an accidental dismissal leaves
the reader unsure whether they hung up on a call that is still billing.

**The cap comes from the server.** `max_duration_secs` rides in the start
response and a wall-clock deadline is set from it, so the browser's timer and
the backend's gate cannot drift. A deadline rather than a decrementing counter,
because a backgrounded tab throttles timers and a counter would drift into
billing past the number the reader was told. The countdown appears only in the
last sixty seconds — one running for five minutes is a five-minute distraction.

**The button is on every tab, unlike Save**, which shows on the three form tabs
only. Tools, Knowledge base, Dictionary and Functions all change how the agent
behaves in a call, and a Test button that vanished on exactly the tab where a
knowledge source was just attached would read as the feature being broken. It is
disabled by the same `blocked` reason Save uses, from the same source, so the
two controls cannot disagree about whether the form can be written.

**It saves first, and refuses to proceed if the save failed.** The label reads
*Save & test* while dirty. `save()` returns whether the write landed and the
page's `onBeforeTest` **rejects** when it did not — a live call placed after a
failed save would test the stored prompt while the screen shows the new one,
which is the one outcome worse than not testing. `save()` also returns `false`
when the view is no longer showing the agent it was for: the write may well have
landed, but the question being asked is whether to open a session against what
is on screen.

**Pre-call variables are asked for before connecting**, when the agent declares
any. Without it, an agent whose greeting says `{{contact_name_hi}}` is tested
with an empty string in the middle of its first sentence — the platform
substitutes a missing variable as blank — and the reader concludes the greeting
is broken when what is broken is the test. Labels are the declared names
**verbatim**, never prettified: the reader is matching them against the
placeholders in their own prompt. A blank field is **omitted**, not sent as an
empty string; an absent variable and one explicitly set to nothing are different
requests.

**The orb** (`components/ui/orb.tsx`) is vendored from the ElevenLabs UI
registry (MIT) with **one local change, marked in the file**: its perlin-noise
texture is served from `public/orb-perlin-noise.png` rather than the upstream
CDN, because `useTexture` *suspends* — an outage on a host we do not control
would leave this panel showing a spinner forever while holding a live
microphone. Keep that change when updating the component.

It runs in `volumeMode="manual"`, driven by two Web Audio `AnalyserNode`s — one
on the local microphone track, one on the agent's. The component's `agentState`
mode animates a plausible orb from a sine wave, which is a decoration; reading
the real audio makes it an instrument, and the reader can see that the agent
heard them. `lib/audio-level.ts` owns the reading, out of the component because
it runs inside an animation frame sixty times a second and has two properties
worth pinning: silence is exactly zero, and nothing it returns ever leaves 0..1
— a NaN reaching the shader renders an invisible orb rather than an error.

**Five dependencies, all behind `await import()`**: `@pipecat-ai/client-js`,
`@pipecat-ai/daily-transport`, `three`, `@react-three/fiber`,
`@react-three/drei`. Together they are larger than the rest of the agent page,
and almost nobody who opens an agent presses Test. The check is the build's own
route table: `/agents/[agentId]` grew 21.5 kB → 25.7 kB when this landed, which
is the panel and not Three.js. **If that number ever jumps by hundreds of
kilobytes, something has become a static import.**

**`INSUFFICIENT_CREDITS` is overridden here**, not curated app-wide. The shared
sentence is about renting a phone number — right for that page and wrong on this
one, which is exactly the case `lib/errors.ts` describes. The four
`TEST_SESSION_*` codes and `AGENT_NOT_USABLE` *are* app-wide, because there is
one surface that starts a test and each means the same thing wherever it
appears.

**Everything is put down on unmount**, whatever the phase: the client
disconnected, the `AudioContext` closed, the audio element released. A context
left open holds the browser's microphone indicator on after the panel is gone,
which reads to the reader as the page still listening to them. Releasing the
session server-side is **best-effort and never shown as an error** — the session
is over either way, and the backend reconciles one whose end it never heard.

**Not in the panel:** transcript, extraction and recording. All three are on the
calls surface, and a second, worse copy of them here would be a surface that
disagrees with the first.

### App shell & notifications

The shell is a sidebar plus a slim chrome bar across the top of every page.
That bar holds the **notification bell** and nothing else — each page still
draws its own title block, and the bar is app chrome rather than a page header.
Its horizontal padding is `px-8`, matching the `px-8 py-7` every page uses, so
the bell's right edge lines up with page content rather than sitting 16px
closer to the viewport than everything below it.

The dropdown is `role="dialog"` with a label, **not** `role="menu"`: that role
promises arrow-key navigation and a roving tabindex, and requires every child
to be a menuitem, which "Mark all as read" is not. Escape returns focus to the
bell — dismissing from a focused row otherwise unmounts the focused element and
drops focus to `<body>`.

The bell shows the **active workspace only**. This is the claim most easily
broken and least reachable by hand, because switching workspaces does not
navigate: the component is never unmounted, so state left behind stays on
screen and a request for the workspace just left can resolve afterwards and
paint over the new one. Two mechanisms, both required — every piece of state
(count, list, errors, loading, open) is cleared when the workspace id changes,
and every response is discarded unless the workspace it was requested for is
still the one on screen.

`test/notification-bell.test.tsx` covers both, and covers them *separately*.
Worth knowing why that is spelled out: the polling effect also has its own
`active` flag, which is enough on its own to discard a stale count — so a test
built on the polling path passes whether or not the workspace guard exists, and
proves nothing about it. The guard is load-bearing on the paths that are not
effect-scoped (opening the list, marking read, marking all read), so that is
where it has to be tested. The check is that neutralising `isCurrent` to
`() => true` must fail a test; if it does not, the guard is untested however
many tests mention workspaces.

- **Polling, not websockets.** `GET …/notifications/unread-count` every
  `POLL_INTERVAL_MS` (60s), skipped while the tab is hidden and refetched
  immediately when it comes back, so the stale window is bounded by
  inattention rather than by the interval.
- **The badge fails closed.** A count that could not be loaded renders **no**
  badge — never `0`. Zero is a claim ("nothing new") that a failed request has
  no standing to make.
- **Empty and failed are different messages.** "No notifications yet" is a
  fact about the workspace; "Could not load notifications" is a fact about the
  request, and it offers a retry.
- Clicking a row marks it read optimistically, rolls back if the write fails,
  and follows `href` when there is one. **Roll back per id, never by restoring
  a snapshot of the list** — a snapshot also reverts whatever else happened
  meanwhile, so an unrelated failed write deletes notifications that arrived
  since, and two overlapping marks have the loser revert the winner. A failed
  mark is also *reported*, not only reverted: dots springing back with no
  explanation reads as a UI fault.
- Unread is a dot **and** hidden text inside the row, never colour alone. It is
  deliberately not an `aria-label`: a label *replaces* the accessible name, so
  labelling the row with its state and title makes the body and timestamp
  unreadable to a screen reader while a sighted reader sees all three.
- **Mark all as read** is hidden, not disabled, when there is nothing to mark —
  and "nothing to mark" is **the server's count**, not the fetched page. The
  page is fifteen rows; the count is the workspace. Gate on the page and a
  reader who has read the newest fifteen while older ones are unread sees `9+`
  with no control that can clear it, and so does anyone whose list failed to
  load. `hasUnreadOnScreen` is the fallback for the one case the count cannot
  speak to — the count request itself failed.
- `ADMINS_ONLY` rows never reach the browser for a `MEMBER` — the backend
  omits them. The UI does no scope filtering of its own and must not start.

### Calls surface

`app/(dash)/calls/page.tsx`, `components/calls/call-log-table.tsx` and
`call-log-toolbar.tsx` — the record of what this workspace's campaigns did,
over Pineyard's own tables (`GET .../call-log`, `GET .../call-log/:id`; contract in
`docs/plans/2026-09-29-campaign-insights-design.md` §3.3). **Nothing on this
page places a call.** It replaced a list walked out of the voice platform's
shared pool, which could not count, could not search and stopped at 2,000
calls; this one is paged and counted by the backend.

- **The URL is the state**: `page`, `q`, `campaignId`, `agentId`, `status`,
  `from`, `to`. A filter or search edit `replace`s and returns to page 1 (page 4
  of the old filter names nothing under the new one); turning a page `push`es,
  so Back steps through pages rather than leaving the log. **Clear** appears
  only while a search or filter is in force and drops them all in one edit.
- **Search is server-side, debounced 300 ms.** Filtering the rows in hand would
  answer "no matches" for a call that is simply on another page. The box holds
  its own draft; `committed` remembers what the URL last said so Back re-seeds
  the box without the box echoing it straight back.
- **The dates go out as instants**, not the bare day the picker shows: a bare
  `YYYY-MM-DD` is a UTC day to the API, which in IST starts at 05:30 local.
- **Page 1 polls every 12 s while the tab is visible**, and refreshes on
  returning to the tab. Older pages never poll — rows pushed down by new calls
  would change the set under the reader every twelve seconds. A poll shows no
  spinner, never collapses an open row, is skipped while another request is in
  flight, and a failed poll keeps the rows it has. **While any row is open the
  poll adds and drops no rows** — it refreshes the values of the rows on screen
  and nothing else. Replacing them let each new call push the open row down,
  and past fifty off the page, unmounting it with its recording mid-play. The
  log catches up on the first poll after the row is closed.
- **Only the newest listing response paints** (a sequence counter), and only
  for the workspace still on screen. A workspace switch clears the rows, the
  open rows, the fetched details and the pickers.
- **Status and Outcome are separate columns.** Every row carries its
  `disposition`, drawn with `DispositionBadge` (`dispositionLabel`, so
  `completed` reads *Conversation*), beside the status pill; the row detail
  repeats it and the lead bucket. Status alone reads every voicemail as a
  completed call. An outcome not reported yet is a dash in the table and a
  sentence in the detail.
- **One closed `<select>`, two groups: *Call status* and *Outcome*.** The
  statuses are this platform's own dial states (`queued`, `ringing`,
  `in_progress`, `completed`, `failed`, `abandoned`). The backend's `status`
  filter matches the status **or** `LOWER(disposition)`, so the outcomes are a
  filter it answers: `CANONICAL_DISPOSITIONS` less `completed` and `failed`,
  which under that OR are the same filter as the statuses of those names.
- **The search box promises only what `q` searches**: the contact's name and
  phone, the status, the outcome and the call's variable values. A business or
  city matches only when a variable carries it, so the placeholder does not
  name them.
- **The table is `table-layout: fixed` with widths in one `colgroup`.** An
  auto-sized table re-measures on every poll and shoves columns sideways under
  the reader's eye; long values truncate with the full text in `title`.
  Duration reads `In progress` for an in-flight status, never `0s` or a dash,
  and otherwise goes through the shared `duration()` (`2:05`), as the detail
  does.
- **The row is the control**: click, Enter or Space opens it, `aria-expanded`
  says which state, and a link or button inside never also toggles it. The
  detail (`GET .../call-log/:id`) is fetched on the **first** expand only and
  kept for the page's life — a ref, not the state, guards the fetch, so two
  clicks in one render cannot both request it. Two exceptions. A detail read
  while the call was in flight (`live` on the held state) is read again once a
  poll shows the row ended — quietly if the row is open, on the next open if
  not. And an open row whose call has ended but whose detail has **neither
  transcript nor summary** is read again on each poll, up to 15 times (about
  three minutes), because the listing flips to COMPLETED on the status update
  and the transcript lands later with the session's completion. A call that
  did not connect (`reason: 'not_connected'`) is never waited on. "Ended" is
  only what the **latest** listing says: a row kept on screen after newer calls
  pushed it off carries an old status, so it is treated as ended — waiting on
  its last "ringing" would wait forever. It renders the call's facts
  beside the shared `CallLogDetailPanel` (summary, themes, recording, transcript,
  "Open full call" to `/calls/[upstreamCallId]`); a failure says so with a retry.
- **Every payload field is optional and read guarded.** No `total` renders
  "Page X" with no "of Y", and Older is then offered only after a full page.

Five empty or failed renderings, five different facts:

| Rendering | What it asserts |
|---|---|
| `No calls yet` | a fact about the **workspace** |
| `No calls match that search.` / `No calls match these filters.` | a fact about the **search** or the **filters** |
| `No calls on this page` | a fact about the **page**, with the pager to get back |
| `The call log needs a newer server.` | a fact about the **deployment**: the backend does not mount the route. Express's HTML 404, which `useApi` reports as `INTERNAL_ERROR` with status 404 (`routeNotServed` in `lib/errors.ts`). No retry, and the poll stops. The backend's own JSON `NOT_FOUND` for a foreign filter is a different sentence. |
| An error, with a retry | a fact about the **request** — never "you have no calls". On a page past 1 it also offers **Back to page 1**, keeping the search and filters: `?page=99999999` is refused, and neither the retry nor Clear (which only appears for a filter) gets past it. |

`calls-table.tsx`, `call-filters.tsx`, `combo-filter.tsx` and the slide-over
`call-detail.tsx` described below no longer back this page. The first three
remain for the design labs; the slide-over is still how the campaign page opens
a call.

#### Colour on a status

`components/ui/status-pill.tsx` tints a pill by what the value means: connected
and the-answer-you-wanted are positive, didn't-connect and no-thanks split
between caution (amber) and negative (red), and a call still in flight gets its
own tone — a ringing call is not an outcome, and colouring it like one invites a
reader to act on a result that does not exist yet. `no_answer` is **amber, not
red**: nobody picking up is routine, and the carrier refusing the call is not,
so painting both red loses the distinction the two words exist to make.

Two rules hold the whole thing up:

- **Colour reinforces meaning, it never carries it.** The text is always
  present and never replaced by a dot or a bare swatch, so somebody who cannot
  separate the hues reads the word instead. Every tone is an existing token that
  already meets AA against `--bg` and `--surface`, and the fill is the same hue
  at low alpha so the text keeps its contrast.
- **An unrecognised value stays neutral.** The carrier vocabulary grows without
  this dashboard deploying, and misreporting a value *in colour* is worse than
  not colouring it: a reader scanning a list for red would act on the guess.
  Matching is case-insensitive, or `COMPLETED` beside `completed` reads as two
  different states.

#### Opening one call: the slide-over and the page

The list no longer opens a slide-over; its rows expand in place and link to
the page. The slide-over (`?call=<id>` on the campaign page) and the page
(`/calls/[id]`) remain:

- **The panel** is the quick look from a campaign's attempts. It survives a
  reload and can be linked, and its header links to the page.
- **The page** (`/calls/[id]`, keyed by the platform's call id — the log row's
  `upstreamCallId`) is the addressable one: a URL to paste into a ticket, the
  target anything linking to a call points at, with room for the timeline and
  details rail. A row with no `upstreamCallId` gets no link — `/calls/null` is
  a broken promise.

Both surfaces lead with **identity, then outcome, then the three numbers**:
the numbers dialled as the title, the status and disposition pills directly
under them, and Started / Duration / Credits in their own strip. Everything else
— agent, campaign, direction, answered-by — follows, and the carrier's own
account of how the call ended (hangup cause and source, billed duration) sits
last under *Carrier detail*. It is grouped, never hidden: on a failed call the
hangup cause is the most useful field on the panel. The earlier flat
twelve-row grid put the credits four rows down and made them
indistinguishable from carrier diagnostics.

An unreported field reads **"Not reported"** in the faint tone rather than
disappearing — hiding it makes "unset" indistinguishable from "does not exist" —
but quietly enough that a call with several of them does not read as mostly
absence.

The page lays out header, then recording and transcript in the main column with
variables, extraction, timeline and the call id in a rail beside them. **Every
panel loads and fails on its own**: a recording that cannot be authorised must
not take the transcript down with it. A 404 renders a not-found page saying the
call is not in this workspace — the likeliest way a shared link fails — with a
way back, and no "Try again", which on a 404 would be a lie.

#### The detail slide-over

- Agent and campaign are **names from the local mirrors**, linked to their own
  pages; unlinked reads `Not set`, never a bare id and never blank.
- **Speakers are distinguished by label AND alignment, never colour alone.**
  Agent turns are labelled and sit left, caller turns labelled and sit right, and
  an unrecognised role gets a third position rather than being assigned a side —
  putting a supervisor's words on the caller's side is a fabrication. The label
  is what a screen reader has; the alignment is the redundant cue for a reader
  who cannot tell the two backgrounds apart.
- **Copy-all yields `Speaker: content` per line**, which is what somebody
  pasting into a ticket wants; a transcript stripped of who said what is a wall
  of sentences nobody can act on. It is absent when there is no conversation.
- The panel **scrolls inside itself**, so an hour-long call does not push the
  details rail off the bottom of the page.
- **`components/calls/transcript.tsx` switches on a discriminated union.** The
  platform's transcript field is not always a transcript — a call that never
  connected sends an object describing the failure. Rendered loosely that
  becomes carrier diagnostics laid out as things the customer said. **No branch
  renders nothing:** still processing, did not connect, and no transcript are
  three different sentences, because the reader acts on each differently.
- Variables and extraction are shown when present and explicitly absent when
  not, following the rule the agents surface set.
- Every response is discarded unless **both** the workspace and the call it was
  requested for are still current. The panel is not unmounted between rows, and
  it is not unmounted on a workspace switch either — comparing only the call id
  let the same id under the workspace just left paint its numbers, transcript
  and extraction under the new one.
- **A row is opened by a real button in the first cell.** A `<tr>` with an
  `onClick` is reachable by pointer and nothing else, and opening a call is the
  only interaction this page has. The button's accessible name carries the row's
  own identity; `aria-current` marks the open one, since `aria-selected` on a
  bare `<tr>` is ignored.
- The panel claims `aria-modal`, so it keeps the promise: `useModalFocus`
  (`components/ui/use-modal-focus.ts`, shared with the phone-numbers confirm
  dialog) traps Tab, takes focus on open and hands it back on close.

#### The timeline and the charge

Both come from the local attempt this platform recorded when it dialled, and
both are absent for a call it did not dial — an inbound call, or one placed by
hand. **Neither absence is rendered as a zero or an empty list.**

- `timelineSource: 'none'` renders "no timeline was recorded for this call",
  because an empty list reads as a call that did nothing. `'attempt'` with no
  events is a third state — a dial recorded but not yet stamped, i.e. in flight.
- `billing: null` renders "not charged to this workspace". A `0` would assert a
  charge that came to nothing; the truth is that these calls are not billed to
  the workspace at all.
- `CallTimeline` tolerates the fields being **absent entirely**, not merely
  null. The dashboard and the backend deploy independently, so a dashboard that
  ships first receives a response without them, and a side panel must not take
  the whole call detail down.

#### The recording

The `<audio>` element points at **this platform's backend**, never at the voice
platform's storage. A media element cannot send an `Authorization` header, so
the page first mints a short-lived token from
`GET .../calls/:id/recording-token` and carries it as `?token=`. That token is
signed by the backend, scoped to one workspace and one call, and expires in two
minutes.

Minting is best-effort and separate from the detail fetch: a recording that
cannot be authorised must not take the transcript down with it, and the detail
renders as soon as it arrives rather than waiting on the mint. A playback
failure is **reported**, not swallowed — a player that silently refuses to
start reads as a broken browser and the reader retries the wrong thing.

**Expiry is the ordinary case, not the exceptional one.** Two minutes is
shorter than the time it takes to read a transcript, so the usual path is that
the token is already dead when somebody presses play; seeking has the same
shape, since the backend advertises ranges. None of that is a fact about the
voice platform and none of it may be reported as one. So the **first** failure
against a recording renews silently and restores the position it was at — a
token dying forty minutes into an hour-long call must not send the reader back
to the beginning. Only a failure that survives that renewal is shown, and the
renewal flag is deliberately not reset when the token changes: the renewal is
what changes the token, so resetting it there would put a recording that is
genuinely gone into a loop minting credentials for audio that never arrives.
Only an explicit "Try again" spends another.

The player is a **styled shell around a native `<audio>`** — the element does
the decoding, buffering and range requests; the shell owns play/pause, seek,
elapsed/total and playback speed (1x/1.25x/1.5x/2x), because the browser's
default chrome carries no speed control and looks like nothing else on the page.
`playbackRate` is re-applied on `loadedmetadata`, or a renewed token silently
returns a reader from 2x to 1x. A duration the media has not reported renders
`—:—` and disables the seek bar rather than showing `Infinity:NaN`, which a
live-transcoded recording produces until it becomes seekable.

**Download is offered**, because the signed scheme permits it: it is the same
request the player already makes, carrying the same token. It is absent until a
token exists rather than present and broken.

**Telephony only.** The platform exposes no way to list browser sessions, so a
test taken from an agent's **Test** panel does not appear in this history — its
charges show on billing instead. Said on the page itself, not only here: a
reader who cannot find the call they just placed from that panel would otherwise
conclude the history is dropping calls.

#### The actions that ran around a call

`components/calls/call-actions-panel.tsx`, under the transcript on
`/calls/[id]`, over `GET .../calls/:id/actions` (backend `feat/actions-api`
Task 7). An agent that writes a row to a sheet before every call and mails a
summary after leaves no trace anywhere else on this surface, so the question
*did the sheet get written* had no answer on the page that answers every other
question about the call.

Runs are grouped by the stage prefix the platform stamps onto `fn` — *Before
the call* for `pre_call_*`, *After the call* for `post_call_*` — and each row
reads `name-from-fn · status pill · latency · error`. A group with no runs in
it draws no heading: a heading over nothing reads as an action that ran and
produced no row.

**A stage this build cannot read gets a third group, never a filter.** The
platform's vocabulary grows without this dashboard deploying, and a run dropped
on the floor would vanish from a panel whose entire claim is *this is what
ran* — the quiet version of the empty-list lie. Function names are the same
story: a `fn` outside the five this build knows prints humanised rather than
not at all.

**Three ways to have nothing to show, three sentences**, and collapsing any two
states something false about the customer's own integration:

| Rendering | Asserts |
|---|---|
| rows | these actions ran |
| `This call was never placed, so no actions ran.` | a fact about the **call** — there was nothing to run around |
| `No actions ran around this call.` | a fact about the **actions** — the call ran and none fired |
| an error, with a retry | a fact about the **request** — never an empty list |

`reason: 'not_placed'` is the only thing that can tell the first two apart, and
it is why the payload is an envelope rather than a bare array. The other
sentence on a call that was never dialled sends an operator to debug a Sheets
connection that was never reached.

Four rules that look like details and are not:

- **The error branch renders before the rows, and that ordering is
  load-bearing.** A failed reload leaves the previous call's runs in state, and
  drawing them under the new call attributes one call's integration log to
  another. A retry is itself a load — `loading` is raised as well as `error`
  cleared — or the failed attempt falls straight through to "no actions ran".
- **A run the platform did not time prints no duration.** Never `0 ms`, which
  asserts an action that returned instantly.
- **`SKIPPED` reads *Skipped: <reason>*.** A skip is a configured stand-down —
  the action was told to hold off when a value it needs is empty — and rendered
  as a failure it sends somebody hunting a fault that is not there. The pill is
  muted for the same reason.
- **The panel loads and fails on its own**, like every other panel on this
  page. These rows come from the platform's log store over a second hop, and a
  slow or pruned window must not hold the transcript behind a spinner.

`runs` is optional on the type for deploy skew — this app ships ahead of the
backend that serves the route, and an absent field reads as "nothing to show"
rather than taking down a page whose transcript loaded fine.

The header links to `/agents/:id?tab=variables`, the surface that owns these
actions, and is withheld on a call carrying no agent rather than pointing at
`/agents/null`.

`StatusPill` carries the six action-run statuses (`OK`, `SKIPPED`,
`RATE_LIMITED`, `UPSTREAM_ERROR`, `DENIED`, `MISSING_REQUIRED_FIELDS`) as a
third vocabulary beside call status and disposition. They share no word with
either, which is what lets one map hold all three.


### The campaign lifecycle

`lib/campaigns/lifecycle.ts` decides what a status may be asked to do;
`components/campaigns/lifecycle-actions.tsx` decides what happens around the
click. Three rules the map holds, pinned by `test/campaign-lifecycle.test.ts`:
**exactly one forward action** ever (two would ask the reader to choose with
nothing on screen to choose by), **delete in every status** including RUNNING
(the API accepts it, and a campaign nobody can delete while it is live is one
nobody can clean up after), and **complete only on STOPPED**, which is the only
status the API accepts it from.

Everything else is absent rather than disabled. The one exception is a primary
blocked for a stated reason — no agent, or no contacts — which keeps
`aria-disabled` and a sentence below the header, because `disabled` drops the
button out of the tab order and a screen-reader user then never hears why.

- **A confirmation says what the label cannot.** Stop skips the rest of the
  queue and names Pause as the alternative; Delete on a live campaign reads
  "Stop and delete"; Mark complete says it only relabels and that the campaign
  still will not take new contacts.
- **Every refusal reloads the campaign.** A lifecycle 409 means our copy is
  stale, so the buttons on screen describe a campaign that no longer exists in
  that state. Without the reload the obvious next action is the same click for
  the same refusal.
- **The server's sentence is what is shown**, through
  `lifecycleMessage`, which passes the dialer's own codes through
  `userMessage` as overrides. Each names the one thing to fix and several carry
  a count only the backend has. `INSUFFICIENT_CREDITS` *must* be in that set:
  the app-wide map curates it for renting a phone number, so without the
  override a refused Start tells the reader they cannot afford a DID they never
  asked for. It still renders with the billing link.
- **The schedule is a sticker, not a second menu entry.** With a start booked,
  the menu drops Schedule, the sticker offers Cancel schedule, and the primary
  reads "Start now" — "Start" beside "Starts tomorrow at 10:00" reads as the
  thing that is already going to happen. A `scheduleError` on a draft with
  nothing booked renders as a danger line quoting the reason: a campaign that
  silently did not run is indistinguishable from one nobody scheduled.
- `ConfirmDialog` gained an optional `messageFor`, which is how a surface
  curates codes the app cannot agree on without rewording them app-wide.

### Live campaign progress

**The Overview tab is the report; the Stats tab is gone.** Its dialer banner,
its account figures and its attempts feed all moved into
`app/(dash)/campaigns/[id]/overview-tab.tsx` — "how is it going" and "why is it
not calling" are one question an operator asks in one breath, and answering it
across two tabs made the second one the tab nobody opened. The configuration
form it replaced became the Settings tab's draft shape (below) and is deleted
here; its timezone-seed test moved with the rule rather than being rewritten.

The Overview shows what it always showed, plus what the dialer is doing right
now: calls in progress against the campaign's own limit, the account's lines
against its allotment, spend so far, and the attempts feed.

#### The metric strip, and the two panels that replaced the bar

The strip is **the size of the job, the dialing it took, what is happening this
second, and when it ends**: total contacts, total calls, in flight, projected
finish. The fourth is conditional, so the strip is genuinely three wide on a
campaign with no honest projection.

**Every tile carries a caption naming the span its number covers** — *uploaded
so far*, *placed so far*, *as of now*, and the day the projection lands on (*on
5 September 2026*). They are not decoration: three lifetime totals and one
instantaneous reading sit in one row of identical 20px numerals, and nothing in
a numeral says that 57 accumulated over four days while 3 will be a different
number a minute from now. A reader who takes the third tile for a lifetime
figure concludes the campaign has barely dialed anybody.

**`In flight` is back by explicit product request, and the duplication it
creates is known and intended.** The tile was removed once, and that removal was
right about the defect it found: the figure came from `outcomes.inFlight` —
contacts mid-JOURNEY, so every retry cooling down and every booked callback was
in it — and on a 500-contact campaign it read 343 while three telephones were
ringing. It reads `dialer.inFlight` now, which settles WHICH number it is. What
that does not settle is that the number is stated twice on one screen: the
account-figures block below draws the same `dialer.inFlight` as **Calls in
progress**, against the campaign's own cap. That block keeps the denominator and
so remains the fuller reading — a bare 3 is not a pace anybody can act on, where
"3 of 10" is — and the tile is that figure put where a reader who scans the
strip and nothing else will meet it. If the two ever have to say different
things, the tile is the copy to change.

**The tile reads `stats.dialer?.inFlight ?? null`, and that is not fussiness.**
Read through as `stats.dialer.inFlight`, an older `/stats` took the whole strip
and with it the tab down with a TypeError — the strip renders above everything
else on the tab — and an `=== undefined` guard waves the explicit `dialer: null`
JSON can send straight through into the same read. `CampaignStats` types the
block as always present and the wire has never agreed, so the tile annotates its
own local `number | null` rather than trusting inference, which would take the
type at its word and then refuse the absent branch. The account-figures block
guards by truthiness, which covers both shapes.

**Total calls counts attempt ROWS**, not `CampaignContact.attempts`, which
counts retries CONSUMED — the first dial does not increment it and neither does
a callback, so that column undercounts every contact by at least one.

**The projection carries a meridiem and the day it lands on.** A bare `07:32`
is the one time of day an operator cannot act on: morning and evening are the
difference between a campaign that finishes before they leave and one that does
not. The coarse duration it replaced ("over a day") answered "which day" only
by refusing to. `formatClock` assembles from `formatToParts` rather than taking
a whole `toLocaleTimeString` string, because the space before the meridiem is a
narrow no-break space in some ICU builds and an ordinary one in others — so a
pinned string would pin the reader's ICU version too. It emits the parts **in
the order ICU returned them** rather than as `hh:mm MERIDIEM`: that order is an
en-US rule, and imposing it formatted in the reader's locale and then overrode
it — ja, zh and ko put the marker first, so those readers got `9:05 午前` for
what their own clock writes as `午前 9:05`.

`components/campaigns/metric-strip.tsx` over `lib/campaigns/pace.ts`, and
`components/campaigns/contact-placement.tsx`.

**The detail page no longer draws the outcome bar.** The bar
(`components/campaigns/outcome-bar.tsx`) partitions the roster, and that is what
it cannot do honestly here: a goal campaign re-arms every successful
conversation back to PENDING, so a partition drawn from the campaign's
settled-only `outcomes` counted 30 of one campaign's 126 dialed contacts and
reported the other 96 as never touched. The better the campaign performed, the
worse the page made it look. **The list draws the connect ring instead**, for a related reason and with a
better answer — see *The list's outcome, progress and retry columns*.
`outcome-bar.tsx` is now reachable only through that cell's deploy-skew
fallback.

In its place, two panels that **deliberately do not sum to each other**, both
read from `/stats`, which the page was already fetching. No new endpoint:
`/stats` already sent zero-filled `byStatus` and grouped `dispositions` with **no
status filter**, and the page was ignoring both in favour of the aggregate.

- **Where contacts are** partitions the roster. Its one deviation from the
  status enum is the point: PENDING is split into *Not called yet* and *Waiting
  between calls*, from `stats.waiting`, because PENDING means two unrelated
  things and reading it as one number is what made a working campaign look
  idle. QUEUED and CALLING are one row — two moments of the same thing.
  **Absent `waiting` renders one row, not two invented ones**: an older backend
  sends neither half, and guessing would report every cooling-down contact as
  one nobody has ever rung. Its **caption follows the rows in both
  directions**. Goal-conditional, off `hasGoal(campaign)`: `betweenCalls` is
  `attempts OR callbackCount OR followUpCount`, and on a goal campaign the
  third counter is the commonest of the three, so a caption naming only
  cooldowns and callbacks mislabels exactly the population the panel exists to
  stop mislabelling. And split-conditional: with no `waiting` there is no
  "waiting between calls" row on screen, so the fallback caption names what the
  one row conflates instead of defining a term the reader cannot see. Both
  captions share one clause list, or the two states drift into describing
  different reasons for the same contacts.

  It also carries **the Overview's unconditional link to the Queue tab**. The
  page's only other one sits inside the retry card's goal-conditional sentence,
  so this is the whole route on a campaign with no goal — the regression that
  deleting the old card's caption introduced.
- **How calls landed** counts every contact that has ever been dialed, from its
  most recent call, in the tier order `presentation.ts` holds. It is routinely
  several times the settled rows beside it, and its caption says so rather than
  leaving a reader with two figures that will not reconcile. Zero rows are
  dropped; an outcome outside the nine renders itself; `settledUnknown` gets
  the last row, labelled **"Another outcome"**. Not "Outcome not recorded":
  `/stats` drops the null dispositions before summing the leftovers, so every
  contact in that figure was dialed and did report something. The
  identically-named `CampaignOutcomes.settledUnknown` on the list means the
  opposite — settled with a null disposition — and that one *is* "Outcome not
  recorded". Two fields, one name, two meanings; both type docs say so.

Neither panel carries colour. The bar earned its palette by being a proportion;
two plain definition lists are the drawing that says these are not shares of one
another. Both take a **named slice** of the payload rather than the whole of it
(`Pick<CampaignStats, 'byStatus' | 'waiting'>` and
`Pick<CampaignStats, 'dispositions' | 'settledUnknown'>`), the shape
`RetryPolicyDetail` and `DialerNote` already use.

**Every section of the Overview is an `h2`, from `Panel`/`PanelHeader`.** The
page's `h1` is the campaign name on `page.tsx`, so `h2` is the level; the tab's
local `Card` — a second definition of `Panel` down to the class list — is gone.
It rendered identically, so a mixed outline was invisible on screen and only a
`getAllByRole('heading')` assertion catches it regressing.

Four claims about the strip worth holding onto:

- **Projected finish is rendered only when it is honest** — RUNNING, started, a
  minute of elapsed time, something settled and something remaining — and its
  absence is the rendering for everything else. Never "unknown", never a dash:
  a strip where one figure reads unknown invites the reader to wonder what
  broke. What it carries beside the clock is the DAY it lands on, not a coarse
  duration — see the meridiem note above.
- **The grid lays down one track per figure drawn**, and this is the one place
  on the surface where a Tailwind class is asserted in a test rather than the
  rendering. The strip is `gap-px` over a container whose background paints the
  gaps, so a column with no tile in it is not empty space — it is a grey
  rectangle the width of a tile, sitting where a figure should be. Fixed at four
  tracks while the fourth renders conditionally, that rectangle was permanent on
  every paused campaign, which is exactly the campaign an operator opens to find
  out what went wrong. `TRACKS` maps the count to a literal class (Tailwind
  cannot see one it does not find spelled out), and an odd count also spans its
  last tile across the two-column mobile row, which has the same hole.
- **No dials figure is computed off the aggregate.** `N dialed` and `% of
  dialed` were removed rather than moved: both came from the settled-only
  `outcomes`, so the strip printed "30 dialed" above a panel listing ninety
  conversations — two numbers about dialing that disagree on one screen are
  worse than one. **`Total calls` is the dials figure that replaced them**, and
  it is safe where they were not because it does not come from the aggregate at
  all: it is `/stats`'s `totalAttempts`, attempt ROWS over the campaign's life,
  counting CALLS where every other tile counts contacts. Emphatically not
  `CampaignContact.attempts`, which counts retries CONSUMED — the first dial
  does not increment it and neither does a callback — so summing that column
  undercounts every contact by at least one.
- **`In flight` is the dialer's number, and the test pins which one.** The
  paragraph above has the reasoning; what
  `test/campaign-overview-tab.test.tsx` holds is the fixture that can tell the
  two candidates apart — `dialer.inFlight` at 3 against `outcomes.inFlight` at
  343 — so an assertion cannot pass on the wrong source. The same block pins
  that every tile carries its caption, and that a payload with no dialer block,
  in either absent shape, renders the strip with the tile reading *Not
  available* rather than throwing.

**`Reached a person` is gone from the strip, and `/stats`' `reached` is now the
Analytics tab's field alone.** The tile took three revisions to become honest
and was then removed by a product decision about which four figures this strip
carries — not because the count was finally wrong. The history is kept because
the field is still published and the next surface that wants the sentence will
meet all of it: off the campaign's settled-only aggregate the tile said "reached
30" four inches above a panel listing ninety conversations; summing
`DISPOSITION_TIERS.reached` over `stats.dispositions` fixed that and made the
tile agree with `HowCallsLanded` by construction — which turned out to be the
next bug, because those groups key on each contact's **last** dial, so a lead
that spoke and was later followed up into voicemail left the tier and the
headline figure FELL while the campaign kept working.

The backend counts contacts with **at least one attempt that reached somebody**
and publishes it as `reached`. **Nothing on the Overview reads it.**
`lifetime.reached` on the analytics report is the same count from the same
filter, and the Analytics tab's *Contacts reached* tile is the one surface that
renders it; `CampaignStats.reached` keeps the field and its doc comment says
which surface that is. The test pinning the strip's tile as not being the tier
sum went with the tile — what `test/campaign-overview-tab.test.tsx` still holds
is that neither contact panel is derived from the other.

**"Not available" appears on exactly two of the four tiles, and the restraint is
still the point.** `Total contacts` cannot reach it — the roster count is on the
campaign itself, so no payload can lack it — and the projection expresses its
own absence by not rendering a tile at all: `campaign.outcomes` can genuinely be
missing, and it disappears rather than reading "unknown". The two that can are
`Total calls` and `In flight`, for the same reason: `totalAttempts` and the
whole `dialer` block postdate the tiles that draw them, so a dashboard deployed
ahead of its backend is handed a `/stats` without them. Each reads *Not
available* rather than a zero claiming the campaign has placed no calls, or has
nothing on the phone this second. Read `?? null` and never `=== undefined`,
which waves an explicit `null` through into the `toLocaleString` after it. **The
caption is withheld with the figure**: *as of now* over *Not available* dates a
reading nobody was given. What must NOT acquire a fallback is `byStatus` or the
nine `dispositions` — `/stats` seeds both before it reads a row and sends them
unconditionally, so defending against their absence reads as evidence it can
happen. `waiting`, `totalAttempts` and `reached` are the optional fields on
`CampaignStats`, because those are the ones mid-rollout; `dialer` is typed
required and is the one shape the type gets wrong.

**The aggregate survives on this page for `Projected finish` alone**, and
deliberately: pace asks how much of the *roster* the campaign is finished with,
and settled-only is the honest input for that question. A goal campaign's
projection being conservative is a property of goal campaigns, not a defect.

The tier tokens (`--outcome-*`) live in `app/globals.css` in pairs. The plain
one fills a segment or a dot; the `-ink` one is text and meets AA against `--bg`
and `--surface` alike. Using a fill as text is the mistake the pair exists to
prevent — `#059669` reads at 3.7:1 on white, which is a swatch, not a word.

#### The funnel

`components/campaigns/campaign-funnel.tsx` over `lib/campaigns/funnel.ts`, as a
panel right under the metric strip and as one line under the ring on each list
row ("1,191 added → 1,189 dialed → 540 connected → 311 won"; not on an
INBOUND-only row). **It adds no definition of its own** — every stage is a
number the page already shows somewhere, named:

| Stage | Source |
|---|---|
| Contacts added | `rosterOf(campaign)` — the strip's Total contacts |
| Dialed | `connect.connected + connect.notConnected` — the ring |
| Connected | `connect.connected` — the ring |
| Qualified | `leadBuckets.bucketed` — on the list, from the shared `GET …/campaigns/lead-buckets` readout (the rows arrive with `?include=outcomes` and carry no `leadBuckets`); on the Overview, `stats.leadBuckets` |
| Won · *names* | `leadBuckets.won`, same source, only when `wonBuckets` is set |
| Top bucket | the first `wonBuckets` entry's chip, only with two or more won buckets |

Each stage prints its share of the stage above and what that step lost —
"dropped" from Connected on, but **"not yet dialed" on the Dialed stage**
(`remainderWord` on `FunnelStage`): the contacts between Added and Dialed are
the ones the dialer has not reached yet, and a RUNNING campaign a third of the
way down its list must not read "834 dropped" over 834 people waiting their
turn. **Qualified can exceed Connected**: the bucket readout counts removed contacts
and inbound-only reaches, `connect` does not. That stage prints neither a
percentage nor a (negative) drop-off, draws no wider than the stage above, and
a caption says why. No `connect` (older backend) renders no funnel at all; no
bucket readout ends it at Connected; no bucket key or no won buckets end it
early **with a sentence naming the setting**, never a zero stage. On the list
the readout lands after the rows, so each line reads to Connected first and
grows to Won when the chips beside it appear — the line and the chips read
`leadBuckets?.[campaign.id] ?? campaign.leadBuckets`, one source, so they
cannot disagree.

The detail header's "N contacts" is `rosterOf` too (it was `contactCount`,
which keeps removed contacts — 1193 above a tile reading 1,191). An
INBOUND-only campaign keeps `contactCount` as "N enrolled".

#### The list's outcome, progress and retry columns

`components/campaigns/outcome-cell.tsx`. The Outcome column draws
`outcomes.connect` as a **ring** (`components/campaigns/connect-ring.tsx`):
Connected, Not connected, and — only while there are any — Not dialed yet.

**It replaced the disposition bar because the bar answered a different question
and was read as this one.** The bar partitions the roster by where each contact
stands *now*, so a lead that had a real conversation and was re-armed for a
follow-up left the reached tier and reappeared under "In flight". On the
September Touchbase campaigns that printed **"1042 in flight · 450 reached a
person"** on a row whose own Leads chips summed to 1114 — two figures, both
defensible, and no way for the reader to tell which was lying. `connect` counts
the call a lead took rather than the state it ended in, so it cannot fall while
the campaign works, and it agrees with the Leads column and the Overview strip
by construction.

Three things the ring holds:

- **"Not connected" never swallows a contact nobody has rung.** That is the
  whole reason for a third slice; without it a campaign on its first morning
  would report its entire list as people who had refused. The pale slice
  disappears on its own once everybody has been dialled, so a campaign in flight
  shows exactly the two categories it is judged on.
- **The ring never speaks alone.** Every slice carries its word and its count
  beside it, the ring carries the sentence it makes as its accessible name, and
  the legend under the table glosses each word once — "not connected" reads as
  *we have not got to them yet* unless something says otherwise.
- **The bar survives only as the deploy-skew fallback.** This app ships on
  Vercel ahead of the backend on Render, and a build in front of a backend
  sending no `connect` cannot invent the split out of the dispositions it does
  have without printing the very figure this replaced. It falls back to the
  older, honestly-captioned bar instead. Delete that branch, and
  `outcome-bar.tsx` with it, once every backend in production carries `connect`.

**The Contacts column renders `rosterOf`, not `contactCount`.** That counts every
`CampaignContact` row including the ones an operator removed, while the ring and
the progress fraction both partition `totalContacts`, which a removal
decrements — so the same row printed **Contacts 1500** beside **456/1498**, both
true and together unreadable. One roster per row, and it is the one the figures
beside it are drawn against.

Progress stays a fraction rather than a percentage, which at small n rounds two
very different campaigns to the same number and cannot be checked against the
contacts column beside it. The Retries column is the first to go on a narrow
screen — it is the only one describing configuration rather than what has
happened.

**Every state gets its own sentence** (`components/campaigns/dialer-state.tsx`).
A reader acts differently on "top up your credits" than on "it is 11pm and this
campaign only calls in the morning", so collapsing any two of these would be
telling somebody to do the wrong thing, or nothing:

| State | What it says |
|---|---|
| dialing switched off | this deployment does not dial at all |
| paused | check notifications for why, then resume |
| window **closed** | outside its hours, and when calling resumes |
| window **incomplete** | not a window; set both times and a zone |
| account at its allotment | all N lines in use across every campaign |
| campaign at its limit | N simultaneous calls; raise it in Settings |
| allotment of zero | no lines allotted — a stop, not a queue |
| dialing normally | **nothing**. A banner on a healthy campaign trains the reader to ignore banners. |

Three of those are worth their own note. **Closed is not incomplete**: the
first is the campaign working exactly as configured and carries when it
reopens, the second is a window the backend pauses on, and a reader told to
"wait for the window" on the second would be waiting for a campaign that has
stopped. **Zero lines is not a queue** — nothing will free up, because nothing
was allotted. And the **account** limit is reported ahead of the campaign one
when both are reached, because raising the campaign's limit would not place one
more call.

**Polling is slow on purpose** — ten seconds, and only while the campaign is
RUNNING. These numbers move on the order of a call's length, and a completed
campaign's do not move at all; a faster refresh spends a workspace's request
budget redrawing the same integers.

**Every response is discarded unless both the workspace and the campaign it was
asked for are still current** — the rule the calls slide-over already keeps.
Comparing only the campaign id let the same id under the workspace just left
paint its numbers under the new one.

A failed refresh **keeps the last numbers and says they may be stale**, rather
than replacing them with a spinner. A stale figure is still a figure; a spinner
over numbers that were nearly right is not an improvement.

### The attempts feed

`components/campaigns/attempts-feed.tsx`, reusing `components/calls/format.ts`
and `StatusPill` deliberately. Two formatters for one value is how `0:45` on
one page becomes `45s` on another and a reader wonders whether they are looking
at the same call.

- **Status and Outcome are separate columns**, the rule the calls table already
  holds: voicemail is a *disposition*, so a table showing only Status reports
  every voicemail as "completed".
- **`ABANDONED` renders as "No outcome reported"**, never "Failed". The call may
  well have happened; what is true is that we never learned how it went, and a
  reader must not be told their contact did not answer when nobody knows.
- **A shortfall renders as `N unpaid`**, not as a bare amount. The number is
  what was *owed and never taken*, and showing it alone would tell the reader
  they had been charged.
- An error renders as an error with a retry, never as an empty list — "no calls
  yet" and "we could not find out" are different statements about the reader's
  own data.

### Why a campaign will not start

`start` and `resume` now refuse for six distinct reasons, and the API's message
names the one thing to fix in each case. The page shows it verbatim rather than
rewording — two copies of a sentence drift, and the backend is the one that
knows which gate failed.

The single exception is **`INSUFFICIENT_CREDITS`**, which is the only refusal
whose remedy lives on another page: it renders with a link to
`/settings/billing`. Every other one names something editable on the campaign
itself.

### The contacts tab, the add panel and the CSV importer

`app/(dash)/campaigns/[id]/contacts-tab.tsx`,
`components/campaigns/add-contacts.tsx`, `csv-upload.tsx`,
`csv-column-mapper.tsx` over `lib/campaigns/csv-import.ts`.

**Every row answers "what happens to this person next", never the raw status**
(`deriveContactState`). `PENDING` covers a contact nobody has dialed, one
cooling down between retries, and one promised a call at four o'clock, and
those three want three different things done about them.

The add panel's gate is **`stoppedAt`, not the status** — `complete` relabels
a stopped campaign, so a status-keyed gate would offer the uploader again one
menu click later, and the refusal arrives as a 400 after a full CSV parse and
a column mapping.

- **One way in: a CSV.** The panel used to offer three — pick from the library,
  add everyone carrying a tag, upload a file — with the picker open first.
  Nobody assembles a campaign by ticking twenty-five boxes at a time out of a
  library of unnamed numbers, and the mode sitting open made that look like
  what the tab was for. The endpoint still accepts `contactIds` / `tagFilter` /
  `{ selectAll, search }`; this app sends none of them.
- **The roster has a search box, and it searches phones the way people write
  them** (`?cq=` on the URL, `?search=` to the API). Digits are pulled out of
  the query server-side and matched as a substring of the stored E.164, so
  `9320333688`, `93203 33688` and `+91 93203-33688` are one search, a leading
  trunk zero is tried both ways, and a remembered fragment is a search of its
  own. Nothing is matched client-side: a second matcher would be a weaker one
  that disagrees with the one answering. It commits on a pause in typing (350ms)
  or at once on Enter, and resets the page — page 4 of the old roster names
  nothing under the new one.
- **Attempt pips count a booked callback as a call spent.** A contact reached
  on its first call who asked to be rung back is still PENDING with `attempts`
  at 0 — the row used to read "Callback booked" beside "0 calls used", which is
  the one thing we know for certain is false.

#### The mapping is a rewritten header row

**The upload endpoint infers everything from header names and takes no mapping
parameter.** It lowercases each header, treats `phone`/`name`/`email`/`tags` as
contact columns and keeps every other non-empty column as metadata under that
header. So the mapper expresses its choices in the only language that endpoint
speaks: `serialiseMappedCsv` **rewrites the header row** before the file is
sent. Nothing on that table is a preference the server will ignore, and the
file that lands is one the operator could have saved themselves.

The sample column — three real values from their own file, immediately left of
the dropdown — is the point of the table. A variable mapping typed into a
settings box with the CSV nowhere on screen is a typo nobody sees until a live
call renders an empty prompt token.

`csv-import.ts` deliberately **does not validate phone numbers** and **does not
re-derive the default country**. The server validates with libphonenumber's
full metadata, which is not a dependency of this app; a second, weaker
validator would disagree with the server on exactly the rows an operator cares
about. Only the pure and exact checks are mirrored (a blank cell, the backend's
own format shape); everything else is reported afterwards from the server's own
`invalid[]`.

#### The sample file

**A "Download sample CSV" beside "Choose file"**, from `buildSampleCsv` in
`lib/campaigns/csv-import.ts`. It exists because `matchVariables` matches a
variable **exactly** — that is the rule above and it is right — so an operator
who does not already know the agent's declared names cannot build a file that
auto-maps, and nothing else on this tab names them.

`phone`, `name`, one column per declared variable, **header row only**. Built in
the browser from the agent the panel already reads for the mapper and from
`campaign.variableMap`; there is no route, so no deploy skew for information
already on the page.

Header-only is the honest shape: uploaded unedited it never reaches the server —
`parseCsv` throws `NO_ROWS` and the dialog says so. A placeholder row would have
travelled and come back as `1 rejected`, blaming the operator's file for a value
this app put in it.

Three header rules, each a claim about what the next upload does:

- **A variable the campaign already maps is headed with its saved storage key**,
  not its name. `matchVariables` replays the saved map before consulting the
  agent, so the upload reproduces the entry verbatim and stage two's PATCH is a
  no-op. Emitting the name *adds* a second key for the same variable, leaving
  `cust_name → customer_name` and `customer_name → customer_name` both live and
  the older one resolving against no metadata on every later file. A mapped
  variable the agent does not declare is excluded — `Agent.variables` is the
  dial's allow-list.
- **A variable named for a contact field shares that field's column.** Two
  columns headed the same way is a file `duplicateHeaderColumns` flags as the
  operator's own fault for something this app wrote. The variable loses the
  mapping there and no header could have won it: anything but its own name
  fails the exact match.
- **The sample holds the `email` and `tags` guess slots, and only when it must.**
  The contact-field pass is FUZZY — `GUESSES.tags` holds `labels` and `segment`,
  `GUESSES.email` holds `mail` and `emailaddress` — so a variable so named is
  claimed as a contact field, `serialiseMappedCsv` rewrites its header to `tags`,
  and the value lands on the contact instead of in the prompt, silently, on every
  call. The holders are emitted **ahead** of the variable columns, since the pass
  claims the first column matching a field. **This is also why `name` is not
  optional:** `normaliseHeader('customer_name')` is `customername`, which is in
  `GUESSES.name`, so without a `name` column the likeliest variable name in this
  product is claimed as the contact's name and never reaches the prompt.

**Disabled, not hidden, when the agent could not be read** — a `phone,name` file
would look complete while omitting every variable column, and nothing on it would
say the agent was never read. `aria-disabled` with the reason beside it, the rule
`lifecycle-actions.tsx` already keeps.

The blob-and-click mechanics are `saveBlob` / `saveTextFile` in
`lib/download-csv.ts`, which `downloadCsv` is built on rather than beside:
its revoke timing was a bug once, and a second copy would carry only one of the
two rules. `filenameSafe` moved there from `export-menu.tsx` so two downloads of
one campaign cannot disagree about what it is called.

#### Two stages, reported separately

The import is **two stages, not three**, because `contacts:upload` upserts into
the library *and* links to the campaign in one transaction — there is no "in
your library but not on this campaign" outcome to report, and a sentence
describing one would send an operator hunting a library tab that does not
exist.

The second stage is the campaign's `variableMap`, and it is genuinely separate:
a PATCH, after the contacts have landed, refusable on its own. **A refusal
there is a report, never a rollback** — the contacts are already assigned, and
un-assigning them to keep a mapping is the worse of the two failures. Dismissal
is refused while either stage is in flight: unmounting mid-import discards the
result while the requests still complete, and which stage failed is the only
thing the dialog is for.

### The queue tab

`app/(dash)/campaigns/[id]/queue-tab.tsx` — read-only, three groups, three
independent fetches (`?queue=callback_overdue|callback|retry`).

The tab exists because **"Waiting" is one word covering three situations** an
operator acts on differently. The intro says so out loud: a promised callback
and an automatic retry both read "Waiting" everywhere else in the dashboard,
and only the reason differs.

- **Overdue callbacks come first**, and not because they are the largest group
  — usually they are empty. They are the only bucket that is a commitment
  already being broken, and the order of a read-only page is the order in which
  its facts need acting on.
- **One request per group.** One query for all three would let one failure
  blank the page, and the three orderings are the server's anyway
  (`callbackAt ASC` twice, `nextEligibleAt ASC` once) — instants a single query
  cannot merge.
- **Ten rows a group, paged in component state.** Deliberately not on the URL:
  three pagers would need three query keys, and `?q1=2&q2=1&q3=4` describes a
  scroll position rather than a view worth sending. The contacts tab's page
  stays addressable because that is the page people share.
- **The cooldown group's empty copy reads the campaign's own retry budget.**
  With retries off, nothing will *ever* wait there, so the sentence says so and
  links Settings rather than telling the reader to wait for something that
  cannot happen.
- **The relative phrasing sits beside the absolute instant, never instead of
  it.** The column carries the moment (`formatInstant`, the surface's one
  formatter for instants); the state cell carries "in about 2 hours". One fact
  rendered twice is how two renderings of it come to disagree.
- A missing instant renders `—`, never today's date and never `Invalid Date`.
  The group header's count is the **server's total**, not the page's length.

Polling is the campaign page's own ten seconds, and only while RUNNING — a
second rhythm on one screen is how a reader comes to believe one of them is
broken.

### Exporting a campaign

`components/campaigns/export-menu.tsx` — two controls in the campaign header,
over the backend's two export routes.

**Two files, labelled for what they contain.** *Leads CSV* is one row per
person — status, lead bucket, what the conversation extracted, and the
variables each dial went out with — and is the worklist to sort and filter.
*Call detail CSV* is one row per dial. "Export CSV" twice, side by side, is a
choice nobody can make, so neither is labelled that way.

**Any member**, following the routes and the analytics export: an export is a
read over the workspace's own calls, and a MEMBER operating campaigns is
exactly the person who wants the file.

The fetch-and-click mechanics moved to `lib/download-csv.ts`, shared with
`components/analytics/export-button.tsx` rather than copied beside it. Both of
its timing rules were bugs once — the blob URL is revoked on a turn of the
event loop rather than synchronously after the click, because several browsers
begin reading the object only once the click has settled — and a second copy
would eventually carry only one of them.

**Both controls are disabled while either runs**, and only the one that was
clicked shows its spinner: the two are the same walk over the same campaign, so
starting the second while the first is in flight doubles the work for a reader
who can see neither, and a spinner on both would not say which file is coming.
A failure is reported inline and never swallowed — this download gives the
reader no browser progress of its own, so a control that silently does nothing
reads as a broken browser.

### Opening one lead from a link

`?contact=<campaignContactId>` on the campaign page opens straight into that
lead's journey. It is what the leads export's first column points at, so an
operator arriving from a spreadsheet lands on the person rather than on a
campaign with a row to find by hand.

`ContactJourney` takes `Pick<CampaignContact, 'id'> & { name?: string | null }`
rather than the whole row — which is what it always read: everything rendered
there is fetched, and `name` is only a label to show until that lands.
Requiring the full row would have meant a fabricated stub at the call site or a
second request to build one.

**The key is read, never written.** Opening a row by clicking it leaves the
address at the canonical `/campaigns/:id`, so two readers looking at one
campaign hold the same link — the rule the tab and filter keys already follow —
and closing the dialog does not have to unpick a history entry nobody asked
for. A `useRef` latch stops the URL's contact reopening on every render after
the reader has closed it.

A stale or hand-edited id opens a dialog that says the contact was not found,
because the journey route 404s a contact that is not on this campaign — not a
blank page.

### The journey dialog

`components/campaigns/contact-journey.tsx`, opened from a single `journeyRow`
state on the detail page, so the Contacts and Queue tabs share **one** dialog
and only one row is ever open — it fetches per contact, and two at once would
be two requests painting over each other inside one focus trap.

**There is no "Call now".** No endpoint places a single dial on demand; the
dispatcher owns the queue. A button that did something else instead would be
worse than none, because the reader would believe a call had gone out.

**The extracted values are not shown.** `memory` and `goalMissing` are the
agent's own extraction played back verbatim, and this dialog is a report on a
contact rather than a window onto what the extraction returned. Both are still
on `JourneyGoal` and still on the wire; nothing renders them, and nothing added
here should. What says where the contact got to is the verdict, the platform's
own per-attempt note and the follow-up count.

Three honesty rules hold it up:

- **An empty timeline is not "nothing happened".** `attemptsRecorded: false`
  means specifically "dialed, and the per-attempt rows are gone" — it gets a
  notice plus a card of what *is* still knowable (last outcome, answerer,
  retries consumed, callbacks booked). Only a contact that was genuinely never
  dialed reads "Not dialed yet".
- **A cooldown with no schedule prints no schedule.** Once a callback exists
  the attempt ordinal and the retry index have diverged, so any gap printed
  would name the wrong rung of the ladder — the backend sends `null` for
  exactly that reason, and the row says why rather than falling back to the
  flat gap. A served gap a little longer than the configured one is **normal**
  and says so: the sweep runs on an interval, not to the second.
- **An outcome outside the nine says nothing about retryability.** Guessing
  would tell an operator a contact will be redialed when it will not.

Timestamps carry their date only when the journey spans calendar days,
computed once over every instant the dialog prints so the rows cannot disagree
about which format they are in. Every dot sits beside its own words.

**Recordings are lazy, and one player at a time.** A journey of twenty attempts
would otherwise mint twenty two-minute tokens on open, nineteen of them unused
— which is why the journey route deliberately mints none. The busy state is
`aria-disabled` + `aria-busy`, never `disabled`: a disabled button leaves the
tab order, and the reader who pressed it loses their place inside a dialog that
traps focus. A 404 reads "no longer available" **with no retry** — retrying a
lookup that cannot succeed is a button that wastes attention — where any other
failure is about the request and offers one.

The player reuses the calls surface's own token route and player rules
(`/calls/:id/recording-token`, then `?token=` on the media element), keyed on
the platform handle the attempt carries. **The journey response carries the
attempt's `sessionId`, and the recording route resolves the platform's *call*
handle** — they are two different fields upstream (`session_id` and `call_id`).
Where they do not resolve to each other the mint 404s, and the dialog renders
that as "no longer available"; if that turns out to be the common case rather
than the rare one, the fix is the journey payload carrying the call handle, not
a second lookup from the browser.

Polling is only while `inFlight` is non-null, at the same ten seconds: the rest
of the dialog is history and does not move.

### Lead buckets on the read surfaces

`components/campaigns/bucket-chips.tsx` over `lib/campaigns/lead-buckets.ts` —
a chip per bucket on the campaign list and on the Overview, from the readout
the backend computes at read time out of what each call extracted.

**Won says so in words**, not only in colour — the rule `status-pill.tsx` sets,
so the distinction survives a screen reader and a monochrome screen alike.
Matched without regard to case in both directions, because the backend already
collapsed the spellings a model produced and a setting that disagreed with the
count beside it would mark the wrong chip.

**Three absences that look alike and are not.** A campaign nobody sorts draws
nothing; a campaign sorting with no answers yet says so in a sentence; a
backend that sends no readout draws nothing. A row of zeroes would claim a
measurement we do not have — the rule `outcomes` already holds.

The Overview's "N of M won" line appears only once the campaign **names** a won
bucket: with none named, "0 of 6 won" reads as a campaign that lost every lead
rather than one nobody scored. The truncation notice is said out loud, because
the cap is on the list and never on the totals and a reader adding the chips up
must not conclude the rest vanished.

### Settings, in three shapes

`app/(dash)/campaigns/[id]/settings-tab.tsx` over `lib/campaigns/payload.ts`.
It replaces the configuration form the Overview used to be.

**Three shapes, not one form with disabled fields**, because what may be edited
changes completely once a campaign has dialed anybody:

| Status | Shape |
|---|---|
| `DRAFT` | full edit — name, description, agent, number rotation, dialing window (days and hours), default country, calls-at-once, retry slots, retry policy |
| `RUNNING` / `PAUSED` / `CREDIT_EXHAUSTED` | lock strip, read-only configuration card, and **the retry policy, the two pacing knobs and the number rotation** |
| `COMPLETED` / `STOPPED` | read-only, every lock explained beside the row it holds |

The **lead-bucket card sits outside all three** and is editable in every one of
them — the single exception, and the reason is below.

A single form greying out the difference would offer controls that cannot save,
and the refusal arrives as a 400 naming fields the operator never touched.

- **Two payload builders, never one with a flag.** `buildUpdateCampaignPayload`
  and `buildMidCampaignUpdatePayload`; the second sends exactly six keys — the
  retry settings, `concurrencyLimit`, `retryConcurrency` and `phoneNumberIds`.
  `retryConcurrency` is not optional company for the limit: it is a reservation
  INSIDE it, and the API refuses lowering the limit below a reservation the
  body leaves alone, so a form sending one and not the other could raise the
  ceiling and never lower it again. **`callbackEnabled`
  is not among them and is not sent at all**: callbacks are always on, whether
  one is booked is the extraction's answer, and the switch that set it is off
  every form. Both key
  sets are pinned by a test, because a key that quietly joins the mid-campaign
  body is a 400 on every save on that shape. The gate refuses fields that
  *change*, so an unchanged extra key is harmless in principle — "in principle"
  is a rule about today's form.
- **`description` is sent as `null`, never `""`**, and an **empty rotation is
  omitted**: `[]` and "the numbers could not be loaded" are the same value on a
  form, and the API reads `[]` as "dial from nothing". The draft shape refuses
  to submit an empty rotation deliberately, which is what makes omission the
  only path that reaches the builder.
- **The form is keyed `id:status`.** Leaving DRAFT is something the page's own
  poll can do while somebody is typing — a scheduled start fires, a colleague
  presses Start — and state kept across that transition is edits nothing will
  ever accept, behind a Save that 400s. Remounting discards them, which is the
  honest outcome: they were unsaveable from the moment the campaign started.
- **Lowering the retry budget warns before the click.** The sweep is
  server-side and immediate, so it is a consequence of pressing Save rather
  than of anything the dialer decides later. The callback sentence is not a
  footnote: read without it, an operator believes they are cancelling promises
  made on the phone, and they will not lower a budget that should be lowered.
- **Locks are explained, never merely greyed.** Agent: "Switching mid-run would
  change what people hear from the next call onward." A greyed control with no
  reason reads as a bug, and a tooltip is unreadable on a touchscreen. The
  numbers keep that note on the read-only shapes only — on the shape that edits
  them, `LockedConfigCard` drops the row entirely rather than stating as a lock
  what the picker beneath it changes.
- **The variable map is EDITABLE on a draft and facts everywhere else.**
  `components/campaigns/variable-map-editor.tsx` over
  `lib/campaigns/variable-map.ts`. The CSV importer writes the map on upload
  and that stays the common path; this is how it is corrected without
  re-uploading a file, which for one wrong variable name is a re-import rather
  than a correction.
  - **Rows, not an object.** A column with no variable chosen yet is a normal
    state of an editor and an impossible state of a map. The reduction happens
    once, on save.
  - **Both silent losses are refused, not resolved.** A repeated column would
    keep only the last row (the map is an object keyed by column); a repeated
    variable would send whichever the dispatcher writes last. Neither is
    visible in a saved map. Columns are compared and keyed **lower-cased**,
    because that is how the importer stored them and what the dispatcher
    resolves against.
  - **The target half is a select over the chosen agent's declared variables**,
    keyed on the agent the form currently holds rather than the saved one, with
    free text beside it — the agent mirror is a snapshot, and an operator whose
    prompt is ahead of the last sync must not be locked out. The escape hatch
    is a control and never a value: it satisfies the platform's variable-name
    grammar, so a row left holding it would save a variable named after the
    component's internals.
  - **An editor emptied to nothing sends `null`, never `{}`.** Null clears the
    mapping and returns the campaign to the agent's declared variables; `{}` is
    a mapping that maps nothing, and the agent would receive none.
  - Off a draft it renders as facts, and as a sentence when the map is empty —
    never a blank card. The "uploading a CSV fills this in" hint stays on
    drafts, because the map is additive-only afterwards.
- **Lead buckets are editable in EVERY status, and save on their own.**
  `components/campaigns/lead-buckets-card.tsx` over
  `lib/campaigns/lead-buckets.ts`, mounted **outside** the form (a form inside
  a form is not valid HTML, and its Save would submit the wrong one) on all
  three shapes — including `locked`, which has no Save of its own. That is the
  point rather than an inconvenience: membership is computed at read time out
  of what each call extracted, so choosing a key re-reads the campaign's
  history rather than changing what any call did, and the moment an operator
  knows which answer mattered is usually **after** the calls.
  - The key is a select over what the agent extracts, minus `callback_at` and
    `callback_requested_at` — the campaign's own plumbing, not a dimension
    anybody sorts by. A stored key the agent no longer declares stays listed
    and selected: dropped, the select falls back to its first option and
    silently re-points a working campaign at a different answer.
  - Won buckets are **a checkbox per pinned answer** where the key pins any —
    the agent has already written down what the field can come back as, and a
    typo against that list is silent: a bucket matching nothing reports the
    campaign as having won nothing, beside a card still listing it. A key that
    pins nothing keeps the free-text box, because pinning is optional and the
    agent editor says so. A stored bucket the key no longer pins is drawn above
    the list and removable, never silently unticked — the rule the key picker
    already applies to a key the agent stopped declaring.
  - The free-text branch is unchanged: a bucket is whatever a model wrote `Hot` and `hot` are one bucket in
    both directions, and a repeat is refused rather than deduped so the
    operator learns that. A blank entry is not an error — it is somebody
    pressing Add on an empty box.
  - The key and the buckets are **always sent together**: the API refuses
    buckets with no key to be values of, so clearing one clears both.
  - **Changing the key clears the buckets**, and not only when it is cleared.
    They name values of the key, so carried across they name values the new key
    cannot produce — and between two keys that both pin answers the survivor is
    drawn above the checkboxes as an answer the agent *stopped* pinning, which
    is a claim about the agent's history that nothing that happened supports.
  - The won-bucket control waits for the agent read, the way the key select
    does. Which control it is — checkboxes or a text box — is decided by what
    the agent pins, so drawn any earlier it offers free text to a key that pins
    answers and is replaced a moment later.
- **The Insights panel** (`components/campaign-insights/insights-settings-panel.tsx`
  over `lib/campaigns/insight-settings.ts`) saves on its own, like the
  lead-bucket card. Its disqualified buckets have **three** states, never two:
  `null` (not chosen — the backend guesses from names like "not interested"),
  `[]` (a choice: none is disqualified, which the backend honours over the
  guess) and a list. A stored `[]` must survive every unrelated save, so it is
  never read as `null`; unticking the last box is `[]`, **Disqualify none**
  says it straight from the guess, and **Use guess** is the only way back to
  `null` — the lead-field selects' pattern.
  - **On the guess, the guessed boxes are drawn ticked.** The guess is the
    backend's `insightDisqualifiedGuess` on the campaign detail (folded names,
    computed by the same `guessDisqualified` the report applies), and the row
    says it is guessed. Every box unticked beside a report counting NOT
    INTERESTED was the screen contradicting the report. **The regex is never
    restated here**: a second copy is how the two come to disagree again.
  - **The first click starts from what is ticked**: the guessed set plus that
    click becomes the explicit list (`toggleDisqualified`). A save while still
    on the guess **omits** `disqualifiedBuckets` and never sends the guess as a
    list, or the campaign would stop following the guess without anyone
    choosing that.
  - The field is optional: absent (an older backend), nothing is ticked and the
    row keeps its sentence. A MEMBER reads the guessed buckets by name, marked
    *Guessed*.
- A server refusal is shown as the server's own sentence through `userMessage`,
  and attached to the control it names (the backend's validation messages name
  their own field, which is what makes that possible without a second copy of
  the rules). A refusal naming no field stays in the banner rather than being
  attached to a guess.
- MEMBERs read whichever shape applies, with **no controls at all** and one
  sentence — the rule the agents and phone-numbers surfaces set.

### The campaign insights report

**The Analytics tab of an outbound or BOTH campaign is the insights report**
(`app/(dash)/campaigns/[id]/analytics-tab.tsx` over `components/campaign-insights/`,
reading `GET .../campaigns/:id/insights?segmentA=&segmentB=&category=`). The
inbound-only tab is unchanged. Eight numbered sections — Summary, Funnel,
Cohorts & days, Who converts, Customer voice, Retry & timing, Signals, Action
lists — and the table of contents, the number and the heading of each come from
the one `SECTIONS` array in `sections.ts`; `ReportSection` reads its chrome from
there and never from the caller.

- **Every payload field is optional**, because this app deploys ahead of the
  backend. A section whose block is absent renders *Not available from this
  server yet* — never an empty table, which reads as a campaign with nothing
  in it. `test/campaign-insights-tab.test.tsx` renders the tab against `{}`.
  A backend that does not serve the route at all (`routeNotServed`) gets
  *Analytics for this campaign need a newer server* and the 30 s poll stops,
  rather than "could not be loaded" and a retry that re-asks a 404 forever.
- **A null `bucketKey` hides every tier figure**: the tier and Won tiles, the
  won/top-tier funnel stages, the Won/Disqualified/Per-won columns, the tier
  rows of the hour grid, the ladder's tier stacking, the quote and action-item
  tier badges, the action items' tier-coloured edge and the best-hour signal
  — even when the server still sends `tiers`. Summary tells an ADMIN to
  choose a key in Settings, and a MEMBER, who cannot, that an admin can.
- **Tier colour is by rank** through `lib/campaigns/tiers.ts`, and the tier
  name is always printed beside it (`TierBadge`).
- **Polls every 30 s while the page is visible**, with a response guard over
  workspace, campaign *and* query, so a slow read for a category the reader has
  moved off cannot paint its ladder under the new one, and a **sequence
  number**, so two reads of the *same* view cannot land out of order (a poll
  that stalls behind a newer refresh is dropped). While a new segment or
  category is read, only the section it scopes is dimmed and `aria-busy`. A
  failed refresh keeps the figures and says they may be stale; a failed read
  for a **new** view keeps the whole report and the pickers, and puts an
  inline error with a retry in place of that one section's figures, so the
  reader can retry or pick back — the report is never unmounted, which is
  also what keeps the freshness popup's in-memory dismissal. Only a failed
  first read replaces the page with a retry. The two segment fields and the
  retry category live in component state, not the URL.
- **The freshness popup** shows once per calendar day **per status**
  (`pineyard:freshness:<campaignId>` = `<campaign's today>|<status>`), never for
  `on_track`. Storage is try/caught and backed by in-memory state, so a
  private window does not reopen it on every poll.
- **"Send day-end summary now"** is ADMIN only and reports the delivery beside
  the button, sent or failed, never as a toast.
- The table-row expander for **Other (N types)** is a real button in the row
  header, with the breakdown in its own `<tbody>` it controls; the row keeps its
  table semantics and is also clickable as a whole.
- **The action lists search by phone and collapse per list.** One box above
  the lists filters all of them at once, comparing digits only (so a stored
  `+919826041177` matches `98260 41177` and `098260…`); each header reads
  `N of M` while a search is in force, and a list with no match says so rather
  than looking empty. Each list's header is a disclosure button, and its state
  survives the 30 s poll.
- **What the report replaced:** the range picker, the four lifetime tiles, the
  contacts funnel, the calls-per-day bar chart, the outcomes donut, *How each
  dial did* and the Lead buckets panel. The custom export stays reachable from
  the page header's export menu. The sections below describe the report that
  preceded this one and are kept as the record of its rules.

### Analytics surface

`components/analytics/` rendered by the **Analytics** tab on a campaign
(`app/(dash)/campaigns/[id]/analytics-tab.tsx`). Read-only: nothing on it places
a call, changes a campaign or spends a credit, and the CSV export is the only
button. **Superseded on outbound and BOTH campaigns by the insights report
above**; the inbound-only tab still uses these components.

**There is no workspace-wide analytics page, and no nav entry.** There was one,
at `/analytics`; its numbers were the ones a campaign already reports, over a
window chosen somewhere else, and the split made the campaign tab the one nobody
opened. Analytics live on the campaign that produced them, where every figure
has a campaign to be about. `campaign-filter.tsx` and `delta-pill.tsx` are what
is left of it — kept because the labs surface renders them, read by nothing on
the product surface. **Everything below about workspace totals, the two sources,
`firstCallAt` and the coverage line describes that page and is kept as the
record of why it was built the way it was**; nothing on the campaign tab reads
those payloads.

**The one rule.** A chart carries an authority a table does not — a reader
scans rows and forms an impression, and looks at a figure in 22px tabular
numerals and forms a belief. So every failure mode here is one failure:
**rendering an absence as a measurement.** None of these may ever appear:

- `0` calls when the request failed
- `0%` answer rate when the denominator is zero
- a flat line across days that have no data
- a credits figure when calling is not billed
- a chart drawn over a fact table that begins after the calls being looked for

**Five renderings, five different facts**, and conflating any two says something
untrue about the reader's own business:

| Rendering | Asserts |
|---|---|
| tiles and charts | these calls happened |
| `Analytics appear after your first calls` | a fact about the **workspace** |
| `No calls in this range` + the range | a fact about the **range** |
| the coverage line | how far back the **data** goes |
| an error with a retry | a fact about the **request** — never "you have no calls" |

The third and fourth are the ones this surface adds and the easiest to get
wrong.

**`firstCallAt` is what tells the two empty states apart**, and only it can.
It is the workspace's earliest call over all time, so `null` means this
workspace has genuinely never placed one and anything else means the reader is
looking at the wrong window. Absent — an older backend — reads as *has calls*,
which shows the weaker sentence rather than the false one.

**Not `coverage`**, which cannot answer this and was the original bug: there is
one ingest walking one shared partner pool, so coverage is *platform-wide* and
reads identically on every workspace's page, and it describes only the
non-campaign half while the totals span both. Deciding from it was wrong in both
directions — before the first pass every workspace was told it had never placed
a call, and after it, which is permanently, a brand-new workspace was told to
widen a range that would never help.

**Coverage still owns its own line**, which is a different claim: a workspace
with calls from March, looking at a fact table seeded in August, is *not* a
workspace with no calls in March — so when the requested range starts before
`coverage.from`, the page says *"Analytics cover calls from 28 August onward"*
as a line the reader passes on the way to the numbers, not a grey footnote.

**A response is current only if its workspace *and its range* still match.** The
guard token carries both. Comparing the workspace alone let two requests for the
same workspace over different windows both pass, so a slow 7-day request issued
first and resolving second painted its totals under a picker reading "90 days"
and a heading reading the quarter's dates — with `loading` already false, so
nothing on screen suggested anything was wrong.

#### Two sources, said out loud

The backend reads campaign calls from the dialer's own attempts, recorded as
they happen, and everything else — inbound, hand-placed — from a table that
syncs periodically. The overview covers **both**, so the page names the split
whenever the second is non-empty: a total over the two is only as live as its
slower half, and nothing else on the screen would tell the reader that. The
coverage line names the same half explicitly, since campaign calls have no such
floor.

`totals.unresolved` gets its own line whenever it is non-zero. Those calls sit
in the answer rate's denominator, so a page printing "42% answered" over a set
that is a third unclassifiable is overstating what it knows — and this is the
only thing that says so. `abandoned` renders as **Outcome unknown**, never
folded into Failed: "we never found out" and "the callee did not answer" are
different facts, and the backend is emphatic about not conflating them.

**Charts are inline SVG, and no dependency was added.** `package.json` carries
no chart library; this surface needs bars and a funnel, which between them are a
few dozen `<rect>`s. What a library would have given for free is the
accessibility, so it is built (`components/analytics/bar-chart.tsx`):

- one `role="img"` whose `aria-label` says **what the chart says** — total, span
  and peak — not merely that a chart exists;
- **every value is also a visually-hidden `<table>`**. A chart whose numbers
  exist only as geometry is a chart blind readers cannot read, and a summary
  sentence is a courtesy rather than the data;
- nothing is encoded by colour alone;
- `viewBox` and no pixel width, so it reflows with the panel;
- an all-zero series draws bars of zero height rather than dividing by zero and
  vanishing — "no calls every day" is a real answer and must not look like a
  chart that failed.

**Colour, radius and type come from `app/globals.css` only.** No token was added
for this surface and none should be.

#### The range

7 / 30 / 90-day presets in `?days=`, so a view is a link and Back walks the
reader's path. Changing it **replaces** rather than pushes — it is an edit to
the view they are already looking at.

**The picker sends instants, not the bare day it shows.** A bare `YYYY-MM-DD` is
a *UTC* day to the API, which for a reader in IST begins at 05:30 local, so bare
dates would drop this morning's calls and include tomorrow's with nothing on the
chart to say so. The browser is the only place the reader's zone is known, so
both ends resolve there — the same thing `components/calls/call-filters.tsx`
does, for the same reason. The rules are pure functions in
`lib/analytics-range.ts`; inside the JSX they would only be reachable through a
render, which is how a rule acquires a second, different copy.

**The buckets, though, are UTC days,** because the backend computes them and
says so in `timezone`. That is stated once under the chart rather than papered
over by relabelling the axis.

An unknown `?days=` falls back to 30 rather than refusing: the value arrives
from a URL somebody may have shared or edited, and a page that will not render
punishes a reader who never typed it. (The API is the opposite and refuses a
malformed *date*, where a fallback would answer over a window nobody asked for.)

#### The tiles

`components/analytics/stat-tile.tsx` exists for its `null` branch: `—` plus the
reason, never `0`.

**On a campaign the four tiles are campaign-to-date**, read from `lifetime` on
the wire, and the range picker does not reach them — the same thing the funnel
below already says about its own numbers. Two of the three figures behind them
are per-contact counts, and a contact carries only its current state, so a
talk-time sum bounded by the picker divided by a lifetime contact count is a
ratio of two different spans: a number that looks like a measurement and is not
one.

- **Contacts reached** is leads somebody was SPOKEN TO, over the roster.
  Contacts, not calls — `funnel.connected` beside it counts calls, and
  `funnel.completed` counts contacts the queue merely finished with. A campaign
  that met nothing but answering machines settles every contact as COMPLETED,
  so swapping any two of those three scores it as the healthiest on the page.

  It counts a lead with **at least one attempt that reached somebody**, and the
  two filters it replaced were both wrong in the same direction. It read
  `CampaignContact.disposition` — the LAST dial's outcome, so a lead followed up
  into voicemail stopped counting — under a `SETTLED_STATUSES` gate, which then
  dropped everyone the goal follow-up had re-armed to PENDING. On a live
  touchbase campaign the pair reported 158 where the Overview's own strip
  reported 323 and the truth was higher than both, and the figure FELL as the
  campaign worked. Same count as `/stats`' `reached` now, from one backend
  filter, so the two tabs cannot disagree.
- **Completion rate** is the extraction's own verdict (`goalAchieved`) over the
  leads REACHED — "of the people we got hold of, how many did we finish with".
  **Null on a campaign with no goal**, which is not zero: the verdict was never
  asked for, and the tile says so in words.

  It divided by the roster until `reached` moved onto the attempts, and had to:
  the verdict is written on a settle whose last dial may have been a voicemail,
  so under a last-dial `reached` it was **not a subset** and the rate passed
  100%. Counting a lead's whole history makes it one — the verdict comes from a
  post-call extraction, which needs a conversation to have happened. The backend
  calls that a property of how the verdict is produced rather than a constraint
  it enforces, so **the tile still clamps**, and the caption prints both figures
  verbatim: a clamp that hid its own inputs would leave nothing on screen to
  notice the fault by.
- **Average talk time is per CONTACT reached, not per call.** A contact dialled
  five times puts all five calls into one person's total. Its numerator is
  `reachedTalkSecs` and never `talkSecs`: the whole sum carries every voicemail
  and every ringing no-answer on the campaign, so over a count of PEOPLE it
  rendered five one-minute conversations among ninety-five thirty-second
  answering machines as "10m 30s per contact". `reachedTalkSecs` is narrowed to
  the reached ATTEMPTS and not to every attempt of a reached lead — the
  voicemails left before somebody finally picked up are not time spent talking
  to them.
- **Total talk time** is every recorded second, captioned by the POPULATION
  those seconds span — "over N unique leads". It used to caption itself with
  `reachedTalkSecs` ("15h 29m of it spent on people"), which is a breakdown of
  the figure rather than a statement of what the figure is about, and read as a
  second numeral competing with the first. Those seconds are still published and
  still feed the average two tiles left; they are simply not a headline. It
  emphatically does **not** carry the credits either: those are
  `totals.creditsSpent`, which the range picker DOES reach, so moving the picker
  rewrote the caption under a numeral that never budged and a finished campaign
  read hours of talk time under "No charges in this range".

**The credits line sits under the range picker**, worded "in this range", for
that reason: it is the one range-scoped figure left on a tab whose tiles are all
lifetime, and it belongs beside the control that scopes it rather than on a tile
that contradicts it.

`rateOf` bridges `share`/`formatShare` to `StatTile`: the first two are the
surface's own rules and keep a real-but-tiny slice visible as `<1%`, and the
third draws its own em dash from a `null` rather than being handed the string
`'—'`.

- **Answer rate shows its fraction** — `42%` over `210 of 500 calls` — because a
  percentage with no denominator is unreadable at small n, and 100% of two calls
  must not look like 100% of two thousand. A zero denominator renders `—` and
  `No calls to measure`, never `0%`.
- **Credits spent is a real figure**, and three renderings keep it honest.
  `metered: false` (an older backend, or a deployment that does not bill) reads
  *Not billed on this deployment*; `metered: true` with `creditsSpent: null`
  reads *No charges in this range*; otherwise the amount. **Never `0`** — a zero
  under a credits heading reads as "these calls were free", which is a different
  claim from "nothing was charged here". **An absent `metered` reads as
  `false`**: the unsafe direction is the other one, where a missing field prints
  a figure nobody was charged.

#### The campaign tab

Two lines on `app/(dash)/campaigns/[id]/page.tsx` — one tab name and one branch
— because that file is shared with other in-flight work.

The funnel is **contacts → attempted → connected → completed**, and four
rules about it are claims rather than styling:

- **Every stage is the campaign to date**, and the section is headed that way
  with the range picker's non-application stated under it. Three stages are
  counted off `CampaignContact`, which records only a contact's current state
  and has no notion of a range at all, so the backend counts `connected` over
  the campaign too rather than leaving one stage range-scoped among three that
  are not. Unlabelled under a picker, a campaign that finished in June and was
  opened in August read "Attempted 950" directly above "has not placed any calls
  in this range" — three true numbers arranged into a false sentence. The
  range-scoped reading is the tiles above.

- **Percentages are of the first stage, and the label says `of contacts`.**
  Stage-over-stage is the more common choice and reads as a conversion rate this
  campaign is not measuring, which an operator would act on.
- **A zero stage is rendered, never hidden.** A stage can be zero while a later
  one is not — a contact excluded mid-flight, an outcome landing after an
  attempt count moved — and dropping the row makes the funnel look like it has
  fewer steps than it has.
- **Every stage counts CONTACTS, and `connected` had to be corrected to make
  that true.** It counted CALLS, which made it a different measurement sharing
  an axis with three that count contacts — and one unbounded above, because a
  lead on a retry ladder connects more than once: the September Touchbase report
  read **"Connected calls 3026, 202% of contacts"** with the bar pinned full
  beneath two stages reading 1500. The backend now publishes the same count as
  `lifetime.reached`, so the stage is a real share of the roster, the label
  drops the word that made it a different measurement, and the caption that
  existed only to excuse a stage exceeding its parent is gone. What the caption
  says instead is the distinction a reader actually needs — that a lead who
  picked up on its third dial is counted once, and that the last stage counts
  contacts the campaign has finished with whether or not it ever reached them.

The panel beneath it is **How each dial did**, one row per dial ordinal:
Connected against Not connected, for every first call, every first retry, and so
on up the ladder.

It replaced a distribution of `CampaignContact.attempts` — how far up the ladder
each contact had climbed — which said nothing whatever about what happened on
any of those dials. An operator reading "558 contacts on their first retry"
could not tell whether that retry had been worth placing, which is the only
question a retry ladder raises and the one a campaign is retuned on. The old
panel also had to spend a paragraph explaining that its zero bucket held a
contact who answered first time beside one nobody had ever rung, because
`attempts` counts retries CONSUMED and neither of those consumes one.

Three rules on the new one:

- **A contact appears at most once per row.** `unique(campaignContactId,
  attemptNo)` upstream, so neither count can exceed the contacts that got that
  far — the property the funnel's connected stage had to be rewritten to get.
- **Each rate is over the row's own total, not the roster.** Ordinal 4 exists
  only for the contacts rung four times, and dividing by the campaign would
  flatten every later rung into a rounding error — hiding that the fourth dial
  may be connecting better than the first, which is precisely what a reader is
  here to find out. The bar width is scaled to the busiest rung instead, so a
  row carries both readings at once: how many, and how well.
- **A rung nobody has reached is absent, not drawn at zero.** The ladder is as
  long as it has actually been used; zero-filling to `retryCount + 1` would put
  empty rows under a campaign on its first morning.

Rows are named **Attempt 1, Attempt 2, …** and carry three figures: connected,
not connected, and not dialed. One vocabulary, and it counts dials — a reader
arrives asking how the third dial did, and *Attempt 3* is that question with
nothing to convert. Like the funnel above it, the panel is lifetime rather than
range-scoped and says so, or the two blocks on the tab look like they should add
up and do not.

**The rows are the backend's `dialLadder`, one per dial ordinal, with a third
figure: what that attempt still owes.** The failure of the ordinal rows they
replace, which an operator hits on the first live campaign: **the placed counts
cannot say whether an attempt is finished.** `due` is the contacts not dialled
at it yet, so *Attempt 3 · 435 · 383 · 62 not dialed* is an attempt two thirds
placed, and one with none owed is one this campaign is done with. It is drawn as
a third bar segment against a track scaled to the busiest row's whole
population, so an attempt nobody has been dialled for yet is a full bar of grey
rather than an empty line.

An earlier cut of this panel split the rows by LANE — *First call*, *Retry 1*,
*Follow-up 1*, *Callback 1* — and it is worth knowing why that is gone. It made
the reader hold four counters to answer one question, it produced two rows
labelled the same thing when a lane's rung repeated, and it leaned on
`CallAttempt.kind`, which is null on everything dialled before it existed, so
the campaigns with the most follow-ups were exactly the ones whose follow-ups
read as retries.

The rate stays over the dials **placed** — an attempt a third of the way through
is not one that failed to reach two thirds of its contacts — and a row with
nothing placed shows no rate rather than 0%. A row that owes nothing shows no
owed count either: "0 not dialed" on every finished row is noise for the one
unfinished row to compete with.

`dialLadder` is optional on the payload and the panel **falls back to
`attemptOutcomes`** when it is absent, for the reason that field is optional
too: this app deploys ahead of the backend, and a panel one release behind beats
a panel claiming the campaign has dialled nobody. It falls back on a **second**
shape as well — a backend one release behind sends the lane-split ladder, whose
rows carry no ordinal; `ladderRungs` reads those as "not available" rather than
drawing blank labels or reporting an empty ladder.

The tab owns its own range in component state rather than the query string: an
operator arrives here from a campaign, not from the overview, and the detail
page owns `?tab=`. The **tab itself is addressable** — `/campaigns/:id?tab=analytics`
— since the campaign-parity work gave that page `useSearchParams` and a Suspense
boundary. **Its range is not**, which is the part to hold onto: a link to this
tab lands on the default window, not on the one the sender was looking at. The
overview's campaign table still links to `/campaigns/:id` rather than to the
tab, now as a choice rather than a limitation — a reader arriving from the
workspace overview is going to the campaign, not to a second copy of the chart
they just left.

#### The export

`components/analytics/export-button.tsx`. **Not a plain `<a href>`,** which is
what it wants to be: the export route is authenticated by the Clerk session
token and an anchor cannot carry an `Authorization` header. So the file is
fetched, turned into a blob URL and clicked — the same trade the recording
player makes, and bounded here in a way it is not there, since a CSV is not an
hour of audio. The cost is that the file lands in memory before it is saved and
the browser's own progress is unavailable, hence the pending state.

**A failure is reported inline, never swallowed.** A button that silently does
nothing reads as a broken browser and the reader retries the wrong thing. On a
campaign tab the button passes `?campaignId=`, which the backend resolves
workspace-scoped and 404s rather than falling through to the whole workspace.

#### Fetching

One request per surface, so one failure does not blank the page — the rule the
billing page's two independent loads already set. **Every response carries the
workspace-currency check**, and the campaign tab checks the campaign id too.
Switching workspaces does not navigate, so these components are never unmounted;
this is the surface where a stale response is least likely to be noticed,
because somebody else's numbers look entirely plausible. A failed request
**clears** the previous payload rather than leaving it under a fresh error
message, which would be the same failure in a different shape.

Nav: **none.** The sidebar entry went with the page. The campaign tab is
reached from the campaign, which is where somebody asking how a campaign did
already is.

#### Deliberately not here

- **A custom from/to picker.** Three presets and a stated range answer the
  question this page is for; the range already lives in the URL, so a custom one
  is additive.
- **Live updating.** Facts arrive on the backend's sync interval, so a poll
  would mostly repaint identical numbers.
- **Per-agent analytics.** The API has the columns and no route, and a page
  cannot lead a route.

## Environment

`.env.local` (gitignored — never commit):

```
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
CLERK_SECRET_KEY
NEXT_PUBLIC_API_URL         # backend origin, default http://localhost:3001
NEXT_PUBLIC_SUPPORT_EMAIL   # optional; where "contact us to add credits" points
```

`NEXT_PUBLIC_SUPPORT_EMAIL` is optional and has **no fallback address**. Unset,
the billing page names the Pineyard team in words rather than linking to a mailbox
that may not exist — a dead `mailto:` is worse than a sentence on the panel
somebody reads when they are stuck.

## Working style

Small meaningful commits as you go — one page, one component group, one API hook per commit.

### Phone numbers

`app/(dash)/settings/phone-numbers/` — two views on `?tab=`, so each is
addressable and the back button behaves.

- **Your numbers** — the workspace's DIDs: number, type, price per month, next
  renewal. ADMIN gets **Release**. The price shown is what *this* workspace
  agreed to when it rented, not the catalog price staff may have changed
  since. A number whose renewal charge is failing is badged **Payment
  failed** — it still rings until the grace window runs out, so the badge is
  the only warning before it stops.
- **Get a number** — the shared pool, each row with its monthly price. One that
  came back from another workspace after an unpaid renewal is badged
  *Previously released* rather than quietly relisted. ADMIN gets **Rent**.

MEMBERs read both and act on neither, with **no action controls at all** —
not disabled ones, following the rule the agents surface set: a greyed-out
button promises a capability that is coming, and this one is not.

**The confirm dialog is the point of this surface.** Both actions spend
something the person clicking cannot get back, so the facts go in front of the
click rather than into the ledger afterwards:

- *Rent* shows the monthly price against **the workspace owner's balance** —
  labelled as the owner's, because an ADMIN who is not the owner would
  otherwise read it as their own. The balance comes from
  `GET /api/workspaces/:id/billing`, not from `me.account.credits`. A balance
  short of the price is called out before the button, and one that could not
  be loaded says so rather than showing a zero nobody can act on.
- *Release* states plainly that the current month is not refunded.

`lib/errors.ts` holds a curated sentence per backend code, and that map is for
codes that mean **the same thing on every surface**. A code whose right sentence
depends on what the reader was doing is passed by the surface that knows, as the
third argument to `userMessage`. `NOT_FOUND` lived in the shared map once,
curated for phone numbers, and answered a missing *call* with a sentence about a
number the reader had not asked about.

Failures render inside the dialog, where the click happened.
`INSUFFICIENT_CREDITS`, `PHONE_NUMBER_TAKEN` and `NOT_FOUND` resolve through
`lib/errors.ts` to copy naming the next action — top up, pick another number,
or explaining that the number is no longer held. This is the surface where a
silent failure costs most, because a refused charge and a successful one look
identical from outside.

**A failed action refreshes the list on its way out.** Both named failures are
failures *because the list is stale* — `PHONE_NUMBER_TAKEN` literally says to
refresh it — and without the refetch there was no way to: tab links do not
remount the page, and "Try again" only exists inside the error panel, which is
not showing. The stale row kept its button, so the obvious next action was to
click it again for the same 409.

**Billing is fetched separately from the two lists**, not inside their
`Promise.all`. Sharing one meant a billing 500 rejected the whole load, so an
ADMIN lost the entire page — numbers, pool and all — while a MEMBER, who never
requests billing, saw it working. It also made the balance's own "could not be
loaded" state unreachable.

The dialog **traps Tab**. `aria-modal="true"` is a promise that the rest of the
page is unavailable, and moving focus in once does not keep it: three Tabs
reached the sidebar and the other rows' buttons, which are clickable through
the scrim. `useApi` carries a 20s timeout, because Escape, the backdrop and
Cancel are all blocked mid-request — correct, but only if the request can
actually end.

Credit amounts are **decimal strings end to end** and are never parsed into a
JavaScript number. The backend holds them as BigInt with a 10000x multiplier;
the affordability comparison in `available-tab.tsx` works in integer units for
the same reason.

As on the agents surface, every fetch carries a currency check, so a response
arriving after a workspace switch is discarded rather than painted under the
new workspace. Loading, empty and error are three separate renderings — an
error offers a retry and never reads as "you have no numbers".

### Billing

`app/(dash)/settings/billing/` — **ADMIN only**, and the first settings entry
whose nav link is *hidden* rather than shown. Members and Phone numbers stay
visible to everyone because a MEMBER can read those pages; every route this one
calls is ADMIN and answers a MEMBER with 403, so a visible link would lead only
to a dead end. A MEMBER who types the URL is told the page belongs to admins,
rather than being left on a spinner. The backend is still the enforcement point.

**There is no checkout, and no disabled one either.** Credits enter the system
only through an Pineyard staff grant, so the balance card offers a `mailto:` and
nothing that looks like a purchase — the rule the agents surface set: a
greyed-out control promises a capability that is coming, and this one is not.

Three panels, **two independent loads**. The summary (balance + projection) and
the workspace's numbers settle together and are read once; the transactions page
re-reads on every filter and page change. Sharing one request would make a
history failure blank the balance card — the failure the phone-numbers page
already had to unpick — and would refetch the balance on every keystroke of a
date filter. Each panel renders loading, empty and error separately; an error
offers a retry and never reads as "you have no history".

- **Balance card** — the *owner's* balance, labelled as the owner's, for the
  same reason the rent dialog labels it. A balance that could not be read says
  so; it is never drawn as zero, which would look like a real and blocking one.
- **Upcoming charges** — the DIDs renewing in the window with their agreed
  price, and the total. **The shortfall warning sits above the table**, because
  it is the only thing on the page that needs an action and a reader who scrolls
  past the rows has missed it. Numbers with no scheduled renewal are counted in
  a line beneath rather than folded into the total — nobody knows when they will
  be billed, and hiding them would make the total look complete.

  The rows are filtered to the **same horizon** the backend's total uses
  (`upcoming.window_days`), never merely to "has a renewal date". The window is
  a fixed 30 days while renewal dates come from the backend's calendar-aware
  `addOneMonth`, so a number rented in a 31-day month renews outside it — seven
  months of the year. Listing every scheduled number made the Price column
  visibly not sum to the total beneath it.

  The shortfall is measured against `account_total_credits`, the same window
  across **every workspace the owner account owns**, because that is what the
  one balance has to cover. It is named on the page only when it differs from
  this workspace's own total, so the common single-workspace case does not
  carry a distinction it does not have.
- **Transactions** — date, type badge, signed amount, and a reference column
  showing the staff note if there is one and the number otherwise. Filters and
  paging live in the URL and are the *server's*; nothing here slices a list it
  was handed. A filter change resets to page 1, because page 4 of the old result
  set names nothing in the new one.

- **Your plan** — the tiers the owner's account holds and the rate each is
  charged at, read-only. Loaded on its **own** request, not inside the
  summary's `Promise.all`: a plan failure must not blank the balance, which is
  the coupling splitting the ledger onto its own route already exists to avoid.

  Three rules that are claims rather than styling:

  - **A rate is never labelled special.** The API deliberately sends no field
    saying whether a rate is the list price or one set for this account, and
    this card must not infer one. It is their rate. A "discounted" badge
    invites the question of what everybody else pays, which this page has no
    business raising — `test/plan-card.test.tsx` asserts the words never
    appear, because that is the rule most easily lost in a copy edit.
  - **The card says calling is not billed yet**, from the API's `metered` flag
    rather than a hardcoded sentence. A rate under a "Billing" heading with no
    qualifier reads as a charge already being made, and the reader goes looking
    for it in a history that will never show it.
  - **A tier the platform no longer offers is listed and labelled**, not
    dropped. A plan card that quietly loses a line is how somebody discovers a
    change by not noticing it. An unpriced tier reads `Not set`, never `0` —
    zero would claim that calling on it is free.

  An account with no plan at all gets a sentence naming who to contact, never
  an invented "free plan" or a zero rate.

**There is no running-balance column, and adding one would mean inventing it.**
A running balance can only be reconstructed by summing, and this list is one
workspace's movements out of an account-wide balance, filtered again by whatever
the reader selected — so a figure derived from it would name a balance the
account was never in. For the same reason the table says in a line beneath it
that the history will not always add up to the balance above: showing every
workspace's charges instead would leak one customer team's spending to another's
admin.

Amounts render through `lib/credits.ts`, which compares and formats decimal
strings in `bigint` and never calls `Number` on one. `available-tab.tsx` uses
the same `compareCredits` for its affordability check — money arithmetic lives
in one file, not three. The sign is part of the text (`−500`, `+2,000`), so
colour never carries the meaning alone.

`creditUnitsOrNull` and `compareCredits` return **`null`** for an amount they
cannot read, and callers must handle it. Failing to zero was the wrong default
in the direction that costs money: a price that silently became zero is a price
nothing can be short of, so it suppressed the affordability warning it should
have triggered. `creditUnits` keeps the zero fallback for the callers where
zero is harmless — deciding a badge's colour, deciding whether to print a sign.

The `ADJUSTMENT` badge takes its label and tone **from the amount**, not from a
constant. Nothing constrains a staff adjustment's sign — the grant endpoint
takes a signed delta — so a fixed green "Credit adjustment" put a badge saying
money arrived next to an amount saying it left.

**`lib/errors.ts` takes per-surface overrides.** `NOT_FOUND` was curated
app-wide with the phone-numbers wording, which meant any surface that 404s told
the reader their number had been reclaimed. It is now supplied by the screen
that means it, through `userMessage`'s third argument. The billing page uses the
same mechanism for `VALIDATION_ERROR`, which means something different on every
surface and so cannot be curated app-wide: a refused date range says which
control to fix rather than "could not load transactions".


### Actions on an agent

`components/agents/actions/`, rendered by the **Variables & actions** tab. The
tab was a read-only mirror of Pineyard-staff configuration; a workspace now
configures its own pre-call and post-call actions, and the backend says which
rows are whose.

**Ownership decides every affordance.** `LifecycleHook.owned` arrives `true`
for a row this workspace configured — carrying `tool_slug`, `tool_fn`,
`function_id`, `input` and `skip_unless` — and every write to a row it does not
own is 404ed by the backend. So an unowned row keeps the old summary with a
lock and *Configured by Pineyard* and offers no menu at all: an edit that fails on
click is a promise broken, and the reader reads it as a bug rather than as a
rule about whose configuration it is. **Absent `owned` reads as NOT owned**,
per the deploy-skew rule — the other direction offers edits that all fail.

**The catalogue is one array** (`lib/actions/catalog.ts`), holding the
platform's own input shapes from §6 of the design. Two things it makes cheap
and a per-source component would make a bug: never offering a stage a source it
would refuse, and withholding a source the platform cannot run yet. Calendar
and Gmail land in a Vocobase release, so both sit behind
`NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS` and this app ships dark until it is out.
**The flag governs adding only** — `sourceFor` still resolves a saved hook of
either kind, or turning the flag off would make a live action unreadable.

**The template scope** (`lib/actions/scope.ts`) is the picker's content and
exists for the reason `lib/variables/registry.ts` does: a template naming
something that does not exist is **not an error anywhere** — the platform
renders it as an empty string on every call, with no validation error and no
log line. The rule is symmetrical. Offer what will be there; **withhold what
will not**, because an offered name is a promise. A pre-call form is offered no
`extraction.*` and nothing the call produced; an action that is switched off
supplies nothing; columns come from an owned row's own `input` rather than from
the `supplies` summary, which would offer names nothing guarantees are there.
The post-call list is exactly the seven §7 names — four more would be confident
rows that render empty.

**Post-call is not pre-call plus more.** Vocobase renders a post-call template
against `session.variables` + `pre_call` + extraction + its synthetic fields
(`buildPostCallScope`). The flattened lookup columns and the call-time fields
live only in the resolved variables the PROMPT is rendered with, which it never
reads. So after the call a lookup column is offered as
`pre_call.<expose_as>.<column>` (and not at all without an expose-as name), a
declared variable that an enabled pre-call action fills in is dropped from
*Variables* (`session.variables` holds only what the caller passed), and the
*Call* group drops `from_number`, `to_number` and `call_direction`. A bare
`{{lead_name}}` in a post-call email rendered empty on a real call on
2026-09-25, and now paints amber. **Known gap, before the call:** a pre-call
action's own template renders against the initial variables + `pre_call`
(`buildPreCallScope`) and cannot see the flattened columns either, so the bare
names that stage still offers render empty too.

**`TemplateField` is the prompt editor, not a second one.**
`variable-mention-editor.tsx` already owned the expensive halves (parsing
`{{name}}` text, serializing it back unchanged, keeping the caret, the popup's
keyboard). What differed was the suggestion list and what a pill's colour means,
so those are optional props — `items`, `pill`, `trigger`, `listLabel`,
`emptyMessage`, `singleLine` — each defaulting to today's behaviour. It opens on
`{{` rather than `@`, because in a field whose whole value is a template `@` is
a second syntax for the same act and is surprising in a field holding an email
address. A path outside the scope is **amber where the prompt paints one red**:
the prompt's scope is derived from this agent and is complete, so a name outside
it renders empty, while this one mirrors the PLATFORM's contract, which grows on
its own release train. Nothing is marked while the scope is unread.

Three shapes the forms get right that a hand-written form per source would not:

- **The row lists are keyed differently per function.** `lookup_row` maps a
  column to a **variable**; `append_extraction` maps a header to a **value**.
  One editor serves both, so `buildActionBody` renames on the way out and
  `valuesFromInput` renames back on the way in. Posting `variable` to an append
  is accepted as an object with an unknown key and writes nothing — no error, no
  log line, an action that runs on every call and does nothing.
- **`valuesFromInput` keeps a key this build does not draw.** The form posts its
  whole input, so an omission is a removal.
- **A connection is asked for only when the tool is not yet bound.** Unbound,
  the platform's default picks from the partner-wide pool — somebody else's
  Google account. Same rule as the tools tab. `boundSlugs` is read off the
  agent's own owned rows rather than a second request.

**A refusal lands on the field it names.** The platform's 422 issues name their
own fields (`input.sheet_name`, `input.columns[2].header`), and a path into a
row list attaches to the list. An issue naming a field the form does not draw
stays in the banner rather than being attached to a guess, and **a problem
attached to a control is not also put in the banner** — two `role="alert"`s for
one failure are read twice and eventually worded two different ways.

**An action that skips is not an action that fails.** *Runs only when* defaults
from whatever the key field is templated from — an event's start, an email's
recipient — and waits for **every** path that field names. A fixed value yields
no condition: it is there on every call, so a condition on it can never fail.
The default is on screen and stops following the field once the reader edits the
list themselves.

**Nothing is guessed from a write's response.** Add, edit, reorder and delete
reload the list: a row's `position`, its serialized `source`, its `supplies` and
whether the backend bound a tool are all things only the read knows. **Pause**
is the exception — its result is a single boolean the click already knows — and
a failed pause is rolled back AND reported, because a row that springs back with
no explanation reads as a UI fault.

**Preview is rendered upstream, never here.** A second implementation of the
platform's template engine would agree on the easy cases and differ on exactly
the edge ones somebody opens a preview to check. A failed preview is reported,
never drawn as an empty one — "this action sends nothing" is a claim about the
reader's configuration that a failed request cannot make.

**Recent runs** is the only thing on the tab that says whether the configuration
WORKS; everything above it describes intent. Its own read and its own failure,
because a history that could not be fetched says nothing about whether the
actions are correct. An empty list is a fact about the **window** — 24 hours,
read through the platform's 30-day retention — and never about the agent.
`SKIPPED` renders *Skipped* and stays neutral; beside an error it would have
somebody debugging an action behaving exactly as asked.

**The inbound side.** Every request carries `?side=inbound`, writes included — a
write that drops it edits the OUTBOUND action of the same agent, silently and
with a success message. Before the platform release a 501
`INBOUND_ACTIONS_UNAVAILABLE` renders the face's actions read-only with the
sentence and **no "Try again"**: a retry for a feature that has not shipped is a
button that can never work. A write answering `inboundActionsSynced: false` is
**neither a success nor a failure** and is reported as neither; an **absent**
flag is not a failed sync, or every save in the product would carry a warning.
