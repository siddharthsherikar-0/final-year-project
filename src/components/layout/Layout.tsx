import { useEffect } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { AppShell } from './AppShell';
import { MarketingShell } from './MarketingShell';
import { StudioShell } from './StudioShell';
import { shellForPath } from './shells';
import { useAuthStore } from '@/stores/useAuthStore';
import { useFavoriteStore } from '@/stores/useFavoriteStore';

export function Layout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const restoreUser = useAuthStore((s) => s.restoreUser);
  const fetchFavorites = useFavoriteStore((s) => s.fetchFavorites);
  const location = useLocation();
  const navigationType = useNavigationType();
  const shell = shellForPath(location.pathname);

  useEffect(() => {
    if (isAuthenticated) {
      void fetchFavorites();
    }
  }, [isAuthenticated, fetchFavorites]);

  useEffect(() => {
    if (isAuthenticated && !user) {
      void restoreUser();
    }
  }, [isAuthenticated, user, restoreUser]);

  useEffect(() => {
    if (!location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView();
  }, [location.hash, location.pathname]);

  // A new page starts at its top. Back/forward is the browser's business: on
  // POP we leave the restored scroll position alone.
  useEffect(() => {
    if (location.hash) return;
    if (navigationType === 'POP') return;
    window.scrollTo(0, 0);
  }, [location.pathname, location.hash, navigationType]);

  const page = <Outlet />;

  if (shell === 'studio') {
    return <StudioShell>{page}</StudioShell>;
  }

  if (shell === 'app') {
    return <AppShell>{page}</AppShell>;
  }

  return <MarketingShell>{page}</MarketingShell>;
}
