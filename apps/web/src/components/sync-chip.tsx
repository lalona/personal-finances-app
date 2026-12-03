/**
 * The sync chip on Home: "Synced 2 min ago", or what to tap when sync needs the user
 * ("Tap to sync" after the Google sign-in lapses, "Choose a copy" after a conflict).
 */
import { Check, CircleAlert, RefreshCw } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { syncedAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { connect, showConflict, syncNow, useSync } from '@/sync/controller';

const CHIP =
  'flex min-h-11 shrink-0 items-center gap-2 rounded-full border bg-card px-4 text-base focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export function SyncChip() {
  const sync = useSync();
  // Re-render every minute so "2 min ago" stays true.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const action = (label: string, icon: ReactNode, onClick: () => void) => (
    <button type="button" onClick={onClick} className={cn(CHIP, 'border-warning/40 bg-warning-soft text-warning')}>
      {icon}
      {label}
    </button>
  );
  switch (sync.status) {
    case 'unavailable':
    case 'off':
      return null;
    case 'needs-sign-in':
      return action('Tap to sync', <RefreshCw className="size-4" aria-hidden />, () => void connect());
    case 'conflict':
      return action('Choose a copy', <CircleAlert className="size-4" aria-hidden />, showConflict);
    case 'error':
      return action("Couldn't sync · retry", <CircleAlert className="size-4" aria-hidden />, () => void syncNow());
    case 'syncing':
      return (
        <span role="status" className={cn(CHIP, 'text-muted-foreground')}>
          <RefreshCw className="size-4 animate-spin" aria-hidden />
          Syncing…
        </span>
      );
    default:
      return (
        <Link to="/settings" className={CHIP}>
          <Check className="size-4 text-primary" aria-hidden />
          Synced {syncedAgo(sync.lastSyncAt)}
        </Link>
      );
  }
}
