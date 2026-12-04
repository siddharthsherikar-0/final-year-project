import type { ReactNode } from 'react';
import { Header } from './Header';

/**
 * Signed-in working pages: dashboard, library, favorites, upload.
 *
 * Same header as marketing, but no footer: these are task surfaces, not
 * reading surfaces, and the footer's Explore/Studio links duplicate the
 * primary navigation already in the header.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="flex-1">{children}</main>
    </div>
  );
}
