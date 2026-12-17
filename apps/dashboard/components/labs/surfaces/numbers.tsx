'use client';

import { Button as HeroButton, ToastProvider, toast } from '@heroui/react';
import PhoneNumbersPage from '@/app/(dash)/settings/phone-numbers/page';
import {
  DecisionList,
  LabFrame,
  LabGroup,
  LabHeader,
  useLabFetch,
} from './ops-fixtures';

/**
 * Lab: phone numbers, Current beside Proposed. Dev only.
 *
 * Rent and Release both open the shipped confirm dialog, which stays; the
 * dialog's confirm button is where the lab swallows the click, so the flow
 * is visible end to end and no request is ever sent. Proposed reports the
 * outcome as a HeroUI Toast instead of the page's inline notice.
 *
 * The page has no country or area filter today — the pool is one short list
 * — so there is no ComboBox to show: the wave adds no features.
 */

function numberToast(label: string) {
  const did = document.getElementById('confirm-title')?.textContent?.replace(/^(Rent|Release)\s+|\?$/g, '').trim();
  if (label === 'Rent number') {
    toast.success(`${did ?? 'The number'} is now rented to this workspace`, {
      description: 'The monthly price was charged to the owner’s account.',
    });
  }
  if (label === 'Release number') {
    toast.success(`${did ?? 'The number'} was released back to the pool`, {
      description: 'The current month is not refunded.',
    });
  }
}

export function NumbersSurface() {
  useLabFetch();

  return (
    <div className="px-8 py-7">
      <ToastProvider />
      <LabHeader
        title="Surface: phone numbers"
        note="The shipped page — owned numbers and the pool — with the rent and release dialogs reachable, then the same page reporting through a HeroUI Toast. Rent and Release are inert here."
      />

      <LabGroup title="Current" note="app/(dash)/settings/phone-numbers/page.tsx as shipped: three rented numbers (one past due), four in the pool." />

      <LabFrame label="Current — Your numbers, ADMIN (press Release to see the dialog)" pathname="/settings/phone-numbers">
        <PhoneNumbersPage />
      </LabFrame>
      <LabFrame label="Current — Get a number, ADMIN (press Rent to see the dialog)" pathname="/settings/phone-numbers" search="tab=available">
        <PhoneNumbersPage />
      </LabFrame>
      <LabFrame label="Current — Your numbers, MEMBER (no controls)" pathname="/settings/phone-numbers" role="MEMBER">
        <PhoneNumbersPage />
      </LabFrame>

      <LabGroup title="Proposed" note="The outcome of a rent or release becomes a toast. The dialog in front of it stays." />

      <LabFrame
        label="Proposed — release feedback as a HeroUI Toast (Release → confirm)"
        pathname="/settings/phone-numbers"
        onInert={numberToast}
        footer={
          <HeroButton
            size="sm"
            variant="tertiary"
            onPress={() =>
              toast.danger('Number release failed', {
                description: 'That number is no longer held by this workspace. The list has been refreshed.',
              })
            }
          >
            Preview a refusal toast
          </HeroButton>
        }
      >
        <PhoneNumbersPage />
      </LabFrame>
      <LabFrame
        label="Proposed — rent feedback as a HeroUI Toast (Rent → confirm)"
        pathname="/settings/phone-numbers"
        search="tab=available"
        onInert={numberToast}
      >
        <PhoneNumbersPage />
      </LabFrame>

      <DecisionList
        used={[
          'HeroUI Toast (success and danger) with one ToastProvider region on the page.',
          'The shipped page, OwnedTab, AvailableTab and ConfirmDialog.',
        ]}
        changes={[
          'The inline notice under the tabs ("+1… was released back to the pool.") becomes a success toast after the dialog closes.',
          'A refused rent or release that is not the dialog’s own error (the list went stale, the number was reclaimed) becomes a danger toast; the dialog keeps showing its own inline error while it is open.',
        ]}
        stays={[
          'The list stays a table; both tabs and their URL-carried `?tab=`.',
          'The confirm dialog before every rent and release, with the price, the owner’s balance and the no-refund line — unchanged.',
          'No ComboBox: there is no country or area filter today, and the pool is a short list. One is not added.',
          'The affordability guard on the Rent dialog (confirm disabled when the balance is short).',
          'MEMBER: both tabs readable, no Rent or Release button, unchanged.',
        ]}
      />
    </div>
  );
}
