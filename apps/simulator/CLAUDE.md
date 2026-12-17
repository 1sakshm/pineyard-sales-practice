# CLAUDE.md — pineyard-agent-simulator

The app sales agents use to practise sales calls against AI customers (Pineyard
Sales Practice, PRD section B). One screen after Clerk sign-in. Data comes only
from `pineyard-voice-backend` `/api/practice` (`NEXT_PUBLIC_API_URL`, Clerk token as
`Authorization: Bearer`). Contract:
`pineyard-voice-backend/docs/2026-11-24-sales-practice-v2.md` §4 (extends
`2026-11-23-sales-practice-api.md`); `lib/types.ts` is its canonical copy.

Layout: `components/practice-gate.tsx` (access, team picker, join/decline,
paused) → `components/home-screen.tsx` (greeting, motivation, Practice / My
calls tabs, picker with "Assigned to you", brief, device check, start) →
`call-screen.tsx` (driven by `use-practice-call.ts`) → `after-call-card.tsx`.

```bash
npm run dev    # port 3003
npm run lint && npx tsc --noEmit && npm test && npm run build
```

## Rules that must not regress

1. **Agents never see a score.** No score, pass/fail, feedback, criteria,
   evidence, coaching note or transcript anywhere in this app — not after a
   call, not in a list, not derived (e.g. "completed" from passes). What an
   agent may see: the persona's label, difficulty and **brief** (who, situation,
   goal, who speaks first, "Up to N minutes"), how often they practised it, the
   after-call card (saved / too short / couldn't hear you / didn't connect, the
   duration, "Practise {persona} again", "Choose another customer", "Something
   went wrong?"), the score-free **My calls** history (persona, date, duration,
   status), assignments as a call count, and counts/streaks/weekly goal. Never
   an id. Tests assert the after-call card, My calls and the flag form contain
   none of the forbidden words (`expectScoreFree`, `test/call-helpers.test.ts`).
2. **Never show "Vocobase".** Pineyard branding only, in UI text, titles and errors.
   Error sentences are this app's own (`lib/messages.ts`), never the server's
   raw message.
3. **The app enforces the call cap.** The server cannot end a call. Deadline =
   connected time + `max_duration_secs` (wall clock, not a counter — background
   tabs throttle timers); warn at 1 minute left; at 0 end with `TIME_CAP`.
4. **Beacon on tab close.** While connecting or live, `beforeunload` calls
   `preventDefault()` (the browser asks "Leave site?") and sends nothing; the
   beacon `navigator.sendBeacon(API + /api/practice/sessions/:id/end-beacon?key=<end_key>)`
   goes once, from `pagehide` only. Normal ends `POST .../end { reason }`
   best-effort. A call the customer never picked up ends `CONNECT_FAILED`
   (connect timeout `connect_timeout_secs`, default 20 s, with a network/VPN
   hint; pickup timeout 15 s) so it leaves today's count. A network blip shows
   "Reconnecting…" for up to 10 s, then ends `ERROR` with a one-tap redial.
5. **Retry throttled starts for up to 2 minutes.** `PRACTICE_START_THROTTLED`
   → "Connecting…", wait `details.retryAfterSecs` (minimum 3 s), retry; after
   2 minutes "Busy, try again". The wait shows an elapsed clock and a Cancel
   that stops at once. Other refusals are worded once and not retried.
6. **A blocked mic never opens a billed call.** `getUserMedia` is checked (and
   its tracks stopped) before `POST /sessions`.
7. **One call at a time.** Start is disabled while starting; a ref guards
   double clicks. A call open elsewhere answers `PRACTICE_CALL_OPEN`; the app
   asks "End it and start this one?" and only then resends with
   `replaceOpenCall: true`. `home.openCall` shows a banner with "End that call".
   Every start names the chosen `workspaceId`.
8. **Tear everything down on unmount**: client disconnected, AudioContext
   closed, audio element released, wake lock released, session ended
   best-effort. Safari: the AudioContext is created/resumed inside the Start
   click; a refused `play()` shows "Tap to hear the customer".

Light theme only; colours come from the token block in `app/globals.css`
(copied from pineyard-voice-dashboard). No three.js — the level meter is a CSS bar
fed by a Web Audio analyser (`lib/audio-level.ts`).

Tests mock `@/lib/practice-api`, `@clerk/nextjs` and `@pipecat-ai/*`.
