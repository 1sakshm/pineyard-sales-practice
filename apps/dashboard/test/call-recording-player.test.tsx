import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RecordingPlayer } from '@/components/calls/recording-player';

const BASE = {
  workspaceId: 'ws-1',
  callId: 'call-1',
  available: true,
  processingComplete: true,
  token: 'tok-1',
  unauthorized: false,
  onRenew: () => {},
};

const audio = () => screen.getByTestId('recording-audio') as HTMLAudioElement;

describe('RecordingPlayer', () => {
  it('distinguishes no recording from a recording still being processed', () => {
    // Two different facts. "None" tells the reader not to come back; "still
    // processing" tells them to.
    const { unmount } = render(
      <RecordingPlayer {...BASE} available={false} processingComplete={false} />,
    );
    expect(screen.getByText(/still being processed/i)).toBeTruthy();
    unmount();

    render(<RecordingPlayer {...BASE} available={false} processingComplete />);
    expect(screen.getByText(/no recording is available/i)).toBeTruthy();
  });

  it('points the audio at this platform, never at the storage the audio lives in', () => {
    render(<RecordingPlayer {...BASE} />);

    const src = audio().getAttribute('src') ?? '';
    expect(src).toContain('/api/workspaces/ws-1/calls/call-1/recording');
    expect(src).toContain('token=tok-1');
  });

  it('offers each playback speed and applies it to the element', () => {
    render(<RecordingPlayer {...BASE} />);

    fireEvent.click(screen.getByRole('button', { name: '1.5x' }));

    expect(audio().playbackRate).toBe(1.5);
  });

  it('re-applies the chosen speed after the source is replaced', () => {
    // A renewed token swaps the src, and a media element resets playbackRate
    // when it loads new media. Without re-applying, "Try again" silently
    // returns the reader to 1x.
    render(<RecordingPlayer {...BASE} />);
    fireEvent.click(screen.getByRole('button', { name: '2x' }));

    const element = audio();
    element.playbackRate = 1;
    fireEvent.loadedMetadata(element);

    expect(element.playbackRate).toBe(2);
  });

  it('renews silently on a failure rather than reporting a platform that is fine', () => {
    // The token lives two minutes, which is shorter than the time it takes to
    // read a transcript, so expiry is the ORDINARY case. Reporting it as an
    // error teaches the reader the recording is broken.
    const onRenew = vi.fn();
    render(<RecordingPlayer {...BASE} onRenew={onRenew} />);

    fireEvent.error(audio());

    expect(onRenew).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports a failure that survives a renewal, so it is not retried forever', () => {
    const onRenew = vi.fn();
    const { rerender } = render(<RecordingPlayer {...BASE} onRenew={onRenew} />);

    fireEvent.error(audio());
    // A fresh token arrives, and playback fails again against it.
    rerender(<RecordingPlayer {...BASE} token="tok-2" onRenew={onRenew} />);
    fireEvent.error(audio());

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onRenew).toHaveBeenCalledTimes(1);
  });

  it('reports a mint that failed, with a way to try again', () => {
    const onRenew = vi.fn();
    render(<RecordingPlayer {...BASE} token={null} unauthorized onRenew={onRenew} />);

    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRenew).toHaveBeenCalled();
  });

  it('offers a download only once a credential exists to make one with', () => {
    const { unmount } = render(<RecordingPlayer {...BASE} token={null} />);
    expect(screen.queryByRole('button', { name: /download/i })).toBeNull();
    unmount();

    render(<RecordingPlayer {...BASE} />);
    // A button that fetches and saves, never a link: the API is cross-origin,
    // where a link navigates the tab to the token-bearing URL.
    expect(screen.queryByRole('link', { name: /download/i })).toBeNull();
    expect(screen.getByRole('button', { name: /download/i })).toBeTruthy();
  });

  it('shows elapsed and total once the media reports them', () => {
    render(<RecordingPlayer {...BASE} />);

    const element = audio();
    Object.defineProperty(element, 'duration', { value: 95, configurable: true });
    fireEvent.loadedMetadata(element);
    Object.defineProperty(element, 'currentTime', { value: 12, configurable: true });
    fireEvent.timeUpdate(element);

    expect(screen.getByText('0:12')).toBeTruthy();
    expect(screen.getByText('1:35')).toBeTruthy();
  });

  it('does not claim a duration the media has not reported', () => {
    // A live-transcoded recording reports Infinity until it is seekable, and
    // "Infinity:NaN" on the page reads as a broken player.
    render(<RecordingPlayer {...BASE} />);

    const element = audio();
    Object.defineProperty(element, 'duration', { value: Infinity, configurable: true });
    fireEvent.loadedMetadata(element);

    expect(screen.getByTestId('total').textContent).toBe('—:—');
  });
});
