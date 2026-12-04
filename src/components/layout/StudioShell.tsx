import type { ReactNode } from 'react';
import { Header } from './Header';

/**
 * Full-height workspace. The editor owns the viewport below the header and
 * scrolls its own panes, so the document must never scroll: `h-dvh` plus
 * `overflow-hidden` makes that a structural guarantee rather than a magic
 * `calc(100dvh - 3.5rem)` in the page.
 */
export function StudioShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <Header />
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}
