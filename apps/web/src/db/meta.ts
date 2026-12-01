import { newId } from '@sfa/core';
import { eq } from 'drizzle-orm';
import { db } from './client';
import { appMeta } from './schema';

/** A stable ID for this device, created on first run. */
export async function getDeviceId(): Promise<string> {
  const existing = await db.select().from(appMeta).where(eq(appMeta.key, 'device_id')).get();
  if (existing) return existing.value;
  const id = newId();
  await db.insert(appMeta).values({ key: 'device_id', value: id }).onConflictDoNothing();
  return id;
}
