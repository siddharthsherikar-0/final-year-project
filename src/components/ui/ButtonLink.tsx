import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  BUTTON_BASE_CLASS,
  buttonSizeClasses,
  buttonVariantClasses,
  type ButtonSize,
  type ButtonVariant,
} from './buttonVariants';

interface ButtonLinkProps {
  to: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  onClick?: () => void;
  /**
   * Render a real anchor with a `download` attribute. Used for file downloads
   * (a router link cannot trigger one).
   */
  download?: boolean | string;
  /** Render a real anchor that opens in a new tab. */
  external?: boolean;
}

/**
 * A link that looks and behaves exactly like Button.
 *
 * Renders ONE interactive element. It replaces the `<Link><Button/></Link>`
 * pattern, which produced invalid HTML (an anchor nested inside an anchor) and
 * a nested-interactive accessibility defect.
 */
export function ButtonLink({
  to,
  variant = 'primary',
  size = 'md',
  children,
  className = '',
  download,
  external = false,
  ...props
}: ButtonLinkProps) {
  const classes = `${BUTTON_BASE_CLASS} ${buttonSizeClasses[size]} ${buttonVariantClasses[variant]} ${className}`;

  if (download || external) {
    return (
      <a
        href={to}
        className={classes}
        download={download}
        target={external ? '_blank' : undefined}
        rel={external ? 'noreferrer noopener' : undefined}
        {...props}
      >
        {children}
      </a>
    );
  }

  return (
    <Link to={to} className={classes} {...props}>
      {children}
    </Link>
  );
}
