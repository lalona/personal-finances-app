import type { Migration } from '@/db/migrate';

// Bundles every generated v2 migration as a string at build time. v2 has its own folder and its
// own `PRAGMA user_version`, separate from v1's.
const files = import.meta.glob<string>('../../drizzle-v2/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const migrations: Migration[] = Object.entries(files).map(([path, sql]) => ({
  name: path.split('/').pop() as string,
  sql,
}));
