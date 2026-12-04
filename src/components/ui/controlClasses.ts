/**
 * Shared look for every text control.
 *
 * One background (`elevated`, the surface above `surface`), one border, one
 * focus strategy. Input, Textarea and Select all consume this, so a field can
 * never drift from the rest of the system again.
 */
export const CONTROL_BASE_CLASS =
  'w-full rounded-md border bg-elevated px-3 py-2 text-sm text-ink ' +
  'placeholder-ink-faint transition-colors duration-fast focus-ring ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

export const CONTROL_BORDER_IDLE = 'border-control';
export const CONTROL_BORDER_ERROR = 'border-danger';
