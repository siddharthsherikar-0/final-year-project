import { ICON_GLYPHS, type IconName } from './icons';

type IconSize = 16 | 20 | 24;

interface IconProps {
  name: IconName;
  /** Square size in px. Maps to the 4/5/6 spacing utilities. */
  size?: IconSize;
  className?: string;
  strokeWidth?: number;
}

const SIZE_CLASS: Record<IconSize, string> = {
  16: 'h-4 w-4',
  20: 'h-5 w-5',
  24: 'h-6 w-6',
};

/**
 * Renders one glyph from the shared registry.
 *
 * Decorative by default: every current usage sits inside a control that already
 * carries an accessible name. If an icon ever needs to convey meaning on its
 * own, the caller must supply `aria-label` on the surrounding element.
 */
export function Icon({
  name,
  size = 20,
  className = '',
  strokeWidth = 1.75,
}: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${SIZE_CLASS[size]} ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_GLYPHS[name]}
    </svg>
  );
}
