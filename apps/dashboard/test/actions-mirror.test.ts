import { describe, expect, it, vi } from 'vitest';
import { mirrorNotice } from '@/lib/actions/mirror';

/**
 * The one sentence a write gets when the agent's own actions changed and its
 * inbound face's did not. Worded out of a reason the backend supplies, so the
 * joins are where it goes wrong.
 */

vi.spyOn(console, 'error').mockImplementation(() => {});

const failed = (inboundActionsError?: string) =>
  mirrorNotice({ inboundActionsSynced: false, inboundActionsError });

describe('mirrorNotice', () => {
  it('says nothing when the copy followed, or when nothing was mirrored', () => {
    expect(mirrorNotice({ inboundActionsSynced: true })).toBeNull();
    expect(mirrorNotice({})).toBeNull();
    expect(mirrorNotice(null)).toBeNull();
  });

  it('never prints an empty reason as "updated: ."', () => {
    for (const reason of ['', '   ', undefined]) {
      const text = failed(reason)!;
      expect(text).not.toMatch(/updated:\s*\./);
      expect(text).toMatch(/did not say why/i);
    }
  });

  it('adds a full stop to a reason that has none', () => {
    expect(failed('the face is not reachable')).toContain('the face is not reachable. ');
  });

  it('keeps a reason’s own ending rather than stacking a full stop on it', () => {
    for (const reason of ['Bad value.', 'Is the sheet shared?', 'Name taken!', 'Still waiting…']) {
      const text = failed(reason)!;
      expect(text).toContain(`${reason} `);
      expect(text).not.toMatch(/[.?!…]\./);
    }
  });

  it('promises a retry on the next change for a copy that failed this time', () => {
    expect(failed('the face is not reachable')).toMatch(/the next successful change tries again/i);
  });

  it('promises no retry when inbound actions are not available at all', () => {
    // A 501: the inbound route is absent. No later change reaches it either,
    // so "the next successful change tries again" would be false.
    const text = mirrorNotice({ inboundActionsSynced: false, unavailable: true })!;
    expect(text).toMatch(/inbound copy was not updated/i);
    expect(text).not.toMatch(/tries again/i);
  });

  it('reads the reason through the app’s error curation, not raw', () => {
    // A reason made only of whitespace is no reason; curation turns it into
    // the fallback rather than printing nothing after the colon.
    expect(failed('\n\t')).toMatch(/did not say why/i);
  });
});
