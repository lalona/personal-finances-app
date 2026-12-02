/** Screen chrome shared by every page: headers, sections, cards, badges and the bottom bar. */
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

/** "‹ Title" with an optional line under it and an action on the right. */
export function BackHeader({
  to,
  title,
  description,
  action,
  backLabel = 'Back',
}: {
  to: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  backLabel?: string;
}) {
  return (
    <header className="flex flex-col gap-1 pt-2">
      <div className="flex items-center gap-2">
        <Link
          to={to}
          aria-label={backLabel}
          className="-ml-2 grid size-11 place-items-center rounded-lg hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeft className="size-6" aria-hidden />
        </Link>
        <h1 className="flex-1 font-display text-2xl font-semibold">{title}</h1>
        {action}
      </div>
      {description && <p className="pl-11 text-base text-muted-foreground">{description}</p>}
    </header>
  );
}

/** "Cancel   Title" for forms. */
export function FormHeader({ title, subtitle, cancelTo }: { title: string; subtitle?: string; cancelTo: string }) {
  return (
    <header className="relative flex min-h-11 flex-col items-center justify-center pt-2">
      <Link
        to={cancelTo}
        className="absolute top-2 left-0 flex min-h-11 items-center rounded-lg px-1 text-base text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Cancel
      </Link>
      <h1 className="font-display text-xl font-semibold">{title}</h1>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
    </header>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <main className={cn('flex flex-1 flex-col gap-5 px-5 pb-28', className)}>{children}</main>;
}

/** The sticky bar with the main action at the bottom of a screen. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-md gap-3 px-5 py-4">{children}</div>
    </div>
  );
}

/** "WEEKLY PAYCHECK · USD        $763.92 of $1,200.00 / wk" */
export function SectionTitle({ children, right, id }: { children: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={id} className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        {children}
      </h2>
      {right && <span className="text-sm text-muted-foreground">{right}</span>}
    </div>
  );
}

/** A rounded white card whose rows are divided by lines. */
export function List({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <ul aria-label={label} className={cn('divide-y rounded-2xl border bg-card', className)}>
      {children}
    </ul>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('rounded-2xl border bg-card p-5', className)}>{children}</section>;
}

const BADGE_TONES = {
  neutral: 'bg-secondary text-secondary-foreground',
  goal: 'bg-warning-soft text-warning',
  primary: 'bg-primary-soft text-primary',
  warning: 'bg-warning-soft text-warning',
} as const;

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className={cn('inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold', BADGE_TONES[tone])}>
      {children}
    </span>
  );
}

/** A soft callout ("That's $23.08 a week from your paycheck…"). */
export function Note({
  children,
  tone = 'primary',
}: {
  children: ReactNode;
  tone?: 'primary' | 'neutral' | 'warning';
}) {
  const tones = {
    primary: 'bg-primary-soft text-foreground',
    neutral: 'bg-secondary text-foreground',
    warning: 'bg-warning-soft text-warning',
  };
  return <div className={cn('rounded-xl p-4 text-base leading-relaxed', tones[tone])}>{children}</div>;
}

/** A dashed "+ Add …" button. */
export function AddButton({ children, ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-input text-base font-semibold hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      {...props}
    >
      <span aria-hidden>+</span> {children}
    </button>
  );
}

export function Loading() {
  return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
}

export function LoadError({ error }: { error: Error }) {
  return (
    <p role="alert" className="m-5 rounded-xl border border-destructive/30 bg-card p-4 text-sm text-destructive">
      {error.message}
    </p>
  );
}
