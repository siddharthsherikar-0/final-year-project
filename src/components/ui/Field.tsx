import type { ReactNode } from 'react';

export interface FieldProps {
  /** Id of the control this label belongs to. */
  id: string;
  label?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Label + control + message scaffold.
 *
 * Visual contract is unchanged from the original Input: a plain wrapper, a
 * 14px muted label with a 4px gap, and a 12px message below the control.
 */
export function Field({
  id,
  label,
  error,
  hint,
  required,
  className = '',
  children,
}: FieldProps) {
  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1 block text-sm font-medium text-ink-muted"
        >
          {label}
          {required && (
            <span className="ml-0.5 text-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      {children}

      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      )}

      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
