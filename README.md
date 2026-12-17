# Pineyard Sales Practice

Sales agents practise sales calls against AI customers in the browser. Their calls are scored automatically,
and their leads review the scores, coach and assign practice from a dashboard.

It runs on its own database, Redis, Clerk application and Vocobase account: nothing is shared with any other deployment.

| Folder | What it is | Port |
|---|---|---|
| `apps/backend` | Express API + workers. Owns the data, starts calls on Vocobase, scores them | 3001 |
| `apps/simulator` | Agent app: pick a practice customer, have a voice call | 3003 |
| `apps/dashboard` | Lead dashboard: calls, scores, review queue, leaderboard, personas, assignments | 3002 |
| `apps/admin` | Staff console (turn practice on per workspace, audit, erase) | 3020 |

## How data flows

```
 agent ──► simulator ──POST /api/practice/sessions──► backend ──► Vocobase V2 API (persona agent, browser call via Daily)
                                                         │                │
                                                         │◄── transcript, extraction (webhook or the finalize sweep)
                                                         ▼
                                              Postgres: PracticeSession + score
                                                         ▲
 lead ───► dashboard ──GET /api/workspaces/:id/practice/...┘
```

The simulator and dashboard never talk to each other; the backend database is the shared source of truth.
Agents never see their score; leads do.

## Run it locally

Needs Node 22, Docker.

```bash
docker compose up -d                 # Postgres on 5433, Redis on 6380
cp apps/backend/.env.example apps/backend/.env            # then fill in the keys below
cp apps/simulator/.env.example apps/simulator/.env.local
cp apps/dashboard/.env.example apps/dashboard/.env.local
cp apps/admin/.env.example apps/admin/.env.local
(cd apps/backend && npm ci && npx prisma migrate deploy)
(cd apps/backend && npm run dev)     # and npm run dev:worker in a second terminal
(cd apps/simulator && npm ci && npm run dev)
(cd apps/dashboard && npm ci && npm run dev -- -p 3002)
(cd apps/admin && npm ci && npm run dev -- -p 3020)
```

Keys you need (never commit them):

| Key | Where | Notes |
|---|---|---|
| `DATABASE_URL` | backend | `postgresql://pineyard:pineyard_local@localhost:5433/pineyard_practice` |
| `REDIS_URL` | backend | `redis://localhost:6380` |
| `VOCOBASE_API_URL`, `VOCOBASE_API_KEY` | backend | Vocobase **staging** partner API for local work |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | backend, simulator, dashboard | One Clerk dev instance shared by all three |
| `ADMIN_STAFF_TOKEN` | backend, admin | Any long random string |
| `CORS_ORIGIN` | backend | `http://localhost:3002,http://localhost:3003` |
| `PRACTICE_APP_URL` | backend | `http://localhost:3003` |

A finished call is picked up either by the Vocobase webhook (needs a public URL) or, locally, by the
finalize sweep in the worker, which polls Vocobase for the session.

Design and API contract: `docs/2026-11-23-sales-practice-api.md` and
`docs/2026-11-24-sales-practice-v2.md`.

## Deploy

Backend on Render, the three frontends on Vercel, as four separate services from this one repo.
Full step-by-step: [`docs/DEPLOY.md`](docs/DEPLOY.md).
