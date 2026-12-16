/**
 * Turns a v1 backup into a v2 backup that holds the same money in the same places (M26, see "Bringing
 * v1's balances" in plan/v2/spec.md). It brings over the setup and today's balances, not the history:
 *
 * - Accounts become your locations; subsections become buckets (Spending money → Weekly spending,
 *   Unassigned and Corrections → v2's built-in ones), with the plans v2 can hold and the groups.
 * - Each subsection's money in each account (its v1 share) arrives as one movement from an outside
 *   location "From v1" (one per currency) and its "Migration" bucket, dated the day before the current
 *   week, so it doesn't count as this week's saving or spending. A share below zero (a card's debt)
 *   goes the other way.
 * - Each open self-loan becomes a v2 loan: the lender's share is brought in with what's still owed, which
 *   the loan's taken movement then moves to the borrower, so both end where v1 has them. A planned
 *   repayment becomes a reminder.
 *
 * Nothing is written unless every account and every bucket matches v1 to the cent. Runs in the browser
 * or in Node (scripts/v1-to-v2.ts); migrations are passed in so it needs no bundler.
 */
import { addDays, dayNumber, newId } from '@sfa/core';
import { weekContaining } from '@sfa/core-v2';
import type sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { type Migration, runMigrations } from '@/db/migrate';
import type { SqliteDatabase } from '@/db/sqlite-exec';
import { MARKER_SQL } from './marker';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Row = Record<string, unknown>;

export class ImportError extends Error {
  override name = 'ImportError';
}

export interface ImportSummary {
  household: string;
  homeCurrency: string;
  weekStartsOn: number;
  movedOn: string;
  locations: { name: string; currency: string; kind: string; balance: number }[];
  buckets: { name: string; kind: string; plan: string; balances: Record<string, number> }[];
  loans: { name: string; lender: string; borrower: string; owed: number; currency: string; reminder: string | null }[];
  groups: { location: string; name: string; buckets: string[] }[];
  /** Things v2 can't hold, or that needed a choice, to tell the person. */
  notes: string[];
}

export interface ImportResult {
  bytes: Uint8Array;
  summary: ImportSummary;
}

const SAVINGS = /sav|ahorro/i;
const CADENCE: Record<string, { every: 'week' | 'month' | 'year'; interval: number }> = {
  weekly: { every: 'week', interval: 1 },
  biweekly: { every: 'week', interval: 2 },
  monthly: { every: 'month', interval: 1 },
  yearly: { every: 'year', interval: 1 },
};

function rows(db: SqliteDatabase, sql: string, bind: unknown[] = []): Row[] {
  return db.exec({ sql, bind: bind as never, rowMode: 'object', returnValue: 'resultRows' }) as Row[];
}

function open(sqlite3: Sqlite3, bytes: Uint8Array): SqliteDatabase {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const pointer = sqlite3.wasm.allocFromTypedArray(bytes);
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer as never,
    'main',
    pointer,
    bytes.byteLength,
    bytes.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  if (rc !== 0) throw new ImportError("This file couldn't be opened as a database.");
  return db;
}

/** The first date on or after `today` of a schedule that starts on `start` and repeats. */
function nextOnOrAfter(start: string, every: 'week' | 'month' | 'year', interval: number, today: string): string {
  let date = start;
  for (let i = 0; i < 2000 && dayNumber(date) < dayNumber(today); i++) {
    if (every === 'week') date = addDays(date, 7 * interval);
    else {
      const [y, m] = date.split('-').map(Number) as [number, number];
      const months = (every === 'year' ? 12 : 1) * interval;
      const index = y * 12 + (m - 1) + months;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      const day = Math.min(Number(start.slice(8, 10)), new Date(Date.UTC(year, month, 0)).getUTCDate());
      date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return date;
}

export function convertV1ToV2(
  sqlite3: Sqlite3,
  v1Bytes: Uint8Array,
  options: { migrations: Migration[]; today: string; now?: string },
): ImportResult {
  const { today } = options;
  const now = options.now ?? new Date().toISOString();
  const v1 = open(sqlite3, v1Bytes);
  const v2 = new sqlite3.oo1.DB(':memory:', 'c');
  try {
    // --- Read v1 -----------------------------------------------------------------------------
    if (v1.selectValue('PRAGMA quick_check') !== 'ok') throw new ImportError('This v1 backup is damaged.');
    const tables = v1.selectValues("SELECT name FROM sqlite_master WHERE type = 'table'") as string[];
    if (!tables.includes('entry') || !tables.includes('subsection')) {
      throw new ImportError("This isn't a backup from the current version (v1) of Simple Financial App.");
    }
    const [h] = rows(v1, 'SELECT * FROM household LIMIT 1');
    if (!h) throw new ImportError('This v1 backup has no household yet.');
    if (!h.placed_at) {
      throw new ImportError(
        'This v1 backup doesn’t say where the money is yet. In v1, finish “Where is your money?”, then back up again.',
      );
    }
    const unplaced = Number(
      v1.selectValue(
        'SELECT count(*) FROM (SELECT subsection_id FROM entry_line WHERE subsection_id IS NOT NULL AND held_location_id IS NULL GROUP BY subsection_id HAVING sum(amount_cents) != 0)',
      ),
    );
    if (unplaced > 0) throw new ImportError(`${unplaced} subsections have money in no account. Place it in v1 first.`);

    const home = String(h.home_currency);
    const notes: string[] = [];
    const v1Locations = rows(v1, 'SELECT * FROM location ORDER BY id');
    const v1Subsections = rows(v1, 'SELECT * FROM subsection ORDER BY id');
    const shares = rows(
      v1,
      `SELECT subsection_id, held_location_id, sum(amount_cents) AS cents FROM entry_line
       WHERE subsection_id IS NOT NULL AND held_location_id IS NOT NULL
       GROUP BY subsection_id, held_location_id HAVING cents != 0`,
    );
    const accountBalances = new Map(
      rows(
        v1,
        'SELECT location_id, sum(amount_cents) AS cents FROM entry_line WHERE location_id IS NOT NULL GROUP BY location_id',
      ).map((r) => [String(r.location_id), Number(r.cents)]),
    );
    const subsectionHasMoney = new Set(shares.map((s) => String(s.subsection_id)));

    // The week starts on the weekday of the spending-period paycheck, as v1's spending periods do.
    const source = rows(
      v1,
      'SELECT name, anchor_date, cadence FROM income_source WHERE archived_at IS NULL ORDER BY is_spending_period_source DESC, id LIMIT 1',
    )[0];
    const weekStartsOn = source ? (((dayNumber(String(source.anchor_date)) + 4) % 7) + 7) % 7 : 5;
    const movedOn = addDays(weekContaining(today, weekStartsOn).start, -1);
    const weeksPerMonthTenths = String(h.weeks_per_month) === '4' ? 40 : 43;
    const summaryLocations: ImportSummary['locations'] = [];
    const summary: ImportSummary = {
      household: String(h.name),
      homeCurrency: home,
      weekStartsOn,
      movedOn,
      locations: summaryLocations,
      buckets: [],
      loans: [],
      groups: [],
      notes,
    };

    // --- Build v2 ----------------------------------------------------------------------------
    v2.exec('PRAGMA foreign_keys = ON');
    runMigrations({ exec: (sql) => v2.exec(sql), selectValue: (sql) => v2.selectValue(sql) }, options.migrations);
    v2.exec(MARKER_SQL);
    const insert = (table: string, values: Row) => {
      const cols = Object.keys(values);
      v2.exec({
        sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        bind: Object.values(values) as never,
      });
    };
    const stamps = { created_at: now, updated_at: now };
    const householdId = newId();

    v2.transaction(() => {
      insert('household', {
        id: householdId,
        name: String(h.name),
        weeks_per_month_tenths: weeksPerMonthTenths,
        week_starts_on: weekStartsOn,
        home_currency: home,
        ...stamps,
      });
      const base = { household_id: householdId, ...stamps };

      // Buckets.
      const bucketOf = new Map<string, string>(); // v1 subsection id → v2 bucket id
      const systemBucket = (role: 'unassigned' | 'correction', name: string) => {
        const id = newId();
        insert('bucket', { id, name, system_role: role, ...base });
        return id;
      };
      const unassigned = systemBucket('unassigned', 'Unassigned');
      let corrections: string | null = null;
      const spending = newId();
      insert('bucket', { id: spending, name: 'Weekly spending', sort_order: 0, ...base });
      v2.exec({ sql: 'UPDATE household SET spending_bucket_id = ? WHERE id = ?', bind: [spending, householdId] });

      const summaryBuckets: ImportSummary['buckets'] = [];
      const planLabel: Record<string, string> = {};
      let order = 1;
      for (const s of v1Subsections) {
        const id = String(s.id);
        const role = String(s.role);
        if (s.archived_at && !subsectionHasMoney.has(id)) continue;
        if (role === 'remainder') {
          bucketOf.set(id, spending);
          continue;
        }
        if (role === 'unassigned') {
          bucketOf.set(id, unassigned);
          continue;
        }
        if (role === 'correction') {
          corrections ??= systemBucket('correction', 'Corrections');
          bucketOf.set(id, corrections);
          continue;
        }
        const bucketId = newId();
        const kind = role === 'obligatory' ? 'bill' : role === 'goal' ? 'goal' : 'none';
        const currency = String(s.currency);
        const plan: Row = { target_type: 'none' };
        let label = 'No plan';
        const amount = (cents: unknown) => `${currency} ${(Number(cents) / 100).toFixed(2)}`;
        if (s.payment_currency && s.payment_currency !== s.currency) {
          notes.push(`${s.name}: its bills are paid in ${s.payment_currency}; brought with no plan.`);
        } else if (s.plan_kind === 'dated' && s.target_cents && s.target_date) {
          Object.assign(plan, {
            target_type: 'by_date',
            target_currency: currency,
            target_amount: Number(s.target_cents),
            target_date: String(s.target_date),
          });
          label = `${amount(s.target_cents)} by ${s.target_date}`;
        } else if (s.plan_kind === 'recurring' && s.amount_cents && s.cadence) {
          const c = CADENCE[String(s.cadence)];
          if (s.next_due_date && c) {
            Object.assign(plan, {
              target_type: 'repeats',
              target_currency: currency,
              target_amount: Number(s.amount_cents),
              repeat_every: c.every,
              repeat_interval: c.interval,
              next_due: String(s.next_due_date),
            });
            label = `${amount(s.amount_cents)} ${s.cadence}, next ${s.next_due_date}`;
          } else {
            label = `No plan (v1: save ${amount(s.amount_cents)} ${s.cadence})`;
            notes.push(
              `${s.name}: v1 saved ${amount(s.amount_cents)} ${s.cadence} with no due date; brought with no plan.`,
            );
          }
        } else if (s.plan_kind === 'line_items') {
          Object.assign(plan, { target_type: 'items', target_currency: currency });
          label = 'Items';
        }
        insert('bucket', {
          id: bucketId,
          name: String(s.name),
          kind,
          ...plan,
          sort_order: order++,
          archived_at: s.archived_at ? now : null,
          ...base,
        });
        if (s.plan_kind === 'line_items') {
          let n = 0;
          const items = rows(
            v1,
            'SELECT * FROM line_item WHERE subsection_id = ? AND archived_at IS NULL ORDER BY id',
            [id],
          );
          for (const li of items) {
            const c = CADENCE[String(li.cadence)] ?? CADENCE.monthly;
            if (!c) continue;
            let due = li.next_due_date ? String(li.next_due_date) : null;
            if (!due) {
              due = nextOnOrAfter(`${today.slice(0, 8)}01`, 'month', 1, addDays(today, 1));
              notes.push(`${s.name} / ${li.name}: no next due date in v1; set to ${due}. Change it in v2 if needed.`);
            }
            if (Number(li.share_bp) !== 10000) {
              notes.push(
                `${s.name} / ${li.name}: v1 covered ${Number(li.share_bp) / 100}% of it; v2 plans the full amount.`,
              );
            }
            insert('bucket_plan_item', {
              id: newId(),
              bucket_id: bucketId,
              name: String(li.name),
              amount: Number(li.estimate_cents),
              every: c.every,
              interval: c.interval,
              next_due: due,
              sort_order: n++,
              ...base,
            });
          }
          label = `Items: ${items.map((i) => i.name).join(', ')}`;
        }
        bucketOf.set(id, bucketId);
        planLabel[bucketId] = label;
      }

      // Locations: yours, then From v1 and Spent per currency as needed.
      const locationOf = new Map<string, string>();
      let lorder = 0;
      for (const l of v1Locations) {
        if (l.archived_at && !accountBalances.get(String(l.id))) continue;
        const kind =
          l.kind === 'credit_card'
            ? 'credit_card'
            : l.kind === 'cash'
              ? 'cash'
              : l.kind === 'bank'
                ? SAVINGS.test(String(l.name))
                  ? 'savings'
                  : 'checking'
                : 'other';
        const id = newId();
        insert('location', {
          id,
          name: String(l.name),
          kind,
          owner: 'mine',
          currency: String(l.currency),
          sort_order: lorder++,
          archived_at: l.archived_at ? now : null,
          ...base,
        });
        locationOf.set(String(l.id), id);
      }
      insert('location', {
        id: newId(),
        name: 'Spent',
        kind: 'outside',
        owner: 'outside',
        currency: home,
        system_role: 'spent',
        sort_order: 100,
        ...base,
      });
      const migrationBucket = newId();
      insert('bucket', { id: migrationBucket, name: 'Migration', sort_order: 999, archived_at: now, ...base });
      const fromV1 = new Map<string, string>();
      const fromV1Location = (currency: string) => {
        let id = fromV1.get(currency);
        if (!id) {
          id = newId();
          const name = fromV1.size === 0 && currency === home ? 'From v1' : `From v1 · ${currency}`;
          // Archived, so it stays out of lists and pickers; history still names it.
          insert('location', {
            id,
            name,
            kind: 'outside',
            owner: 'outside',
            currency,
            sort_order: 101 + fromV1.size,
            ...base,
            archived_at: now,
          });
          fromV1.set(currency, id);
        }
        return id;
      };

      // What arrives in each pair: the v1 shares, adjusted below for loans.
      const key = (loc: string, bucketId: string) => `${loc}|${bucketId}`;
      const arriving = new Map<string, number>();
      for (const s of shares) {
        const loc = locationOf.get(String(s.held_location_id));
        const b = bucketOf.get(String(s.subsection_id));
        if (!loc || !b) throw new ImportError('A share points to an account or subsection that was left out.');
        arriving.set(key(loc, b), (arriving.get(key(loc, b)) ?? 0) + Number(s.cents));
      }

      // Loans: what's still owed per lender, and the accounts the draw used.
      const loanRows: Row[] = [];
      const summaryLoans: ImportSummary['loans'] = [];
      const subName = new Map(v1Subsections.map((s) => [String(s.id), String(s.name)]));
      for (const loan of rows(v1, 'SELECT * FROM loan WHERE archived_at IS NULL AND closed_at IS NULL ORDER BY id')) {
        const lenders = rows(v1, 'SELECT * FROM loan_lender WHERE loan_id = ? AND archived_at IS NULL ORDER BY id', [
          loan.id,
        ]);
        for (const lender of lenders) {
          const repaid = Number(
            v1.selectValue(
              `SELECT coalesce(sum(el.amount_cents), 0) FROM entry e JOIN entry_line el ON el.entry_id = e.id
               WHERE e.loan_id = ? AND e.kind = 'loan_repayment' AND el.subsection_id = ?
                 AND e.id NOT IN (SELECT reverses_entry_id FROM entry WHERE reverses_entry_id IS NOT NULL)`,
              [loan.id, lender.subsection_id] as never,
            ),
          );
          const owed = Number(lender.principal_cents) - repaid;
          if (owed <= 0) continue;
          // The accounts the draw used; a draw from before placement has none, so then the subsection's
          // largest share today, else its main account.
          const held = (subsection: unknown) =>
            v1.selectValue(
              `SELECT el.held_location_id FROM entry e JOIN entry_line el ON el.entry_id = e.id
               WHERE e.loan_id = ? AND e.kind = 'loan_draw' AND el.subsection_id = ? AND el.held_location_id IS NOT NULL
               ORDER BY abs(el.amount_cents) DESC LIMIT 1`,
              [loan.id, subsection] as never,
            ) ??
            v1.selectValue(
              `SELECT held_location_id FROM entry_line WHERE subsection_id = ? AND held_location_id IS NOT NULL
               GROUP BY held_location_id HAVING sum(amount_cents) > 0 ORDER BY sum(amount_cents) DESC LIMIT 1`,
              [subsection] as never,
            ) ??
            v1.selectValue(
              'SELECT location_id FROM subsection_location WHERE subsection_id = ? AND is_main = 1 AND archived_at IS NULL',
              [subsection] as never,
            );
          const fromLoc = locationOf.get(String(held(lender.subsection_id)));
          const toLoc = locationOf.get(String(held(loan.borrower_subsection_id)));
          const fromBucket = bucketOf.get(String(lender.subsection_id));
          const toBucket = bucketOf.get(String(loan.borrower_subsection_id));
          const currency = String(loan.lender_currency);
          const toCurrency = v1Locations.find((l) => locationOf.get(String(l.id)) === toLoc)?.currency;
          if (!fromLoc || !toLoc || !fromBucket || !toBucket || toCurrency !== currency) {
            notes.push(`Loan ${loan.name}: couldn't tell where its money is; left out (its balances still match).`);
            continue;
          }
          // The lender gets back what it lent, then the loan moves it to the borrower again.
          arriving.set(key(fromLoc, fromBucket), (arriving.get(key(fromLoc, fromBucket)) ?? 0) + owed);
          arriving.set(key(toLoc, toBucket), (arriving.get(key(toLoc, toBucket)) ?? 0) - owed);
          const name =
            lenders.length > 1 ? `${loan.name} (${subName.get(String(lender.subsection_id))})` : String(loan.name);
          loanRows.push({
            loan,
            name,
            owed,
            repaid,
            fromLoc,
            toLoc,
            fromBucket,
            toBucket,
            principal: Number(lender.principal_cents),
          });
        }
      }

      // Opening movements, one per pair.
      for (const [k, cents] of arriving) {
        if (cents === 0) continue;
        const [loc, b] = k.split('|') as [string, string];
        const currency = String(v2.selectValue('SELECT currency FROM location WHERE id = ?', [loc] as never));
        const outside = fromV1Location(currency);
        const here = { location: loc, bucket: b };
        const there = { location: outside, bucket: migrationBucket };
        const [from, to] = cents > 0 ? [there, here] : [here, there];
        insert('movement', {
          id: newId(),
          household_id: householdId,
          occurred_on: movedOn,
          from_location_id: from.location,
          from_bucket_id: from.bucket,
          to_location_id: to.location,
          to_bucket_id: to.bucket,
          amount_out: Math.abs(cents),
          amount_in: Math.abs(cents),
          note: 'Moved from v1',
          created_at: now,
        });
      }

      // Loans and their reminders.
      for (const r of loanRows) {
        const loan = r.loan as Row;
        const loanId = newId();
        const lent = `${(Number(r.principal) / 100).toFixed(2)}`;
        insert('loan', {
          id: loanId,
          name: String(r.name),
          note: `From v1: lent ${lent} on ${String(loan.created_at).slice(0, 10)}, ${(Number(r.repaid) / 100).toFixed(2)} repaid.`,
          ...base,
        });
        insert('movement', {
          id: newId(),
          household_id: householdId,
          occurred_on: movedOn,
          from_location_id: r.fromLoc,
          from_bucket_id: r.fromBucket,
          to_location_id: r.toLoc,
          to_bucket_id: r.toBucket,
          amount_out: r.owed,
          amount_in: r.owed,
          note: 'Moved from v1: still owed',
          loan_id: loanId,
          loan_role: 'taken',
          created_at: now,
        });
        let reminder: string | null = null;
        const c = CADENCE[String(loan.repay_cadence)];
        if (loan.repay_amount_cents && c && loan.repay_start_date) {
          const first = nextOnOrAfter(String(loan.repay_start_date), c.every, c.interval, addDays(today, 1));
          insert('planned_movement', {
            id: newId(),
            from_location_id: r.toLoc,
            from_bucket_id: r.toBucket,
            to_location_id: r.fromLoc,
            to_bucket_id: r.fromBucket,
            expected_amount: Number(loan.repay_amount_cents),
            first_on: first,
            repeat: c.every,
            interval: c.interval,
            loan_id: loanId,
            note: `Pay back ${r.name}`,
            ...base,
          });
          reminder = `${(Number(loan.repay_amount_cents) / 100).toFixed(2)} ${loan.repay_cadence} from ${first}`;
        }
        summaryLoans.push({
          name: String(r.name),
          lender: String(v2.selectValue('SELECT name FROM bucket WHERE id = ?', [r.fromBucket] as never)),
          borrower: String(v2.selectValue('SELECT name FROM bucket WHERE id = ?', [r.toBucket] as never)),
          owed: Number(r.owed),
          currency: String(loan.lender_currency),
          reminder,
        });
      }

      // Groups.
      const summaryGroups: ImportSummary['groups'] = [];
      for (const g of rows(
        v1,
        'SELECT * FROM location_group WHERE archived_at IS NULL ORDER BY location_id, position',
      )) {
        const loc = locationOf.get(String(g.location_id));
        if (!loc) continue;
        const groupId = newId();
        insert('bucket_group', {
          id: groupId,
          location_id: loc,
          name: String(g.name),
          sort_order: Number(g.position ?? 0),
          ...base,
        });
        const members = rows(
          v1,
          'SELECT subsection_id FROM location_group_member WHERE group_id = ? AND archived_at IS NULL ORDER BY id',
          [g.id],
        );
        let n = 0;
        const names: string[] = [];
        for (const m of members) {
          const b = bucketOf.get(String(m.subsection_id));
          if (!b) continue;
          insert('bucket_group_member', {
            household_id: householdId,
            group_id: groupId,
            location_id: loc,
            bucket_id: b,
            sort_order: n++,
          });
          names.push(String(subName.get(String(m.subsection_id))));
        }
        summaryGroups.push({
          location: String(v1Locations.find((l) => l.id === g.location_id)?.name),
          name: String(g.name),
          buckets: names,
        });
      }

      // --- Check: every account and every bucket matches v1 ----------------------------------
      const v2Pairs = rows(
        v2,
        `SELECT p.location_id, p.bucket_id, l.currency, l.owner, sum(p.amount) AS cents FROM (
           SELECT to_location_id AS location_id, to_bucket_id AS bucket_id, amount_in AS amount FROM movement
           UNION ALL SELECT from_location_id, from_bucket_id, -amount_out FROM movement) p
         JOIN location l ON l.id = p.location_id GROUP BY p.location_id, p.bucket_id`,
      );
      const mine = v2Pairs.filter((p) => p.owner === 'mine');
      for (const l of v1Locations) {
        const id = locationOf.get(String(l.id));
        if (!id) continue;
        const want = accountBalances.get(String(l.id)) ?? 0;
        const got = mine.filter((p) => p.location_id === id).reduce((sum, p) => sum + Number(p.cents), 0);
        if (want !== got)
          throw new ImportError(`${l.name}: v1 has ${want} cents, the v2 file ${got}. Nothing was written.`);
      }
      const v1Bucket = new Map<string, number>();
      for (const s of shares) {
        const cur = String(v1Locations.find((l) => l.id === s.held_location_id)?.currency);
        const k = `${bucketOf.get(String(s.subsection_id))}|${cur}`;
        v1Bucket.set(k, (v1Bucket.get(k) ?? 0) + Number(s.cents));
      }
      for (const [k, want] of v1Bucket) {
        const [b, cur] = k.split('|');
        // A loan moves money between buckets; both v1 and v2 show it where it is now.
        const got = mine
          .filter((p) => p.bucket_id === b && p.currency === cur)
          .reduce((sum, p) => sum + Number(p.cents), 0);
        if (want !== got)
          throw new ImportError(`A bucket doesn't match v1 (${got} vs ${want} cents). Nothing was written.`);
      }

      // Summary.
      for (const l of v1Locations) {
        const id = locationOf.get(String(l.id));
        if (!id) continue;
        summaryLocations.push({
          name: String(l.name),
          currency: String(l.currency),
          kind: String(v2.selectValue('SELECT kind FROM location WHERE id = ?', [id] as never)),
          balance: accountBalances.get(String(l.id)) ?? 0,
        });
      }
      for (const b of rows(
        v2,
        'SELECT id, name, kind FROM bucket WHERE archived_at IS NULL ORDER BY system_role IS NULL, sort_order',
      )) {
        const balances: Record<string, number> = {};
        for (const p of mine.filter((x) => x.bucket_id === b.id)) {
          balances[String(p.currency)] = (balances[String(p.currency)] ?? 0) + Number(p.cents);
        }
        summaryBuckets.push({
          name: String(b.name),
          kind: String(b.kind),
          plan: planLabel[String(b.id)] ?? 'Built in',
          balances,
        });
      }
      summary.buckets = summaryBuckets;
      summary.loans = summaryLoans;
      summary.groups = summaryGroups;
    });

    if (
      v1Subsections.some((s) => s.role === 'remainder' && s.currency !== home && subsectionHasMoney.has(String(s.id)))
    ) {
      notes.push(
        'Spending money in every currency is now the one Weekly spending bucket; Home shows the home currency.',
      );
    }
    notes.push('Not brought over (v2 has no place for them): income sources, suggested moves and past counts.');
    return { bytes: sqlite3.capi.sqlite3_js_db_export(v2), summary };
  } finally {
    v1.close();
    v2.close();
  }
}
