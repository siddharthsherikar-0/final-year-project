import { describe, it, expect } from 'vitest';
import { shellForPath } from '@/components/layout/shells';

describe('shellForPath', () => {
  it('gives the studio the full-height, footerless chrome', () => {
    expect(shellForPath('/viewer/abc')).toBe('studio');
    expect(shellForPath('/viewer')).toBe('studio');
  });

  it('gives signed-in task pages the app chrome', () => {
    for (const path of ['/dashboard', '/my-models', '/favorites', '/upload']) {
      expect(shellForPath(path)).toBe('app');
    }
    expect(shellForPath('/my-models/123')).toBe('app');
  });

  it('leaves public, auth and unknown pages in marketing chrome', () => {
    for (const path of [
      '/',
      '/model/abc',
      '/login',
      '/register',
      '/definitely-not-a-page',
      // Prefix lookalikes must not be captured by the app list.
      '/uploading',
      '/dashboard-old',
    ]) {
      expect(shellForPath(path)).toBe('marketing');
    }
  });
});
