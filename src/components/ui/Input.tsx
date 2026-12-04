import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes } from 'react';
import {
  CONTROL_BASE_CLASS,
  CONTROL_BORDER_ERROR,
  CONTROL_BORDER_IDLE,
} from './controlClasses';
import { Field } from './Field';
import { fieldDescribedBy } from './fieldDescribedBy';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, className = '', id, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    const input = (
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy(inputId, { error, hint })}
        className={`${CONTROL_BASE_CLASS} ${
          error ? CONTROL_BORDER_ERROR : CONTROL_BORDER_IDLE
        } ${className}`}
        {...props}
      />
    );

    if (!label && !error && !hint) return input;

    return (
      <Field
        id={inputId}
        label={label}
        error={error}
        hint={hint}
        required={props.required}
      >
        {input}
      </Field>
    );
  },
);

Input.displayName = 'Input';
