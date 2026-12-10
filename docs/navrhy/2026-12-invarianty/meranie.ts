// Times the archive's read paths on a copy of archive.db, so every number in README.md can be measured again.
//   sqlite3 -readonly ~/matrix-spike/archive/archive.db ".backup /tmp/x/a.db"   (asus; never the live file)
//   bun docs/navrhy/2026-12-invarianty/meranie.ts /tmp/x/a.db [repo]           (repo: whose server/archive to time)
// Prints only counts and times, never room ids, names or text (the repo is public).
import { Database } from 'bun:sqlite';

const [db, repo = `${import.meta.dir}/../../..`] = process.argv.slice(2);
if (!db) throw new Error('usage: bun meranie.ts <copy of archive.db> [repo]');
const core = await import(`${repo}/server/archive/core.ts`);
const c = new Database(db, { readonly: true });

/** The best of three runs after one warm-up: the page cache is warm, as it is on asus between requests. */
const time = (name: string, f: () => unknown) => {
  f();
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    f();
    runs.push(performance.now() - t);
  }
  console.log(name.padEnd(44), Math.min(...runs).toFixed(1).padStart(8), 'ms');
};

const one = (sql: string) => String(c.query(sql).values()[0]![0]);
const ROOM = "COALESCE(c.room,'archive:'||c.id)";
const biggest = one(`SELECT ${ROOM} r FROM messages m JOIN chats c ON c.id=m.chat GROUP BY r ORDER BY count(*) DESC LIMIT 1`);
// The biggest room whose history has an export (not the history store) beside the bridge's pages.
const exported = one(`SELECT ${ROOM} r FROM messages m JOIN chats c ON c.id=m.chat GROUP BY r
    HAVING sum(c.source LIKE '%-export') > 0 AND sum(c.source = 'bridge') > 0 ORDER BY count(*) DESC LIMIT 1`);
const three = c.query(`SELECT ${ROOM} r FROM messages m JOIN chats c ON c.id=m.chat GROUP BY r ORDER BY count(*) DESC LIMIT 3`)
  .values().map((r) => String(r[0]));

console.log('messages', one('SELECT count(*) FROM messages'), 'chats', one('SELECT count(*) FROM chats'));
for (const [label, room] of [['biggest room', biggest], ['biggest exported room', exported]] as const) {
  const parts = c.query(`SELECT c.source, count(DISTINCT c.id), count(*) FROM messages m JOIN chats c ON c.id=m.chat
      WHERE ${ROOM} = ? GROUP BY 1`).values(room).map((r) => `${r[0]} ${r[2]} (${r[1]} chat)`);
  console.log(`${label}:`, parts.join(', '));
}

/** Weft's history page (server/archive/index.ts `messages`): the first page of a room without a bridge, then a page
 *  deep in it, both through core.historyPage (before A2 the same query inline, sorting the whole room). */
const page = (room: string, before = 2 ** 62, id = '') => core.historyPage(c, room, "c.source != 'matrix'", [], before, id, 200) as unknown[][];
const deep = (room: string) => {
  let rows = page(room);
  for (let i = 0; i < 20 && rows.length === 200; i++) rows = page(room, Number(rows.at(-1)![1]), String(rows.at(-1)![0]));
  return [Number(rows.at(-1)![1]), String(rows.at(-1)![0])] as const;
};

time('A1 conversations (old chats list)', () => core.conversations(c));
time('A2 history page (200), biggest room', () => page(biggest));
time('A2 history page (200), exported room', () => page(exported));
const far = deep(biggest);
time('A2 history page (200), 20 pages deep', () => page(biggest, ...far));
time('A3 roomStats, biggest room', () => core.roomStats(c, [biggest]));
time('A3 roomStats, exported room', () => core.roomStats(c, [exported]));
time('A3 roomStats, three biggest rooms', () => core.roomStats(c, three));
// Ctrl+K asks the archive from two letters on, for 100 results (app/src/main/35-search-new-chat-menus.ts serverSearch).
for (const w of ['ja', 'to', 'je', 'na']) time(`A4 search "${w}", limit 100`, () => core.search(c, w, 100));
time('A4 search rare word, limit 100', () => core.search(c, 'xqzv', 100));
time('A5 roomMedia, biggest room', () => core.roomMedia(c, biggest));
