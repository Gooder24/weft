// The offline store (IndexedDB) and the copy of what Weft showed, which a start opens from. app.ts imports this first:
// the copy is asked for before the rest of the app is run, so the disk and the script work at the same time.
import type { Ev } from './types.ts';
import type { SnapRoom, Snapshot } from './main/03-offline.ts';

let kvDb: Promise<IDBDatabase> | null = null;
/** One transaction on the offline store (`kv`): `fn` makes its request, the result comes once the transaction is done. */
export function kvDo<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  kvDb ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return kvDb.then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}

// The copy lies in the store in pieces, so what did not change is not written again: `snap-head` (who, when, how far
// sync was; written last), `snap-account`, `snap-edu` and a `snap:<id>` for each room. `snapshot` was the whole copy in
// one piece until 2026-12-24; now only when it was written, for no user, so a window of an older release leaves it be.
export type SnapHead = Omit<Snapshot, 'rooms' | 'edu' | 'names' | 'account'> & { rooms: string[] };
async function readPieces(): Promise<Snapshot | null | undefined> {
  try {
    let head: SnapHead | undefined, old: Snapshot | undefined, account: Snapshot['account'] | undefined, edu: { edu: Ev[]; names: Map<string, string> } | undefined;
    const rooms: SnapRoom[] = [];
    await kvDo('readonly', (st) => {
      const a = st.get('snap-head'), b = st.get('snap-account'), c = st.get('snap-edu'), d = st.get('snapshot');
      a.onsuccess = () => {
        head = a.result;
        // A few chats at a time, as unpacking them all at once held the window for a second; all asked for at once, so
        // no lot waits for the one before it to come.
        const keys = (head?.rooms || []).map((id) => `snap:${id}`).sort();
        for (let i = 0; i < keys.length; i += 12) {
          const some = st.getAll(IDBKeyRange.bound(keys[i], keys[Math.min(i + 11, keys.length - 1)])) as IDBRequest<SnapRoom[]>;
          some.onsuccess = () => { rooms.push(...some.result); };
        }
      };
      d.onsuccess = () => { old = d.result; };
      b.onsuccess = () => { account = b.result; };
      c.onsuccess = () => { edu = c.result; };
      return a;
    });
    if (!head) return old?.user ? old : undefined;
    const ids = new Set((head as SnapHead).rooms);
    return { ...(head as SnapHead), account: account || {}, edu: edu?.edu || [], names: edu?.names || new Map(), rooms: rooms.filter((r) => ids.has(r.id)) };
  } catch { return null; }
}
let early = (() => { try { return localStorage.getItem('ep_token') ? readPieces() : null; } catch { return null; } })();
/** The kept copy, or nothing when there is none. The first one asked for is the one read since the start. */
export function readSnapshot(): Promise<Snapshot | null | undefined> {
  const read = early || readPieces();
  early = null;
  return read;
}
