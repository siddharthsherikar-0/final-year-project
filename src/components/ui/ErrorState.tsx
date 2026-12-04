import type { ReactNode } from 'react';

interface ErrorStateProps {
  title: string;
  description?: string;
  /** Usually a retry Button or a secondary ButtonLink. */
  action?: ReactNode;
  className?: string;
  testId?: string;
}

/**
 * Block-level failure state. Use when a whole region cannot render; for a
 * dismissible inline message use an alert bar instead.
 */
export function ErrorState({
  title,
  description,
  action,
  className = '',
  testId,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className={`rounded-card border border-danger/30 bg-danger/10 px-6 py-10 text-center ${className}`}
    >
      <p className="text-sm font-medium text-ink">{title}</p>

      {description && (
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-ink-muted">
          {description}
        </p>
      )}

      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
