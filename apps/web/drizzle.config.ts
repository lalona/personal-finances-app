import { defineConfig } from 'drizzle-kit';

// `npm run db:generate` turns schema changes into a new SQL file in ./drizzle.
// The app applies those files at start-up (src/db/migrate.ts). Never edit a generated
// migration that has already been merged; add a new one instead.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
