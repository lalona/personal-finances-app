/**
 * The v2 shell (plan/v2/spec.md): its own database gate, the Midnight or Sage theme while a v2 screen is
 * open, a first-run redirect to setup, and the bottom tab bar.
 */
import { useQuery } from '@tanstack/react-query';
import { Home, Layers, Settings, Wallet } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Navigate, NavLink, Outlet } from 'react-router';
import { CrashScreen } from '@/components/crash-screen';
import { OpenElsewhere } from '@/components/open-elsewhere';
import { LoadError, Loading } from '@/components/screen';
import { UpdatePrompt } from '@/components/update-prompt';
import { openDatabase } from '@/db-v2/client';
import { formatAmount } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useV2Household } from '@/lib/v2-queries';
import { v2Sync } from '@/sync/v2';
import { V2SyncConflictDialog } from './sync';

/** Sets the v2 theme on <html> while mounted; v1's look comes back as soon as you leave v2. */
function useV2Theme(theme: 'dark' | 'light' | 'system') {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.v2Theme = theme;
    return () => {
      delete root.dataset.v2Theme;
    };
  }, [theme]);
}

function V2DatabaseGate({ children }: { children: ReactNode }) {
  const { data, error, isPending } = useQuery({ queryKey: ['v2', 'database'], queryFn: openDatabase });
  if (isPending) return <p className="p-6 text-sm text-muted-foreground">Opening your data…</p>;
  if (error) {
    return (
      <CrashScreen
        error={error}
        where="opening the v2 database"
        title="Your data couldn't be opened"
        message="The app couldn't open your data on this device. Restarting often helps; if it doesn't, report the problem."
      />
    );
  }
  if (data.unsaved === 'locked') return <OpenElsewhere />;
  return (
    <>
      {!data.persistent && (
        <p role="status" className="m-5 mb-0 rounded-xl bg-warning-soft p-3 text-sm text-warning">
          This browser can't store data on the device, so nothing will be saved. Try a regular (not private) window.
        </p>
      )}
      {children}
    </>
  );
}

function ThemedColumn() {
  const household = useV2Household();
  useV2Theme(household.data?.theme ?? 'dark');
  // v2's Drive sync starts with the first v2 screen (once); v1-only users never load it.
  useEffect(() => v2Sync.startSync(), []);
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <Outlet />
      <UpdatePrompt />
      <V2SyncConflictDialog />
    </div>
  );
}

/** Every v2 route: the theme, then the v2 database. */
export function V2Layout() {
  useV2Theme('dark');
  return (
    <V2DatabaseGate>
      <ThemedColumn />
    </V2DatabaseGate>
  );
}

/** Until the v2 household exists, every v2 screen except setup sends you there. */
export function RequireV2Household() {
  const household = useV2Household();
  if (household.isPending) return <Loading />;
  if (household.error) return <LoadError error={household.error} />;
  if (!household.data) return <Navigate to="/v2/setup" replace />;
  return <Outlet />;
}

const TABS = [
  { to: '/v2', label: 'Home', icon: Home, end: true },
  { to: '/v2/buckets', label: 'Buckets', icon: Layers, end: false },
  { to: '/v2/locations', label: 'Locations', icon: Wallet, end: false },
  { to: '/v2/settings', label: 'Settings', icon: Settings, end: false },
] as const;

/** The bottom tab bar of the four main v2 screens. */
export function TabBar() {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-10 border-t bg-card">
      <div className="mx-auto flex max-w-md justify-around px-2 pt-2 pb-6">
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-h-11 min-w-18 flex-col items-center justify-center gap-1 rounded-lg text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                isActive ? 'font-semibold text-primary' : 'font-medium text-muted-foreground',
              )
            }
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

/** A tab screen: the page with room for the tab bar under it. */
export function TabPage({ children }: { children: ReactNode }) {
  return (
    <>
      <main className="flex flex-1 flex-col gap-5 px-5 pt-7 pb-32">{children}</main>
      <TabBar />
    </>
  );
}

/** "$1,200.00" in the home currency, "MXN 800.00" in any other. */
export function v2Amount(cents: number, currency: string, home: string, signed = false): string {
  const text = formatAmount(cents, currency, home, signed);
  return currency === home ? text : `${currency} ${text}`;
}
