/**
 * Applies Drizzle Kit's generated SQL files in order and records progress in
 * `PRAGMA user_version` (= number of migrations applied). Pure logic: the caller
 * supplies a small database interface, so this runs in the worker and in unit tests.
 */

export interface Migration {
  /** File name, e.g. "0000_init.sql". Sorted by name to get the order. */
  name: string;
  sql: string;
}

export interface MigrationTarget {
  exec(sql: string): void;
  selectValue(sql: string): unknown;
}

export interface MigrationResult {
  from: number;
  to: number;
  applied: string[];
}

const BREAKPOINT = '--> statement-breakpoint';

export function splitStatements(sql: string): string[] {
  return sql
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function sortMigrations(migrations: readonly Migration[]): Migration[] {
  return [...migrations].sort((a, b) => a.name.localeCompare(b.name));
}

export function runMigrations(db: MigrationTarget, migrations: readonly Migration[]): MigrationResult {
  const ordered = sortMigrations(migrations);
  const from = Number(db.selectValue('PRAGMA user_version') ?? 0);
  if (from > ordered.length) {
    throw new Error(
      `This database is from a newer version of the app (schema ${from}, app knows ${ordered.length}). Update the app before opening it.`,
    );
  }
  const applied: string[] = [];
  for (let i = from; i < ordered.length; i++) {
    const migration = ordered[i] as Migration;
    db.exec('BEGIN');
    try {
      for (const statement of splitStatements(migration.sql)) db.exec(statement);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${migration.name} failed: ${(error as Error).message}`);
    }
    applied.push(migration.name);
  }
  return { from, to: ordered.length, applied };
}
