import type { Migration } from './migrate';

// Bundles every generated migration as a string at build time.
const files = import.meta.glob<string>('../../drizzle/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const migrations: Migration[] = Object.entries(files).map(([path, sql]) => ({
  name: path.split('/').pop() as string,
  sql,
}));
