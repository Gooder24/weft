// One writer at a time for a folder's files, across processes (flock on <folder>/.lock, like Python's fcntl.flock) and
// inside this one (a queue per folder, as flock alone would let this process wait on itself).
//
//   await withLock(folder, async () => { read, change, write });
import { dlopen, FFIType } from 'bun:ffi';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

const LOCK_EX = 2;
const LOCK_NB = 4;
const libc = dlopen('libc.so.6', { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
const queues = new Map<string, Promise<unknown>>();

export function withLock<T>(folder: string, work: () => T | Promise<T>): Promise<T> {
  const before = queues.get(folder) ?? Promise.resolve();
  const run = before.catch(() => {}).then(async () => {
    mkdirSync(folder, { recursive: true });
    const fd = openSync(join(folder, '.lock'), 'w');
    try {
      // Another process (a merge from x270) holds it for milliseconds: wait without stopping this process's other work.
      while (libc.symbols.flock(fd, LOCK_EX | LOCK_NB) !== 0) await Bun.sleep(10);
      return await work();
    } finally {
      closeSync(fd); // closing the file lets the lock go
    }
  });
  const tail = run.catch(() => {});
  queues.set(folder, tail);
  void tail.then(() => {
    if (queues.get(folder) === tail) queues.delete(folder);
  });
  return run;
}

/** Holds an exclusive flock on `path` for as long as this process lives (one instance of a service per data folder);
 *  false when another process has it. */
export function holdFlock(path: string) {
  const fd = openSync(path, 'w', 0o600);
  if (libc.symbols.flock(fd, LOCK_EX | LOCK_NB) === 0) return true;
  closeSync(fd);
  return false;
}
