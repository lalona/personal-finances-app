/**
 * Every v2 database file says so in `app_meta`, so a v1 file is never opened, restored or synced as v2
 * (and the other way round). Written when the file is first opened.
 */
export const SCHEMA_MARKER_KEY = 'schema';
export const SCHEMA_MARKER_VALUE = 'v2';

export const MARKER_SQL = `INSERT OR IGNORE INTO app_meta (key, value) VALUES ('${SCHEMA_MARKER_KEY}', '${SCHEMA_MARKER_VALUE}')`;
