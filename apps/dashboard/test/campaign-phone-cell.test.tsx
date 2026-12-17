import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PhoneCell, phoneState } from '@/components/campaigns/phone-cell';

afterEach(cleanup);

/**
 * The states are the point. "Chosen but gone", "never chosen" and "the API did
 * not say" have different causes and different explanations, and the cell is
 * the only place a reader learns which one they are looking at.
 */
describe('phoneState', () => {
  it('reads a summary as set', () => {
    expect(phoneState({ phoneNumberId: 'p1', phoneNumber: { id: 'p1', did: '+1' } })).toBe('set');
  });

  it('reads a pointer with no summary as unavailable', () => {
    expect(phoneState({ phoneNumberId: 'p1', phoneNumber: null })).toBe('unavailable');
  });

  it('reads no pointer as unset', () => {
    expect(phoneState({ phoneNumberId: null, phoneNumber: null })).toBe('unset');
  });

  // The deploy-ordering case. Folding it into `unavailable` — which is what
  // happens if you only test truthiness — would paint every campaign in the
  // product red until the backend caught up.
  it('reads an absent field as unknown, not unavailable', () => {
    expect(phoneState({ phoneNumberId: 'p1', phoneNumber: undefined })).toBe('unknown');
    expect(phoneState({ phoneNumberId: null, phoneNumber: undefined })).toBe('unset');
  });
});

describe('PhoneCell', () => {
  it('shows the DID when one is set', () => {
    render(<PhoneCell campaign={{ phoneNumberId: 'p1', phoneNumber: { id: 'p1', did: '+14155550100' } }} />);
    expect(screen.getByText('+14155550100')).toBeTruthy();
  });

  it('reads "Unavailable" — not "Not set" — when the number has gone', () => {
    render(<PhoneCell campaign={{ phoneNumberId: 'p1', phoneNumber: null }} />);
    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.queryByText('Not set')).toBeNull();
  });

  it('reads "Not set" when none was ever chosen', () => {
    render(<PhoneCell campaign={{ phoneNumberId: null, phoneNumber: null }} />);
    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('claims nothing when the API did not say', () => {
    render(<PhoneCell campaign={{ phoneNumberId: 'p1', phoneNumber: undefined }} />);
    expect(screen.queryByText('Unavailable')).toBeNull();
    expect(screen.getByText('p1')).toBeTruthy();
  });

  it('never renders an empty cell', () => {
    for (const campaign of [
      { phoneNumberId: null, phoneNumber: null },
      { phoneNumberId: 'p1', phoneNumber: null },
      { phoneNumberId: 'p1', phoneNumber: undefined },
      { phoneNumberId: 'p1', phoneNumber: { id: 'p1', did: '+1' } },
    ] as const) {
      cleanup();
      const { container } = render(<PhoneCell campaign={campaign} />);
      expect(container.textContent?.trim()).not.toBe('');
    }
  });
});
