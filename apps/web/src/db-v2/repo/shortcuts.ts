/**
 * Saved movements (shortcuts, M33): movements without a date that fill Add movement in one tap. They
 * are setup rows, never part of the ledger: edited freely, archived instead of deleted. Movements saved
 * from one carry its id (`movement.saved_movement_id`), so a scheduled one leaves Home once used.
 */
import { type IsoDate, newId } from '@sfa/core';
import { type ShortcutRepeat, type ShortcutSchedule, shortcutOnHome } from '@sfa/core-v2';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db-v2/client';
import { bucket, movement, savedMovement } from '@/db-v2/schema';
import { assertDate, assertName, RepoError, requireContext, transaction } from './context';
import { loadLocationMap } from './locations';

export type ShortcutShowOn = 'add' | 'home' | 'schedule';

export interface Shortcut {
  id: string;
  name: string;
  from: { locationId: string; bucketId: string };
  to: { locationId: string; bucketId: string };
  /** Kept with "Keep this amount", in `currency` (the from location's); null = typed each time. */
  amount: number | null;
  currency: string | null;
  note: string | null;
  /** Its chip is in Add movement. */
  inAddMovement: boolean;
  /** Home: `add` = not on Home, `home` = always, `schedule`. */
  showOn: ShortcutShowOn;
  /** Set when `showOn` is `schedule`. */
  schedule: ShortcutSchedule | null;
  sortOrder: number;
}

export interface ShortcutInput {
  name: string;
  from: { locationId: string; bucketId: string };
  to: { locationId: string; bucketId: string };
  amount?: number | null;
  note?: string | null;
  /** In Add movement's chips; true when left out. */
  inAddMovement?: boolean;
  showOn: ShortcutShowOn;
  schedule?: { firstOn: string; repeat: ShortcutRepeat; interval: number; showDays: number } | null;
}

type Row = typeof savedMovement.$inferSelect;

function toShortcut(row: Row): Shortcut {
  return {
    id: row.id,
    name: row.name,
    from: { locationId: row.fromLocationId, bucketId: row.fromBucketId },
    to: { locationId: row.toLocationId, bucketId: row.toBucketId },
    amount: row.amount,
    currency: row.currency,
    note: row.note,
    inAddMovement: row.inAddMovement,
    showOn: row.showOn,
    schedule:
      row.showOn === 'schedule' && row.firstOn && row.repeat
        ? { firstOn: row.firstOn as IsoDate, repeat: row.repeat, interval: row.interval, showDays: row.showDays }
        : null,
    sortOrder: row.sortOrder,
  };
}

/** Your shortcuts, in their order. */
export async function listShortcuts(): Promise<Shortcut[]> {
  const ctx = await requireContext();
  const rows = await db
    .select()
    .from(savedMovement)
    .where(and(eq(savedMovement.householdId, ctx.householdId), isNull(savedMovement.archivedAt)))
    .orderBy(asc(savedMovement.sortOrder), asc(savedMovement.id))
    .all();
  return rows.map(toShortcut);
}

/** One shortcut, archived or not (an old movement may point at it). */
export async function getShortcut(id: string): Promise<Shortcut & { archived: boolean }> {
  const ctx = await requireContext();
  const row = await db.select().from(savedMovement).where(eq(savedMovement.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown shortcut');
  return { ...toShortcut(row), archived: row.archivedAt !== null };
}

/** Checks a shortcut and returns its columns. Throws a RepoError with every problem found. */
async function columns(input: ShortcutInput) {
  const ctx = await requireContext();
  const problems: string[] = [];
  let name = '';
  try {
    name = assertName(input.name, 'The shortcut');
  } catch (e) {
    problems.push((e as Error).message);
  }
  const [locations, buckets] = await Promise.all([
    loadLocationMap({ includeArchived: true }),
    db
      .select({ id: bucket.id, archivedAt: bucket.archivedAt })
      .from(bucket)
      .where(eq(bucket.householdId, ctx.householdId))
      .all(),
  ]);
  const bucketMap = new Map(buckets.map((b) => [b.id, b]));
  for (const side of [input.from, input.to]) {
    const l = locations.get(side.locationId);
    if (!l) problems.push('Unknown location');
    else if (l.archivedAt) problems.push('That location is archived');
    const b = bucketMap.get(side.bucketId);
    if (!b) problems.push('Unknown bucket');
    else if (b.archivedAt) problems.push('That bucket is archived');
  }
  if (input.from.locationId === input.to.locationId && input.from.bucketId === input.to.bucketId) {
    problems.push('From and to are the same location and bucket');
  }
  const amount = input.amount ?? null;
  if (amount !== null && (!Number.isInteger(amount) || amount <= 0)) problems.push('Amounts must be more than zero');
  const inAddMovement = input.inAddMovement ?? true;
  if (!inAddMovement && input.showOn === 'add') problems.push('Show it in Add movement or on Home');
  const s = input.showOn === 'schedule' ? input.schedule : null;
  if (input.showOn === 'schedule') {
    if (!s) problems.push('Choose when it shows on Home');
    else {
      try {
        assertDate(s.firstOn, 'The first day');
      } catch (e) {
        problems.push((e as Error).message);
      }
      if (!Number.isInteger(s.interval) || s.interval < 1) problems.push('Repeat every 1 or more');
      if (!Number.isInteger(s.showDays) || s.showDays < 1) problems.push('Show it on Home for 1 day or more');
    }
  }
  if (problems.length > 0) throw new RepoError([...new Set(problems)].join('. '));
  return {
    householdId: ctx.householdId,
    name,
    fromLocationId: input.from.locationId,
    fromBucketId: input.from.bucketId,
    toLocationId: input.to.locationId,
    toBucketId: input.to.bucketId,
    amount,
    currency: amount === null ? null : (locations.get(input.from.locationId)?.currency ?? null),
    note: input.note?.trim() || null,
    inAddMovement,
    showOn: input.showOn,
    firstOn: s?.firstOn ?? null,
    repeat: s?.repeat ?? null,
    interval: s?.interval ?? 1,
    showDays: s?.showDays ?? 1,
  };
}

/** Saves a new shortcut at the end of the list. Returns its id. */
export async function createShortcut(input: ShortcutInput): Promise<string> {
  const values = await columns(input);
  const last = await db
    .select({ max: sql<number | null>`max(${savedMovement.sortOrder})` })
    .from(savedMovement)
    .where(eq(savedMovement.householdId, values.householdId))
    .get();
  const id = newId();
  await db
    .insert(savedMovement)
    .values({ id, ...values, sortOrder: (last?.max ?? -1) + 1 })
    .run();
  return id;
}

export async function updateShortcut(id: string, input: ShortcutInput): Promise<void> {
  const current = await getShortcut(id);
  if (current.archived) throw new RepoError('That shortcut is archived');
  const { householdId: _, ...values } = await columns(input);
  await db.update(savedMovement).set(values).where(eq(savedMovement.id, id)).run();
}

export async function archiveShortcut(id: string): Promise<void> {
  await getShortcut(id);
  await db.update(savedMovement).set({ archivedAt: new Date().toISOString() }).where(eq(savedMovement.id, id)).run();
}

/** Moves a shortcut one place up (-1) or down (+1) in the list, which is the order of its chips. */
export async function moveShortcut(id: string, by: -1 | 1): Promise<void> {
  const list = await listShortcuts();
  const at = list.findIndex((s) => s.id === id);
  if (at < 0) throw new RepoError('Unknown shortcut');
  const to = at + by;
  if (to < 0 || to >= list.length) return;
  const ids = list.map((s) => s.id);
  [ids[at], ids[to]] = [ids[to] as string, ids[at] as string];
  await transaction(
    ids.map((sid, i) => db.update(savedMovement).set({ sortOrder: i }).where(eq(savedMovement.id, sid))),
  );
}

/** A shortcut showing on Home; `dueOn` is set for a scheduled one (the time "Not now" puts off). */
export interface HomeShortcut {
  shortcut: Shortcut;
  dueOn: IsoDate | null;
}

/**
 * The shortcuts on Home today: those always shown, and scheduled ones within their days, not yet used
 * (by a movement that hasn't been undone) and not put off with "Not now" (`notNow`: id → that time's date).
 */
export async function homeShortcuts(today: IsoDate, notNow: Record<string, string>): Promise<HomeShortcut[]> {
  const list = (await listShortcuts()).filter((s) => s.showOn !== 'add');
  const scheduled = list.filter((s) => s.schedule).map((s) => s.id);
  const used = new Map<string, IsoDate[]>();
  if (scheduled.length > 0) {
    const undo = alias(movement, 'undo');
    const rows = await db
      .select({ shortcutId: movement.savedMovementId, occurredOn: movement.occurredOn })
      .from(movement)
      .leftJoin(undo, eq(undo.reversesId, movement.id))
      .where(and(inArray(movement.savedMovementId, scheduled), isNull(undo.id)))
      .all();
    for (const r of rows) {
      if (!r.shortcutId) continue;
      used.set(r.shortcutId, [...(used.get(r.shortcutId) ?? []), r.occurredOn as IsoDate]);
    }
  }
  const out: HomeShortcut[] = [];
  for (const s of list) {
    if (!s.schedule) {
      out.push({ shortcut: s, dueOn: null });
      continue;
    }
    const dueOn = shortcutOnHome(s.schedule, today, used.get(s.id) ?? [], (notNow[s.id] as IsoDate) ?? null);
    if (dueOn) out.push({ shortcut: s, dueOn });
  }
  return out;
}
