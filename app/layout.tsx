import './globals.css';
import type { Metadata } from 'next';
export const metadata: Metadata = {
  title: 'TripSplit - Plan together, settle simply',
  description: 'Collaborative trip planning and shared expenses.',
  manifest: '/manifest.json',
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
      </head>
      <body>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
