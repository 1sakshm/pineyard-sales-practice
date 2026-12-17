'use client';

import { HomeScreen } from './home-screen';
import { usePracticeGate } from './practice-gate';
import { usePracticeApi } from '@/lib/practice-api';

/**
 * The whole app after sign-in. The gate decides which screen comes first (no
 * access, paused, the team picker); once a joined team is open, HomeScreen is
 * the practice home and the call. An agent never sees a score, pass/fail,
 * criteria, feedback or a transcript anywhere here.
 */
export function PracticeApp() {
  const api = usePracticeApi();

  // --- sim-auth: access, membership choice and pre-home screens -------------
  // `usePracticeGate` owns GET /me (with the chosen workspaceId), the picker,
  // join/decline, NO_ACCESS and the paused screens (S2, S34/B13, Top#5).
  // `me` below is the joined workspace's home; `loadMe` re-reads it.
  const gate = usePracticeGate();
  const me = gate.home;
  const loadMe = gate.reload;
  // --- end sim-auth ---------------------------------------------------------

  // sim-auth: loading, no access, paused, the picker and load errors.
  if (!me) return gate.screen;

  // --- sim-call: the practice home and the call (components/home-screen.tsx) --
  return (
    <HomeScreen
      // A different team is a different home: start it fresh.
      key={me.workspace.id}
      api={api}
      home={me}
      account={gate.me?.account ?? null}
      reload={loadMe}
      signOut={gate.signOut}
      canSwitch={gate.canSwitch}
      switchWorkspace={gate.switchWorkspace}
    />
  );
}
