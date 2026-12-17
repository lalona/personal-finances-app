import { Navigate, Outlet, useLocation } from 'react-router';
import { DatabaseGate } from '@/components/database-gate';
import { SyncConflictDialog } from '@/components/sync-conflict';
import { UpdatePrompt } from '@/components/update-prompt';
import { getAppVersion } from '@/lib/app-version';

/** Phone-first column. A wider desktop layout comes later (see plan/roadmap.md). */
export function AppLayout() {
  const location = useLocation();
  // The app opens in v2 unless this device chose the previous version (M31, plan/v2/spec.md).
  if (location.pathname === '/' && getAppVersion() === 'v2') return <Navigate to="/v2" replace />;
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <DatabaseGate>
        <Outlet />
        <SyncConflictDialog />
      </DatabaseGate>
      <UpdatePrompt />
    </div>
  );
}

/**
 * Screens that must work even when the database can't be opened (reporting a problem about it):
 * the same column, without the database gate.
 */
export function PlainLayout() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <Outlet />
    </div>
  );
}
