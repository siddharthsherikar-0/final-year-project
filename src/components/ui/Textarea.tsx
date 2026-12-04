import { forwardRef, useId } from 'react';
import type { TextareaHTMLAttributes } from 'react';
import {
  CONTROL_BASE_CLASS,
  CONTROL_BORDER_ERROR,
  CONTROL_BORDER_IDLE,
} from './controlClasses';
import { Field } from './Field';
import { fieldDescribedBy } from './fieldDescribedBy';

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, hint, className = '', id, ...props }, ref) => {
    const generatedId = useId();
    const fieldId = id ?? generatedId;

    const control = (
      <textarea
        ref={ref}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy(fieldId, { error, hint })}
        className={`${CONTROL_BASE_CLASS} min-h-[96px] resize-y ${
          error ? CONTROL_BORDER_ERROR : CONTROL_BORDER_IDLE
        } ${className}`}
        {...props}
      />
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

Textarea.displayName = 'Textarea';
