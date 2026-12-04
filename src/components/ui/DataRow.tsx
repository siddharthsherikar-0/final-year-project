import type { ReactNode } from 'react';

interface DataRowProps {
  label: string;
  value: ReactNode;
  /** Numeric/technical values are mono and tabular by default. */
  mono?: boolean;
  className?: string;
}

/**
 * One label/value pair. Render inside a `<dl>` so the semantics match the
 * visual grouping; this component supplies the `<dt>`/`<dd>` pair only.
 */
export function DataRow({
  label,
  value,
  mono = true,
  className = '',
}: DataRowProps) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 py-1 ${className}`}
    >
      <dt className="shrink-0 text-sm text-ink-muted">{label}</dt>
      <dd
        className={`min-w-0 break-words text-right text-sm text-ink ${
          mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
