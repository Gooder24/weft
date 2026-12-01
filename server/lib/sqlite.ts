// One way to open the services' SQLite files (archive.db and others): WAL, a busy timeout so a writer in another
// process makes a reader wait instead of fail, and read-only when the service only reads.
import { Database, type SQLQueryBindings, type Statement } from 'bun:sqlite';

export function openDb(path: string, opts: { readonly?: boolean } = {}) {
  const db = opts.readonly ? new Database(path, { readonly: true }) : new Database(path, { create: true });
  db.exec('PRAGMA busy_timeout = 5000');
  if (!opts.readonly) db.exec('PRAGMA journal_mode = WAL');
  return db;
}

/** A query's rows one at a time as arrays, in column order (bun:sqlite's iterate() gives objects): for tables too big
 *  for values(). Its columns need distinct names that are not numbers, as an object keeps them. */
export function* arrayRows<T extends unknown[]>(stmt: Statement, ...params: SQLQueryBindings[]): Generator<T> {
  const names = stmt.columnNames;
  if (new Set(names).size !== names.length || names.some((n) => /^(0|[1-9]\d*)$/.test(n))) throw new Error(`arrayRows: columns ${names.join(', ')}`);
  for (const row of stmt.iterate(...params) as IterableIterator<Record<string, unknown>>) yield names.map((n) => row[n]) as T;
}
