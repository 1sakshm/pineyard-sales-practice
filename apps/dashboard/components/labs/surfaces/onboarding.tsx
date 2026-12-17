'use client';

import { SkyHero } from '@/components/ui/sky-hero';
import { Button, Input, Label } from '@/components/ui/primitives';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import type { PendingInvite } from '@/lib/types';
import { LAB_INVITES } from './fixtures';
import { LabDecisions, LabFrame, LabPage } from './auth';

/**
 * Surface lab: onboarding. app/onboarding/page.tsx reads the workspace
 * provider (a private context) and the API hook, so the card is mirrored
 * here line for line from that file with fixture invites; the primitives and
 * AvatarBadge are the real ones.
 */

const FRAME = 'h-[600px]';

/** app/onboarding/page.tsx, the header + invites list + create form. */
function OnboardingCard({ invites }: { invites: PendingInvite[] }) {
  return (
    <div className="w-full max-w-[420px]">
      <div className="mb-7 text-center">
        <div className="mb-5 text-[19px] font-semibold tracking-[-0.02em]">Pineyard</div>
        <h1 className="text-[16px] font-semibold tracking-[-0.01em]">
          {invites.length ? 'Join a workspace' : 'Create your workspace'}
        </h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          {invites.length
            ? 'You have been invited. Accept an invite, or start your own workspace.'
            : 'A workspace holds your agents, campaigns and call history.'}
        </p>
      </div>

      {invites.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-[12px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
            Pending invites
          </h2>
          <ul className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className="flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 last:border-b-0"
              >
                <AvatarBadge
                  name={invite.workspace?.name ?? '?'}
                  color={invite.workspace?.color}
                  size={26}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium">
                    {invite.workspace?.name ?? 'Workspace'}
                  </p>
                  <p className="text-[12.5px] text-[var(--text-muted)]">
                    Invited as {invite.role === 'ADMIN' ? 'Admin' : 'Member'}
                  </p>
                </div>
                <Button variant="primary">Accept</Button>
                <Button variant="ghost">Decline</Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <form
        onSubmit={(e) => e.preventDefault()}
        className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <Label htmlFor={`lab-workspace-name-${invites.length ? 'invites' : 'new'}`}>Workspace name</Label>
        <Input
          id={`lab-workspace-name-${invites.length ? 'invites' : 'new'}`}
          defaultValue=""
          maxLength={64}
          placeholder="Acme Support"
        />
        <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
          URL: pineyard.app/<span className="text-[var(--text-muted)]">workspace</span>
        </p>
        <Button type="submit" variant="primary" className="mt-3 w-full">
          Create workspace
        </Button>
      </form>
    </div>
  );
}

/** The page's `main`: min-h-screen in the app, the frame's height here. */
function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-5 py-12">{children}</div>
  );
}

export function OnboardingSurface() {
  return (
    <LabPage
      title="Surface: onboarding"
      note="app/onboarding/page.tsx. Current shows both branches — first run (no invites) and an account with pending invites — on the flat --bg the page ships with. Proposed keeps the card exactly as it is and puts the sky (count 4, speed 0.8, palette S1) behind it; the same backdrop applies to the invites branch."
    >
      <LabFrame label="Current" className={FRAME}>
        <Centered>
          <OnboardingCard invites={[]} />
        </Centered>
      </LabFrame>

      <LabFrame label="Current · with invites" className="h-[680px]">
        <Centered>
          <OnboardingCard invites={LAB_INVITES} />
        </Centered>
      </LabFrame>

      <LabFrame label="Proposed" className={FRAME}>
        <SkyHero palette="S1" count={4} speed={0.8}>
          <Centered>
            <OnboardingCard invites={[]} />
          </Centered>
        </SkyHero>
      </LabFrame>
      <LabDecisions
        components="SkyHero (Cloud Shader, lazy, palette S1: sky --bg → --surface, clouds tint(--accent, 88% white), count 4, speed 0.8) as the page background; the existing card, primitives and AvatarBadge."
        changes="Only the backdrop: the page's flat --bg becomes the sky. The card, header and form sit on it unchanged; the invites branch gets the same sky. Reduced-motion visitors and browsers without WebGL get the S1 gradient and never load the shader."
        stays="The card and its width (max-w 420), the wordmark, both headings and their copy, the invites list, the slug preview, the create form and its validation, the loading state."
      />
    </LabPage>
  );
}
