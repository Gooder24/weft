// The offline key-value store (`weft-offline`, object store `kv`) shared by the window and its workers.

let db: Promise<IDBDatabase> | null = null;
/** Opens the offline IndexedDB once per thread. */
export function openOfflineDb(): Promise<IDBDatabase> {
  return (db ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

/** One transaction on the offline store (`kv`): `fn` makes its request, the result comes once the transaction is done. */
export function kvDo<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openOfflineDb().then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}
