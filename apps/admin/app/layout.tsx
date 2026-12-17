import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pineyard staff console',
  description: 'Platform operations for Pineyard staff',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
