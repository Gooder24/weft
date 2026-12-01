// ./local, which x270 pulls every hour (server/archive/x270/): one text file per conversation, a consistent copy of
// archive.db and every stored attachment linked under its chat. `archive export DIR` writes only the text files.
import type { Database } from 'bun:sqlite';
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { splitext } from '../lib/mimetypes.ts';
import { exportCaps, HISTORY_VISIBLE, NATIVE_DUPLICATE } from './core.ts';
import { backupTo } from './db.ts';

const pad = (n: number) => String(n).padStart(2, '0');
/** time.strftime of a ms time in the service's time zone (TZ=Europe/Bratislava), with %Y %m %d %H %M %S. */
export function strftime(format: string, ms: number) {
  const d = new Date(ms);
  const parts: Record<string, string> = {
    Y: String(d.getFullYear()), m: pad(d.getMonth() + 1), d: pad(d.getDate()), H: pad(d.getHours()), M: pad(d.getMinutes()), S: pad(d.getSeconds()),
  };
  return format.replace(/%([YmdHMS])/g, (_, k: string) => parts[k]!);
}

/** At most `max` bytes of UTF-8, cut at a character's start. */
function utf8Cut(s: string, max: number) {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= max) return s;
  let n = max;
  while (n > 0 && (bytes[n]! & 0xc0) === 0x80) n--;
  return new TextDecoder().decode(bytes.subarray(0, n));
}

type Conv = { network: string | null; title: string | null; chats: [string, string][] };

/** One text file per conversation: a Weft chat with everything the archive has of it (its messages on the homeserver,
 *  the bridge's older pages, the export below them), and each exported chat that has no Weft chat. Returns each
 *  conversation's (network folder, file name without .txt) by its room (or chat). A file whose text `prev` (the last
 *  copy's folder) already has is linked from there, so its time stays and rsync on x270 skips it. */
export function exportText(c: Database, folder: string, prev: string | null = null) {
  const out = new Map<string, [string, string]>();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const names = new Map<string, number>();
  const convs = new Map<string, Conv>();
  for (const [chat, network, title, room, source] of c.query('SELECT * FROM chats').values()) {
    const key = String(room || chat);
    const conv = convs.get(key) ?? { network: null, title: null, chats: [] };
    convs.set(key, conv);
    conv.chats.push([String(chat), String(source)]);
    if (source === 'matrix' || !conv.network) conv.network = network as string | null;
    if ((source === 'matrix' && title) || !conv.title) conv.title = (title as string | null) || conv.title;
  }
  const caps = exportCaps(c);
  const history = c.query(`SELECT m.ts,m.sender,m.me,m.body FROM messages m JOIN chats c ON c.id=m.chat WHERE m.chat=? AND ${HISTORY_VISIBLE}`);
  const exported = c.query(`SELECT m.ts,m.sender,m.me,m.body FROM messages m JOIN chats c ON c.id=m.chat WHERE m.chat=? AND NOT ${NATIVE_DUPLICATE}`);
  const plain = c.query('SELECT ts, sender, me, body FROM messages WHERE chat=? AND ts < ?');
  for (const [key, conv] of convs) {
    const floor = caps.get(key) ?? 2 ** 62;
    const rows: unknown[][] = [];
    for (const [ch, src] of conv.chats) {
      if (src === 'history') rows.push(...history.values(ch));
      else if (src === 'messenger-export') rows.push(...exported.values(ch));
      // the homeserver and the bridge cover the export above it
      else rows.push(...plain.values(ch, src !== 'matrix' && src !== 'bridge' ? floor : 2 ** 62));
    }
    if (!rows.length) continue;
    rows.sort((a, b) => Number(a[0]) - Number(b[0]));
    // At most 150 bytes (file names allow 255), and no leading dot (a hidden file).
    let name = (conv.title || key).replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '') || '_';
    name = utf8Cut(name, 150);
    const net = conv.network || 'iné';
    const seen = `${net}\0${name}`;
    names.set(seen, (names.get(seen) ?? 0) + 1);
    if (names.get(seen)! > 1) name += ` (${names.get(seen)})`;
    mkdirSync(join(folder, net), { recursive: true, mode: 0o700 });
    const text = rows.map(([ts, sender, me, body]) => `${strftime('%Y-%m-%d %H:%M', Number(ts))}  ${me ? 'ja' : sender}: ${body}\n`).join('');
    const dest = join(folder, net, `${name}.txt`);
    const old = prev && join(prev, net, `${name}.txt`);
    if (old && existsSync(old) && statSync(old).size === Buffer.byteLength(text) && readFileSync(old, 'utf8') === text) linkSync(old, dest);
    else writeFileSync(dest, text);
    out.set(key, [net, name]);
  }
  return out;
}

/** médiá/<network>/<chat>/<date time>.<ext>: every stored attachment, as hard links of ./media (no extra disk). */
function mediaFolders(c: Database, media: string, folder: string, names: Map<string, [string, string]>) {
  const used = new Map<string, number>();
  for (const [room, path, ts] of c.query(`SELECT COALESCE(c.room, c.id), mm.path, min(m.ts), min(mm.position) FROM message_media mm
      JOIN messages m ON m.id = mm.message JOIN chats c ON c.id = m.chat
      WHERE mm.path IS NOT NULL GROUP BY 1, 2 ORDER BY 3, 4, 2`).values()) {
    const name = names.get(String(room));
    const src = join(media, String(path));
    if (!name || !existsSync(src) || !statSync(src).isFile()) continue;
    const [net, chat] = name;
    const stem = join(folder, net, chat, strftime('%Y-%m-%d %H.%M.%S', Number(ts)));
    used.set(stem, (used.get(stem) ?? 0) + 1);
    const dest = stem + (used.get(stem)! > 1 ? ` (${used.get(stem)})` : '') + splitext(String(path))[1];
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    linkSync(src, dest);
  }
}

const README = `Kópia všetkých správ, ktoré má Weft (asus ~/matrix-spike/archive). Obnovuje sa každú hodinu,
keď je x270 zapnutý (weft-spravy.timer); naposledy {}. Čo tu zmeníš, ďalšia kópia prepíše.

správy/<sieť>/<chat>.txt   jeden rozhovor = jeden súbor, od najstaršej správy; hľadať: grep -ri "slovo" správy
archive.db                 to isté ako SQLite (tabuľky chats, messages; fulltext messages_fts)
médiá/<sieť>/<chat>/       fotky, videá a ostatné prílohy, pomenované dátumom a časom správy

Staršie správy z Messengera a Instagramu pribúdajú, keď ich vo Wefte doscrolluješ (alebo nájdeš cez Ctrl+K).
`;

/** ./local under `home`: the text export, a consistent copy of archive.db and the attachments, for x270 to pull. */
export function local(c: Database, home: string, db: string, media: string) {
  const [tmp, cur, old] = ['local.new', 'local', 'local.old'].map((n) => join(home, n)) as [string, string, string];
  for (const d of [tmp, old]) rmSync(d, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 0o700 });
  // A chat the hour did not change keeps its old file (and time): rsync on x270 then skips it, and x270's file search
  // does not reindex all ~8000 chats every hour.
  const names = exportText(c, join(tmp, 'správy'), existsSync(cur) ? join(cur, 'správy') : null);
  writeFileSync(join(tmp, 'ČÍTAJ.txt'), README.replace('{}', strftime('%d. %m. %Y %H:%M', Date.now())), { mode: 0o600 });
  backupTo(db, join(tmp, 'archive.db'));
  // Immutable, content-addressed attachments linked under their chat: no extra disk copy on each hourly refresh, and
  // rsync from x270 sends only new ones. rsync sends ordinary files, so x270's copy has no links back to asus.
  mediaFolders(c, media, join(tmp, 'médiá'), names);
  // The previous copy stays as local.old until the next run: an rsync from x270 reading it meanwhile still finishes.
  if (existsSync(cur)) renameSync(cur, old);
  renameSync(tmp, cur);
}
