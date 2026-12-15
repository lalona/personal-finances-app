import { defineConfig } from 'drizzle-kit';

// v2's own database: `npm run db:generate:v2` turns changes to src/db-v2/schema.ts into a new SQL
// file in ./drizzle-v2. The app applies those files when it opens the v2 database. Never edit a
// generated migration that has already been merged; add a new one instead.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db-v2/schema.ts',
  out: './drizzle-v2',
});
