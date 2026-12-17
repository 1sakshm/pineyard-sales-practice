import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LowBalanceBanner } from '@/components/shell/low-balance-banner';

afterEach(cleanup);

describe('the low-balance banner', () => {
  it('says the balance and the threshold in words, and links to the wallet', () => {
    render(<LowBalanceBanner wallet={{ balance_inr: 18400, low: true, threshold_inr: 25000 }} />);
    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Platform wallet is critically low');
    expect(banner).toHaveTextContent('₹18,400');
    expect(banner).toHaveTextContent('₹25,000');
    expect(screen.getByRole('link', { name: /add money/i })).toHaveAttribute('href', '/wallet');
  });

  it('renders nothing when the wallet is not low', () => {
    const { container } = render(
      <LowBalanceBanner wallet={{ balance_inr: 90000, low: false, threshold_inr: 25000 }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the wallet could not be read', () => {
    const { container } = render(<LowBalanceBanner wallet={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
