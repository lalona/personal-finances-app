/** "Getting started · step 2 of 4", the close button and the four-step progress bar. */
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

const STEPS = ['Basics', 'Accounts', 'Subsections', 'Starting balances'];

export function SetupHeader({
  step,
  title,
  description,
  canClose,
}: {
  step: 1 | 2 | 3 | 4;
  title: string;
  description: ReactNode;
  /** The household exists, so leaving setup lands on Home. */
  canClose: boolean;
}) {
  return (
    <header className="flex flex-col gap-5 pt-4">
      <div className="flex min-h-11 items-center justify-between">
        <p className="text-sm font-semibold text-muted-foreground">Getting started · step {step} of 4</p>
        {canClose && (
          <Link
            to="/"
            aria-label="Close setup"
            className="-mr-2 grid size-11 place-items-center rounded-lg hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-6" aria-hidden />
          </Link>
        )}
      </div>
      <ol className="grid grid-cols-4 gap-2" aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={i + 1 === step ? 'step' : undefined}
            className={cn(
              'flex flex-col gap-2 text-sm',
              i + 1 === step ? 'font-semibold text-foreground' : 'text-muted-foreground',
            )}
          >
            <span className={cn('h-1 rounded-full', i < step ? 'bg-primary' : 'bg-border')} aria-hidden />
            {name}
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-semibold">{title}</h1>
        <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </header>
  );
}
