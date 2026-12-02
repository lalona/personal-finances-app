import { useQuery } from '@tanstack/react-query';
import { Settings } from 'lucide-react';
import { Link } from 'react-router';
import { buttonVariants } from '@/components/ui/button';
import { getDeviceId } from '@/db/meta';
import { cn } from '@/lib/utils';

/**
 * Placeholder home screen. Milestone 3 replaces it with the "Main" artboard
 * (spending card, Unassigned banner, Manage grid).
 */
export function HomePage() {
  const deviceId = useQuery({ queryKey: ['device-id'], queryFn: getDeviceId });
  return (
    <main className="flex flex-1 flex-col gap-6 p-5">
      <header className="flex items-start justify-between pt-4">
        <div>
          <p className="text-sm text-muted-foreground">Simple Financial App</p>
          <h1 className="font-display text-3xl font-semibold">This week</h1>
        </div>
        <Link to="/settings" aria-label="Settings" className={cn(buttonVariants({ variant: 'outline', size: 'icon' }))}>
          <Settings className="size-5" aria-hidden />
        </Link>
      </header>
      <nav aria-labelledby="manage" className="flex flex-col gap-3">
        <h2 id="manage" className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
          Manage
        </h2>
        <div className="grid grid-cols-2 gap-3">
          {[
            { to: '/income', label: 'Income' },
            { to: '/subsections', label: 'Subsections' },
            { to: '/accounts', label: 'Accounts' },
            { to: '/settings', label: 'Settings' },
          ].map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="flex min-h-16 items-center rounded-2xl border bg-card px-5 text-base font-semibold hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {link.label}
            </Link>
          ))}
        </div>
      </nav>
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">The app is set up</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Screens are built milestone by milestone from <code>plan/roadmap.md</code>.
        </p>
        <p className="mt-3 text-xs text-muted-foreground" data-testid="device-id">
          Device {deviceId.data ?? '…'}
        </p>
      </section>
    </main>
  );
}
