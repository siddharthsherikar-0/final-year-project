import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Semantic tokens (see src/index.css). Channel-based so the existing
        // `bg-accent/20` / `text-ink/10` / `border-danger/40` opacity modifiers
        // keep working. Existing token names are preserved so no component has
        // to change in this stage.
        bg: 'rgb(var(--canvas-ch) / <alpha-value>)',
        surface: 'rgb(var(--surface-ch) / <alpha-value>)',
        elevated: 'rgb(var(--elevated-ch) / <alpha-value>)',
        interactive: 'rgb(var(--interactive-ch) / <alpha-value>)',
        overlay: 'var(--overlay-panel)',
        scrim: 'var(--scrim)',
        line: 'rgb(var(--border-hairline-ch) / <alpha-value>)',
        control: 'rgb(var(--border-control-ch) / <alpha-value>)',
        strong: 'rgb(var(--border-strong-ch) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--text-primary-ch) / <alpha-value>)',
          muted: 'rgb(var(--text-secondary-ch) / <alpha-value>)',
          faint: 'rgb(var(--text-muted-ch) / <alpha-value>)',
        },
        'on-accent': 'rgb(var(--text-on-accent-ch) / <alpha-value>)',
        accent: {
          DEFAULT: 'rgb(var(--accent-ch) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover-ch) / <alpha-value>)',
          muted: 'rgb(var(--accent-muted-ch) / <alpha-value>)',
          subtle: 'var(--accent-subtle)',
          // Legacy highlight-text role. Kept as a name so existing
          // `text-accent-soft` / `bg-accent-soft/10` utilities keep compiling;
          // it now resolves to the brighter gold used for accent text.
          soft: 'rgb(var(--accent-hover-ch) / <alpha-value>)',
        },
        info: 'rgb(var(--info-ch) / <alpha-value>)',
        success: 'rgb(var(--success-ch) / <alpha-value>)',
        warning: 'rgb(var(--warning-ch) / <alpha-value>)',
        danger: 'rgb(var(--error-ch) / <alpha-value>)',
        focus: 'rgb(var(--focus-ch) / <alpha-value>)',
        viewer: {
          bg: 'var(--viewer-bg)',
          grid: 'var(--viewer-grid)',
          axis: 'var(--viewer-axis)',
        },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk Variable"', '"Inter Variable"', 'ui-sans-serif', 'sans-serif'],
      },
      fontSize: {
        // Existing page-level roles. Kept untouched so current pages render
        // exactly as before.
        display: ['clamp(2.5rem, 6vw, 4rem)', { lineHeight: '1.05', letterSpacing: '-0.03em' }],
        title: ['clamp(1.75rem, 3vw, 2.25rem)', { lineHeight: '1.15', letterSpacing: '-0.02em' }],
        subtitle: ['1.125rem', { lineHeight: '1.6' }],

        // Role ramp (Stage 10.1). Every value below already exists in the
        // shipped UI, so adopting a role is a rename — never a resize.
        // 24 / 20 / 16 / 14 / 12 / 11 / 10 px.
        section: ['1.5rem', { lineHeight: '1.25', letterSpacing: '-0.01em' }],
        'section-sm': ['1.25rem', { lineHeight: '1.3' }],
        'body-lg': ['1rem', { lineHeight: '1.6' }],
        body: ['0.875rem', { lineHeight: '1.55' }],
        label: ['0.75rem', { lineHeight: '1.4', letterSpacing: '0.08em' }],
        micro: ['0.6875rem', { lineHeight: '1.3' }],
        nano: ['0.625rem', { lineHeight: '1.2' }],
      },
      spacing: {
        // Vertical rhythm aliases. `section` is the gap between page bands,
        // `section-sm` the gap inside a band.
        section: '4rem',
        'section-sm': '2.5rem',
      },
      borderRadius: {
        card: '12px',
        panel: '16px',
        // Semantic alias for the 6px control radius (same value as
        // `rounded-md`, which stays the working utility until migration).
        control: '6px',
      },
      boxShadow: {
        lift: '0 12px 40px rgba(0, 0, 0, 0.45)',
        card: '0 4px 20px rgba(0, 0, 0, 0.25)',
        overlay: '0 24px 64px rgba(0, 0, 0, 0.55)',
      },
      transitionDuration: {
        fast: '150ms',
        base: '200ms',
        slow: '300ms',
        // New roles; existing durations stay for backward compatibility.
        micro: '120ms',
        enter: '240ms',
      },
      transitionTimingFunction: {
        enter: 'cubic-bezier(0.2, 0, 0, 1)',
        exit: 'cubic-bezier(0.4, 0, 1, 1)',
      },
      zIndex: {
        header: '50',
        sheet: '60',
        modal: '70',
        toast: '80',
      },
    },
  },
  plugins: [],
};

export default config;
