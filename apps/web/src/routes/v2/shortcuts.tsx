/**
 * Saved movements, called shortcuts (M33): movements without a date that fill Add movement in one tap.
 * Settings → Shortcuts lists them (their order is the order of the chips); the form saves a new one
 * (from Add movement, the pop-up after a save, or the list) or edits one. Each shows only in Add
 * movement or not (M33a), and not on Home, always on Home, or on Home on a schedule for some days.
 */
import { parseMoney, today } from '@sfa/core';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Field, MoneyInput, SaveError, Segmented } from '@/components/form';
import { AddButton, BackHeader, BottomBar, FormHeader, List, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  archiveShortcut,
  createShortcut,
  moveShortcut,
  type Shortcut,
  type ShortcutInput,
  type ShortcutShowOn,
  updateShortcut,
} from '@/db-v2/repo';
import { centsToInput } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useV2Buckets, useV2Household, useV2Locations, useV2Shortcut, useV2Shortcuts } from '@/lib/v2-queries';
import { BucketSelect, LocationSelect } from './pickers';

type Repeat = 'day' | 'week' | 'month' | 'year';
const REPEAT_WORD: Record<Repeat, string> = { day: 'day', week: 'week', month: 'month', year: 'year' };

/** A shortcut's form, as text. */
export interface ShortcutFormValues {
  name: string;
  fromLocation: string;
  fromBucket: string;
  toLocation: string;
  toBucket: string;
  keepAmount: boolean;
  amount: string;
  note: string;
  inAddMovement: boolean;
  showOn: ShortcutShowOn;
  firstOn: string;
  repeat: Repeat;
  every: string;
  showDays: string;
}

/** What opening the form with some values gets; `back` is where saving goes (with the new id). */
export interface ShortcutFormState {
  initial?: Partial<ShortcutFormValues>;
  /** Add movement: back to it, filled in from the new shortcut and with what was typed. */
  back?: { to: string; state?: unknown };
}

const blank = (): ShortcutFormValues => ({
  name: '',
  fromLocation: '',
  fromBucket: '',
  toLocation: '',
  toBucket: '',
  keepAmount: false,
  amount: '',
  note: '',
  inAddMovement: true,
  showOn: 'add',
  firstOn: today(),
  repeat: 'month',
  every: '1',
  showDays: '1',
});

function fromShortcut(s: Shortcut): ShortcutFormValues {
  return {
    name: s.name,
    fromLocation: s.from.locationId,
    fromBucket: s.from.bucketId,
    toLocation: s.to.locationId,
    toBucket: s.to.bucketId,
    keepAmount: s.amount !== null,
    amount: s.amount !== null && s.currency ? centsToInput(s.amount, s.currency) : '',
    note: s.note ?? '',
    inAddMovement: s.inAddMovement,
    showOn: s.showOn,
    firstOn: s.schedule?.firstOn ?? today(),
    repeat: s.schedule?.repeat ?? 'month',
    every: String(s.schedule?.interval ?? 1),
    showDays: String(s.schedule?.showDays ?? 1),
  };
}

/** Where a shortcut shows, in a few words: "Add movement", "Add movement · always on Home", "On Home every month, for 1 day". */
export function shortcutWhere(s: Shortcut): string {
  let home = '';
  if (s.showOn === 'home' || (s.showOn === 'schedule' && !s.schedule)) home = 'always on Home';
  else if (s.schedule) {
    const { repeat, interval, showDays } = s.schedule;
    const every = interval === 1 ? `every ${REPEAT_WORD[repeat]}` : `every ${interval} ${REPEAT_WORD[repeat]}s`;
    home = `on Home ${every}, for ${showDays} ${showDays === 1 ? 'day' : 'days'}`;
  }
  if (!home) return 'Add movement';
  if (!s.inAddMovement) return home.charAt(0).toUpperCase() + home.slice(1);
  return `Add movement · ${home}`;
}

/** Settings → Shortcuts. */
export function V2ShortcutsPage() {
  const navigate = useNavigate();
  const shortcuts = useV2Shortcuts();
  const move = useSave(({ id, by }: { id: string; by: -1 | 1 }) => moveShortcut(id, by));
  if (shortcuts.error) return <LoadError error={shortcuts.error} />;
  if (!shortcuts.data) return <Loading />;
  const list = shortcuts.data;
  return (
    <Page>
      <BackHeader
        to="/v2/settings"
        title="Shortcuts"
        description="Movements you make often, filled in with one tap. You always check them and save."
      />
      {list.length === 0 ? (
        <p className="text-base text-muted-foreground">
          None yet. Save one from Add movement, or from the pop-up after you save a movement.
        </p>
      ) : (
        <List label="Shortcuts">
          {list.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1 pr-2">
              <Link
                to={`/v2/shortcuts/${s.id}`}
                className="flex min-h-14 min-w-0 flex-1 flex-col justify-center px-4 py-2"
              >
                <span className="truncate text-base">{s.name}</span>
                <span className="truncate text-sm text-muted-foreground">{shortcutWhere(s)}</span>
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move ${s.name} up`}
                disabled={i === 0 || move.isPending}
                onClick={() => move.mutate({ id: s.id, by: -1 })}
              >
                <ArrowUp className="size-5" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move ${s.name} down`}
                disabled={i === list.length - 1 || move.isPending}
                onClick={() => move.mutate({ id: s.id, by: 1 })}
              >
                <ArrowDown className="size-5" aria-hidden />
              </Button>
            </li>
          ))}
        </List>
      )}
      <SaveError error={move.error} />
      <AddButton onClick={() => navigate('/v2/shortcuts/new')}>New shortcut</AddButton>
    </Page>
  );
}

/** New shortcut (/v2/shortcuts/new) and Edit shortcut (/v2/shortcuts/:id). */
export function V2ShortcutFormPage() {
  const { id } = useParams();
  const state = (useLocation().state as ShortcutFormState | null) ?? {};
  const existing = useV2Shortcut(id ?? null);
  if (id) {
    if (existing.error) return <LoadError error={existing.error} />;
    if (!existing.data) return <Loading />;
    return <ShortcutForm key={id} id={id} initial={fromShortcut(existing.data)} />;
  }
  return <ShortcutForm initial={{ ...blank(), ...state.initial }} back={state.back} />;
}

function ShortcutForm({
  id,
  initial,
  back,
}: {
  id?: string;
  initial: ShortcutFormValues;
  back?: ShortcutFormState['back'];
}) {
  const navigate = useNavigate();
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const [v, setV] = useState(initial);
  const [problems, setProblems] = useState<Partial<Record<keyof ShortcutFormValues, string>>>({});
  const save = useSave((input: ShortcutInput) =>
    id ? updateShortcut(id, input).then(() => id) : createShortcut(input),
  );
  const archive = useSave(() => archiveShortcut(id ?? ''));
  const error = household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const currency = locations.data.find((l) => l.id === v.fromLocation)?.currency ?? home;
  const set = <K extends keyof ShortcutFormValues>(key: K, value: ShortcutFormValues[K]) =>
    setV((old) => ({ ...old, [key]: value }));
  const done = (newId: string) => {
    if (back) navigate(`${back.to}?shortcut=${newId}`, { replace: true, state: back.state });
    else navigate(id ? '/v2/shortcuts' : '/v2', { replace: !!id });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const found: typeof problems = {};
    if (!v.name.trim()) found.name = 'Give it a name, like Groceries';
    if (!v.fromLocation) found.fromLocation = 'Choose where the money comes from';
    if (!v.fromBucket) found.fromBucket = 'Choose a bucket';
    if (!v.toLocation) found.toLocation = 'Choose where the money goes';
    if (!v.toBucket) found.toBucket = 'Choose a bucket';
    let amount: number | null = null;
    if (v.keepAmount) {
      amount = parseMoney(v.amount, currency);
      if (amount === null || amount <= 0) found.amount = 'Enter an amount, like 24.80';
    }
    if (!v.inAddMovement && v.showOn === 'add') found.showOn = 'Show it in Add movement or on Home';
    const every = Number(v.every);
    const showDays = Number(v.showDays);
    if (v.showOn === 'schedule') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.firstOn)) found.firstOn = 'Choose a date';
      if (!Number.isInteger(every) || every < 1) found.every = 'Enter 1 or more';
      if (!Number.isInteger(showDays) || showDays < 1) found.showDays = 'Enter 1 day or more';
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    save.mutate(
      {
        name: v.name,
        from: { locationId: v.fromLocation, bucketId: v.fromBucket },
        to: { locationId: v.toLocation, bucketId: v.toBucket },
        amount,
        note: v.note,
        inAddMovement: v.inAddMovement,
        showOn: v.showOn,
        schedule: v.showOn === 'schedule' ? { firstOn: v.firstOn, repeat: v.repeat, interval: every, showDays } : null,
      },
      { onSuccess: done },
    );
  };

  return (
    <>
      <Page>
        <FormHeader
          title={id ? 'Edit shortcut' : 'New shortcut'}
          cancelTo={back?.to ?? (id ? '/v2/shortcuts' : '/v2')}
        />
        <form id="v2-shortcut" className="flex flex-col gap-5" onSubmit={submit}>
          <Field label="Name" htmlFor="shortcut-name" error={problems.name}>
            <Input
              id="shortcut-name"
              placeholder="Like Groceries"
              value={v.name}
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">From</legend>
            <Field label="Location" htmlFor="shortcut-from-location" error={problems.fromLocation}>
              <LocationSelect
                id="shortcut-from-location"
                locations={locations.data}
                home={home}
                value={v.fromLocation}
                onChange={(e) => setV((old) => ({ ...old, fromLocation: e.target.value, fromBucket: '' }))}
              />
            </Field>
            <Field label="Bucket" htmlFor="shortcut-from-bucket" error={problems.fromBucket}>
              <BucketSelect
                id="shortcut-from-bucket"
                buckets={buckets.data}
                locationId={v.fromLocation}
                value={v.fromBucket}
                onChange={(e) => set('fromBucket', e.target.value)}
              />
            </Field>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">To</legend>
            <Field label="Location" htmlFor="shortcut-to-location" error={problems.toLocation}>
              <LocationSelect
                id="shortcut-to-location"
                locations={locations.data}
                home={home}
                value={v.toLocation}
                onChange={(e) => setV((old) => ({ ...old, toLocation: e.target.value, toBucket: '' }))}
              />
            </Field>
            <Field label="Bucket" htmlFor="shortcut-to-bucket" error={problems.toBucket}>
              <BucketSelect
                id="shortcut-to-bucket"
                buckets={buckets.data}
                locationId={v.toLocation}
                value={v.toBucket}
                onChange={(e) => set('toBucket', e.target.value)}
              />
            </Field>
          </fieldset>

          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <div className="flex min-h-11 items-center gap-3 text-base">
              <Checkbox
                id="keep-amount"
                checked={v.keepAmount}
                onCheckedChange={(on) => set('keepAmount', on === true)}
              />
              <label htmlFor="keep-amount" className="flex-1 font-semibold">
                Keep this amount
              </label>
            </div>
            {v.keepAmount ? (
              <Field label={`Amount · ${currency}`} htmlFor="shortcut-amount" error={problems.amount}>
                <MoneyInput
                  id="shortcut-amount"
                  placeholder="0.00"
                  value={v.amount}
                  onChange={(e) => set('amount', e.target.value)}
                />
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">You type the amount each time.</p>
            )}
          </div>

          <Field label="Note" htmlFor="shortcut-note">
            <Input
              id="shortcut-note"
              placeholder="Optional"
              value={v.note}
              onChange={(e) => set('note', e.target.value)}
            />
          </Field>

          <div className="flex min-h-11 items-center gap-3 rounded-2xl border bg-card px-4 py-2 text-base">
            <Checkbox
              id="in-add-movement"
              checked={v.inAddMovement}
              onCheckedChange={(on) => set('inAddMovement', on === true)}
            />
            <label htmlFor="in-add-movement" className="flex-1 font-semibold">
              Show in Add movement
            </label>
          </div>
          <div className="flex flex-col gap-2">
            <Segmented<ShortcutShowOn>
              label="On Home"
              value={v.showOn}
              onChange={(showOn) => set('showOn', showOn)}
              options={[
                { value: 'add', label: 'No' },
                { value: 'home', label: 'Always' },
                { value: 'schedule', label: 'On a schedule' },
              ]}
            />
            {problems.showOn && (
              <p role="alert" className="text-sm text-destructive">
                {problems.showOn}
              </p>
            )}
          </div>
          {v.showOn === 'schedule' && (
            <div className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
              <Field label="First day" htmlFor="shortcut-first-on" error={problems.firstOn}>
                <Input
                  id="shortcut-first-on"
                  type="date"
                  value={v.firstOn}
                  onChange={(e) => set('firstOn', e.target.value)}
                />
              </Field>
              <Segmented<Repeat>
                label="Repeats"
                value={v.repeat}
                onChange={(repeat) => set('repeat', repeat)}
                options={[
                  { value: 'day', label: 'Daily' },
                  { value: 'week', label: 'Weekly' },
                  { value: 'month', label: 'Monthly' },
                  { value: 'year', label: 'Yearly' },
                ]}
              />
              <div className="grid grid-cols-2 gap-3">
                <Field label={`Every how many ${v.repeat}s`} htmlFor="shortcut-every" error={problems.every}>
                  <Input
                    id="shortcut-every"
                    inputMode="numeric"
                    value={v.every}
                    onChange={(e) => set('every', e.target.value)}
                  />
                </Field>
                <Field label="Days on Home" htmlFor="shortcut-show-days" error={problems.showDays}>
                  <Input
                    id="shortcut-show-days"
                    inputMode="numeric"
                    value={v.showDays}
                    onChange={(e) => set('showDays', e.target.value)}
                  />
                </Field>
              </div>
              <p className="text-sm text-muted-foreground">
                It shows on Home from its day for that many days, until you use it or tap Not now.
              </p>
            </div>
          )}
        </form>
        <SaveError error={save.error ?? archive.error} />
        {id && (
          <Button
            type="button"
            variant="outline"
            className="text-destructive"
            disabled={archive.isPending}
            onClick={() => archive.mutate(undefined, { onSuccess: () => navigate('/v2/shortcuts', { replace: true }) })}
          >
            Archive shortcut
          </Button>
        )}
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-shortcut" className="flex-1" disabled={save.isPending}>
          Save shortcut
        </Button>
      </BottomBar>
    </>
  );
}

/**
 * The row of shortcut chips: Add movement's (every shortcut) and Home's. A chip opens Add movement
 * filled in; on Home, a scheduled one has a "Not now" ×.
 */
export function ShortcutChips({
  label,
  items,
  current,
  onNotNow,
}: {
  label: string;
  items: readonly { shortcut: Shortcut; dueOn?: string | null }[];
  /** Add movement: the shortcut it was filled in from. */
  current?: string | null;
  onNotNow?: (id: string, dueOn: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {items.map(({ shortcut: s, dueOn }) => (
        <li
          key={s.id}
          className={cn(
            'flex min-h-11 items-center rounded-full border border-input bg-card',
            s.id === current && 'border-2 border-primary bg-primary-soft font-semibold',
          )}
        >
          <Link
            to={`/v2/move?shortcut=${s.id}`}
            replace={current !== undefined}
            aria-current={s.id === current ? 'true' : undefined}
            className={cn(
              'flex min-h-11 items-center rounded-full px-4 text-base focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              dueOn && onNotNow && 'pr-1',
            )}
          >
            {s.name}
          </Link>
          {dueOn && onNotNow && (
            <button
              type="button"
              aria-label={`Not now: ${s.name}`}
              onClick={() => onNotNow(s.id, dueOn)}
              className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
