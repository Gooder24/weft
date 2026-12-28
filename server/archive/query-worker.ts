// The archive's slow reads off the HTTP thread: the list of old chats (seconds over the whole archive), Ctrl+K's
// search and a person's stats. Bun.serve answers on one thread, so on it one of these would hold every other request
// (archive.py answered each in a thread of its own). Each Reader is one worker with its own read-only connection.
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { openDb } from '../lib/sqlite.ts';
import { conversations, roomStats, search } from './core.ts';

export type Ask = { op: 'chats' } | { op: 'search'; text: string; limit: number; room?: string | null } | { op: 'stats'; rooms: string[] };
/** `rows`: each chat's id, a hash of its row and where the row lies in `raw`. */
export type ChatsBody = { raw: Uint8Array<ArrayBuffer>; gz: Uint8Array<ArrayBuffer>; tag: string; rows: [id: string, hash: string, from: number, to: number][] };
type Answer = { id: number; value?: unknown; error?: string };

/** One worker; asks run one after another in it. It stops after two idle minutes, so an archive no one reads holds
 *  no worker, and like one that died it starts again (in well under a second) for the next ask. */
export class Reader {
  private worker: Worker | null = null;
  private next = 0;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private waiting = new Map<number, [(v: unknown) => void, (e: Error) => void]>();

  constructor(readonly db: string) {}

  private start() {
    const w = new Worker(new URL(import.meta.url).href, { smol: true });
    w.onmessage = (e: MessageEvent<Answer>) => {
      const p = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      if (!p) return;
      if (e.data.error !== undefined) p[1](new Error(e.data.error));
      else p[0](e.data.value);
      if (!this.waiting.size) {
        this.idle = setTimeout(() => this.stop(), 120_000);
        this.idle.unref();
      }
    };
    const died = (why: string) => {
      if (this.worker !== w) return;
      this.worker = null;
      for (const [, [, reject]] of this.waiting) reject(new Error(`archive reader: ${why}`));
      this.waiting.clear();
    };
    w.onerror = (e) => died(e.message);
    w.addEventListener('close', () => died('stopped'));
    w.postMessage({ db: this.db });
    return (this.worker = w);
  }

  ask(a: { op: 'chats' }): Promise<ChatsBody>;
  ask(a: { op: 'search'; text: string; limit: number; room?: string | null }): Promise<Record<string, unknown>[]>;
  ask(a: { op: 'stats'; rooms: string[] }): Promise<Record<string, unknown>>;
  ask(a: Ask): Promise<unknown> {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const w = this.worker ?? this.start();
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, [resolve, reject]);
      w.postMessage({ id, ...a });
    });
  }

  stop() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const w = this.worker;
    this.worker = null;
    for (const [, [, reject]] of this.waiting) reject(new Error('archive reader: stopped'));
    this.waiting.clear();
    void w?.terminate();
  }
}

declare const self: Worker;
if (!Bun.isMainThread) {
  let c: Database | null = null;
  self.onmessage = (e: MessageEvent<Ask & { id: number } | { db: string }>) => {
    const m = e.data;
    if ('db' in m) {
      c = openDb(m.db, { readonly: true });
      c.exec('PRAGMA busy_timeout = 30000');
      return;
    }
    try {
      if (m.op === 'chats') {
        const head = '{"chats":[', rows: ChatsBody['rows'] = [], parts: string[] = [];
        let at = head.length;
        for (const chat of conversations(c!)) {
          const row = JSON.stringify(chat), size = Buffer.byteLength(row);
          rows.push([String(chat.id), Bun.hash(row).toString(36), at, at + size]);
          parts.push(row);
          at += size + 1;
        }
        const raw = new TextEncoder().encode(`${head}${parts.join(',')}]}`);
        const gz = Bun.gzipSync(raw, { level: 6 });
        const value: ChatsBody = { raw, gz, tag: createHash('sha256').update(raw).digest('hex').slice(0, 32), rows };
        self.postMessage({ id: m.id, value }, [raw.buffer, gz.buffer]);
      } else if (m.op === 'search') self.postMessage({ id: m.id, value: search(c!, m.text, m.limit, undefined, m.room) });
      else self.postMessage({ id: m.id, value: roomStats(c!, m.rooms) });
    } catch (err) {
      self.postMessage({ id: m.id, error: err instanceof Error ? `${err.name} ${err.message}` : String(err) });
    }
    // The chat list is ~10 MB of strings each time: a full collection after every ask keeps the worker near 40 MB
    // instead of 100 (measured on asus, no slower), which leaves archive.db more of the unit's page cache.
    Bun.gc(true);
  };
}
