/**
 * Shared class contract for Button and ButtonLink.
 *
 * Both primitives render a single interactive element, so they must resolve to
 * identical interaction behaviour: the same focus strategy (Stage 1
 * `.focus-ring`), the same active treatment, and the same minimum tap target.
 *
 * Size owns the box (height, padding, type size); the base owns behaviour. That
 * split is what lets `sm` be 36px without fighting a base `min-h-[44px]`.
 */
export const BUTTON_BASE_CLASS =
  'inline-flex items-center justify-center gap-2 rounded-md font-medium ' +
  'transition-[background-color,border-color,color,transform] duration-base ' +
  'active:translate-y-px focus-ring ' +
  'disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export const buttonVariantClasses: Record<ButtonVariant, string> = {
  // --text-on-accent, not text-white: white on --accent measured 2.4:1.
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary:
    'border border-control bg-elevated text-ink hover:bg-interactive',
  ghost: 'text-ink-muted hover:bg-surface hover:text-ink',
};

export type ButtonSize = 'sm' | 'md' | 'lg';

/**
 * `md` is the existing button geometry, so every current call site keeps its
 * exact rendered size. `sm` is for dense toolbars; `lg` for hero actions.
 */
export const buttonSizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-[36px] px-3 py-1.5 text-xs',
  md: 'min-h-[44px] px-4 py-2 text-sm',
  lg: 'min-h-[48px] px-5 py-2.5 text-base',
};

/**
 * Large marketing calls to action. These predate the button scale and keep
 * their wider 20px horizontal padding. Re-exported from Hero for compatibility;
 * the next page pass can adopt `Button` size `lg` instead.
 */
export const primaryCtaClass =
  'inline-flex items-center justify-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-on-accent transition-colors duration-base hover:bg-accent-hover focus-ring';

export const secondaryCtaClass =
  'inline-flex items-center justify-center gap-2 rounded-md border border-line bg-elevated px-5 py-2.5 text-sm font-medium text-ink transition-colors duration-base hover:bg-interactive focus-ring';
