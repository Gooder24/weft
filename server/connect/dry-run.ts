// bun dry-run.ts [archive.db] [days]: what the connectors would post from the archive's recent mail, written
// nowhere. Shows each chat with its lines and, for a shipment, the state its chat would show (as host.ts folds it:
// a courier's mail goes to the chats that learned its number), and the subjects that fell to a catch-all chat.
import { Database } from 'bun:sqlite';
import { CONNECTORS } from './connectors/index.ts';
import { flatten } from './mail.ts';
import { fold, lateBy, type TrackState } from './track.ts';

const archive = new Database(process.argv[2] ?? `${process.env.HOME}/matrix-spike/archive/archive.db`, { readonly: true, strict: true });
const days = Number(process.argv[3] ?? 30);
const rows = archive.query<{ id: string; ts: number; sender: string; body: string }, [number]>(`SELECT m.id, m.ts, m.sender, m.body
  FROM messages m JOIN chats c ON c.id = m.chat WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND m.ts > ? ORDER BY m.ts`).all(Date.now() - days * 86_400_000);
const day = (ts: number) => new Date(ts).toISOString().slice(5, 16);
for (const c of CONNECTORS) {
  const rules = c.mail;
  if (!rules) continue; // the phone's connectors have no mail rules
  const chats = new Map<string, { title: string; lines: string[] }>();
  const tracks = new Map<string, TrackState>();
  const links = new Map<string, Set<string>>();
  const once = new Set<string>();
  let taken = 0; // mails that would go to Trash with „Mazať maily“ on
  for (const row of rows) {
    if (!rules.from(row.sender)) continue;
    const items = rules.parse({ id: row.id, from: row.sender, ts: row.ts, ...flatten(row.body) });
    if (items.length && !items.some((i) => i.keep)) taken++;
    for (const item of items) {
      const known = item.ref && item.ref === item.thread ? [...links.get(item.ref) ?? []] : [];
      for (const thread of known.length ? known : [item.thread]) {
        if (item.ref && item.ref !== thread) links.set(item.ref, new Set([...links.get(item.ref) ?? [], thread]));
        if (item.track) tracks.set(thread, fold(tracks.get(thread) ?? null, item.track, row.ts));
        if (!item.text || (item.once && once.has(`${item.once}:${thread}`))) continue; // the host posts neither
        if (item.once) once.add(`${item.once}:${thread}`);
        const chat = chats.get(thread) ?? { title: item.title, lines: [] };
        chat.lines.push(`${day(row.ts)} ${item.mine ? '(ty)' : item.from ?? c.name}${item.track && !item.track.needs ? ' (ticho)' : ''}: ${item.text}`);
        chats.set(thread, chat);
      }
    }
  }
  console.log(`\n== ${c.name}: ${[...chats.values()].reduce((n, x) => n + x.lines.length, 0)} items in ${chats.size} chats from ${taken} mails`);
  for (const [thread, { title, lines }] of chats) {
    console.log(`  # ${title} (${thread})\n${lines.map((l) => `    ${l}`).join('\n')}`);
    const s = tracks.get(thread);
    if (!s) continue;
    const late = lateBy(s, Date.now());
    console.log(`    => ${s.percent} % ${s.label} od ${day(s.since)}${late ? `, MEŠKÁ ${late} d: ${s.why}` : late === 0 ? `, ďalej ${s.next} do ${day(s.due!)}` : ''}${s.needs ? `, TREBA ŤA: ${s.needs}` : ''}`);
  }
}
