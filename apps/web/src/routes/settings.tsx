/**
 * Settings: Google Drive sync, planning settings, spending categories, backups, the calendar
 * export, storage and about. Reachable before setup too (to restore a backup or sync a copy
 * from another device); the household sections appear once there is a household.
 */
import { formatRate, type RateE8 } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronRight, CircleAlert, Cloud, GripVertical, RefreshCw } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useDatabase } from '@/components/database-gate';
import { Field, NativeSelect, SaveError, Segmented } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { RateDialog } from '@/components/rate-dialog';
import { BackHeader, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { exportDatabase } from '@/db/client';
import {
  createSpendingCategory,
  hasEntries,
  moveSpendingCategory,
  removeSpendingCategory,
  renameSpendingCategory,
  setKeptIn,
  updateHousehold,
} from '@/db/repo';
import { feedbackEnabled } from '@/feedback';
import { setAppVersion } from '@/lib/app-version';
import { downloadBackup, exportCalendar, restoreBackup, saveBackup } from '@/lib/backup';
import { CURRENCIES, fileSize, syncedAgo, WEEKDAYS } from '@/lib/format';
import { useAccounts, useCategories, useHousehold, usePlanningRates, usePoolMains, useSave } from '@/lib/queries';
import { useSyncAccess } from '@/lib/sync-access';
import { cn } from '@/lib/utils';
import { connect, disconnect, preloadSignIn, type SyncState, syncNow, useSync } from '@/sync/controller';
import { countLocalChange } from '@/sync/local-store';

export function SettingsPage() {
  const household = useHousehold();
  const sync = useSync();
  // Load Google's sign-in script only for someone who uses sync, so the tap opens it at once.
  useEffect(() => {
    if (sync.account) preloadSignIn();
  }, [sync.account]);
  if (household.error) return <LoadError error={household.error} />;
  if (household.isPending) return <Loading />;
  const h = household.data;
  return (
    <Page>
      <BackHeader to="/" backLabel="Home" title="Settings" />
      {sync.status !== 'unavailable' && <SyncSection sync={sync} />}
      {h && <PlanningSection household={h} />}
      {h && <MainAccountsSection />}
      {h && <CategoriesSection />}
      <DataSection home={h?.homeCurrency ?? 'USD'} hasHousehold={!!h} />
      {feedbackEnabled && <HelpSection />}
      <NewVersionSection />
      <AboutSection />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Sync

function SyncSection({ sync }: { sync: SyncState }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const name = sync.provider?.name ?? 'Google Drive';
  const connected = sync.status !== 'off' && sync.account;
  // Sync is invite-only (M19): until connected, say so and offer to ask for access.
  const access = useSyncAccess(!connected);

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

        {connected && <SyncStatusBox sync={sync} />}
        {connected && sync.error && sync.status !== 'error' && (
          <p role="alert" className="rounded-xl bg-warning-soft p-3 text-sm text-destructive">
            {sync.error}
          </p>
        )}
        {!connected && sync.error && (
          <div role="alert" className="flex flex-col gap-1 rounded-xl bg-warning-soft p-3 text-base text-warning">
            <p>
              Couldn't connect to {name}.
              {feedbackEnabled && access.data !== 'added' && (
                <>
                  {' '}
                  If you haven't been invited yet,{' '}
                  <Link to="/feedback/new?type=sync_access" className="font-semibold underline underline-offset-2">
                    request access
                  </Link>
                  .
                </>
              )}
            </p>
            <p className="text-sm">{sync.error}</p>
          </div>
        )}
        {/* The connect error already offers to request access. */}
        {!connected && (!sync.error || access.data === 'added') && <SyncAccessNote state={access.data} />}

        {connected ? (
          <div className="flex gap-3">
            <Button
              className="flex-1"
              disabled={busy || sync.status === 'syncing' || sync.status === 'conflict'}
              onClick={() => run(sync.status === 'needs-sign-in' ? connect : syncNow)}
            >
              {sync.status === 'needs-sign-in' ? 'Sign in to sync' : 'Sync now'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => run(disconnect)}>
              Sign out
            </Button>
          </div>
        ) : (
          <Button disabled={busy} onPointerEnter={preloadSignIn} onFocus={preloadSignIn} onClick={() => run(connect)}>
            Connect {name}
          </Button>
        )}

        <p className="text-sm text-muted-foreground">
          {connected
            ? `Syncs when you open the app and a few seconds after each change. Google asks you to confirm now and then; Home then shows “Tap to sync”. If both devices changed, you choose which copy to keep.`
            : `Your data is saved as one file, finances.sqlite, in a “Simple Financial App” folder in your My Drive. The app can see only the files it created there.`}
        </p>
      </div>
    </section>
  );
}

/** Above Connect while not connected: invite-only, requested, or added (M19). */
function SyncAccessNote({ state }: { state: 'none' | 'requested' | 'added' | undefined }) {
  if (state === 'added') {
    return (
      <p role="status" className="rounded-xl bg-primary-soft p-3 text-base">
        You've been added. Connect Google Drive to start syncing.
      </p>
    );
  }
  if (state === 'requested') {
    return (
      <p className="text-base text-muted-foreground">
        Access requested. This says so once you've been added; you can also check{' '}
        <Link to="/feedback" className="font-semibold text-primary underline-offset-2 hover:underline">
          My reports
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start">
      <p className="text-base text-muted-foreground">Sync is invite-only for now.</p>
      {feedbackEnabled && (
        <Link
          to="/feedback/new?type=sync_access"
          className="flex min-h-11 items-center rounded-lg px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Request access
        </Link>
      )}
    </div>
  );
}

function SyncStatusBox({ sync }: { sync: SyncState }) {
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

// ---------------------------------------------------------------------------
// Planning

type HouseholdRow = NonNullable<ReturnType<typeof useHousehold>['data']>;

function PlanningSection({ household: h }: { household: HouseholdRow }) {
  const id = useId();
  const accounts = useAccounts();
  const rates = usePlanningRates();
  const locked = useQuery({ queryKey: ['has-entries'], queryFn: hasEntries });
  const [rateFor, setRateFor] = useState<{ from: string; to: string; current?: number } | null>(null);
  const save = useSave((patch: Partial<Parameters<typeof updateHousehold>[0]>) =>
    updateHousehold({
      name: h.name,
      homeCurrency: h.homeCurrency,
      weeksPerMonth: h.weeksPerMonth,
      weekStartsOn: h.weekStartsOn,
      ...patch,
    }),
  );
  const home = h.homeCurrency;
  const others = [...new Set((accounts.data ?? []).map((a) => a.currency))].filter((c) => c !== home).sort();

  return (
    <section aria-labelledby="planning" className="flex flex-col gap-3">
      <SectionTitle id="planning">Planning</SectionTitle>
      <div className="flex flex-col divide-y rounded-2xl border bg-card px-5">
        <div className="flex flex-col gap-3 py-4">
          <div>
            <p id={`${id}-weeks-label`} className="text-lg font-semibold">
              Weeks in a month
            </p>
            <p className="text-sm text-muted-foreground">Turns monthly bills into weekly amounts</p>
          </div>
          <Segmented
            id={`${id}-weeks`}
            value={h.weeksPerMonth}
            onChange={(weeksPerMonth) => save.mutate({ weeksPerMonth })}
            disabled={save.isPending}
            options={[
              { value: '4', label: '4 · builds a buffer' },
              { value: '4.3', label: '4.3' },
            ]}
          />
        </div>
        <Row label={<label htmlFor={`${id}-week-start`}>Week starts on</label>}>
          <NativeSelect
            id={`${id}-week-start`}
            className="w-40"
            value={String(h.weekStartsOn)}
            disabled={save.isPending}
            onChange={(e) => save.mutate({ weekStartsOn: Number(e.target.value) })}
          >
            {WEEKDAYS.map((day, i) => (
              <option key={day} value={i + 1}>
                {day}
              </option>
            ))}
          </NativeSelect>
        </Row>
        {locked.data !== false ? (
          <Row label="Home currency" note="Locked: entries exist">
            <span className="text-lg text-muted-foreground">{home}</span>
          </Row>
        ) : (
          <Row label={<label htmlFor={`${id}-home`}>Home currency</label>} note="Fixed once you enter money">
            <NativeSelect
              id={`${id}-home`}
              className="w-28"
              value={home}
              disabled={save.isPending}
              onChange={(e) => save.mutate({ homeCurrency: e.target.value })}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Row>
        )}
        {others.map((currency) => {
          const rate = rates.data?.find(
            (r) => [r.fromCurrency, r.toCurrency].includes(currency) && [r.fromCurrency, r.toCurrency].includes(home),
          );
          return (
            <button
              key={currency}
              type="button"
              onClick={() =>
                setRateFor({
                  from: rate?.fromCurrency ?? home,
                  to: rate?.toCurrency ?? currency,
                  current: rate?.rateE8,
                })
              }
              className="flex min-h-11 items-center justify-between gap-3 py-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="flex flex-col">
                <span className="text-lg font-semibold">Planning rate</span>
                <span className="text-sm text-muted-foreground">
                  For plans only. Each conversion saves its own rate.
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-lg">
                {rate
                  ? `1 ${rate.fromCurrency} = ${formatRate(rate.rateE8 as RateE8, 2)} ${rate.toCurrency}`
                  : `Set ${currency}`}
                <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
              </span>
            </button>
          );
        })}
      </div>
      <SaveError error={save.error} />
      {rateFor && <RateDialog {...rateFor} onClose={() => setRateFor(null)} />}
    </section>
  );
}

function Row({ label, note, children }: { label: ReactNode; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 py-4">
      <span className="flex flex-col">
        <span className="text-lg font-semibold">{label}</span>
        {note && <span className="text-sm text-muted-foreground">{note}</span>}
      </span>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main accounts of spending money and Unassigned

const POOL_LABELS = { remainder: 'Spending money', unassigned: 'Unassigned' } as const;

function MainAccountsSection() {
  const id = useId();
  const pools = usePoolMains();
  const accounts = useAccounts();
  const save = useSave((input: { subsectionId: string; mainLocationId: string; otherLocationIds: string[] }) =>
    setKeptIn(input.subsectionId, input),
  );
  const open = accounts.data ?? [];
  // Only currencies with a choice to make.
  const rows = (pools.data ?? []).filter((p) => open.filter((a) => a.currency === p.currency).length > 1);
  if (rows.length === 0) return null;
  const currencies = new Set(rows.map((r) => r.currency));
  return (
    <section aria-labelledby="main-accounts" className="flex flex-col gap-3">
      <SectionTitle id="main-accounts">Main accounts</SectionTitle>
      <div className="flex flex-col divide-y rounded-2xl border bg-card px-5">
        {rows.map((p) => {
          const label = `${POOL_LABELS[p.role]}${currencies.size > 1 ? ` (${p.currency})` : ''}`;
          return (
            <Row
              key={p.subsectionId}
              label={<label htmlFor={`${id}-${p.subsectionId}`}>{label}</label>}
              note="Kept in this account"
            >
              <NativeSelect
                id={`${id}-${p.subsectionId}`}
                className="w-40"
                value={p.mainLocationId ?? ''}
                disabled={save.isPending}
                onChange={(e) =>
                  save.mutate({
                    subsectionId: p.subsectionId,
                    mainLocationId: e.target.value,
                    otherLocationIds: p.otherLocationIds.filter((x) => x !== e.target.value),
                  })
                }
              >
                {open
                  .filter((a) => a.currency === p.currency)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </NativeSelect>
            </Row>
          );
        })}
      </div>
      <SaveError error={save.error} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Spending categories

function CategoriesSection() {
  const categories = useCategories();
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null);
  if (categories.error) return <LoadError error={categories.error} />;
  const list = categories.data ?? [];
  return (
    <section aria-labelledby="categories" className="flex flex-col gap-3">
      <SectionTitle
        id="categories"
        right={
          <button
            type="button"
            onClick={() => setEditing({ id: null, name: '' })}
            className="min-h-11 px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Add
          </button>
        }
      >
        Spending categories
      </SectionTitle>
      <List label="Spending categories">
        {list.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setEditing({ id: c.id, name: c.name })}
              className="flex min-h-14 w-full items-center gap-4 px-5 text-left text-lg hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <GripVertical className="size-4 text-muted-foreground/60" aria-hidden />
              <span className="flex-1">{c.name}</span>
              <span className="sr-only">Edit</span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="px-5 py-4 text-base text-muted-foreground">No categories yet.</li>}
      </List>
      <p className="text-sm text-muted-foreground">
        Labels only. Renaming updates past spends; removing one moves its spends to Unlabeled.
      </p>
      {editing && (
        <CategoryDialog
          category={editing}
          index={editing.id ? list.findIndex((c) => c.id === editing.id) : -1}
          count={list.length}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function CategoryDialog({
  category,
  index,
  count,
  onClose,
}: {
  category: { id: string | null; name: string };
  index: number;
  count: number;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(category.name);
  const save = useSave(
    async (value: string) => {
      if (category.id) await renameSpendingCategory(category.id, value);
      else await createSpendingCategory(value);
    },
    { onSaved: onClose },
  );
  const remove = useSave(removeSpendingCategory, { onSaved: onClose });
  const move = useSave((direction: -1 | 1) => moveSpendingCategory(category.id as string, direction));
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={category.id ? 'Edit category' : 'New category'}
      formId={`${id}-form`}
      submitLabel={category.id ? 'Save' : 'Add category'}
      pending={save.isPending}
      error={save.error ?? remove.error ?? move.error}
      extraAction={
        category.id ? (
          <Button
            type="button"
            variant="outline"
            className="border-destructive/40 text-destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate(category.id as string)}
          >
            Remove
          </Button>
        ) : undefined
      }
    >
      <form
        id={`${id}-form`}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(name);
        }}
      >
        <Field label="Name" htmlFor={`${id}-name`}>
          <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        {category.id && (
          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              disabled={index <= 0 || move.isPending}
              onClick={() => move.mutate(-1)}
            >
              <ArrowUp className="size-4" aria-hidden /> Move up
            </Button>
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              disabled={index >= count - 1 || move.isPending}
              onClick={() => move.mutate(1)}
            >
              <ArrowDown className="size-4" aria-hidden /> Move down
            </Button>
          </div>
        )}
        {category.id && (
          <p className="text-sm text-muted-foreground">Removing it keeps its spends; they show as Unlabeled.</p>
        )}
      </form>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Your data

function DataSection({ home, hasHousehold }: { home: string; hasHousehold: boolean }) {
  const navigate = useNavigate();
  const database = useDatabase();
  const [message, setMessage] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const storage = useQuery({
    queryKey: ['storage'],
    queryFn: async () => ({
      bytes: (await exportDatabase()).byteLength,
      persisted: (await navigator.storage?.persisted?.()) ?? false,
    }),
  });
  const backup = useSave(saveBackup, {
    onSaved: (result) => setMessage(result === 'downloaded' ? 'Backup saved to your downloads.' : null),
  });
  const download = useSave(downloadBackup, { onSaved: () => setMessage('Backup saved to your downloads.') });
  const calendar = useSave(() => exportCalendar(home), {
    onSaved: ({ result, count }) =>
      setMessage(
        count === 0
          ? 'No paydays or bills with due dates yet.'
          : result === 'downloaded'
            ? `Saved ${count} due date${count === 1 ? '' : 's'}. Open the .ics file to add them to your calendar.`
            : null,
      ),
  });
  const persistent = database.data?.persistent ?? false;

  return (
    <section aria-labelledby="your-data" className="flex flex-col gap-3">
      <SectionTitle id="your-data">Your data</SectionTitle>
      <List>
        <li>
          <ActionRow
            title="Save a backup"
            detail="Share the .sqlite file to Drive, email or Files"
            disabled={backup.isPending}
            onClick={() => {
              setMessage(null);
              backup.mutate(undefined);
            }}
          />
        </li>
        <li>
          <ActionRow
            title="Download a backup"
            detail="Save the .sqlite file to this device"
            disabled={download.isPending}
            onClick={() => {
              setMessage(null);
              download.mutate(undefined);
            }}
          />
        </li>
        <li>
          <ActionRow
            title="Restore from backup"
            detail="Replaces everything on this device"
            onClick={() => setRestoring(true)}
          />
        </li>
        {hasHousehold && (
          <li>
            <ActionRow
              title="Add due dates to calendar"
              detail="Paydays and bills as an .ics file"
              disabled={calendar.isPending}
              onClick={() => {
                setMessage(null);
                calendar.mutate(undefined);
              }}
            />
          </li>
        )}
        <li className="flex min-h-11 items-center justify-between gap-3 px-5 py-4">
          <span className="flex flex-col">
            <span className="text-lg font-semibold">Storage on this device</span>
            <span className="text-sm text-muted-foreground">
              {!persistent
                ? "Memory only: this browser can't save data"
                : `${storage.data ? `${fileSize(storage.data.bytes)} · ` : ''}${
                    storage.data?.persisted
                      ? 'kept even when space is low'
                      : 'the browser may clear it if space runs low'
                  }`}
            </span>
          </span>
          <span
            className={cn(
              'shrink-0 text-base font-semibold',
              storage.data?.persisted ? 'text-primary' : 'text-warning',
            )}
          >
            {!persistent ? 'Not saved' : storage.data?.persisted ? 'Protected' : 'Not protected'}
          </span>
        </li>
      </List>
      {message && (
        <p role="status" className="rounded-xl bg-primary-soft p-3 text-base">
          {message}
        </p>
      )}
      <SaveError error={backup.error ?? calendar.error} />
      {restoring && <RestoreDialog onClose={() => setRestoring(false)} onRestored={() => navigate('/')} />}
    </section>
  );
}

function ActionRow({
  title,
  detail,
  onClick,
  disabled,
}: {
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-11 w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
    >
      <span className="flex flex-col">
        <span className="text-lg font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

function RestoreDialog({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const restore = useSave(
    async (chosen: File) => {
      await restoreBackup(chosen);
      // The restored copy is now this device's data: sync uploads it next time.
      await countLocalChange();
    },
    { onSaved: onRestored },
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Restore from backup"
      formId={`${id}-form`}
      submitLabel="Replace everything"
      pending={restore.isPending}
      error={restore.error}
    >
      <form
        id={`${id}-form`}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (file) restore.mutate(file);
          else input.current?.click();
        }}
      >
        <p className="text-base">
          Everything on this device is replaced by the backup: accounts, plans and history. Save a backup first if you
          might want today’s copy back.
        </p>
        <Field label="Backup file" htmlFor={`${id}-file`}>
          <Input
            ref={input}
            id={`${id}-file`}
            type="file"
            accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/x-sqlite3"
            className="h-auto py-3"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      </form>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Help and feedback (M17)

function HelpSection() {
  const navigate = useNavigate();
  return (
    <section aria-labelledby="help" className="flex flex-col gap-3">
      <SectionTitle id="help">Help and feedback</SectionTitle>
      <List>
        <li>
          <ActionRow
            title="Report a problem"
            detail="Something wrong or confusing"
            onClick={() => navigate('/feedback/new?type=problem')}
          />
        </li>
        <li>
          <ActionRow
            title="Suggest an idea"
            detail="Something you'd like the app to do"
            onClick={() => navigate('/feedback/new?type=idea')}
          />
        </li>
        <li>
          <ActionRow title="My reports" detail="Status and replies" onClick={() => navigate('/feedback')} />
        </li>
      </List>
    </section>
  );
}

// ---------------------------------------------------------------------------
// About

/** The way into v2 (plan/v2/spec.md). Its data is kept apart, so trying it changes nothing here. */
function NewVersionSection() {
  const navigate = useNavigate();
  return (
    <section aria-labelledby="new-version" className="flex flex-col gap-3">
      <SectionTitle id="new-version">New version</SectionTitle>
      <p className="text-base text-muted-foreground">
        A simpler version built on locations, buckets and movements, and the one the app opens by default. It keeps its
        own data, so using it doesn't change anything here, and you can come back any time from its Settings.
      </p>
      <Button
        variant="outline"
        onClick={() => {
          setAppVersion('v2');
          navigate('/v2');
        }}
      >
        Use the new version
      </Button>
    </section>
  );
}

function AboutSection() {
  const database = useDatabase();
  return (
    <section aria-labelledby="about" className="flex flex-col gap-3">
      <SectionTitle id="about">About</SectionTitle>
      <dl className="divide-y rounded-2xl border bg-card px-5">
        <div className="flex justify-between gap-3 py-4 text-lg">
          <dt className="font-semibold">Simple Financial App</dt>
          <dd className="text-muted-foreground">
            {__APP_VERSION__} · data v{database.data?.schemaVersion ?? '…'}
          </dd>
        </div>
        <div className="flex justify-between gap-3 py-4 text-lg">
          <dt className="font-semibold">License</dt>
          <dd className="text-muted-foreground">FSL-1.1-Apache-2.0</dd>
        </div>
        <div className="flex justify-between gap-3 py-4 text-lg">
          <dt className="font-semibold">Source code</dt>
          <dd>
            <a
              href="https://github.com/lalona/personal-finances-app"
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center gap-1 text-muted-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              GitHub <ChevronRight className="size-5" aria-hidden />
            </a>
          </dd>
        </div>
      </dl>
    </section>
  );
}
