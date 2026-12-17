import { describe, expect, it } from 'vitest';
import {
  dialsCalls,
  dispositionLabel,
  formatTalkTime,
  isInboundFacing,
  isInboundOnly,
} from '@/lib/campaigns/inbound';

/**
 * The one branch the inbound campaign page turns on. `type` is optional on the
 * wire through the deploy-skew rule, and an absent type is an OUTBOUND
 * campaign — the only kind that existed before the column did.
 */
describe('isInboundOnly', () => {
  it('is true for INBOUND alone', () => {
    expect(isInboundOnly({ type: 'INBOUND' })).toBe(true);
  });

  it('is false for OUTBOUND, BOTH, and an absent type', () => {
    expect(isInboundOnly({ type: 'OUTBOUND' })).toBe(false);
    expect(isInboundOnly({ type: 'BOTH' })).toBe(false);
    expect(isInboundOnly({})).toBe(false);
    expect(isInboundOnly({ type: undefined })).toBe(false);
  });
});

/**
 * Seconds as the reader says them: largest two units, nothing padded. Null
 * stays null — a call still open has no duration, and "0s" would claim it
 * was over in an instant.
 */
describe('formatTalkTime', () => {
  it('reads seconds, minutes and hours', () => {
    expect(formatTalkTime(0)).toBe('0s');
    expect(formatTalkTime(45)).toBe('45s');
    expect(formatTalkTime(90)).toBe('1m 30s');
    expect(formatTalkTime(3600)).toBe('1h');
    expect(formatTalkTime(5400)).toBe('1h 30m');
  });

  it('is null for an unknown duration', () => {
    expect(formatTalkTime(null)).toBeNull();
  });
});

/**
 * The predicate for "does this campaign have calls received to show". The
 * backend ships the inbound block for BOTH as well, and gating every consumer
 * on `isInboundOnly` left a BOTH campaign's received calls rendered nowhere.
 */
describe('isInboundFacing', () => {
  it('is true for INBOUND and BOTH', () => {
    expect(isInboundFacing({ type: 'INBOUND' })).toBe(true);
    expect(isInboundFacing({ type: 'BOTH' })).toBe(true);
  });

  it('is false for OUTBOUND and an absent type', () => {
    expect(isInboundFacing({ type: 'OUTBOUND' })).toBe(false);
    expect(isInboundFacing({})).toBe(false);
    expect(isInboundFacing({ type: undefined })).toBe(false);
  });
});

/**
 * How the CALL ended, beside what the bot decided. A ring nobody picked up
 * carries a disposition and no verdict at all, and used to render as "Not
 * reported" — less than the row already knew.
 */
describe('dispositionLabel', () => {
  it('reads the dispositions the platform sends', () => {
    expect(dispositionLabel('completed')).toBe('Answered');
    expect(dispositionLabel('no_answer')).toBe('No answer');
    expect(dispositionLabel('no-answer')).toBe('No answer');
    expect(dispositionLabel('BUSY')).toBe('Busy');
  });

  it('shows an unrecognised one rather than swallowing it', () => {
    // The platform adds dispositions; hiding one makes a real call read as
    // reporting nothing.
    expect(dispositionLabel('carrier_rejected')).toBe('carrier rejected');
  });

  it('is null when there is nothing to say', () => {
    expect(dispositionLabel(null)).toBeNull();
    expect(dispositionLabel('')).toBeNull();
  });
});

/**
 * The predicate the four settings surfaces share.
 *
 * It takes a type rather than a campaign because two of them are editing one
 * whose type is in a picker on the same screen.
 */
describe('dialsCalls', () => {
  it('is false for a campaign that only answers', () => {
    expect(dialsCalls('INBOUND')).toBe(false);
  });

  it('is true for BOTH — it still dials its list, so it keeps every knob', () => {
    expect(dialsCalls('BOTH')).toBe(true);
  });

  it('is true for OUTBOUND', () => {
    expect(dialsCalls('OUTBOUND')).toBe(true);
  });

  /** The deploy-skew direction. A build in front of a backend that does not
   *  send `type` must not strip the dialing controls off every campaign in the
   *  product — the only kind that existed before the column was outbound. */
  it('is true for a campaign whose type this backend does not send', () => {
    expect(dialsCalls(undefined)).toBe(true);
  });
});
