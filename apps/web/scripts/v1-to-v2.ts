/**
 * Turns a v1 backup into a v2 backup with the same balances (M26). The result is restored in v2:
 * Settings → Restore from backup (or Setup → Restore a backup of the new version instead).
 *
 *   npx tsx scripts/v1-to-v2.ts <v1-backup.sqlite> <v2-out.sqlite> [YYYY-MM-DD]
 *
 * The date is "today" (default: today); the balances arrive the day before its week starts.
 * Nothing is written unless every account and bucket matches v1 to the cent.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { today as todayOn } from '@sfa/core';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { convertV1ToV2, type ImportSummary } from '../src/db-v2/import-v1';

const [input, output, day] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: npx tsx scripts/v1-to-v2.ts <v1-backup.sqlite> <v2-out.sqlite> [YYYY-MM-DD]');
  process.exit(1);
}

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle-v2');
const migrations = readdirSync(folder)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(folder, name), 'utf8') }));

const money = (cents: number, currency: string) =>
  `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function print(s: ImportSummary) {
  console.log(
    `${s.household} · home ${s.homeCurrency} · week starts ${DAYS[s.weekStartsOn]} · balances dated ${s.movedOn}\n`,
  );
  console.log('Locations');
  for (const l of s.locations)
    console.log(`  ${l.name.padEnd(16)} ${l.kind.padEnd(12)} ${money(l.balance, l.currency)}`);
  console.log('\nBuckets');
  for (const b of s.buckets) {
    const bal = Object.entries(b.balances)
      .filter(([, c]) => c !== 0)
      .map(([cur, c]) => money(c, cur))
      .join(' · ');
    console.log(`  ${b.name.padEnd(26)} ${b.kind.padEnd(5)} ${(bal || '0').padEnd(26)} ${b.plan}`);
  }
  console.log('\nLoans');
  for (const l of s.loans) {
    console.log(
      `  ${l.name}: ${l.lender} → ${l.borrower}, owed ${money(l.owed, l.currency)}${l.reminder ? `, reminder ${l.reminder}` : ''}`,
    );
  }
  console.log('\nGroups');
  for (const g of s.groups) console.log(`  ${g.location} / ${g.name}: ${g.buckets.join(', ')}`);
  console.log('\nNotes');
  for (const n of s.notes) console.log(`  - ${n}`);
}

const sqlite3 = await sqlite3InitModule();
const { bytes, summary } = convertV1ToV2(sqlite3, new Uint8Array(readFileSync(input)), {
  migrations,
  today: day ?? todayOn(),
});
writeFileSync(output, bytes);
print(summary);
console.log(`\nWrote ${output}: every account and bucket matches v1.`);
