'use client';

import { Button as HeroButton, ToastProvider, toast } from '@heroui/react';
import MembersPage from '@/app/(dash)/settings/members/page';
import {
  DecisionList,
  LabFrame,
  LabGroup,
  LabHeader,
  useLabFetch,
} from './ops-fixtures';

/**
 * Lab: members, ADMIN and MEMBER, Current beside Proposed. Dev only.
 *
 * The only change proposed is the feedback channel: the page's inline
 * `role="status"` notice after an invite (and a revoke or remove) becomes a
 * HeroUI Toast. The Proposed frame is therefore the shipped page with the
 * lab raising the toast where the request would have gone. The page does
 * not page today, so there is no Pagination; the role select has two options
 * and stays native. Roles remain ADMIN-gated at the backend.
 */

function memberToast(label: string, button: HTMLButtonElement) {
  if (label === 'Send invite') {
    const email = button.closest('form')?.querySelector<HTMLInputElement>('input[type="email"]')?.value.trim();
    if (!email) {
      toast.danger('Enter an email address', { description: 'An invite needs somebody to send it to.' });
      return;
    }
    toast.success(`Invited ${email}`, {
      description: 'They will see it after signing in with that email.',
    });
    return;
  }
  if (label === 'Revoke') toast.success('Invite revoked');
  if (label === 'Remove') toast.success('Member removed');
}

export function MembersSurface() {
  useLabFetch();

  return (
    <div className="px-8 py-7">
      <ToastProvider />
      <LabHeader
        title="Surface: members"
        note="The shipped page for an ADMIN and a MEMBER, then the same page with invite feedback as a HeroUI Toast. Invite, revoke and remove are inert here."
      />

      <LabGroup title="Current" note="app/(dash)/settings/members/page.tsx as shipped: four members, one pending invite." />

      <LabFrame label="Current — ADMIN (invite form, role selects, remove)" pathname="/settings/members">
        <MembersPage />
      </LabFrame>
      <LabFrame label="Current — MEMBER (read-only list, leave workspace)" pathname="/settings/members" role="MEMBER">
        <MembersPage />
      </LabFrame>

      <LabGroup title="Proposed" note="One change: the notice under the heading becomes a toast." />

      <LabFrame
        label="Proposed — ADMIN: invite feedback as a HeroUI Toast (type an email, press Send invite)"
        pathname="/settings/members"
        onInert={memberToast}
        footer={
          <HeroButton
            size="sm"
            variant="tertiary"
            onPress={() =>
              toast.danger('Could not send that invite', {
                description: 'That person is already a member of this workspace.',
              })
            }
          >
            Preview a refusal toast
          </HeroButton>
        }
      >
        <MembersPage />
      </LabFrame>
      <LabFrame label="Proposed — MEMBER: unchanged" pathname="/settings/members" role="MEMBER">
        <MembersPage />
      </LabFrame>

      <DecisionList
        used={[
          'HeroUI Toast (success and danger) with one ToastProvider region on the page.',
          'The shipped members page, AvatarBadge, Button, Input and Label.',
        ]}
        changes={[
          'The inline notice (role="status", success or error, above the invite form) becomes a toast for invite sent, invite revoked and member removed.',
          'A refused invite (already a member, already invited, email mismatch) is a danger toast carrying the server’s sentence.',
        ]}
        stays={[
          'The invite form, the pending-invites table and the members table.',
          'The role select stays native: two options.',
          'No Pagination: the page lists every member in one request and does not page today.',
          'Roles remain ADMIN-gated: a MEMBER sees names and roles as text and no form; the backend refuses the writes regardless of the UI.',
          'A role change’s feedback follows the same toast channel when built; the lab intercepts only the three buttons.',
          'Leave workspace keeps its own section and destructive button.',
        ]}
      />
    </div>
  );
}
