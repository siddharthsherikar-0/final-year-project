import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field } from '@/components/ui/Field';
import { fieldDescribedBy } from '@/components/ui/fieldDescribedBy';
import { Button } from '@/components/ui/Button';
import { ButtonLink } from '@/components/ui/ButtonLink';
import { IconButton } from '@/components/ui/IconButton';
import { Tooltip } from '@/components/ui/Tooltip';
import { clampTooltipOffset } from '@/components/ui/tooltipPosition';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { ErrorState } from '@/components/ui/ErrorState';
import { DataRow } from '@/components/ui/DataRow';
import { Icon } from '@/components/ui/Icon';

function inRouter(ui: ReactNode) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('Field', () => {
  it('links its label to the control id', () => {
    render(
      <Field id="email" label="Email">
        <input id="email" />
      </Field>,
    );
    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'email');
  });

  it('marks required fields for sighted users but not screen readers twice', () => {
    render(
      <Field id="name" label="Name" required>
        <input id="name" required />
      </Field>,
    );
    const label = document.querySelector('label[for="name"]');
    expect(label).not.toBeNull();
    expect(label as HTMLElement).toHaveTextContent('*');
    expect(
      (label as HTMLElement).querySelector('[aria-hidden="true"]'),
    ).toHaveTextContent('*');
  });

  it('resolves describedby: error wins over hint', () => {
    expect(fieldDescribedBy('a', {})).toBeUndefined();
    expect(fieldDescribedBy('a', { hint: 'h' })).toBe('a-hint');
    expect(fieldDescribedBy('a', { error: 'e' })).toBe('a-error');
    expect(fieldDescribedBy('a', { hint: 'h', error: 'e' })).toBe('a-error');
  });
});

describe('Input', () => {
  it('associates label, error and aria state', () => {
    render(<Input label="Email" error="Email is required" />);

    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toMatch(/-error$/);
    expect(screen.getByRole('alert')).toHaveTextContent('Email is required');
  });

  it('uses a hint when there is no error, and hides it while invalid', () => {
    const { rerender } = render(<Input label="Email" hint="Work address" />);
    expect(screen.getByLabelText('Email').getAttribute('aria-describedby')).toMatch(
      /-hint$/,
    );

    rerender(<Input label="Email" hint="Work address" error="Required" />);
    expect(screen.queryByText('Work address')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
  });
});

describe('Textarea', () => {
  it('shares the field contract', () => {
    render(<Textarea label="Description" error="Too short" />);

    const textarea = screen.getByLabelText('Description');
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Too short');
  });
});

describe('Select', () => {
  it('renders a labelled native select with its options', () => {
    render(
      <Select label="Category" defaultValue="characters">
        <option value="characters">Characters</option>
        <option value="vehicles">Vehicles</option>
      </Select>,
    );

    const select = screen.getByLabelText('Category');
    expect(select.tagName).toBe('SELECT');
    expect(screen.getByRole('option', { name: 'Vehicles' })).toBeInTheDocument();
  });
});

describe('Checkbox', () => {
  it('uses the label as the hit area and toggles', () => {
    render(<Checkbox label="Remember me" />);

    const checkbox = screen.getByLabelText('Remember me');
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();

    const label = screen.getByText('Remember me').closest('label');
    expect(label).toHaveClass('min-h-[44px]');
  });

  it('exposes its error', () => {
    render(<Checkbox label="Accept" error="You must accept" />);
    expect(screen.getByRole('alert')).toHaveTextContent('You must accept');
    expect(screen.getByLabelText('Accept')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Button sizes', () => {
  it('keeps md as the 44px default', () => {
    render(<Button>Default</Button>);
    const classes = screen.getByRole('button', { name: 'Default' }).className;
    expect(classes).toContain('min-h-[44px]');
    expect(classes).toContain('px-4');
  });

  it('exposes 36px and 48px sizes without touching the base', () => {
    const { rerender } = render(<Button size="sm">Small</Button>);
    expect(screen.getByRole('button', { name: 'Small' }).className).toContain(
      'min-h-[36px]',
    );

    rerender(<Button size="lg">Large</Button>);
    const large = screen.getByRole('button', { name: 'Large' }).className;
    expect(large).toContain('min-h-[48px]');
    expect(large).toContain('motion-reduce:transition-none');
    expect(large).toContain('focus-ring');
  });
});

describe('ButtonLink', () => {
  it('stays a client-side link by default', () => {
    inRouter(<ButtonLink to="/dashboard">Dashboard</ButtonLink>);
    const link = screen.getByRole('link', { name: 'Dashboard' });
    expect(link).toHaveAttribute('href', '/dashboard');
    expect(link).not.toHaveAttribute('download');
  });

  it('renders a real download anchor when asked', () => {
    inRouter(
      <ButtonLink to="/api/models/1/download" download="model.glb">
        Download
      </ButtonLink>,
    );
    const link = screen.getByRole('link', { name: 'Download' });
    expect(link).toHaveAttribute('download', 'model.glb');
    expect(link).toHaveAttribute('href', '/api/models/1/download');
  });

  it('opens external targets safely', () => {
    inRouter(
      <ButtonLink to="https://example.com" external>
        Reference
      </ButtonLink>,
    );
    const link = screen.getByRole('link', { name: 'Reference' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer noopener');
  });

  it('still renders one interactive element and a 44px target', () => {
    inRouter(<ButtonLink to="/upload">Upload</ButtonLink>);
    const link = screen.getByRole('link', { name: 'Upload' });
    expect(link.className).toContain('min-h-[44px]');
    expect(link.querySelector('a')).toBeNull();
  });
});

describe('IconButton', () => {
  it('names the control and exposes toggle state', () => {
    render(
      <IconButton label="Grid" active>
        <Icon name="grid" size={16} />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Grid' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('type', 'button');
  });

  it('does not emit aria-pressed for a plain action', () => {
    render(<IconButton label="Reset">x</IconButton>);
    expect(screen.getByRole('button', { name: 'Reset' })).not.toHaveAttribute(
      'aria-pressed',
    );
  });

  it('reaches 44px with an invisible hit extension, not extra layout', () => {
    const { rerender } = render(<IconButton label="Small">x</IconButton>);
    expect(screen.getByRole('button').className).toContain('h-9');
    expect(screen.getByRole('button').className).toContain('after:-inset-1');

    rerender(
      <IconButton label="Small" size="sm">
        x
      </IconButton>,
    );
    expect(screen.getByRole('button').className).toContain('after:-inset-1.5');

    rerender(
      <IconButton label="Small" size="lg">
        x
      </IconButton>,
    );
    expect(screen.getByRole('button').className).toContain('after:inset-0');
  });

  it('uses a tinted neutral for the active state, never gold on gold', () => {
    render(
      <IconButton label="Axes" active>
        x
      </IconButton>,
    );
    const classes = screen.getByRole('button').className;
    expect(classes).toContain('text-accent');
    expect(classes).toContain('bg-accent/10');
    expect(classes).not.toContain('bg-accent-soft');
  });

  it('fires onClick and honours disabled', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <IconButton label="Frame" onClick={onClick}>
        x
      </IconButton>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <IconButton label="Frame" onClick={onClick} disabled>
        x
      </IconButton>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('Tooltip', () => {
  it('clamps to the viewport edges', () => {
    expect(clampTooltipOffset(100, 200, 1024)).toBe(0);
    expect(clampTooltipOffset(-10, 50, 1024)).toBe(18);
    expect(clampTooltipOffset(1000, 1050, 1024)).toBe(-34);
    expect(clampTooltipOffset(-4, 10, 1024, 4)).toBe(8);
  });

  it('renders an accessible description with an optional shortcut', () => {
    render(
      <button aria-describedby="tip">
        <Tooltip id="tip" label="Reset camera" shortcut="R" />
      </button>,
    );
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveAttribute('id', 'tip');
    expect(tip).toHaveTextContent('Reset camera');
    expect(tip).toHaveTextContent('R');
  });
});

describe('Breadcrumbs', () => {
  it('links ancestors and marks the current page as text', () => {
    inRouter(
      <Breadcrumbs
        items={[
          { label: 'Gallery', to: '/' },
          { label: 'Characters', to: '/?category=characters' },
          { label: 'Cesium Man' },
        ]}
      />,
    );

    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gallery' })).toHaveAttribute('href', '/');
    expect(
      screen.getByRole('link', { name: 'Characters' }),
    ).toHaveAttribute('href', '/?category=characters');

    const current = screen.getByText('Cesium Man');
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current.tagName).toBe('SPAN');
  });

  it('never links the final item, even if it has a destination', () => {
    inRouter(
      <Breadcrumbs items={[{ label: 'Gallery', to: '/' }, { label: 'Here', to: '/here' }]} />,
    );
    expect(screen.queryByRole('link', { name: 'Here' })).not.toBeInTheDocument();
    expect(screen.getByText('Here')).toHaveAttribute('aria-current', 'page');
  });

  it('can render an ancestor trail whose last item is still a link', () => {
    inRouter(
      <Breadcrumbs
        markLastCurrent={false}
        items={[
          { label: 'Gallery', to: '/' },
          { label: 'Back to Model', to: '/model/1' },
        ]}
      />,
    );

    const back = screen.getByRole('link', { name: 'Back to Model' });
    expect(back).toHaveAttribute('href', '/model/1');
    expect(back).not.toHaveAttribute('aria-current');
  });
});

describe('ErrorState', () => {
  it('announces the failure and offers an action', () => {
    render(
      <ErrorState
        title="Could not load models"
        description="Check the connection and retry."
        action={<button>Retry</button>}
        testId="models-error"
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-testid', 'models-error');
    expect(alert).toHaveTextContent('Could not load models');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});

describe('DataRow', () => {
  it('renders a definition pair with tabular figures by default', () => {
    render(
      <dl>
        <DataRow label="Vertices" value="1,024" />
      </dl>,
    );
    expect(screen.getByText('Vertices').tagName).toBe('DT');
    expect(screen.getByText('1,024').tagName).toBe('DD');
    expect(screen.getByText('1,024').className).toContain('font-mono');
  });

  it('supports prose values', () => {
    render(
      <dl>
        <DataRow label="Format" value="glTF 2.0" mono={false} />
      </dl>,
    );
    expect(screen.getByText('glTF 2.0').className).not.toContain('font-mono');
  });
});

describe('Icon', () => {
  it('is decorative and renders the named glyph', () => {
    const { container } = render(<Icon name="reset" size={16} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveClass('h-4', 'w-4');
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);
  });
});
