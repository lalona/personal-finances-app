/**
 * v2's Google Drive sync on screen (M30): the Settings section, the conflict dialog, and Setup's "Get
 * my data from Google Drive". v2 syncs its own file, finances-v2.sqlite, apart from v1's.
 */
import { Check, CircleAlert, Cloud, RefreshCw } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { ChoiceCards, SaveError } from '@/components/form';
import { SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { feedbackEnabled } from '@/feedback';
import { fileSize, syncedAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { saveV2Backup } from '@/lib/v2-backup';
import { deviceLabel, type SyncState } from '@/sync/create-controller';
import { useV2Sync, v2Sync } from '@/sync/v2';

function useRun() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** "If you haven't been invited yet, request access": sync is invite-only (M19), asked for in v1. */
function AccessHint() {
  if (!feedbackEnabled) return null;
  return (
    <>
      {' '}
      If you haven't been invited yet,{' '}
      <Link to="/feedback/new?type=sync_access" className="font-semibold underline underline-offset-2">
        request access
      </Link>
      .
    </>
  );
}

export function V2SyncSection() {
  const sync = useV2Sync();
  const { busy, run } = useRun();
  if (sync.status === 'unavailable') return null;
  const name = sync.provider?.name ?? 'Google Drive';
  const connected = sync.status !== 'off' && sync.account;
  return (
    <section aria-labelledby="sync" className="flex flex-col gap-3">
      <SectionTitle id="sync">Sync</SectionTitle>
      <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
        <div className="flex items-start gap-4">
          <span
            className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"
            aria-hidden
          >
            <Cloud className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col">
            <p className="text-lg font-semibold">
              {name}
              {connected ? ` · ${sync.accountName ?? sync.account}` : ''}
            </p>
            <p className="text-sm text-muted-foreground">
              {connected ? sync.provider?.location : 'Keep this device and another one in step.'}
            </p>
          </div>
        </div>

        {connected && <StatusBox sync={sync} />}
        {sync.error && sync.status !== 'error' && (
          <div role="alert" className="flex flex-col gap-1 rounded-xl bg-warning-soft p-3 text-base text-warning">
            {!connected && (
              <p>
                Couldn't connect to {name}.
                <AccessHint />
              </p>
            )}
            <p className="text-sm">{sync.error}</p>
          </div>
        )}

        {connected ? (
          <div className="flex gap-3">
            <Button
              className="flex-1"
              disabled={busy || sync.status === 'syncing' || sync.status === 'conflict'}
              onClick={() => run(sync.status === 'needs-sign-in' ? v2Sync.connect : v2Sync.syncNow)}
            >
              {sync.status === 'needs-sign-in' ? 'Sign in to sync' : 'Sync now'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => run(v2Sync.disconnect)}>
              Sign out
            </Button>
          </div>
        ) : (
          <Button
            disabled={busy}
            onPointerEnter={v2Sync.preloadSignIn}
            onFocus={v2Sync.preloadSignIn}
            onClick={() => run(v2Sync.connect)}
          >
            Connect {name}
          </Button>
        )}

        <p className="text-sm text-muted-foreground">
          {connected
            ? 'Syncs when you open the app and a few seconds after each change. If both devices changed, you choose which copy to keep.'
            : 'The new version is saved as its own file, finances-v2.sqlite, in the “Simple Financial App” folder in your My Drive, next to the current version’s. Each version syncs only its own file.'}
        </p>
      </div>
    </section>
  );
}

function StatusBox({ sync }: { sync: SyncState }) {
  const waiting = sync.pending ? 'changes waiting' : 'no changes waiting';
  const size = sync.sizeBytes ? ` · ${fileSize(sync.sizeBytes)}` : '';
  const [tone, icon, text] = ((): ['good' | 'warn' | 'neutral', ReactNode, string] => {
    switch (sync.status) {
      case 'syncing':
        return ['neutral', <RefreshCw key="i" className="size-4 animate-spin" />, 'Syncing…'];
      case 'needs-sign-in':
        return ['warn', <CircleAlert key="i" className="size-4" />, `Sign in again to sync · ${waiting}`];
      case 'conflict':
        return ['warn', <CircleAlert key="i" className="size-4" />, 'Both copies changed. Choose which one to keep.'];
      case 'error':
        return ['warn', <CircleAlert key="i" className="size-4" />, sync.error ?? "Couldn't sync"];
      default:
        return [
          'good',
          <Check key="i" className="size-4" />,
          `Synced ${syncedAgo(sync.lastSyncAt)}${size} · ${waiting}`,
        ];
    }
  })();
  return (
    <p
      role="status"
      className={cn(
        'flex items-start gap-2 rounded-xl p-3 text-base',
        tone === 'good' && 'bg-primary-soft',
        tone === 'warn' && 'bg-warning-soft text-warning',
        tone === 'neutral' && 'bg-secondary',
      )}
    >
      <span className={cn('mt-1 shrink-0', tone === 'good' && 'text-primary')} aria-hidden>
        {icon}
      </span>
      {text}
    </p>
  );
}

/** "9:14 AM" today, "Dec 2, 9:14 AM" otherwise. */
const timeOf = (iso: string) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('en-US', {
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
};

type Choice = 'backup-then-remote' | 'use-remote' | 'keep-local';

/** Both this device and another changed v2's data since they last matched: pick a copy. */
export function V2SyncConflictDialog() {
  const sync = useV2Sync();
  if (sync.status !== 'conflict' || !sync.conflict || sync.conflictHidden) return null;
  return <Conflict sync={sync} />;
}

function Conflict({ sync }: { sync: SyncState }) {
  const [choice, setChoice] = useState<Choice>('backup-then-remote');
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const remote = sync.conflict;
  const kind = deviceLabel().split(' · ')[0] ?? 'Desktop';
  const thisDevice = `this ${kind === 'Desktop' ? 'computer' : kind.toLowerCase()}`;
  const other = remote?.savedFrom?.split(' · ')[0]?.toLowerCase() ?? 'another device';
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      if (choice === 'backup-then-remote') {
        if ((await saveV2Backup()) === 'cancelled') return;
      }
      await v2Sync.chooseCopy(choice === 'keep-local' ? 'keep-local' : 'use-remote');
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && v2Sync.postponeConflict()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <DialogPrimitive.Content className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] max-w-md flex-col gap-4 overflow-y-auto rounded-t-3xl border bg-background p-5 pb-8">
          <div className="flex items-start gap-3">
            <CircleAlert className="mt-1 size-5 shrink-0 text-warning" aria-hidden />
            <div className="flex flex-col gap-1">
              <DialogPrimitive.Title className="text-xl font-semibold">Both copies changed</DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-base text-muted-foreground">
                The copy in Google Drive was saved from {other}
                {remote ? ` at ${timeOf(remote.modifiedTime)}` : ''}, and {thisDevice} has changes too. They can't be
                combined: choose which one to keep.
              </DialogPrimitive.Description>
            </div>
          </div>
          <ChoiceCards
            label="Which copy to keep"
            value={choice}
            onChange={setChoice}
            options={[
              {
                value: 'backup-then-remote',
                label: 'Save a backup, then use Drive’s copy',
                description: `Keeps ${thisDevice}'s copy as a file, just in case.`,
              },
              { value: 'use-remote', label: 'Use Drive’s copy', description: `Replaces what's on ${thisDevice}.` },
              { value: 'keep-local', label: `Keep ${thisDevice}'s copy`, description: 'Replaces the copy in Drive.' },
            ]}
          />
          <SaveError error={error} />
          <div className="flex flex-col gap-2">
            <Button disabled={busy} onClick={() => void apply()}>
              Use this copy
            </Button>
            <Button variant="ghost" disabled={busy} onClick={v2Sync.postponeConflict}>
              Decide later
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Setup on a new device: connect and take Drive's copy of v2 instead of starting fresh. */
export function V2SetupFromDrive() {
  const sync = useV2Sync();
  const { busy, run } = useRun();
  if (sync.status === 'unavailable') return null;
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={busy || sync.status === 'syncing'}
        onPointerEnter={v2Sync.preloadSignIn}
        onFocus={v2Sync.preloadSignIn}
        onClick={() => run(v2Sync.connect)}
      >
        {sync.status === 'syncing' ? 'Getting your data…' : 'Get my data from Google Drive'}
      </Button>
      {sync.error && (
        <p role="alert" className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
          {sync.error}
          <AccessHint />
        </p>
      )}
    </div>
  );
}
