import type { ReactNode } from 'react';

/**
 * Icon glyph registry.
 *
 * Stage 10.1 moves the viewer dock's fourteen hand-drawn SVGs into one named
 * source of truth. Every path below is preserved verbatim from the previous
 * inline definitions, so adopting the registry is a structural change only.
 *
 * Geometry contract: 24px viewBox, 1.75 stroke, round caps and joins,
 * `currentColor`. Filled details opt out with `fill="currentColor"
 * stroke="none"` on the individual node.
 */
export type IconName =
  | 'reset'
  | 'frame'
  | 'zoom-in'
  | 'zoom-out'
  | 'auto-rotate'
  | 'orbit'
  | 'grid'
  | 'axes'
  | 'wireframe'
  | 'background'
  | 'screenshot'
  | 'fullscreen'
  | 'help'
  | 'panel';

export const ICON_GLYPHS: Record<IconName, ReactNode> = {
  reset: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3 4.5v5h5" />
    </>
  ),
  frame: (
    <>
      <path d="M4 8V4h4" />
      <path d="M16 4h4v4" />
      <path d="M20 16v4h-4" />
      <path d="M8 20H4v-4" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </>
  ),
  'zoom-in': (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20.5 20.5 16 16" />
      <path d="M11 8.5v5M8.5 11h5" />
    </>
  ),
  'zoom-out': (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20.5 20.5 16 16" />
      <path d="M8.5 11h5" />
    </>
  ),
  'auto-rotate': (
    <>
      <path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1" />
      <path d="M21 4.5v5h-5" />
    </>
  ),
  orbit: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <ellipse cx="12" cy="12" rx="9.5" ry="4.5" transform="rotate(-28 12 12)" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
      <path d="M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16" />
    </>
  ),
  axes: (
    <>
      <path d="M5 19V5" />
      <path d="M5 19h14" />
      <path d="M5 19 16 8" />
      <path d="M16 8h-3.5M16 8v3.5" />
    </>
  ),
  wireframe: (
    <>
      <path d="M12 3.5 19.5 8v8L12 20.5 4.5 16V8L12 3.5Z" />
      <path d="M12 12 19.5 8M12 12v8.5M12 12 4.5 8" />
    </>
  ),
  background: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" stroke="none" />
    </>
  ),
  screenshot: (
    <>
      <path d="M4 8.5h3l1.8-2h6.4l1.8 2h3v10H4v-10Z" />
      <circle cx="12" cy="13" r="3.2" />
    </>
  ),
  fullscreen: (
    <>
      <path d="M4 9V4h5" />
      <path d="M15 4h5v5" />
      <path d="M20 15v5h-5" />
      <path d="M9 20H4v-5" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1.1.9-1.1 1.8" />
      <path d="M12 16.6h.01" />
    </>
  ),
  panel: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17" r="2" fill="currentColor" stroke="none" />
    </>
  ),
};
