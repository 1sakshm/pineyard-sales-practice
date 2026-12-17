# Deploying pineyard-voice-admin

The staff console deploys to **Vercel**. Everything is config-as-code (`vercel.json`,
the workflows in `.github/workflows/`) parameterized by secrets, so pointing at a
different Vercel account needs new tokens and a Git connection — no code changes.

## Environment variables

Names and meanings only — values are set in the Vercel project (never committed).

| Name | Meaning |
|------|---------|
| `API_URL` | Origin of the pineyard-voice-backend API. **Server-side only, deliberately not `NEXT_PUBLIC_`** — every API call is made by this app's server, and nothing in the browser ever learns the backend origin or holds a response it was not sent. |

That is the whole surface. This app has no Clerk. Staff authenticate by entering the
shared token on `/login`; it is checked against the backend and kept in an httpOnly
cookie — so there is no token env var here, on purpose. The token itself is the
backend's `ADMIN_STAFF_TOKEN`.

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci` (cached
`node_modules`), `npm run lint`, `npm test`, `npm run build`. The build uses a dummy
`API_URL` declared in the workflow — CI holds no real values. The Next.js build cache
(`.next/cache`) is cached between runs.

## Production deploys

Production deploys happen through the **Vercel Git integration**: pushes to `main`
build and deploy automatically; other branches get preview deployments.

Setup (once per Vercel account):

1. Vercel → Add New Project → import the GitHub repo (install the Vercel GitHub app
   on it when prompted).
2. Framework is auto-detected as Next.js; `vercel.json` pins it and `npm ci`.
3. Set `API_URL` for the Production environment.
4. Confirm the production branch is `main`.

Consider restricting who can reach this deployment (Vercel deployment protection, or
an allowlist in front of it) — it is a staff-only surface, and while the backend's
token auth is the enforcement point, there is no reason to leave the login page on
the open internet.

## Manual fallback deploy

`.github/workflows/deploy-fallback.yml` (`workflow_dispatch`, run from the Actions
tab) deploys the checked-out commit with the Vercel CLI. It requires three repo
secrets, and **no-ops with a clear notice when they are absent**:

| Secret | Meaning |
|--------|---------|
| `VERCEL_TOKEN` | A Vercel personal/team token. |
| `VERCEL_ORG_ID` | The team/org id. |
| `VERCEL_PROJECT_ID` | The project id. |

## Client onboarding checklist

1. Create the Vercel account/team and import this repo (Git integration above).
2. Point `API_URL` at the production API origin.
3. On the backend, generate a strong `ADMIN_STAFF_TOKEN` (`openssl rand -hex 32`) and
   hand it to staff through a password manager — it is what this console's `/login`
   asks for.
4. Optionally add the three fallback secrets to the GitHub repo.

## Rollback

Vercel → project → Deployments → previous production deployment → **Instant
Rollback**. This repoints the domain at the old build immediately; no rebuild.
