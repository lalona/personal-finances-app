/**
 * The triage page's frame (M18, `/admin`, not linked from the app): Google sign-in, then only
 * users with an `admins/{uid}` entry get through; anyone else sees "Not allowed".
 */
import { createContext, useContext, useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { getAdminBackend } from '@/admin';
import type { AdminBackend, AdminUser } from '@/admin/backend';
import { Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';

interface AdminSession {
  backend: AdminBackend;
  user: AdminUser;
}

const AdminContext = createContext<AdminSession | null>(null);

export function useAdmin(): AdminSession {
  const session = useContext(AdminContext);
  if (!session) throw new Error('useAdmin outside the admin layout');
  return session;
}

type GateState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string }
  | { kind: 'signed-out'; backend: AdminBackend }
  | { kind: 'not-allowed'; backend: AdminBackend; user: AdminUser }
  | { kind: 'admin'; backend: AdminBackend; user: AdminUser };

export function AdminLayout() {
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  const [signInError, setSignInError] = useState<string | null>(null);

  useEffect(() => {
    let unsubscribe = () => {};
    let active = true;
    getAdminBackend()
      .then((backend) => {
        if (!active) return;
        if (!backend) return setState({ kind: 'unavailable' });
        unsubscribe = backend.onUserChange((user) => {
          if (!user) return setState({ kind: 'signed-out', backend });
          setState({ kind: 'loading' });
          backend
            .isAdmin(user.uid)
            .then((admin) => active && setState({ kind: admin ? 'admin' : 'not-allowed', backend, user }))
            .catch((error: unknown) => active && setState({ kind: 'error', message: String(error) }));
        });
      })
      .catch((error: unknown) => active && setState({ kind: 'error', message: String(error) }));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      {state.kind === 'admin' ? (
        <AdminContext.Provider value={{ backend: state.backend, user: state.user }}>
          <Outlet />
        </AdminContext.Provider>
      ) : state.kind === 'loading' ? (
        <Loading />
      ) : (
        <Page className="pt-6">
          {state.kind === 'unavailable' && (
            <>
              <h1 className="font-display text-2xl font-semibold">Reports</h1>
              <p className="text-base text-muted-foreground">The triage page isn't set up in this build.</p>
            </>
          )}
          {state.kind === 'error' && (
            <>
              <h1 className="font-display text-2xl font-semibold">Reports</h1>
              <p role="alert" className="text-base text-destructive">
                Couldn't check who you are: {state.message}
              </p>
            </>
          )}
          {state.kind === 'signed-out' && (
            <>
              <h1 className="font-display text-2xl font-semibold">Reports</h1>
              <p className="text-base text-muted-foreground">Sign in with the developer's Google account.</p>
              <Button
                className="w-full"
                onClick={() => {
                  setSignInError(null);
                  state.backend.signIn().catch((error: unknown) => setSignInError(String(error)));
                }}
              >
                Sign in with Google
              </Button>
              {signInError && (
                <p role="alert" className="text-sm text-destructive">
                  Couldn't sign in: {signInError}
                </p>
              )}
            </>
          )}
          {state.kind === 'not-allowed' && (
            <>
              <h1 className="font-display text-2xl font-semibold">Not allowed</h1>
              <p className="text-base text-muted-foreground">
                {state.user.email ?? 'This account'} can't open the reports.
              </p>
              <Button variant="outline" className="w-full" onClick={() => void state.backend.signOut()}>
                Sign out
              </Button>
            </>
          )}
        </Page>
      )}
    </div>
  );
}
