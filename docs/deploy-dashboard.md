# Deploying pineyard-voice-dashboard

The customer-facing dashboard deploys to **Vercel**. Everything is config-as-code
(`vercel.json`, the workflows in `.github/workflows/`) parameterized by secrets, so
pointing at a different Vercel account needs new tokens and a Git connection — no code
changes.

## Environment variables

Names and meanings only — values are set in the Vercel project (never committed).

| Name | Meaning |
|------|---------|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key. Baked into the client bundle at build time. |
| `CLERK_SECRET_KEY` | Clerk secret key, server-side only. |
| `NEXT_PUBLIC_API_URL` | Origin of the pineyard-voice-backend API this app calls. |
| `NEXT_PUBLIC_SUPPORT_WHATSAPP` | Optional. Support WhatsApp number, digits with country code (e.g. `919876543210`). Unset, the support link opens WhatsApp with the message prefilled and no contact chosen. |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | Optional. Where "contact us to add credits" points; unset, the billing card names the team in words instead of linking a mailbox. |

`NEXT_PUBLIC_*` values are compiled into the bundle — changing one requires a
redeploy, not just an env edit.

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci` (cached
`node_modules`), `npm run lint`, `npm test`, `npm run build`. The build uses **dummy**
env values declared in the workflow — CI never holds a real key of any kind. The
Next.js build cache (`.next/cache`) is cached between runs.

## Production deploys

Production deploys happen through the **Vercel Git integration**: pushes to `main`
build and deploy automatically; pushes to other branches get preview deployments.

Setup (once per Vercel account):

1. Vercel → Add New Project → import the GitHub repo (install the Vercel GitHub app
   on it when prompted).
2. Framework is auto-detected as Next.js; `vercel.json` pins it and `npm ci`.
3. Set the environment variables above for the Production environment (and Preview,
   if previews should work against a staging API).
4. Confirm the production branch is `main`.

## Manual fallback deploy

`.github/workflows/deploy-fallback.yml` (`workflow_dispatch`, run from the Actions
tab) deploys the checked-out commit with the Vercel CLI. It requires three repo
secrets, and **no-ops with a clear notice when they are absent**:

| Secret | Meaning |
|--------|---------|
| `VERCEL_TOKEN` | A Vercel personal/team token. |
| `VERCEL_ORG_ID` | The team/org id (`vercel link` writes both ids to `.vercel/project.json`, or read them from project settings). |
| `VERCEL_PROJECT_ID` | The project id. |

## Client onboarding checklist

1. Create the Vercel account/team and import this repo (Git integration above).
2. **Create a production Clerk instance.** The keys currently in use everywhere are
   `pk_test`/`sk_test` — a dev instance. In Clerk: create the production instance,
   register the real dashboard domain, and copy the `pk_live`/`sk_live` keys into
   the Vercel env vars.
3. Point `NEXT_PUBLIC_API_URL` at the production API origin.
4. On the backend, set `CORS_ORIGIN` to this app's production domain — sign-in works
   but every API call fails until that matches.
5. Set `NEXT_PUBLIC_SUPPORT_EMAIL` if a support mailbox exists.
6. Optionally add the three fallback secrets to the GitHub repo.

## Rollback

Vercel → project → Deployments → previous production deployment → **Instant
Rollback**. This repoints the domain at the old build immediately; no rebuild.
