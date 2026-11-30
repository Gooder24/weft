// One way to open the services' SQLite files (archive.db and others): WAL, a busy timeout so a writer in another
// process makes a reader wait instead of fail, and read-only when the service only reads.
import { Database } from 'bun:sqlite';

export function openDb(path: string, opts: { readonly?: boolean } = {}) {
  const db = opts.readonly ? new Database(path, { readonly: true }) : new Database(path, { create: true });
  db.exec('PRAGMA busy_timeout = 5000');
  if (!opts.readonly) db.exec('PRAGMA journal_mode = WAL');
  return db;
}
