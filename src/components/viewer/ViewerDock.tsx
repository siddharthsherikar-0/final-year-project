import { useId } from 'react';
import { Icon } from '@/components/ui/Icon';
import { useViewerStore, type EnvironmentPreset } from '@/stores/useViewerStore';

interface IconButtonProps {
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  /** Lets a toggle button also expose aria-expanded (e.g. the panel opener). */
  expanded?: boolean;
  buttonRef?: React.Ref<HTMLButtonElement>;
}

const IDLE_CLASS =
  'border-line bg-elevated text-ink-muted hover:bg-interactive hover:text-ink';
const ACTIVE_CLASS =
  'border-accent bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent';

function IconButton({
  label,
  shortcut,
  active,
  disabled = false,
  onClick,
  children,
  expanded,
  buttonRef,
}: IconButtonProps) {
  // The tooltip keeps the existing CSS reveal (hover + focus-visible) and is
  // now exposed to assistive tech: role="tooltip" plus aria-describedby on the
  // trigger, so the hint is announced instead of being hover-only decoration.
  const tooltipId = useId();

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-describedby={tooltipId}
      aria-pressed={active}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      className={`group relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-control transition-[background-color,border-color,color,transform] duration-fast active:translate-y-px after:absolute after:-inset-y-2 after:-inset-x-1 after:content-[''] focus-ring-tight disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none ${
        active ? ACTIVE_CLASS : IDLE_CLASS
      }`}
    >
      {children}
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full mb-2 whitespace-nowrap rounded-md border border-line bg-elevated px-2 py-1 text-[11px] font-medium text-ink opacity-0 shadow-card transition-opacity duration-fast group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
      >
        {label}
        {shortcut && (
          <>
            <kbd className="ml-1.5 font-mono text-ink-faint">{shortcut}</kbd>
            <span className="sr-only">, keyboard shortcut {shortcut}</span>
          </>
        )}
      </span>
    </button>
  );
}

const ENV_LABELS: Record<EnvironmentPreset, string> = {
  studio: 'Studio',
  midnight: 'Midnight',
  sunset: 'Sunset',
};

interface ViewerDockProps {
  onReset: () => void;
  onFrame: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onScreenshot: () => void;
  onFullscreen: () => void;
  onToggleHelp: () => void;
  onTogglePanel: () => void;
  fullscreenAvailable: boolean;
  helpOpen: boolean;
  panelOpen: boolean;
  /** So the owner can restore focus to the panel trigger on close. */
  panelButtonRef?: React.Ref<HTMLButtonElement>;
}

export function ViewerDock({
  onReset,
  onFrame,
  onZoomIn,
  onZoomOut,
  onScreenshot,
  onFullscreen,
  onToggleHelp,
  onTogglePanel,
  fullscreenAvailable,
  helpOpen,
  panelOpen,
  panelButtonRef,
}: ViewerDockProps) {
  const isWireframe = useViewerStore((s) => s.isWireframe);
  const autoRotate = useViewerStore((s) => s.autoRotate);
  const showGrid = useViewerStore((s) => s.showGrid);
  const showAxes = useViewerStore((s) => s.showAxes);
  const orbitEnabled = useViewerStore((s) => s.orbitEnabled);
  const environment = useViewerStore((s) => s.environment);
  const toggleWireframe = useViewerStore((s) => s.toggleWireframe);
  const toggleAutoRotate = useViewerStore((s) => s.toggleAutoRotate);
  const toggleGrid = useViewerStore((s) => s.toggleGrid);
  const toggleAxes = useViewerStore((s) => s.toggleAxes);
  const toggleOrbit = useViewerStore((s) => s.toggleOrbit);
  const cycleEnvironment = useViewerStore((s) => s.cycleEnvironment);

  const nextEnv =
    environment === 'studio'
      ? 'midnight'
      : environment === 'midnight'
        ? 'sunset'
        : 'studio';

  return (
    <div
      role="toolbar"
      aria-label="Viewer controls"
className="pointer-events-auto flex max-w-full items-center
        justify-center gap-1.5 rounded-panel border border-line bg-overlay-panel/90 p-1.5 shadow-lift backdrop-blur
        max-lg:justify-start max-lg:overflow-x-auto"
    >
      <IconButton label="Reset camera" shortcut="R" onClick={onReset}>
        <Icon name="reset" size={16} />
      </IconButton>
      <IconButton label="Frame model" shortcut="F" onClick={onFrame}>
        <Icon name="frame" size={16} />
      </IconButton>
      <IconButton label="Zoom in" shortcut="+" onClick={onZoomIn}>
        <Icon name="zoom-in" size={16} />
      </IconButton>
      <IconButton label="Zoom out" shortcut="-" onClick={onZoomOut}>
        <Icon name="zoom-out" size={16} />
      </IconButton>
      <IconButton
        label="Auto-rotate"
        shortcut="A"
        active={autoRotate}
        onClick={toggleAutoRotate}
      >
        <Icon name="auto-rotate" size={16} />
      </IconButton>
      <IconButton
        label={orbitEnabled ? 'Orbit on (drag to rotate)' : 'Orbit off (camera locked)'}
        shortcut="O"
        active={orbitEnabled}
        onClick={toggleOrbit}
      >
        <Icon name="orbit" size={16} />
      </IconButton>
      <IconButton label="Grid" shortcut="G" active={showGrid} onClick={toggleGrid}>
        <Icon name="grid" size={16} />
      </IconButton>
      <IconButton label="Axes" shortcut="X" active={showAxes} onClick={toggleAxes}>
        <Icon name="axes" size={16} />
      </IconButton>
      <IconButton
        label="Wireframe"
        shortcut="W"
        active={isWireframe}
        onClick={toggleWireframe}
      >
        <Icon name="wireframe" size={16} />
      </IconButton>
      <IconButton
        label={`Background: ${ENV_LABELS[environment]} (switch to ${ENV_LABELS[nextEnv as EnvironmentPreset]})`}
        shortcut="B"
        onClick={cycleEnvironment}
      >
        <Icon name="background" size={16} />
      </IconButton>
      <IconButton label="Save screenshot" shortcut="S" onClick={onScreenshot}>
        <Icon name="screenshot" size={16} />
      </IconButton>
      <IconButton
        label={fullscreenAvailable ? 'Fullscreen' : 'Fullscreen not supported'}
        shortcut="⇧F"
        disabled={!fullscreenAvailable}
        onClick={onFullscreen}
      >
        <Icon name="fullscreen" size={16} />
      </IconButton>
      <IconButton
        label="Keyboard shortcuts"
        shortcut="?"
        active={helpOpen}
        onClick={onToggleHelp}
      >
        <Icon name="help" size={16} />
      </IconButton>
      <IconButton
        label="Studio panel"
        active={panelOpen}
        expanded={panelOpen}
        onClick={onTogglePanel}
        buttonRef={panelButtonRef}
      >
        <Icon name="panel" size={16} />
      </IconButton>
    </div>
  );
}


