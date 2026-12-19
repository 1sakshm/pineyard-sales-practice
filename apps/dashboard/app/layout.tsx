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
    <html lang="en">
      <body>
        {/*
          Name the app's own pages. Unset, ClerkJS sends anything it routes to
          "the sign-up page" (a Clerk Protect challenge, for one) to the hosted
          Account Portal on <instance>.accounts.dev instead.
        */}
        <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up">
          <WorkspaceProvider>{children}</WorkspaceProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
