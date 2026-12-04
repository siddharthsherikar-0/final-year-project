import { forwardRef, useId } from 'react';
import type { SelectHTMLAttributes } from 'react';
import {
  CONTROL_BASE_CLASS,
  CONTROL_BORDER_ERROR,
  CONTROL_BORDER_IDLE,
} from './controlClasses';
import { Field } from './Field';
import { fieldDescribedBy } from './fieldDescribedBy';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
}

/**
 * Native select with the shared control skin. A real `<select>` is kept on
 * purpose: it gives the platform's keyboard, type-ahead and mobile picker for
 * free. The chevron is decorative and does not intercept pointer events.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, hint, className = '', id, children, ...props }, ref) => {
    const generatedId = useId();
    const fieldId = id ?? generatedId;

    const control = (
      <div className="relative">
        <select
          ref={ref}
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldDescribedBy(fieldId, { error, hint })}
          className={`${CONTROL_BASE_CLASS} appearance-none pr-9 ${
            error ? CONTROL_BORDER_ERROR : CONTROL_BORDER_IDLE
          } ${className}`}
          {...props}
        >
          {children}
        </select>
        <svg
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </div>
    );

    if (!label && !error && !hint) return control;

    return (
      <Field
        id={fieldId}
        label={label}
        error={error}
        hint={hint}
        required={props.required}
      >
        {control}
      </Field>
    );
  },
);

Select.displayName = 'Select';
