import { useLayoutEffect, useRef, useState } from 'react';
import { clampTooltipOffset } from './tooltipPosition';

interface TooltipProps {
  /** Must match the trigger's aria-describedby. */
  id: string;
  label: string;
  shortcut?: string;
  className?: string;
}

/**
 * Floating hint for an icon-only control.
 *
 * The trigger must be a `group` and should reference this element with
 * `aria-describedby={id}` so the hint is announced, not just seen. Visibility
 * is pure CSS (hover + keyboard focus); only the collision offset is measured,
 * once on mount and on resize/scroll.
 */
export function Tooltip({ id, label, shortcut, className = '' }: TooltipProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const parent = el.parentElement;
      if (!parent) return;

      // offsetWidth is layout width, unaffected by the transform we apply.
      const width = el.offsetWidth;
      const parentRect = parent.getBoundingClientRect();
      const centeredLeft = parentRect.left + parentRect.width / 2 - width / 2;

      setOffset(
        clampTooltipOffset(
          centeredLeft,
          centeredLeft + width,
          window.innerWidth,
        ),
      );
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [label, shortcut]);

  return (
    <span
      ref={ref}
      id={id}
      role="tooltip"
      style={{ transform: `translateX(calc(-50% + ${offset}px))` }}
      className={`pointer-events-none absolute bottom-full left-1/2 z-header mb-2 max-w-[calc(100vw-1rem)] whitespace-nowrap rounded-md border border-line bg-elevated px-2 py-1 text-micro font-medium text-ink opacity-0 shadow-card transition-opacity duration-fast group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none ${className}`}
    >
      {label}
      {shortcut && (
        <kbd className="ml-1.5 font-mono text-nano text-ink-muted">
          {shortcut}
        </kbd>
      )}
    </span>
  );
}
