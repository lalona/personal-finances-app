/** "Behind $200.00", "Ahead $5.00" or "On track": how a bucket is doing this week (see plan/v2/spec.md). */
import type { BucketProgress } from '@/db-v2/repo';
import { cn } from '@/lib/utils';
import { v2Amount } from './layout';

export function statusText(progress: BucketProgress, home: string): string {
  const { status, currency } = progress;
  if (status.kind === 'behind') return `Behind ${v2Amount(status.amount, currency, home)}`;
  if (status.kind === 'ahead') return `Ahead ${v2Amount(status.amount, currency, home)}`;
  return 'On track';
}

export function PlanStatus({
  progress,
  home,
  className,
}: {
  progress: BucketProgress;
  home: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        progress.status.kind === 'behind'
          ? 'text-warning'
          : progress.status.kind === 'ahead'
            ? 'text-primary'
            : 'text-muted-foreground',
        className,
      )}
    >
      {statusText(progress, home)}
    </span>
  );
}
