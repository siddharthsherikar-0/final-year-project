import { Fragment } from 'react';
import { Link } from 'react-router-dom';

export interface BreadcrumbItem {
  label: string;
  /** Omit on the final item: the current page is not a link. */
  to?: string;
}

interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  /** Override only when another breadcrumb already exists on the page. */
  label?: string;
  /** Set false for an ancestor trail whose final item is still a link. */
  markLastCurrent?: boolean;
  className?: string;
}

/**
 * One breadcrumb idiom for the whole app.
 *
 * The trailing item is rendered as `aria-current="page"` text, never a link to
 * the page you are already on. Links carry an invisible 4px/8px hit extension:
 * the visual height stays 20px, the pointer target becomes 36px.
 */
export function Breadcrumbs({
  items,
  label = 'Breadcrumb',
  markLastCurrent = true,
  className = '',
}: BreadcrumbsProps) {
  return (
    <nav
      aria-label={label}
      className={`flex flex-wrap items-center gap-2 text-sm ${className}`}
    >
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        const isCurrent = isLast && markLastCurrent;

        return (
          <Fragment key={`${item.label}-${index}`}>
            {index > 0 && (
              <span aria-hidden="true" className="text-ink-faint">
                /
              </span>
            )}

            {isCurrent || !item.to ? (
              <span
                className="text-ink-faint"
                aria-current={isCurrent ? 'page' : undefined}
              >
                {item.label}
              </span>
            ) : (
              <Link
                to={item.to}
                className="relative rounded-sm text-ink-muted transition-colors hover:text-ink focus-ring after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']"
              >
                {item.label}
              </Link>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}
