import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type IconButtonSize = 'sm' | 'md' | 'lg';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name. Required: these controls are icon-only. */
  label: string;
  size?: IconButtonSize;
  /** Toggle state. When provided, aria-pressed is exposed. */
  active?: boolean;
  /** Disclosure state. When provided, aria-expanded is exposed. */
  expanded?: boolean;
  children: ReactNode;
}

/**
 * Visual box and the invisible extension that brings the hit target to 44px.
 * The extension is a pseudo-element, so it never changes layout or density.
 */
const VISUAL_SIZE: Record<IconButtonSize, string> = {
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
};

const HIT_AREA: Record<IconButtonSize, string> = {
  sm: 'after:-inset-1.5',
  md: 'after:-inset-1',
  lg: 'after:inset-0',
};

const IDLE_CLASS =
  'border-control bg-elevated text-ink-muted hover:bg-interactive hover:text-ink';

/**
 * Active is a gold rail and a gold glyph over a tinted neutral — never a gold
 * fill with a gold glyph, which measured about 1.1:1 in the old dock.
 */
const ACTIVE_CLASS =
  'border-accent/60 bg-accent/10 text-accent hover:bg-accent/15 hover:text-accent';

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      label,
      size = 'md',
      active,
      expanded,
      className = '',
      type = 'button',
      children,
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      aria-expanded={expanded}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-md border transition-[background-color,border-color,color,transform] duration-fast active:translate-y-px after:absolute after:content-[''] focus-ring-tight disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none ${
        VISUAL_SIZE[size]
      } ${HIT_AREA[size]} ${active ? ACTIVE_CLASS : IDLE_CLASS} ${className}`}
      {...props}
    >
      {children}
    </button>
  ),
);

IconButton.displayName = 'IconButton';
