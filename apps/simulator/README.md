# pineyard-agent-simulator

Pineyard Sales Practice for sales agents: sign in, pick a practice customer, have a
voice conversation in the browser, and see "Conversation saved". Leads review
the calls in pineyard-voice-dashboard; agents never see a score.

Next.js (App Router) + TypeScript + Tailwind v4, Clerk for sign-in, Pipecat +
Daily for the browser call. All data comes from `pineyard-voice-backend`
(`/api/practice`, contract in that repo's
`docs/2026-11-23-sales-practice-api.md`).

## Run

```bash
cp .env.example .env.local   # fill in the Clerk keys
npm install
npm run dev                  # http://localhost:3003
```

The backend must allow this origin in its `CORS_ORIGIN`.

## Scripts

| Script | What |
|---|---|
| `npm run dev` | dev server on port 3003 |
| `npm run build` / `npm start` | production build / serve on 3003 |
| `npm run lint` | ESLint (Next config) |
| `npm test` | Vitest (jsdom) |

## Layout

- `app/(auth)/` — Clerk sign-in, sign-up, SSO callback. `middleware.ts` protects everything else.
- `components/practice-app.tsx` — the one screen: access gate, counter, persona list, start, call, after-call.
- `components/use-practice-call.ts` — Pipecat client, time cap, tab-close beacon, teardown.
- `lib/start-with-retry.ts` — quiet retry of throttled starts (up to 2 minutes).
- `lib/practice-api.ts` — the `/api/practice` client.
