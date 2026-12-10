// A4's experiment: Ctrl+K's search walking messages newest first instead of sorting every match. It ADDS an index
// to the file it gets, so give it a copy of the copy:
//   cp /tmp/x/a.db /tmp/x/t.db && bun docs/navrhy/2026-12-invarianty/pokus-a4.ts /tmp/x/t.db [repo]
// Prints times (best of three warm runs, as meranie.ts) and whether both give the same JSON; no message text.
import { Database } from 'bun:sqlite';

const [db, repo = `${import.meta.dir}/../../..`] = process.argv.slice(2);
if (!db) throw new Error('usage: bun pokus-a4.ts <throwaway copy of archive.db> [repo]');
const core = await import(`${repo}/server/archive/core.ts`);
const c = new Database(db);
c.run('CREATE INDEX IF NOT EXISTS messages_ts ON messages (ts)');

type Hit = { id: string; room: string; ts: number; sender: string; me: number; body: string; source: string };
const SQL = `SELECT m.id AS id, COALESCE(c.room,'archive:'||c.id) AS room, m.ts AS ts, m.sender AS sender, m.me AS me,
      m.body AS body, c.source AS source
    FROM messages m INDEXED BY messages_ts JOIN chats c ON c.id = m.chat
    WHERE m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) AND c.source != 'matrix'
      AND ${core.HISTORY_VISIBLE} AND (c.source != 'messenger-export' OR NOT ${core.NATIVE_DUPLICATE})
    ORDER BY m.ts DESC`;

/** core.search with the walk by time; the rest (export floors, the limit) as there. */
function walk(text: string, limit: number) {
  const words = text.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const match = words.map((w) => `"${w.replaceAll('"', '""')}"*`).join(' AND ');
  const floors: Map<string, number> = core.exportCaps(c);
  const out: Record<string, unknown>[] = [];
  for (const r of c.query<Hit, [string]>(SQL).iterate(match)) {
    const floor = floors.get(r.room);
    if (!['bridge', 'matrix', 'messenger-export', 'history'].includes(r.source) && floor !== undefined && r.ts >= floor) continue;
    out.push({ id: r.id, room: r.room, ts: r.ts, sender: r.sender, me: Boolean(r.me), body: r.body });
    if (out.length >= limit) break;
  }
  return out;
}

const best = (f: () => unknown) => {
  f();
  let m = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    f();
    m = Math.min(m, performance.now() - t);
  }
  return m.toFixed(1);
};
const key = (x: Record<string, unknown>) => `${x.ts}|${x.id}`;
console.log(c.query<{ detail: string }, [string]>(`EXPLAIN QUERY PLAN ${SQL}`).all('"to"*').map((r) => r.detail).join(' | '));
for (const w of ['ja', 'to', 'je', 'na', 'xqzv']) {
  const a: Record<string, unknown>[] = core.search(c, w, 100), b = walk(w, 100);
  const same = JSON.stringify(a) === JSON.stringify(b) ? 'same JSON'
    : JSON.stringify(a.map(key).sort()) === JSON.stringify(b.map(key).sort()) ? 'same set, other order' : 'DIFFERENT';
  console.log(w.padEnd(6), best(() => core.search(c, w, 100)).padStart(7), '->', best(() => walk(w, 100)).padStart(7), 'ms', same);
}
