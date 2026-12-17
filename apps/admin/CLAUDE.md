# CLAUDE.md — pineyard-voice-admin

Super-admin dashboard for **Pineyard platform operators** (Pineyard staff, not customers). Next.js (App Router) + TypeScript + Tailwind. Frontend over the privileged `/api/admin/*` routes of `pineyard-voice-backend`.

**Tenancy model it administers:** Accounts (Clerk-authenticated users) own Workspaces; workspaces have members with role `ADMIN` or `MEMBER`. Credits and billing live on the Account.

## Purpose

One place for Pineyard's super admin to run the platform:

- **Accounts** — list/search all accounts, view detail (workspaces owned, memberships, Clerk identity, credit balance), suspend/reactivate.
- **Workspaces** — browse all workspaces, owners, members and roles.
- **Billing** — the core surface: per-account credit balances, grant/deduct credits (with reason), full transaction history with filters, platform-wide usage summaries.
- **Operations** — campaign/session activity overview, platform settings.

## Architecture

- Pure frontend over the backend's privileged `/api/admin/*` routes on `pineyard-voice-backend`. No direct DB access, and no Clerk: a customer session grants nothing here.
- **Every request to the API is made on the server.** Pages are server components calling `lib/staff.ts`; anything a client component needs to trigger goes through a server action in that route's `actions.ts`. Mostly those are mutations, but not all of them — `/wallet` reads through `quoteTopup` and `pollTopup` as well, because a client component may not hold the token to read with. Nothing in the browser ever holds the staff token or an API response it was not sent.
- Staff auth is a single shared token entered on `/login` and kept in an **httpOnly cookie** (`pineyard_staff_token`), never `localStorage` — a value readable by script is a value an injected script can post elsewhere. `POST /api/session` checks the token against the API before storing it, so a wrong token produces a login error rather than a console whose every page fails one at a time. `DELETE /api/session` signs out. `middleware.ts` redirects a caller with no cookie to `/login`, but it is a convenience: the backend's 401 is the enforcement point, and `staffFetch` turns one into the login screen from any page.
- All credit arithmetic is the backend's. The console formats the decimal strings it is sent and never parses money into a float — there are two exceptions. The confirm step's projection (`projectBalance`) does exact integer arithmetic on the scaled value, so the number it promises is the number the write produces. And `rupees()` in `lib/format.ts` formats a JS number, because the supplier wallet's amounts arrive as whole-rupee JSON numbers rather than decimal strings and nothing on `/wallet` does arithmetic on them — the backend sends `base`, `gst` and `total` already split.

## Pages

| Route | What |
|-------|------|
| `/login` | staff token entry |
| `/` | platform counts — accounts, workspaces, agent pool, campaigns by status, credits outstanding |
| `/accounts` | paginated list, search by email or name |
| `/accounts/[id]` | identity, owned workspaces, memberships, recent ledger, the credit adjustment form, and the Super admin section — grant or revoke the platform-wide flag, with when it was granted |
| `/accounts/onboard` | one form for a whole new customer: account, workspace, agents, numbers, opening credit, tier |
| `/accounts/transfer` | moves everything one account owns to another — preview, checkbox, typed confirmation |
| `/workspaces` | paginated list with owner and counts |
| `/workspaces/[id]` | members with roles, assigned agents, campaigns, the control that moves one campaign to another workspace, and the Sales Practice section (see below) |
| `/agents` | the pool: assigned and unassigned, with in-place assignment |
| `/phone-numbers` | DID inventory, and the workspace renting each number; sortable by Number, Rented on and Next renewal (`?sort=`); `?view=released` lists every number that left a workspace, and why |
| `/billing` | the global ledger, filtered by account and type |
| `/tiers` | the voice tier catalogue: list price and billing increment (both inline editable), the default-tier selector, accounts on each, and Sync |
| `/resources` | pooled-resource mappings, and the form that maps one — the only way a tool connection becomes visible to anybody |
| `/concurrency` | the platform's call pool, what has been allotted out of it, and each account's allotment (inline editable) |
| `/wallet` | Pineyard's balance with the voice platform, the critically-low alert, Add money (a payment link minted upstream and watched until it settles — credited, expired, or an amount mismatch), and the recent links, each removable unless it records a payment |
| `/super-admin-activity` | the audit of the super admin flag: every bypassed write, plus each grant and revoke; filtered by account or workspace, searched by email or workspace name (capped at 200 characters, the API's own limit) |

**Onboard and Transfer are the two writes that reach the whole tenancy graph**,
and both exist because done by hand across this console each is six requests
with nothing tying them together — and every half-finished state is silent. A
workspace whose owner has no membership row cannot be opened by its owner, and
no page here would show it.

`/accounts/onboard` reads three pool listings that already exist — unassigned
agents, free DIDs, the tier catalogue — so it adds no read surface. An API that
does not serve one of them is **stated**, not rendered as an empty picker:
"nothing is available" and "this console cannot see what is available" send the
operator to different places, which is the same rule `/phone-numbers` follows.
Two things the review step says that a button label cannot fit — assigning a
number starts a billing cycle whose first charge lands a month from now, and a
brand-new sign-in identity was created but never emailed to anybody, so somebody
still has to tell the customer.

`/accounts/transfer` is three steps, and the middle one is the point. **Changing
either picker clears the preview**, so the sentence on screen always describes
the pair the button will act on — a preview fetched for one pair sitting above a
confirm button pointed at another is exactly how an irreversible write lands on
the wrong account. The preview names the three things that do *not* move,
because each is a way to be surprised afterwards: other members keep their seats
and roles, the ledger stays where the charges were incurred, and the call-line
allotment belongs to the account rather than the workspaces — so a busy book of
business landing on an account allotted three lines is a working customer about
to stop working. A tier the destination already holds stays on the source, and
the preview says which. Then a checkbox, then `ConfirmDialog` with the source
address typed: this is the case `confirmWord` exists for, since nothing about it
can be undone by clicking the same control again.

**Before the backend ships `/api/admin/customers/onboard` and
`/api/admin/account-transfers`, both pages render and both fail only at the
confirm click — and that is expected**, the same deploy window `/wallet`
documents. Onboard reads only pool listings that already exist, and Transfer's
only read is the preview, so there is no request either page can make on load
to learn that its *write* is not served. `RouteNotServedError` is an `ApiError`,
so the server action catches it like any other refusal and the form shows
"This API does not serve /api/admin/…" as the inline error after the click,
nothing having been written. Do not file that as a console bug: check whether
the backend that serves those two routes is deployed first. Two things the
forms do after a refusal follow from the same rule that the sentence on screen
must describe what the button will do. **A refused transfer commit clears the
preview** — a `409 CONCURRENT_MODIFICATION`, a `422 NO_WORKSPACES` or a 404
means the backend has just said the preview is stale, so the summary, the
checkbox and the confirm button go, the error stays, and the next commit can
only follow a fresh preview. **A refused onboarding refreshes the pool** — the
backend's `AGENT_NOT_AVAILABLE` and `PHONE_NUMBER_NOT_AVAILABLE` messages say
"refresh the pool and try again", so the form calls `router.refresh()` on
failure as well as success, and drops any selected agent or number the
refreshed pool no longer holds, so the retry cannot re-send the id that was
just refused.

**Moving one campaign between workspaces** is the third write that crosses a
tenancy boundary, and it lives on `/workspaces/[id]` rather than on a page of
its own: the campaign is already listed there, and a move starts from the row
being read. Two steps, as the credit form is — choose the target and read what
the move would do, then agree to it — and two of the preview's sentences are
the whole point, because they are what surprises people afterwards. **The call
history and its charges stay with the source**: a call is recorded and billed
where it was dialled, so the target inherits a campaign with no history under
it. And **the agent and the phone numbers are removed**, because both belong to
a workspace — so the campaign arrives paused with nothing to dial with, and
somebody in the target has to set both before it can run. The preview also
separates the contacts the target already holds from the ones it gains: a
matching phone keeps the target's **own** record, untouched, and an operator
agreeing to a merge should know which half is which.

**The count the operator read is the count that is sent.**
`expectedContactCount` is the preview's `counts.contacts`, passed through
untouched. The backend re-counts inside its own transaction and refuses with
`409 CONCURRENT_MODIFICATION` when the two disagree, naming both figures. A
count recomputed at the moment of the click would always agree with itself,
which would leave the safeguard looking exactly as it does now while moving
whatever the campaign happens to hold. A refused move clears the plan and keeps
the error, the same rule `/accounts/transfer` follows.

**Deleted workspaces are listed in the picker, greyed out and unselectable.**
Hiding them would make a workspace somebody deleted indistinguishable from one
that never existed, and staff use this console to answer exactly that question.
The backend refuses a deleted target anyway, so this is about saying why before
the click rather than after it. A target deleted *between* the search and the
confirm is the case that needs both: the refusal clears the plan and re-reads
the list, so the workspace that was just refused comes back greyed and the
selection is dropped — the same thing the onboarding form does when its pool
refuses an id.

**The nav marks exactly one row.** Nesting these two under Accounts broke the
old `startsWith` rule — on `/accounts/onboard` both Accounts and Onboard
customer claimed to be the current page. The longest matching href wins, so
`/accounts/abc` still marks Accounts.

**Credit adjustments are two steps.** The form takes a signed amount and a required note; the confirm step states the balance before, the movement, and the balance after in words. "-1000" typed into a field and "this account drops from 1,200 to 200" read very differently, and only the second is checkable at a glance. An overdraw is refused here as well as by the API, so the reader learns it before agreeing rather than after.

**`/phone-numbers` reads `GET /api/admin/phone-numbers`,** which the backend now serves. The page keeps its fallback for an API that does not: it says so, naming the endpoint it wants, rather than rendering an empty inventory — "the platform owns no numbers" is a very different and much more alarming statement than "this API does not serve that route yet". `RouteNotServedError` is what tells those apart, and detail pages check for it before calling `notFound()`, so a missing endpoint never reads as a missing row.

**Released** (`?view=released`) reads `GET /api/admin/phone-numbers/released` and follows the same rule. It sits beside the filter chips but is a separate listing (closed rentals, plus pool numbers the carrier released with no workspace to name), so it is a `?view=` with no count rather than a `?filter=`. Sync is no longer purely provider facts: a number VoiceLink reports released is released here too (`RELEASED_UPSTREAM`, "Released by carrier"), so the Sync dialog and its result sentence say so, and a number in that state is not counted "In the pool".

**Reserved for internal use** (`reserved` on a staff row, set by `PATCH /api/admin/phone-numbers/:didId { reserved }`) means no workspace can rent the number; staff can still assign it. Rows carry an "Internal" badge, the "Reserved" chip counts them, and "In the pool" excludes them because they are not rentable. Reserving a rented number leaves it with its workspace and it returns to the reserved set on release; the confirm dialog says so. An API that omits `reserved` gets no reserve control on the row ("Reservations not reported") rather than a guess.

**Assigning a number** (`POST /api/admin/phone-numbers/:didId/assign`) is the row's Assign button: a workspace picker (the same `searchWorkspaces` action and deleted-greyed rule as the campaign move), then a review that says no charge today and the owner is billed the catalog price from a month out. Taking a number from the workspace renting it sends `force: true` only after an explicit "Take it from …" tick; Unassign (`workspaceId: null, force: true`) is a `ConfirmDialog` that says the workspace loses it with no refund. Every refusal — a 409 because the number changed hands, a carrier-released number — shows the backend's own sentence in the dialog. A carrier-released row gets no Assign button. The dialog refreshes the page only after its receipt is closed.

**Tiers.** `/tiers` prices what the platform sells; the catalogue itself is
synced and never authored here. Two things on that page are claims rather than
decoration:

- **A missing default tier is announced above the table.** With none set, every
  account that was never explicitly assigned a tier holds *nothing* and is
  offered no tiered voice at all. That is deliberate at the API — the
  alternative prices somebody's calls off an arbitrary row — but it is
  invisible from the customer's side, so the person who can fix it is told.
- **Editing a list price moves everyone on the tier who has no rate of their
  own**, and the field says how many before the click. This is the opposite of
  the DID catalog price, which never reaches a live rental: a rental captured a
  price agreed at a moment in time, while a tier rate is a standing rate on a
  running service. An account that must not move is given its own rate on its
  account page.
- **The billing increment beside the price follows the same rules.** A call's
  duration is rounded up to the increment before it is priced; unset means
  per-second, which the cell says in words rather than leaving a blank in a
  billing column. Editing it — including the one-click "Per second" clear,
  which confirms through a dialog — moves every account on the tier without an
  increment of its own, and says how many before the click. Values are refused,
  never rounded.

The default-tier control uses `aria-disabled` with the reason rendered beside
it, not `disabled` with a tooltip — the reason is the actionable part, and a
`disabled` button leaves the tab order so a screen-reader user never reaches
it. Prices are validated in the browser as well as at the API, because an
operator should learn that `1.5.2` is not an amount before the round trip.

The account page's **Tiers** form is one form, one Save, whole-set replace,
matching the API's `PUT`. Per-row endpoints would turn one intention into three
requests that can half-land, with no way to tell which half did. An empty set
is not "no plan" — it means the account falls back to the default, and the form
names which tier that is, or warns when there is no default to fall back to. A
blank rate means the tier's list price, which the placeholder says on every row
because an empty money field is exactly where zero gets assumed. The billing
increment override sits beside the rate override with the same
empty-means-default convention; its placeholder names the tier default read
from the assignment the API returned, so a retired tier still names the
increment the account is actually billed in.

**Resources.** `/resources` exists because of one asymmetry: documents,
dictionaries and functions map themselves when a workspace creates one, but a
tool **connection** cannot — connecting an integration is an OAuth flow outside
the platform, so a connection is born unmapped and is invisible to every
workspace until staff map it. With no UI for the mapping endpoints, none ever
had been, which is why every customer's integrations tab reported that none
were available.

The table lists **mappings, not candidates** — there is no endpoint that
enumerates the platform's unmapped resources — so the id is typed into the form
rather than picked from a list. That is safe: a resource belongs to at most one
workspace and the id names which, so a typo maps nothing and is corrected by
mapping the right id. The listing is cursor-paginated with `meta.next_cursor`,
which `apiFetchPage` exists to preserve: `apiFetch` returns only `data`, and a
listing that cannot see the cursor cannot keep this console's rule that nothing
is silently truncated.

**Concurrency.** `/concurrency` divides the third resold resource, after DIDs
and tiers: the platform sells Pineyard a pool of simultaneous calls, and Pineyard sells
slices of it to accounts. Two things on the page are claims rather than
decoration.

- **The pool may be unavailable, and that is not an error page.** It is read
  live from the platform, while an allotment is Pineyard's own commercial decision
  and does not need the supplier to answer — so staff can still see and change
  allotments while it is unreachable. It renders as unavailable, **never as
  zero**, which would read as "the platform has no capacity".
- **Overcommitting is stated, not prevented.** Allotting 150 lines out of a
  pool of 100 is legitimate — not every account dials at once — and refusing it
  would make a staff write depend on a live upstream read. The banner says how
  far over it is and what it would cost if enough accounts dialled at once,
  the way the customer's billing projection states a shortfall rather than
  blocking a rental.

**`null` and `0` are opposite states and never render alike.** An account with
no allotment falls back to the platform default; one set to `0` has been
stopped and cannot place a call. In a table both look like "nothing set", so
each row says which it is in words, and **Clear is its own button** rather than
an empty submit — a blank box read as "restore the default" is one keystroke
away from silently returning a halted account to service.

Numbers are validated in the browser as well as at the API, because an operator
should learn that `2.5` is not a number of phone lines before the round trip —
the same rule the tier price field follows.

**`/wallet` is not `/billing`.** `/billing` is what Pineyard's customers hold;
`/wallet` is what Pineyard holds with its supplier, one balance behind all of them.
A payment link minted there credits Pineyard's wallet only and must never be sent to
a customer. There is no callback for a paid link, so the page polls the API
every thirty seconds while a link is open, and stops on `expires_at` by its own
clock. When the API says the wallet is `low` (under `WALLET_LOW_BALANCE_INR`
on the backend, default ₹25,000), every console page carries a banner saying
so; the balance tile never renders ₹0 for a supplier that did not answer.

**Removing a top-up link is housekeeping, and the dialog says what it is not.**
The supplier exposes no endpoint that voids a link it has minted, so a removed
link stays live and payable until its own expiry and **keeps counting against
the five-open-link ceiling**. That second fact is the one worth stating twice:
the operator most likely to reach for Remove is one who has just been refused
with `OPEN_ORDER_LIMIT`, and removing a row is not what lets them mint another.
A `CREDITED` or `MISMATCH` row gets no control at all rather than a disabled
one — the backend refuses it, so a disabled button would promise a capability
that is not coming. `MISMATCH` is the one to be careful with: it is *not*
credited, so a rule written against `credited_at` or against the terminal set
would offer to delete the only record of a payment that did not match its link.
The backend decides the same question on a status it re-reads from the platform
rather than the one stored, because there is no callback and a row reading
`CREATED` may have been paid since the last poll.

**Before the voice platform ships its top-up endpoints, `/wallet` is an error
page, and that is expected.** The two are separate deploys: this console and
`pineyard-voice-backend` can both be live while the platform's `/billing/topup/*`
routes still 404. In that window the backend *does* serve
`/api/admin/wallet/topup-config`, calls upstream, gets a 404, and answers with
a normal error envelope — `404 RESOURCE_NOT_FOUND`, "Not found." That is not
the same failure as `RouteNotServedError`, which `lib/api.ts` raises only when
a 404 body is *not* the API envelope (Express's own HTML for a path it does
not route). The page's `tolerate()` catches only the latter, so the envelope
404 reaches `error.tsx` and `/wallet` reads "Not found."

Two things follow. The banner and the balance tile are unaffected —
`readWalletOrNull` swallows every failure but a rejected token, so every other
console page is untouched and the banner simply stays quiet. And the fix, if
this window is long enough to be worth one, is for the page to tolerate
`RESOURCE_NOT_FOUND` alongside `ROUTE_NOT_SERVED` and draw a `PendingRoute`
panel saying the voice platform has not enabled top-ups yet. Until then, do
not file "Not found." on `/wallet` as a console bug: check whether the
platform's endpoints are live first.

**Sales Practice.** The AI role-play product (sales agents practise calls
against personas; sales leads run it from the dashboard) is provisioned from
the Sales Practice section of `/workspaces/[id]`, over
`/api/admin/workspaces/:id/practice*` and `/api/admin/practice/*` (contract:
`pineyard-voice-backend/docs/2026-11-24-sales-practice-v2.md` §6). Files, all
in `app/(console)/workspaces/[id]/`:

- `sales-practice-section.tsx` — the section shell: status, figures, limits.
- `practice-status.tsx` — **Off / Setup / Live** with the readiness checklist
  (an active lead, a lead who signed in, published personas, credits). Setup
  lets leads build and test while agents cannot call and their invites are
  held; readiness is advice, not a gate. Turning it off confirms, naming who
  it reaches.
- `practice-settings-form.tsx` — every staff limit in one form, one Save,
  only changed fields sent, caps typed in minutes and sent in seconds. The
  live-call cap is checked against `max_live_call_cap` (the platform's
  `PRACTICE_MAX_LIVE_CALL_CAP`), falling back to the backend default of 50.
- `practice-leads.tsx` — the sales-lead lifecycle: add one or paste many,
  invite state, resend, rename / change an unsigned-in lead's email, remove
  (optionally moving their agents), restore, delete a removed lead with no
  history, and add agents to a lead's team.
- `practice-ops.tsx` — usage and credits, health with "retry scoring", the
  live-call table (polled every 15 s), personas. `practice-backfill.tsx` is
  the scoring-rules re-score (`POST /api/admin/practice/rescore-backfill`),
  under Health per workspace and on the overview platform-wide; each run is
  budgeted, so it offers to run again while `remaining > 0`.
- `practice-erase.tsx` — S21 erasure of a **removed** agent, by id (the staff
  API lists no agents; the id is on the "Agent removed" audit row), with a
  typed `ERASE`. A 409 `PRACTICE_AGENT_NOT_REMOVED` sentence is shown as is.
- `practice-audit.tsx` — the practice activity log, cursor-paged.
- `practice-actions.ts` — every write and the two client-side reads, each
  checking its arguments at runtime (S29) before the request leaves.

Rules and formatting shared by the actions and the forms are in
`lib/practice.ts`. **The console reads v2 fields defensively**: it routinely
deploys ahead of the backend, so the practice read goes through
`practiceView()`, which derives the status from `enabled` on an older API and
renders every v2 field it did not receive as "not reported", never as zero or
off; each sub-panel whose route is not served renders `PendingRoute`.

## Fail-closed rules

Borrowed from the customer dashboard and non-negotiable here too, because this console is read by the people who decide whether something is broken:

- **Errors render as errors.** `app/(console)/error.tsx` shows the message and the digest. A blank table and a failed request look identical, and only one of them means the platform needs looking at. In a production build Next replaces a server error's message with a placeholder and keeps only the digest, so the page detects that and leads with the digest instead of presenting the placeholder as the reason.
- **A capped list says it is capped.** The staff API caps a detail view's relations at 100 rows and reports the true total separately; `SectionCount` renders both, so a heading never states a page size as a fact about the platform. The billing account picker does the same for its own cap.
- **Absent values render `Not set`**, never a blank cell — a field that vanishes when unset makes "nobody set this" indistinguishable from "this does not exist".
- **An empty table says why it is empty**, and says it differently when a filter is applied.
- **Nothing is silently truncated.** Where a picker is capped, the page says how many it is showing out of how many exist.
- **Status is never carried by colour alone** — a ledger amount is signed as well as tinted.
- **Timestamps are UTC**, pinned in `date()` rather than left to the machine. The console renders the same instant from server components (the container's zone) and client ones (the browser's), and an unpinned formatter makes the two disagree and React log a hydration mismatch. A surface showing one says so — the super admin activity table names it in its column header.

## Stack & commands

```bash
npm install
npm run dev      # port 3020
npm run build && npm run start
npm run lint
npm test         # Vitest
npx tsc --noEmit
```

Light theme only, as in the customer app: no `dark:` variants, no `prefers-color-scheme` block. Colour lives in the token block at the top of `app/globals.css`; components reference tokens (`var(--surface)`) and never hardcode a colour.

`tsconfig.json` targets ES2020 rather than the customer app's ES2017 — the confirm step's balance projection uses BigInt literals, which is the whole point of it not being float arithmetic.

## Environment

`.env.local` (gitignored — never commit):

```
API_URL         # pineyard-voice-backend origin, default http://localhost:3001
DASHBOARD_URL   # customer dashboard origin, for Sales Practice's "Open in dashboard" link
```

Deliberately not `NEXT_PUBLIC_`: no request to the API is made from a browser, so the origin has no reason to be in the bundle. `DASHBOARD_URL` is server-side for the same reason (`lib/dashboard.ts`). Unset, the link is drawn only when `API_URL` is a local backend (to `http://localhost:3002`); anywhere else it is omitted and the section says "Dashboard link not configured" rather than guessing a production host from the API's. There is no staff token in the environment — staff type it into `/login` and it lives in their own cookie.

## Working style

Small meaningful commits as you go. Admin UI favors dense tables, filters, and explicit destructive-action confirmations. Every mutating action (credit grant, suspension) shows exactly what it will do before it does it.

## Design system

Colour lives in the token block at the top of `app/globals.css`; components
reference tokens (`var(--surface)`) and never hardcode a value. The full
research and decision record is `docs/plans/admin-console-experience-wave.md`.

Two accents, with separate and non-overlapping jobs:

- **`--accent`** (deep teal) is interactive: links, primary fills, active nav,
  focus rings. It is deliberately nothing like the customer app's indigo,
  because the console and the product are two front ends over the same kind of
  API and only one of them writes to every account on the platform.
- **`--staff`** (rust) is **reserved for the shell** — the wordmark and the
  environment badge — and appears nowhere inside a page. A colour used in
  exactly one place is what makes that place recognisable; spending it on a
  button would spend the identity too.

The neutral ramp is warm stone rather than the customer app's blue-violet, for
the same reason. Every text token clears WCAG AA on both `--bg` and
`--surface`; `--border-control` clears 3:1 as the boundary of a control.
Motion is one duration and one curve (`--dur-fast`, `--ease`), zeroed under
`prefers-reduced-motion`, because every state this app can be in is also stated
in words.

**The environment badge is not decoration.** `lib/environment.ts` infers the
tier from `API_URL` — local, staging, or production — and the badge names the
tier *and* the host, on every page and on `/login` before a token is typed. It
is inferred rather than configured separately: a second variable can be wrong
while `API_URL` is right, and a badge reading STAGING over a production host is
worse than no badge. An origin it cannot parse is badged **Production**, which
is the fail-closed answer.

## Shared components

Pages compose these rather than re-deriving them. Route paths and `lib/api.ts`
contracts are not theirs to change.

| Component | What it is for |
|-----------|----------------|
| `ui/table` — `TableFrame`, `Tr`, `Th`, `Td` | the one listing shell: 1px row rules, a heavier header rule, right-aligned tabular figures, its own horizontal scroll |
| `ui/toolbar` — `TableToolbar`, `FilterTabs`, `ClearFilters`, `ToolbarNote` | search/filter band; filters live in the URL so a filtered listing is a page staff can paste to each other |
| `ui/status-pill` — `StatusPill`, `PlatformStatus` | a status as a **word first**, tone second; an unrecognised platform status still renders, as itself |
| `ui/empty-state` — `EmptyState`, `EmptyTableRow` | "none exist" and "none match" are different facts and never share a sentence |
| `ui/skeleton` — `Skeleton`, `TableSkeleton`, `PageHeaderSkeleton` | every route has a `loading.tsx` at the page's real dimensions, so nothing flashes blank or jumps |
| `ui/confirm-dialog` — `ConfirmDialog` | focus-trapped, Esc-cancels, focus starts on **Cancel** and never on the destructive button; `confirmWord` gates the actions that cannot be undone by clicking again, `caseSensitive={false}` opts a word like an email out of case matching, and what was typed is handed to `onConfirm` so a caller can check it again server-side |
| `ui/section` — `Section`, `SectionStack`, `Field`, `FieldGrid` | one rhythm for every drill-down, so a page with four sections reads as one document |
| `ui/pending-route` — `PendingRoute` | the "this API does not serve that route" panel, in one place |
| `shell/low-balance-banner` — `LowBalanceBanner` | the supplier wallet's "critically low" line, on every console page; renders nothing when the wallet is not low or could not be read |
| `lib/paginate` | paging for `/agents` and `/phone-numbers`, whose endpoints return the whole set at once |
| `ui/sortable-th` — `SortableTh`, with `lib/sort` | a column header that sorts a whole-set listing through `?sort=<col>` / `?sort=-<col>`, `aria-sort` on the cell; nulls sort last both ways |

## Consequences, stated before the click

Every mutating control says what it will do. Where the consequence does not fit
in a button label, it goes through `ConfirmDialog`:

- **Clearing a tier price** takes the tier out of service for everyone — an
  unpriced tier is not free, it is off. Typed confirmation.
- **Moving an assigned agent** ends a workspace's access and detaches the
  documents, dictionaries and functions hanging off it; the dialog names both
  workspaces. Assigning an *idle* agent takes nothing from anybody and stays
  one step.
- **Moving a campaign to another workspace** has a dialog of its own rather
  than `ConfirmDialog`'s: choosing the target is a search, so there is a picker
  and a preview before there is a decision to confirm. It owes its reader the
  same things — Esc cancels, Tab stays inside, the page behind does not scroll
  away, and focus returns to the control that opened it.
- **Un-mapping a resource** makes it invisible to its workspace; for a tool
  connection, invisible to everybody, since nothing but staff can map one.
- **Making a tier the default** re-prices every account with no plan of its own.
- **Syncing the catalogue** can retire tiers, so it says so first.
- **Assigning a number** to a workspace states the billing start and, when it is taken from another workspace, needs a tick; **unassigning** confirms that the workspace loses it with no refund.
- **Reserving a number** (or unreserving it) changes who can rent it and is invisible to customers, so both directions confirm, naming the renting workspace when there is one.
- **Creating a payment link** states its consequence in the button label
  itself — "Create ₹5,900 payment link" — rather than in a dialog, which is
  the first sentence above and not the `ConfirmDialog` rule. What it buys is
  the distinction that matters here: the payer is charged more than what lands
  in the wallet, because GST is on top and is not credited. The quote line
  above the button spells out both numbers.

- **Granting super admin** takes the account's email typed, because it is the
  widest single permission the console hands out: owner rights in every
  workspace on the platform, without a membership row anywhere. **Revoking
  does not** — it is the safe direction and takes a click. Both go through
  `setSuperAdmin` in the account route's `actions.ts`, and the backend writes
  the column and the audit row in one transaction.

  **The typed email is checked in the action as well as in the dialog.** A
  server action is a POST endpoint of its own, and a safety mechanism that
  lives entirely outside the mutation it protects is a comment rather than a
  check — this was the only mutation in the repo shaped that way. It is not a
  second access control: the staff cookie is the real one, and anyone holding
  it can click through the dialog. On a grant the action re-reads the account
  from the API and compares — a request checked against an email the same
  request supplied would check nothing — and refuses in words before the PATCH.
  Case and surrounding whitespace are folded at both ends, because an email is
  the same mailbox either way; `ConfirmDialog`'s `caseSensitive={false}` is
  opt-in for exactly this and the default stays case-sensitive, which is what a
  workspace name needs.
- **`/super-admin-activity` records every non-GET request that bypassed
  membership**, not every "write" in the operator's sense — so a POST that
  only reads (a search, a preview) appears there too, alongside each `GRANT`
  and `REVOKE` of the flag. Reads by verb (`GET`) are never recorded, and
  neither is anything done inside a workspace the account is an ordinary
  member of. Before the backend serves `GET /api/admin/super-admin-actions`
  the page shows `PendingRoute`, never an empty table.
- **The Who column reads two different fields, and conflating them was a wrong
  attribution.** `account` is who ACTED and is null on a grant or revoke: the
  console authenticates with one shared `ADMIN_STAFF_TOKEN`, so the request
  genuinely names nobody. `subject_account` is who the flag was done TO. Those
  rows read *Staff console* with "granted to" / "revoked from" beneath, and a
  row carrying neither reads *Not recorded* — never a blank cell and never the
  subject presented as the actor, which is what the backend's single
  `accountId` column used to produce for the most privileged operation in the
  product. Filtering by `?accountId=` therefore returns what an account DID;
  `?subjectAccountId=` returns what was done to it.
- **A search term the API refuses is an empty table with a reason, not the
  error boundary.** `q` is capped at 200 characters by the backend, which
  answers a longer one with a `400 VALIDATION_ERROR` — and staff search this
  page by pasting log lines, so the cap is reached by ordinary use. A 400
  thrown out of an async server component takes the whole page with it,
  *including the search box*, leaving the URL as the only way to correct the
  term. The page catches `VALIDATION_ERROR` and renders the API's own sentence
  in the empty row; everything else still throws. The input also carries
  `maxLength={200}` — the one `SearchField` call site that passes it, since the
  other three endpoints have no cap — but that is the courtesy: a hand-edited
  URL never meets it, which is why the page-level catch is the fix.
- **Its timestamps are UTC and the column says so.** The same instant is
  rendered on the account page from a client component, so an unpinned zone
  would have the two panels disagreeing by the reader's offset.
- **`super_admin_granted_at` is null for a flag set outside the console.** It
  is read from the newest `GRANT` audit row, so an account whose column was
  flipped directly in the database is enabled with no date, and the section
  says nothing rather than guessing. An older backend omits the field, which
  renders the same way.
- **An absent `is_super_admin` is `PendingRoute`, never "the same access as any
  customer".** Both that field and `super_admin_granted_at` are optional on
  `AccountDetail` for the same reason — this console deploys on Vercel ahead of
  the backend on Render routinely — so `undefined` is "this API cannot say".
  Rendering it as `false` would put a confident sentence about platform-wide
  permissions on the page over an answer nobody gave, so the section's body
  becomes the same pending panel the tier block on that page already uses.

Credit adjustment keeps its own two-step review, which is the model the rest of
these follow.
