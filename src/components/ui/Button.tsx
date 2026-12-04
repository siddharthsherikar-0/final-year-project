import type { ButtonHTMLAttributes, ReactNode } from 'react';
import {
  BUTTON_BASE_CLASS,
  buttonSizeClasses,
  buttonVariantClasses,
  type ButtonSize,
  type ButtonVariant,
} from './buttonVariants';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  children,
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${BUTTON_BASE_CLASS} ${buttonSizeClasses[size]} ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
