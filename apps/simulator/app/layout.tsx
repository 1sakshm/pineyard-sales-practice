import type { Metadata, Viewport } from 'next';
import { ClerkProvider } from '@clerk/nextjs';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pineyard Sales Practice',
  description: 'Practise sales conversations with Pineyard.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

/**
 * S1: Clerk follows a user-supplied redirect only to this app's own origin
 * (same-origin is always allowed; nothing else is listed). NEXT_PUBLIC_APP_URL
 * names the deployed origin explicitly when it is set.
 */
const ALLOWED_REDIRECT_ORIGINS = [process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '')].filter(
  (v): v is string => Boolean(v),
);

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <ClerkProvider
          allowedRedirectOrigins={ALLOWED_REDIRECT_ORIGINS}
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
        >
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
