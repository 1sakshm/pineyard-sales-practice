import type { Metadata } from 'next';
import { ClerkProvider } from '@clerk/nextjs';
import { WorkspaceProvider } from '@/components/workspace-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pineyard',
  description: 'Pineyard voice-agent platform',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <ClerkProvider>
      <html lang="en">
        <body>
          <WorkspaceProvider>{children}</WorkspaceProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
