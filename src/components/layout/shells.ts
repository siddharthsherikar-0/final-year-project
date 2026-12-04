export type ShellKind = 'marketing' | 'app' | 'studio';

/** Routes that use the authenticated app chrome (no marketing footer). */
const APP_ROUTES = ['/dashboard', '/my-models', '/favorites', '/upload'];

/**
 * Chooses the page chrome from the URL alone, so route definitions stay
 * untouched. Unknown paths fall back to marketing chrome: the 404 page belongs
 * there.
 */
export function shellForPath(pathname: string): ShellKind {
  if (pathname === '/viewer' || pathname.startsWith('/viewer/')) {
    return 'studio';
  }

  const isApp = APP_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  return isApp ? 'app' : 'marketing';
}
