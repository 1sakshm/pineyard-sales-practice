# Sales Practice — API contract (pineyard-voice-backend)

Implements the "Pineyard Sales Practice — Combined PRD" (23 Nov 2026). All responses use the
usual envelope `{ success: true, data }` / `{ success: false, error: { code, message }, details? }`.
Everyone authenticates with **Clerk** (`Authorization: Bearer <Clerk session token>`), except the
staff API (`X-Admin-Token`) and the tab-close beacon (one-time key).

Roles: **super admin** (`Account.isSuperAdmin`), **sales lead** (`SalesLead` row, matched by
email), **sales agent** (`PracticeAgent` row, matched by email). Workspace ADMIN/MEMBER roles do
**not** grant Sales Practice.

Scoring: Pineyard scores each call from the platform's extraction values with the persona's scorecard
(one criterion = one extraction key). No model is called. Agents never receive a score.

## `GET /api/me` (dashboard bootstrap) — new field

```
products: {
  salesPractice: [{ workspaceId, name, slug, as: 'LEAD' }],   // workspaces where this person is a lead
  practiceAgent: boolean,                                     // is a sales agent somewhere
  practiceAppUrl: string | null                               // pineyard-agent-simulator URL
}
```
Super admins (`account.isSuperAdmin`) may open Sales Practice in any workspace (they reach it via
the existing visiting flow or a workspace id). Dashboard rule: workspaces non-empty → voice agents;
`salesPractice` non-empty → Sales Practice; both → switcher. Neither, but `practiceAgent` → show
"This account is for practice only" with a link to `practiceAppUrl` (never onboarding).

## Agent API — `/api/practice` (pineyard-agent-simulator)

| Method & path | Body | Response `data` |
|---|---|---|
| `GET /me` | — | `{ agent: { id, email }, workspace: { name }, personas: [{ id, name, difficulty: 'EASY'\|'MEDIUM'\|'HARD', label: "Manoj (Hard)" }], today: { count, limit }, callCapSecs, practicePaused: boolean, openCall: { id, personaId, startedAt } \| null }` |
| `POST /sessions` | `{ personaId }` | 201 `{ id, room_url, token, max_duration_secs, end_key }` — connect with Pipecat `DailyTransport` to `room_url`/`token` |
| `POST /sessions/:id/end` | `{ reason?: 'REP'\|'TIME_CAP'\|'ERROR' }` | 204 |
| `POST /sessions/:id/end-beacon?key=<end_key>` | any (or `{ key }`) | 204 always; for `navigator.sendBeacon` on tab close; no auth header |

Errors an agent app must word (codes): `PRACTICE_NO_ACCESS` 403 ("This email doesn't have
access. Ask your manager."), `PRACTICE_NOT_ENABLED` 503/404, `PRACTICE_PERSONA_UNAVAILABLE` 404,
`PRACTICE_DAILY_LIMIT` 429, `PRACTICE_LINES_BUSY` 409 ("All practice lines are busy, try again in a
minute"), `PRACTICE_START_THROTTLED` 429 with `details.retryAfterSecs` → **retry quietly
("Connecting…") for up to 2 minutes, then "Busy, try again"**, `INSUFFICIENT_CREDITS` 402
("Practice is paused. Ask your manager."). A new start ends the agent's previous live call.
The app enforces the call cap (warn at 1 minute left) — the server cannot end a call.

## Dashboard API — `/api/workspaces/:workspaceId/practice` (leads, super admins)

Every route: 403 `FORBIDDEN` for anyone else; 404 `PRACTICE_NOT_ENABLED` until staff turn it on.
A lead is always scoped to their own team; a super admin sees all and may pass `leadId`.
Report filters (query): `from`, `to` (ISO, default last 30 days, ≤366 days), `personaId`,
`difficulty`, `agentId`, `leadId` (super admin only).

| Method & path | Notes |
|---|---|
| `GET /context` | `{ workspace: { id, name, slug }, as: 'LEAD'\|'SUPER_ADMIN', leadId, settings: { liveCallCap, dailyLimit, callCapSecs, defaultPassScore }, leads: Lead[] (super admin only) }` |
| `GET /personas` | `Persona[]` (+ `calls`, `averageScore` in the window) |
| `GET /voices` | the voices a persona may use (same shape as `GET /api/workspaces/:id/voices`) |
| `GET /persona-library` | `[{ key, name, difficulty, summary, promptFields, criteria, passScore }]` |
| `GET /personas/:id` | `Persona` |
| `POST /personas` | `{ name, difficulty, voiceId, promptFields: { identity, situation, objections, push, agree }, criteria: [{ key?, question, type: 'yes_no'\|'scale_0_10', weight 1-5, fatal }] (1-30), passScore? }` → creates the platform agent; unpublished |
| `POST /personas/from-library` | `{ key, voiceId, name? }` → copy; unpublished |
| `PATCH /personas/:id` | any of the create fields; criteria/pass score change bumps `scorecardVersion` |
| `POST /personas/:id/publish` · `/unpublish` | publish refuses `PRACTICE_PERSONA_NOT_READY` 409 unless extraction is on with every key |
| `POST /personas/:id/duplicate` | `{ difficulty? }` |
| `DELETE /personas/:id` | 409 `PRACTICE_AGENT_IN_USE` once it has calls (unpublish instead) |
| `GET /agents` | `[{ id, email, status: 'INVITED'\|'ACTIVE'\|'REMOVED', leadId, leadEmail, addedAt, activatedAt, removedAt, lastActiveAt, totals }]` |
| `POST /agents` | `{ emails: string[] (≤500), leadId? (super admin: required) }` → `{ added[], restored[], rejected[{ email, reason: INVALID_EMAIL\|DUPLICATE\|ALREADY_ADDED }] }`; each added gets a Clerk invite to the simulator |
| `GET /agents/:id` | agent report: `{ agent, totals, personas, weakest, trend, extracted, calls }` |
| `POST /agents/:id/resend` · `/remove` | |
| `POST /agents/move` | super admin: `{ agentIds, leadId }` → `{ moved }` |
| `GET /overview` | `{ window, totals: { calls, scoredCalls, activeAgents, averageScore, passRate, practiceMinutes, creditsSpent }, change: { calls, activeAgents, averageScore, passRate } (absolute vs previous period), team: { agents, neverSignedIn }, top[], bottom[], personas[], biggestGaps[] }` |
| `GET /leaderboard` | `{ ranked: [{ agent, rank, totals }], unranked: [...], minCalls: 3 }` |
| `GET /gaps` | `[{ key, question, type, applied, passed, passShare, agents: [{ agentId, agent, missed, applied }] }]` lowest first |
| `GET /calls` | `?page&limit&scoreStatus` + filters → `{ items: [{ id, agentId, agent: { id, email }, personaName, difficulty, status, scoreStatus, score, passed, durationSecs, startedAt, endReason }], total, page, limit }` |
| `GET /calls/:id` | call view: row + `{ endedAt, passScore, fatalFailed, scorecardVersion, answers: [{ key, question, type, weight, fatal, raw, answer }], scorecard, extracted, transcript: [{ role, content, timestamp }] \| null, credits }` |
| `POST /calls/:id/rescore` | only `scoreStatus: FAILED` |
| `GET /export?kind=leaderboard\|agents\|calls` | CSV |

`totals` = `{ testCalls, scoredCalls, practiceSecs, averageScore, bestScore, passRate, trend: { direction: 'up'\|'flat'\|'down', change } \| null, lastActiveAt }` (testCalls = calls).
Score statuses: `PENDING` (waiting for extraction, up to 30 min), `SCORED`, `TOO_SHORT` (under 60 s
or nothing said; counted as a call, never averaged), `FAILED` ("Not scored", Retry).

## Staff API — `/api/admin` (pineyard-voice-admin, `X-Admin-Token`)

| Method & path | Notes |
|---|---|
| `GET /workspaces/:id/practice` | `{ enabled, live_call_cap, daily_limit, call_cap_secs, default_pass_score, leads, agents, published_personas, calls, live_calls }` |
| `PATCH /workspaces/:id/practice` | `{ enabled?, liveCallCap? (1-200), dailyLimit? (1-500), callCapSecs? (120-1800), defaultPassScore? (0-100) }` |
| `GET /workspaces/:id/practice/leads` | `[{ id, email, signedIn, createdBy, createdAt, removedAt, agents }]` |
| `POST /workspaces/:id/practice/leads` | `{ email }` → 201 lead + `invited` (Clerk invitation to the dashboard); 409 `PRACTICE_ALREADY_ADDED` |
| `DELETE /workspaces/:id/practice/leads/:leadId` | removes; their agents stay (move them in the dashboard as a super admin) |

## Environment

`PRACTICE_ENABLED` (kill switch, default true), `PRACTICE_STARTS_PER_MINUTE` (default 4),
`PRACTICE_APP_URL` (simulator URL, used for agent invites and `/api/me`).
