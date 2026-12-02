/**
 * Drizzle schema. The source of truth for table shapes is plan/data-model.md;
 * this file implements it. After changing it, run `npm run db:generate`.
 *
 * Milestone 1 adds the household tables. For now only the device-local table exists.
 */
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Device-local key/value pairs (device ID, sync ETag, last sync time). Never synced. */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
