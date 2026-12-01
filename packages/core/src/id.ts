import { v7 } from 'uuid';

/** Every row ID is a UUIDv7: unique across devices and sortable by creation time. */
export function newId(): string {
  return v7();
}
