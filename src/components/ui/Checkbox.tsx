import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { fieldDescribedBy } from './fieldDescribedBy';

interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label: ReactNode;
  error?: string;
  hint?: string;
}

/**
 * Single checkbox row. The whole label is the hit area and is 44px tall, so the
 * control stays comfortable on touch even though the box itself is 16px.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ label, error, hint, className = '', id, ...props }, ref) => {
    const generatedId = useId();
    const fieldId = id ?? generatedId;

    return (
      <div>
        <label
          htmlFor={fieldId}
          className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-ink"
        >
          <input
            ref={ref}
            id={fieldId}
            type="checkbox"
            aria-invalid={error ? true : undefined}
            aria-describedby={fieldDescribedBy(fieldId, { error, hint })}
            className={`h-4 w-4 shrink-0 rounded-sm border-control bg-elevated accent-accent focus-ring disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
            {...props}
          />
          <span>{label}</span>
        </label>

        {hint && !error && (
          <p id={`${fieldId}-hint`} className="mt-1 text-xs text-ink-muted">
            {hint}
          </p>
        )}

        {error && (
          <p
            id={`${fieldId}-error`}
            role="alert"
            className="mt-1 text-xs text-danger"
          >
            {error}
          </p>
        )}
      </div>
    );
  },
);

Checkbox.displayName = 'Checkbox';
