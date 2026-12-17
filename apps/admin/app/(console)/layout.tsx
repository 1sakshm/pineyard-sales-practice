import { EnvironmentBadge } from '@/components/shell/environment-badge';
import { LowBalanceBanner } from '@/components/shell/low-balance-banner';
import { Sidebar } from '@/components/shell/sidebar';
import { readWalletOrNull } from '@/lib/wallet';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  // Read here rather than per page: the wallet is one balance behind every
  // campaign on the platform, so the page that happens to be open is not the
  // place to learn it has run out. A read that fails renders no banner.
  const wallet = await readWalletOrNull();

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* The badge is rendered here, on the server, and handed to the client
          shell: `API_URL` is deliberately not a NEXT_PUBLIC_ value. */}
      <Sidebar badge={<EnvironmentBadge />} />
      <main className="min-w-0 flex-1 px-4 py-5 md:px-7 md:py-6">
        <LowBalanceBanner wallet={wallet} />
        {children}
      </main>
    </div>
  );
}
