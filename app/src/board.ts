// The board („Nástenka“, Ctrl+B) of the desktop app: files and text go to Karchi's own devices that run the LocalSend
// app, without picking one (the default devices get it), and what they send stays here until it is deleted. The shell
// speaks LocalSend (desktop/localsend.js, desktop/main.js) and saves arrivals in Downloads; this file is the
// view, its keys and the corner window an arrival shows. In a browser there is no board (window.desktop is missing).
// Other people get it through Weft Priamo (docs/navrhy/2026-11-priamo/): a contact with a Priamo chat is a target too,
// never by default, and the item goes into that chat as Karchi's messages (`toChat`), to come to the contact's Weft.
import { T, LOCALE } from './i18n.ts';
import { icon } from './icons.ts';
import type { Child, H } from './types.ts';
import { id3Cover, id3Size } from './id3-cover.ts';

type Target = { alias: string; room?: string; status?: string; error?: string };
type FileEntry = { name: string; size: number; done?: boolean; type?: string };
type Device = { fingerprint: string; alias: string; default?: boolean; online?: boolean; seen: number; via: string; ip: string };
/** One send or arrival on the board: the shell's (desktop/localsend.js) or one that went to contacts through Priamo. */
export type BoardItem = {
  id: string; dir: 'in' | 'out'; at: number; status: string; text?: string | null; files?: FileEntry[]; targets?: Target[];
  total?: number; got?: number; device?: { alias: string }; priamo?: boolean;
};
type Ask = { id: string; device: { alias: string }; text?: string | null; count: number; size: number; names: string[] };
type Me = { listening?: boolean; error?: string; lan?: boolean; tailnet?: boolean; port: number; dir: string };
type State = { items?: BoardItem[]; devices?: Device[]; me?: Me; ask?: Ask | null };
type Event = { type: string; state: State; item: BoardItem & { device: { alias: string }; files: FileEntry[] } };
type Contact = { room: string; name: string };
type What = { files?: FileList | File[] | null; text?: string; fromBox?: boolean };
type Board = {
  st: State | null; sel: string | null; text: string; pop: string | null; copied: string | null; note: string;
  notes: Map<string, Notification>; people: Set<string>; out: { key: string; list: BoardItem[] } | null;
  askShown?: { id: string; at: number };
};
type Deps = {
  h: H; render: () => void; isOpen: () => boolean; open: () => void; contacts?: () => Contact[];
  /** Text or files into a contact's Priamo chat as Karchi's messages. */
  toChat?: ((room: string, what: { text: string | null; files: File[] }) => Promise<unknown>) | null;
  /** The localStorage key of what went to contacts ('' while no one is signed in). */
  keep?: () => string;
};

const BUSY = new Set(['sending', 'receiving']);
const ASK_SEEN_MS = 1000; // a stranger's files or text are accepted by Enter only once the question was this long in sight
const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
const LINK = /^https?:\/\/\S+$/;

type Kind = 'image' | 'video' | 'audio';
const KINDS: [RegExp, Kind][] = [[/\.(jpe?g|png|gif|webp|avif|bmp)$/i, 'image'], [/\.(mp4|m4v|mov|webm|mkv)$/i, 'video'], [/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i, 'audio']];
/** What a file shows as on the board: a picture, a video or a player (its name decides; without one its type). */
export function mediaKind(f: Pick<FileEntry, 'name' | 'type'>): Kind | null {
  const byName = KINDS.find(([re]) => re.test(f.name))?.[1];
  if (byName || /\.\w{1,5}$/.test(f.name)) return byName || null;
  const t = /^(image|video|audio)\//.exec(f.type || '')?.[1];
  return (t as Kind | undefined) || null;
}

/** One chat a person (`who`; null: not a contact): of several, the one whose newest message (`newest`) is newest. */
export function onePerPerson<R>(chats: Iterable<R>, who: (r: R) => string | null | undefined, newest: (r: R) => number): R[] {
  const one = new Map<string, { r: R; at: number }>();
  for (const r of chats) {
    const k = who(r);
    if (!k) continue;
    const at = newest(r);
    if (!one.has(k) || at > one.get(k)!.at) one.set(k, { r, at });
  }
  return [...one.values()].map((x) => x.r);
}

/** An MP3's cover from its tag, read by parts from the shell's address of the file. */
async function readCover(url: string) {
  const part = async (n: number) => new Uint8Array(await (await fetch(url, { headers: { Range: `bytes=0-${n - 1}` } })).arrayBuffer());
  const n = id3Size((await part(10)).subarray(0, 10));
  return n && n <= 16e6 ? id3Cover(await part(n)) : null;
}

/** What a send or arrival came to, in words. */
export function statusText(it: Pick<BoardItem, 'total' | 'got' | 'targets' | 'status' | 'dir' | 'text'>) {
  const pct = it.total ? Math.min(99, Math.floor((it.got! / it.total) * 100)) : 0;
  const targets = it.targets || [];
  // A device is reached first; once it has it, it asks its user (files) or shows it until closed (text), then answers.
  // Only bytes flowing show a share. With several devices at different steps each says its own.
  if (it.status === 'sending' && targets.every((t) => t.status === 'sending')) return T`posiela sa ${pct} %`;
  if (it.status === 'receiving') return T`prijíma sa ${pct} %`;
  if (it.dir === 'in') return ({ partial: T('prišla len časť'), stopped: T('prerušené'), cancelled: T('zrušené odosielateľom') } as Record<string, string>)[it.status] || '';
  const one = (s: string | undefined) => (({
    done: T('doručené'), busy: T('zariadenie práve prijíma niečo iné'), declined: T('odmietnuté'), pin: T('zariadenie chce PIN: vypni ho v LocalSende'),
    offline: T('zariadenie nie je dostupné'), failed: T('nepodarilo sa'), stopped: T('prerušené'), connecting: T('pripája sa'), sending: T('posiela sa'),
    waiting: it.text != null ? T('zobrazené na zariadení') : T('čaká, kým to na zariadení prijmeš'),
  } as Record<string, string>)[s!] || s);
  if (targets.length > 1 && new Set(targets.map((t) => t.status)).size > 1) return targets.map((t) => `${t.alias}: ${one(t.status)}`).join(' · ');
  return one(targets[0]?.status || it.status);
}

export function createBoard({ h, render, isOpen, open, contacts = () => [], toChat = null, keep = () => '' }: Deps) {
  const api = window.desktop?.board;
  const b: Board = { st: null, sel: null, text: '', pop: null, copied: null, note: '', notes: new Map(), people: new Set(), out: null };
  // What went to contacts: kept in this window's storage per account (newest 200), next to the shell's own items.
  const sent = () => {
    if (b.out?.key === keep()) return b.out.list;
    let list: BoardItem[] = [];
    try { list = JSON.parse(localStorage.getItem(keep()) || '[]'); } catch { /* none kept */ }
    // A send cut off by a reload or a closed window may or may not have reached the chat: say so, never retry it.
    for (const it of list) {
      if (it.status !== 'sending') continue;
      it.status = 'stopped';
      for (const t of it.targets!) if (t.status === 'sending') t.status = 'stopped';
    }
    b.out = { key: keep(), list };
    return list;
  };
  const saveSent = (list: BoardItem[]) => { b.out = { key: keep(), list: list.slice(0, 200) }; if (keep()) localStorage.setItem(keep(), JSON.stringify(b.out.list)); };
  const items = () => [...(b.st?.items || []), ...sent()].sort((x, y) => y.at - x.at);
  // A file's address from the shell (weft-board://…) and an MP3's cover, asked once each; null: none (an older shell).
  const media = new Map<string, string | null | Promise<void>>();
  const covers = new Map<string, string | null | Promise<void>>();
  const known = <V>(m: Map<string, V | Promise<void>>, k: string) => { const v = m.get(k); return v instanceof Promise ? undefined : v; };
  function addressOf(id: string, i: number) {
    const k = `${id}/${i}`;
    if (!media.has(k)) media.set(k, api!.call('media', id, i).then((u) => { media.set(k, typeof u === 'string' ? u : null); if (u) render(); }, () => { media.set(k, null); }));
    return known(media, k) ?? null;
  }
  function coverOf(k: string, url: string) {
    if (!covers.has(k)) {
      covers.set(k, readCover(url).then((c) => {
        covers.set(k, c ? URL.createObjectURL(new Blob([c.data.slice()], { type: c.mime })) : null);
        if (c) render();
      }, () => { covers.set(k, null); }));
    }
    return known(covers, k) ?? null;
  }
  /** A picture, a video with its first frame or a player with the MP3's cover, above the file's name. */
  function mediaView(it: BoardItem, f: FileEntry, i: number): Child {
    const kind = (f.done || it.dir === 'out') ? mediaKind(f) : null;
    const url = kind && addressOf(it.id, i);
    if (!url) return null;
    if (kind === 'image') {
      return h('button', { class: 'board-pic', type: 'button', title: T('Otvoriť'), onclick: () => api!.call('open', it.id, i) }, h('img', { src: url, alt: f.name, loading: 'lazy' }));
    }
    if (kind === 'video') return h('video', { class: 'board-video', src: `${url}#t=0.1`, controls: true, preload: 'metadata' });
    const cover = coverOf(`${it.id}/${i}`, url);
    return h('div', { class: 'board-audio' }, cover ? h('img', { class: 'board-cover', src: cover, alt: T('Obal') }) : null,
      h('audio', { src: url, controls: true, preload: 'metadata' }));
  }
  // Contacts picked for the next items; picking is by click only, and a contact whose chat is gone drops out.
  const people = () => contacts().filter((c) => b.people.has(c.room));
  const devices = () => b.st?.devices || [];
  const targets = () => devices().filter((d) => d.default);
  const find = (id: string | null) => items().find((x) => x.id === id);
  const time = (at: number) => new Date(at).toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

  function notify(title: string, body: string, tag: string) {
    if (document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, { body, tag, icon: '/icon.svg' });
      n.onclick = () => { window.desktop?.focus?.(); window.focus(); n.close(); };
      b.notes.set(tag, n);
    } catch { /* no notifications here: the corner window still shows */ }
  }
  const unnotify = (tag: string) => { b.notes.get(tag)?.close(); b.notes.delete(tag); };

  if (api) {
    api.on(((ev: Event) => {
      b.st = ev.state;
      if (ev.type === 'arrived' && !isOpen()) {
        b.pop = ev.item.id;
        const what = ev.item.text != null ? ev.item.text.slice(0, 80) : ev.item.files.map((f) => f.name).join(', ');
        notify(T`Prišlo z ${ev.item.device.alias}`, what, 'weft-board');
      }
      if (ev.type === 'ask') {
        const { device, text } = ev.state.ask!;
        if (text != null) notify(T`${device.alias} posiela text`, T('Prijmi ho vo Wefte.'), 'weft-board-ask');
        else notify(T`${device.alias} posiela súbory`, T('Prijmi ich vo Wefte.'), 'weft-board-ask');
      }
      if (!ev.state.ask) unnotify('weft-board-ask');
      render();
    }) as (ev: unknown) => void);
    api.call('state').then((st) => { b.st ||= st as State; render(); }).catch(() => {});
  }

  /** Text, or files, to the contacts picked: each file, then the text, into each one's Priamo chat. */
  async function toPeople({ files, text }: What, to: Contact[], again: BoardItem | null = null) {
    const list = sent();
    const it = (again || { id: `priamo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, priamo: true, dir: 'out', at: Date.now(),
      ...(text != null ? { text } : { files: [...files!].map((f) => ({ name: f.name, size: f.size })) }), targets: to.map((c) => ({ alias: c.name, room: c.room })) }) as BoardItem & { targets: Target[] };
    const go = it.targets.filter((t) => !again || t.status === 'failed');
    for (const t of go) t.status = 'sending';
    it.status = 'sending';
    if (!again) list.unshift(it);
    saveSent(list);
    render();
    await Promise.all(go.map(async (t) => {
      try { await toChat!(t.room!, { text: text ?? null, files: files ? [...files] : [] }); t.status = 'done'; } catch (err) { t.status = 'failed'; t.error = (err as Error).message; }
    }));
    it.status = it.targets.every((t) => t.status === 'done') ? 'done' : 'failed';
    saveSent(sent());
    render();
  }

  /** Text, or files from a drop, the file picker or Ctrl+V, to the default devices and the contacts picked. */
  async function send({ files, text, fromBox }: What) {
    const to = people();
    if (!targets().length && !to.length) { b.note = T('Najprv vyber zariadenie, kam to pôjde.'); return render(); }
    b.note = '';
    if (to.length) { toPeople({ files, text }, to); if (fromBox) b.text = ''; }
    if (!targets().length) return render();
    try {
      const r = await api!.send({ files: files ? [...files] : [], text }) as { error?: string } | null;
      if (r?.error === 'no-device') b.note = T('Najprv vyber zariadenie, kam to pôjde.');
      else if (r?.error) b.note = T('Nebolo čo poslať.');
      else if (fromBox) b.text = '';
    } catch (err) {
      b.note = T`Neodišlo: ${(err as Error).message}`;
    }
    render();
  }
  const sendText = () => { const text = b.text.trim(); if (text) send({ text, fromBox: true }); };
  function pick() {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
    input.onchange = () => { if (input.files!.length) send({ files: input.files }); };
    input.click();
  }
  const dropped = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer?.files?.length) send({ files: e.dataTransfer.files }); else if (e.dataTransfer?.getData('text')) send({ text: e.dataTransfer.getData('text') }); };

  async function copy(it: BoardItem) {
    try { await navigator.clipboard.writeText(it.text!); b.copied = it.id; } catch { b.note = T('Text sa nedal skopírovať; označ ho a skopíruj sám.'); }
    render();
    setTimeout(() => { if (b.copied === it.id) { b.copied = null; render(); } }, 1200);
  }
  /** The files of an item that can be opened: all that go out, of what came in those that arrived whole. */
  const whole = (it: BoardItem) => (it.files || []).map((_, i) => i).filter((i) => it.dir === 'out' || it.files![i]!.done);
  /** Enter on an item: copy a text, open a file (several: their folder), send again what did not go. */
  function primary(it: BoardItem | undefined): unknown {
    if (!it || BUSY.has(it.status)) return;
    if (it.priamo) {
      if (it.text != null && it.status === 'failed') return toPeople({ text: it.text }, [], it);
      if (it.text != null) return copy(it);
      if (it.status === 'failed') { b.note = T('Súbor pošli kontaktu znova: potiahni ho sem.'); render(); }
      return;
    }
    if (it.text != null && it.dir === 'in') return copy(it);
    if (it.dir === 'out' && !['done'].includes(it.status)) return api!.call('retry', it.id).then((ok) => { if (!ok) { b.note = T('Znova to poslať nejde: súbor už nie je na disku alebo zariadenie bolo zabudnuté.'); render(); } });
    if (it.text != null) return copy(it);
    const can = whole(it);
    if (can.length === 1) return api!.call('open', it.id, can[0]);
    if (can.length) return api!.call('show', it.id, can[0]);
  }
  const primaryLabel = (it: BoardItem) => (it.priamo ? (it.text != null && it.status === 'failed' ? T('Skúsiť znova') : b.copied === it.id ? T('Skopírované') : T('Kopírovať'))
    : it.text != null && (it.dir === 'in' || it.status === 'done') ? (b.copied === it.id ? T('Skopírované') : T('Kopírovať'))
    : it.dir === 'out' && it.status !== 'done' ? T('Skúsiť znova') : whole(it).length === 1 ? T('Otvoriť') : T('Priečinok'));
  /** Delete: off the board; what still goes out (or waits for the device) is stopped. */
  function remove(it: BoardItem | undefined) {
    if (!it || it.status === 'receiving') return;
    const list = items();
    const at = list.indexOf(it);
    b.sel = (list[at + 1] || list[at - 1])?.id || null;
    if (it.priamo) { saveSent(sent().filter((x) => x.id !== it.id)); return render(); }
    api!.call('remove', it.id);
  }

  // ------------------------------------------------------------------ the panel

  /** Only what is wrong with receiving; while it works the head stays quiet (the details are in its title). */
  function trouble() {
    const me = b.st?.me;
    if (!me || (!me.listening && !me.error)) return T('Spúšťam LocalSend…'); // the first scan is still looking for Tailscale
    if (!me.listening && me.error === 'no-tailnet') return T('Tailscale na tomto počítači nebeží, takže nič neprijme. Zapni ho alebo „Aj v miestnej sieti“.');
    if (!me.listening) return me.error === 'port' ? T('Porty 53318 až 53321 sú obsadené, takže nič neprijme.') : T`Neprijíma: ${me.error}`;
    // 53317 stays the LocalSend app's on this computer; 53318 is the board's own.
    if (me.port !== 53318) return T`Prijíma na porte ${me.port} (53318 má iná appka): v LocalSende pridaj tento počítač ručne.`;
    return null;
  }
  function about() {
    const me = b.st?.me;
    if (!me?.listening) return null;
    return [!me.lan ? T('Prijíma cez Tailscale') : me.tailnet ? T('Prijíma cez Tailscale aj v miestnej sieti') : T('Prijíma len v miestnej sieti (Tailscale na tomto počítači nebeží)'),
      T`súbory ukladá do ${me.dir}`].join(', ');
  }

  function deviceChip(d: Device) {
    const seen = d.online ? T('dostupné') : T`naposledy ${time(d.seen)}`;
    return h('button', {
      class: `chip board-dev${d.default ? ' on' : ''}`, type: 'button', 'aria-pressed': String(!!d.default), 'data-key': `dev:${d.fingerprint}`,
      title: `${d.default ? T('Pôjde sem. Klik: už nie.') : T('Klik: posielať aj sem.')} ${d.via === 'tailnet' ? 'Tailscale' : T('miestna sieť')}, ${d.ip}, ${seen}`,
      onclick: () => api!.call('default', d.fingerprint, !d.default),
    }, d.default ? icon('check') : null, h('span', {}, d.alias), h('small', {}, d.online ? '' : T('mimo')));
  }

  function contactChip(c: Contact) {
    const on = b.people.has(c.room);
    return h('button', {
      class: `chip board-dev${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), 'data-key': `priamo:${c.room}`,
      title: on ? T('Pôjde aj tomuto kontaktu cez Priamo. Klik: už nie.') : T('Klik: poslať aj tomuto kontaktu cez Priamo, do vášho chatu.'),
      onclick: () => { if (on) b.people.delete(c.room); else b.people.add(c.room); render(); },
    }, icon(on ? 'check' : 'user'), h('span', {}, c.name));
  }

  const hour = (at: number) => new Date(at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  /** The day an item belongs to, as the list's heading: Dnes, Včera or the date. */
  function dayOf(at: number) {
    const d = new Date(at), today = new Date();
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
    if (days === 0) return T('Dnes');
    if (days === 1) return T('Včera');
    return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
  }

  /** The files of an item: pictures and videos side by side as tiles, songs and other files a line each; under each
   *  its name (one line, cut) and size, a click on the name opens it. */
  function filesView(it: BoardItem) {
    const list = it.files || [];
    const openable = (f: FileEntry) => !it.priamo && (f.done || it.dir === 'out');
    const name = (f: FileEntry, i: number) => (openable(f)
      ? h('button', { class: 'linkbtn board-name', type: 'button', title: T`${f.name}: otvoriť`, onclick: () => api!.call('open', it.id, i) }, f.name)
      : h('span', { class: 'board-name', title: f.name }, f.name));
    const caption = (f: FileEntry, i: number) => h('div', { class: 'board-cap' }, name(f, i), h('small', {}, size(f.size)));
    return h('ul', { class: 'board-files' }, list.slice(0, 8).map((f, i) => {
      const media = it.priamo ? null : mediaView(it, f, i);
      const kind = media ? mediaKind(f) : null;
      if (kind === 'image' || kind === 'video') return h('li', { class: 'board-tile' }, media, caption(f, i));
      if (kind === 'audio') return h('li', { class: 'board-file' }, media, caption(f, i));
      return h('li', { class: 'board-file' }, icon('file'), caption(f, i));
    }), list.length > 8 ? h('li', { class: 'board-file' }, h('small', {}, T`a ďalších ${list.length - 8}`)) : null);
  }

  /** Under the content one quiet line: which way, from or to whom, the hour; a state only when it is not plain done.
   *  The item's buttons end the same line (a long state pushes them under it), so shown they cover nothing. */
  const byline = (dir: 'in' | 'out', who: string, at: number, state: string, bad: boolean, title: string | null, acts: Child) =>
    h('div', { class: 'board-foot' },
      h('div', { class: `board-by${bad ? ' err' : ''}`, title },
        icon(dir === 'in' ? 'arrow-down' : 'arrow-up'), h('b', {}, who), h('time', {}, hour(at)), state ? h('span', {}, state) : null),
      acts);

  function itemRow(it: BoardItem): Child {
    if (it.priamo) return priamoRow(it as BoardItem & { targets: Target[]; files: FileEntry[] });
    const who = it.dir === 'in' ? it.device?.alias || '?' : (it.targets || []).map((t) => t.alias).join(', ');
    const busy = BUSY.has(it.status);
    const flowing = it.status === 'receiving' || (it.status === 'sending' && (it.targets || []).some((t) => t.status === 'sending'));
    const bad = it.dir === 'out' ? !['done', 'sending'].includes(it.status) : ['partial', 'stopped', 'cancelled'].includes(it.status);
    const state = it.status === 'done' ? '' : statusText(it);
    return h('div', {
      class: `board-item${b.sel === it.id ? ' sel' : ''}`, 'data-key': it.id, role: 'option', 'aria-selected': String(b.sel === it.id),
      onclick: (e: MouseEvent) => { if (!(e.target as Element).closest('button, a, video, audio')) { b.sel = it.id; render(); } },
      ondblclick: (e: MouseEvent) => { if (!(e.target as Element).closest('button, a, video, audio')) primary(it); },
    },
    h('div', { class: 'board-what' },
      it.text != null
        ? h('p', { class: 'board-text' }, LINK.test(it.text.trim()) ? h('a', { href: it.text.trim(), target: '_blank', rel: 'noreferrer' }, it.text.trim()) : it.text)
        : filesView(it),
      flowing ? h('progress', { max: it.total || 1, value: it.got || 0 }) : null,
      byline(it.dir, who, it.at, state || '', bad, time(it.at), h('div', { class: 'board-acts' },
      busy || (it.text == null && !whole(it).length) ? null : h('button', { class: 'ghost', type: 'button', onclick: () => primary(it) }, primaryLabel(it)),
      it.files && it.dir === 'in' && !busy && whole(it).length === 1 ? h('button', { class: 'ghost', type: 'button', onclick: () => api!.call('show', it.id, whole(it)[0]) }, T('Priečinok')) : null,
      it.status === 'sending' ? h('button', { class: 'ghost', type: 'button', title: T('Prestať posielať a zmazať z nástenky'), onclick: () => remove(it) }, icon('close'), T('Zrušiť'))
        : busy ? null : h('button', { class: 'ghost', type: 'button', title: T('Zmazať z nástenky (súbor na disku ostane)'), 'aria-label': T('Zmazať z nástenky'), onclick: () => remove(it) }, icon('trash'), T('Zmazať'))))));
  }

  /** An item that went to contacts through Priamo: what it was, to whom, and whether their chats took it. */
  function priamoRow(it: BoardItem & { targets: Target[]; files: FileEntry[] }): Child {
    const one = (s: string | undefined) => (({ done: T('odišlo cez Priamo'), failed: T('neodišlo'), sending: T('posiela sa'), stopped: T('prerušené, pozri chat') } as Record<string, string>)[s!] || s);
    const status = it.targets.length > 1 && new Set(it.targets.map((t) => t.status)).size > 1
      ? it.targets.map((t) => `${t.alias}: ${one(t.status)}`).join(', ') : it.status === 'done' ? '' : one(it.status);
    const why = it.targets.find((t) => t.error)?.error;
    return h('div', {
      class: `board-item${b.sel === it.id ? ' sel' : ''}`, 'data-key': it.id, role: 'option', 'aria-selected': String(b.sel === it.id),
      onclick: (e: MouseEvent) => { if (!(e.target as Element).closest('button, a')) { b.sel = it.id; render(); } },
      ondblclick: (e: MouseEvent) => { if (!(e.target as Element).closest('button, a')) primary(it); },
    },
    h('div', { class: 'board-what' },
      it.text != null ? h('p', { class: 'board-text' }, it.text) : filesView(it),
      byline('out', it.targets.map((t) => t.alias).join(', '), it.at, status || '', ['failed', 'stopped'].includes(it.status),
        `${T('cez Priamo')}, ${time(it.at)}${why ? `: ${why}` : ''}`, h('div', { class: 'board-acts' },
      it.status === 'sending' || it.text == null ? null : h('button', { class: 'ghost', type: 'button', onclick: () => primary(it) }, primaryLabel(it)),
      it.status === 'sending' ? null : h('button', { class: 'ghost', type: 'button', title: T('Zmazať z nástenky (v chate správa ostane)'), 'aria-label': T('Zmazať z nástenky'), onclick: () => remove(it) }, icon('trash'), T('Zmazať'))))));
  }

  /** The list with a heading where the day changes. */
  function listed(list: BoardItem[]) {
    const out: Child[] = [];
    let day = '';
    for (const it of list) {
      const d = dayOf(it.at);
      if (d !== day) out.push(h('div', { class: 'board-day', role: 'presentation', 'data-key': `day:${d}` }, d));
      day = d;
      out.push(itemRow(it));
    }
    return out;
  }

  function view() {
    if (!api) return h('div', { class: 'board' }, h('h2', {}, T('Nástenka')), h('p', {}, T('Nástenka posiela cez LocalSend, a to vie len desktopová appka Weft.')));
    const shown = devices().filter((d) => d.default || d.online);
    const mates = toChat ? contacts() : [];
    const problem = trouble();
    const list = items();
    return h('div', { class: 'board', ondragover: (e: DragEvent) => e.preventDefault(), ondrop: dropped },
      h('h2', { title: about() }, T('Nástenka')),
      problem ? h('p', { class: 'board-status err', role: 'status' }, problem) : null,
      h('div', { class: 'board-send' },
        h('textarea', {
          rows: 2, value: b.text, 'data-root': '__boardText', 'aria-label': T('Text alebo odkaz na poslanie'),
          placeholder: T('Text, odkaz alebo súbor (potiahni, Ctrl+V)'),
          oninput: (e: InputEvent) => { b.text = (e.target as HTMLTextAreaElement).value; },
          onkeydown: (e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
            // ↓ in the empty box goes down to the list (as in a chat); ↑ from its first item comes back.
            if (e.key === 'ArrowDown' && !e.currentTarget.value && list.length) { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur(); select(b.sel && find(b.sel) ? b.sel : list[0]!.id); }
          },
        }),
        h('div', { class: 'board-to' },
          h('span', { class: 'board-label' }, T('Komu:')),
          shown.map(deviceChip),
          mates.map(contactChip),
          shown.length || mates.length ? null : h('small', { title: T('Zapni LocalSend v mobile alebo na inom počítači (cez Tailscale, alebo v tej istej sieti s „Aj v miestnej sieti“) a daj Hľadať.') },
            T('Nikto. Zapni LocalSend a daj Hľadať.')),
          h('button', { class: 'ghost', type: 'button', onclick: () => api.call('scan') }, icon('search'), T('Hľadať'))),
        h('div', { class: 'board-row' },
          h('label', { class: 'board-lan', title: T('Nájde LocalSend aj v sieti, kde nie je Tailscale (doma, v škole). Súbory od zariadení mimo Tailscale čakajú na Prijať.') },
            h('input', { type: 'checkbox', checked: !!b.st?.me?.lan, onchange: (e: Event & { currentTarget: HTMLInputElement }) => api.call('lan', e.currentTarget.checked) }), T('Aj v miestnej sieti')),
          h('button', { class: 'ghost', type: 'button', onclick: pick }, icon('plus'), T('Súbory')),
          h('button', { class: 'primary', type: 'button', onclick: sendText }, T('Poslať'))),
        b.note ? h('div', { class: 'err', role: 'alert' }, b.note) : null),
      h('div', { class: 'board-items', role: 'listbox', 'aria-label': T('Na nástenke'), 'data-scroll': 'board' },
        list.length ? listed(list) : h('p', { class: 'board-empty' }, T('Zatiaľ nič. Čo pošleš alebo príde, ostane tu, kým to nezmažeš.'))),
      list.length ? h('p', { class: 'board-keys' }, h('kbd', {}, '↑ ↓'), T('vyber'), h('kbd', {}, 'Enter'), T('otvor'), h('kbd', {}, 'Delete'), T('zmaž')) : null);
  }

  function select(id: string) {
    b.sel = id;
    render();
    document.querySelector(`.board-item[data-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  /** Ctrl+V on the open board: files (a screenshot, files copied in the file manager) go at once; text goes into the
   *  text box as usual. Copied text that also carries a picture of itself stays text. */
  function paste(e: ClipboardEvent) {
    const data = e.clipboardData;
    if (!api || !data?.files?.length || data.types.includes('text/plain')) return;
    e.preventDefault();
    send({ files: data.files });
  }

  /** The panel's keys while its text box does not have them. */
  function key(e: KeyboardEvent) {
    if (!api || /^(input|textarea|select)$/i.test(document.activeElement?.tagName || '') || e.ctrlKey || e.metaKey || e.altKey) return false;
    const list = items();
    const at = list.findIndex((x) => x.id === b.sel);
    if (e.key === 'ArrowUp' && at <= 0) { document.querySelector<HTMLElement>('[data-root="__boardText"]')?.focus(); return true; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = list[Math.max(0, Math.min(list.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) select(next.id);
      return true;
    }
    if (e.key === 'Enter' && !document.activeElement?.matches('button, a')) { primary(find(b.sel)); return true; }
    if (e.key === 'Delete') { remove(find(b.sel)); return true; }
    return false;
  }

  // ------------------------------------------------------------------ the corner window

  /** An arrival while the board is closed, or files or text from outside the tailnet that wait for Prijať. */
  function popView() {
    const ask = b.st?.ask;
    if (ask) {
      if (b.askShown?.id !== ask.id) b.askShown = { id: ask.id, at: Date.now() };
      const text = ask.text != null;
      return h('div', { class: 'codepop boardpop', role: 'alertdialog', 'aria-label': text ? T('Prijať text') : T('Prijať súbory'), 'data-key': `ask:${ask.id}` },
        h('div', { class: 'codepop-head' },
          h('span', {}, h('b', {}, text ? T`${ask.device.alias} posiela text` : T`${ask.device.alias} posiela súbory: ${ask.count} (${size(ask.size)})`),
            text ? null : h('small', {}, ask.names.join(', ')), h('small', {}, T('Mimo Tailscale, z miestnej siete.')))),
        text ? h('p', { class: 'board-text boardpop-text' }, ask.text) : null,
        h('div', { class: 'board-row' },
          h('button', { class: 'ghost', type: 'button', onclick: () => api!.call('respond', ask.id, false) }, T('Odmietnuť (Esc)')),
          h('button', { class: 'primary', type: 'button', onclick: () => api!.call('respond', ask.id, true) }, T('Prijať (Enter)'))));
    }
    const it = b.pop && !isOpen() ? find(b.pop) : null;
    if (!it) return null;
    return h('div', { class: 'codepop boardpop', role: 'alertdialog', 'aria-label': T('Prišlo na nástenku'), 'data-key': `board:${it.id}` },
      h('div', { class: 'codepop-head' },
        h('span', {}, h('b', {}, T`Z ${it.device?.alias || '?'}`),
          it.text != null ? null : h('small', {}, whole(it).map((i) => it.files![i]!.name).join(', '))),
        h('button', { class: 'ghost', title: T('Zavrieť (Esc)'), onclick: closePop }, icon('close'), T('Zavrieť'))),
      it.text != null ? h('p', { class: 'board-text boardpop-text' }, it.text) : popPics(it),
      h('div', { class: 'board-row' },
        h('button', { class: 'ghost', type: 'button', onclick: () => { closePop(); open(); } }, T('Nástenka (Ctrl+B)')),
        h('button', { class: 'primary', type: 'button', onclick: () => popPrimary(it) }, `${primaryLabel(it)} (Enter)`)));
  }
  /** What came, as pictures: its photos (up to four) or a song's cover; nothing for other files. */
  function popPics(it: BoardItem): Child {
    const pics = whole(it).map((i) => {
      const f = it.files![i]!, kind = mediaKind(f), url = kind === 'image' || kind === 'audio' ? addressOf(it.id, i) : null;
      return url && (kind === 'image' ? url : coverOf(`${it.id}/${i}`, url));
    }).filter((u): u is string => !!u).slice(0, 4);
    return pics.length ? h('div', { class: 'boardpop-pics' }, pics.map((src) => h('img', { src, alt: '' }))) : null;
  }
  function closePop() { b.pop = null; unnotify('weft-board'); render(); }
  function popPrimary(it: BoardItem) {
    primary(it);
    if (it.text != null) setTimeout(() => { if (b.pop === it.id) closePop(); }, 900); else closePop();
  }
  /** Enter and Esc for the corner window while nothing else has the keyboard (as the Gmail code's). Enter takes what a
   *  stranger sends only once the question has been in sight for a second, so an Enter meant for the inbox never does. */
  function popKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    const free = !document.activeElement || document.activeElement === document.body;
    const ask = b.st?.ask;
    const it = !ask && b.pop && !isOpen() ? find(b.pop) : null;
    if (!ask && !it) return false;
    if (e.key === 'Enter' && free) {
      if (ask && !(b.askShown?.id === ask.id && Date.now() - b.askShown.at >= ASK_SEEN_MS)) return false;
      e.preventDefault();
      if (ask) api!.call('respond', ask.id, true); else popPrimary(it!);
      return true;
    }
    if (e.key === 'Escape') { e.preventDefault(); if (ask) api!.call('respond', ask.id, false); else closePop(); return true; }
    return false;
  }
  const popShown = () => !!(b.st?.ask || (b.pop && !isOpen() && find(b.pop)));

  return { available: !!api, items, pick: select, view, key, paste, popView, popKey, popShown, entered: () => { b.pop = null; unnotify('weft-board'); if (api) api.call('scan'); } };
}
