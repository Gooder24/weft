import { perDraw } from '../keep.ts';
import { LOCALE, T, LANG, setLang } from '../i18n.ts';
import type { Child, LinkApp, Login, Overlay, Room } from '../types.ts';
import type { LookPerson } from './all.ts';
import { icon } from '../icons.ts';
import { msPresenceRows, msChannelRows, discordStrangers, mirrorSettings, locationSettings, isMarked, sk, ringRow, timeFormatRow, snoozeSettings, BATCH_MODES, INBOX_EXTRAS, deviceHoldsAll, LINKS, MAIL_APPS, S, TYPING, appOf, autoMergeSoon, batchPrefs, batchTarget, bcSettings, canMerge, codeModeSelect, dc, discordServers, dismissHint, dmPartner, entryOf, feed, files, filesCount, filesOn, fileSize, groupOf, h, inboxExtras, isChat, mailWorkKey, mergeChats, mergeData, mergeHints, mergeIndex, mergeKey, mergedTitle, netKey, nickOf, offered, openOverlay, openableAcct, parseTime, persistDrafts, prov, putAccount, readingWindow, rec, refreshArchiveChats, render, resultRow, roomTitle, saveBatches, setFilesOn, saveMerges, setWork, signInAgain, signedOut, startLink, typingOn, typingStop, unlink, windowMinutes, windowsLeft, windowsWord, workMails, workNets, workPeople, workRooms, feedOpensMessages, kept, keptCount, refresh, lookSheet, bgClass, lookClassesOf, hexClass, lookShapeClass, mailSending } from './all.ts';
// ------------------------------------------------------------------ moving over from Beeper Desktop
// Beeper: the pieces sent (a File's slice or the desktop copy's bytes), the archive's answers and the page's state.
type BeeperPiece = Blob | ArrayBuffer | Uint8Array | string;
type BeeperFile = { name: string; size: number; read: (offset: number, length: number) => BeeperPiece | Promise<BeeperPiece> };
type BeeperNet = { chats?: number; new?: number; oldest?: number | string; archive_bytes?: number };
/** The archive's answers (plan, import, upload) and the count the page shows: one shape, every field optional. */
type BeeperReply = { networks?: Record<string, BeeperNet>; media_wanted?: [string, number][]; added_messages?: number; media_copied?: number; media_bytes?: number; error?: string; upload?: string; size?: number };
type BeeperError = Error & { status?: number; out?: BeeperReply };
/** What the desktop app's beeperFind gives (its typing in desktop.d.ts lacks found and running). */
type BeeperFind = { found: boolean; running?: boolean; files: Record<string, number> };
type BeeperMedia = { wanted: number; bytes: number; files: BeeperFile[] };
type BeeperState = { phase: string; progress: number; report: BeeperReply | null; upload: string | null | undefined; error: string; run: number; media: BeeperMedia | null; withMedia: boolean };
type MergeGroup = NonNullable<ReturnType<typeof groupOf>>;
type MergePair = [ReturnType<typeof groupOf>, Room, ReturnType<typeof mergeHints>[number]];
type LookData = { mode?: string; people?: Record<string, LookPerson> };
/** A person's look in a room: colour and shape, and where it stands in the placement (roomLooks). hex: a colour of
 *  Karchi's own (54-look-custom.ts), radius: corners of his own; such a look is never moved by the placement. */
type Look = { color: number; hex?: string; shape: number; radius?: number | null; pickedColor: boolean; pickedShape: boolean; fixedColor: boolean; pick: number; pickColor: number; pickShape: number; slot: number | null };
type LookKeys = { idx: ReturnType<typeof mergeIndex> | null; sig: string; channels: unknown; map: Map<string, string>; dm: Set<string> };
type LookMemo = { data: LookData; keys: LookKeys; version: number; size: number; looks: Map<string, string> };
type MsChoice = { id: string; name: string; on: boolean; admin?: boolean; work?: boolean };
type MsMissing = { feature: string; what?: string };
type MsLogin = { id: string; name: string; error?: string; missing?: MsMissing[] };
type MsConsent = { choices?: MsChoice[]; logins: MsLogin[]; admin_url?: string; stale?: boolean; failed?: boolean };
/** A row of S.msConsent: the bridge's answer, loading, or null when it does not answer. */
type MsRow = MsConsent | 'loading' | null;
/** A workPeople/workRooms/workNets/workMails entry: its id and the name the Work list keeps. */
type WorkEntry = [string, { name: string }];

/* Settings → Účty → „Prejsť z Beeperu“: Beeper Desktop's index.db goes to the archive in pieces
 * (server/archive/beeper.ts), which first only counts what would come (`main.ts beeper --dry-run`) and
 * imports on „Preniesť“. The count names the photos and files of Beeper's media cache the new messages show
 * (media_wanted); with „Aj fotky a súbory“ those go along before the import. The desktop app finds Beeper's folder
 * and its cache itself (desktop/main.js beeper-find, beeper-media); a browser picks index.db and then the media folder.
 * Nothing in Beeper changes, and sign-ins are not taken over: networks are connected in Weft as usual. */
export const BEEPER_PIECE = 16 << 20;
// run: each find, pick and cancel starts a new one; a flow whose run is gone stops at its next step (and forgets its upload).
// media: the wanted files found ({ files, bytes, wanted }), withMedia: whether they go along.
export const bp: BeeperState = { phase: 'idle', progress: 0, report: null, upload: null, error: '', run: 0, media: null, withMedia: true };
export const bpSet = (patch: Partial<BeeperState>) => { Object.assign(bp, patch); render(); };
export const bpCount = (n: number | undefined) => (n || 0).toLocaleString(LOCALE);

/** Each file as { name, size, read(offset, length) } from the desktop app's copy or from picked files. */
export async function beeperFind() {
  const run = ++bp.run;
  bpSet({ phase: 'finding', error: '' });
  try {
    const got = (await window.desktop!.beeperFind()) as BeeperFind;
    if (run !== bp.run) return;
    if (!got.found) return bpSet({ phase: 'notfound' });
    if (got.running) return bpSet({ phase: 'running' });
    beeperSend(run, Object.entries(got.files).map(([name, size]) => ({ name, size, read: (o: number, n: number) => window.desktop!.beeperPiece(name, o, n) })));
  } catch (e) { if (run === bp.run) bpSet({ phase: 'error', error: (e as Error).message }); }
}
export function beeperPick(list: Iterable<File>) {
  const files = [...list];
  const index = files.find((f) => !f.name.endsWith('-wal'));
  const wal = files.find((f) => f.name.endsWith('-wal'));
  if (!index) return bpSet({ phase: 'error', error: T('Vyber súbor index.db.') });
  beeperSend(++bp.run, ([index, wal].filter(Boolean) as File[]).map((f, i) => ({ name: i ? 'index.db-wal' : 'index.db', size: f.size, read: (o: number, n: number) => f.slice(o, o + n) })));
}

/** The browser's media folder (Beeper's media/local.beeper.com, or a folder above it): only the files the count wants. */
export function beeperPickMedia(list: Iterable<File>) {
  const wanted = new Set((bp.report?.media_wanted || []).map(([id]) => id));
  // Only files right inside a folder named local.beeper.com (not „local.beeper.com.backup“ or one deeper).
  const files = [...list].filter((f) => wanted.has(f.name) && f.size > 0 && (f.webkitRelativePath || '').split('/').at(-2) === 'local.beeper.com');
  bpSet({ withMedia: true, media: { wanted: wanted.size, bytes: files.reduce((n, f) => n + f.size, 0),
    files: files.map((f) => ({ name: `media/${f.name}`, size: f.size, read: (o: number, n: number) => f.slice(o, o + n) })) } });
}

export async function beeperCall(path: string, body: BodyInit, query?: URLSearchParams | string): Promise<BeeperReply> {
  const res = await fetch(`/_archive/beeper/${path}${query ? `?${query}` : ''}`, {
    method: 'POST', body, headers: { Authorization: `Bearer ${S.token}`, 'Content-Type': query ? 'application/octet-stream' : 'application/json' },
  });
  const out: BeeperReply = await res.json().catch(() => ({}));
  const said = ({ "not Beeper's index.db": T('Toto nie je index.db z Beeperu.'), 'another count or import is running': T('Ešte dobieha predchádzajúce počítanie. Skús to o chvíľu znova.'),
    'the import ran out of memory': T('Serveru na tento Beeper nestačila pamäť.'), "the server's disk is nearly full": T('Na serveri už nie je dosť miesta.') } as Record<string, string>)[out.error as string]; // i18n-ignore: the archive's error keys
  if (!res.ok) throw Object.assign(new Error(said || out.error || T`archív odpovedal ${res.status}`), { status: res.status, out });
  return out;
}

export const beeperForget = (upload: string | null | undefined) => { if (upload) beeperCall('forget', JSON.stringify({ upload })).catch(() => {}); };

/** Sends the files in pieces into the upload (a new one without it); false when the run was cancelled meanwhile. */
export async function beeperPieces(run: number, files: BeeperFile[], upload: string | null | undefined): Promise<boolean> {
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  let sent = 0;
  for (const f of files) {
    for (let offset = 0; offset < f.size;) {
      const query = new URLSearchParams({ file: f.name, offset: String(offset), ...(upload ? { upload } : {}) });
      const piece = await f.read(offset, Math.min(BEEPER_PIECE, f.size - offset));
      if (run !== bp.run) return false; // an upload made before is bp.upload, which beeperCancel forgot
      const known = upload;
      let size: number;
      try {
        const got = await beeperCall('upload', piece as BodyInit, query);
        upload = got.upload; size = got.size!;
      } catch (e) {
        if (!((e as BeeperError).status === 409 && Number.isSafeInteger((e as BeeperError).out?.size))) throw e;
        size = (e as BeeperError).out!.size!; // the archive has more of this file already (a retry): go on from there
      }
      // Cancelled while this piece was on its way: a new upload exists only now, so forget it here.
      if (run !== bp.run) { if (!known) beeperForget(upload); return false; }
      bp.upload = upload;
      sent += Math.max(0, size - offset);
      offset = size;
      bpSet({ progress: sent / total });
    }
  }
  return true;
}

export async function beeperSend(run: number, files: BeeperFile[]) {
  bpSet({ phase: 'sending', progress: 0, report: null, upload: null, media: null, withMedia: true });
  try {
    if (!await beeperPieces(run, files, null)) return;
    window.desktop?.beeperDone?.(); // the copy of index.db; Beeper's media cache can still be read
    bpSet({ phase: 'counting' });
    const report = await beeperCall('plan', JSON.stringify({ upload: bp.upload }));
    if (run !== bp.run) return;
    const wanted = report.media_wanted || [];
    // The desktop app looks the wanted files up in Beeper's cache; a browser asks for the media folder on the plan.
    if (wanted.length && window.desktop?.beeperMedia) {
      const found = Object.entries(await window.desktop.beeperMedia(wanted.map(([id]) => id)));
      if (run !== bp.run) return;
      bp.media = { wanted: wanted.length, bytes: found.reduce((n, [, size]) => n + size, 0),
        files: found.map(([id, size]) => ({ name: `media/${id}`, size, read: (o: number, n: number) => window.desktop!.beeperPiece(`media/${id}`, o, n) })) };
    }
    bpSet({ phase: 'ready', report });
  } catch (e) {
    window.desktop?.beeperDone?.();
    if (run === bp.run) bpSet({ phase: 'error', error: (e as Error).message }); // cancelled: beeperCancel forgot the upload
  }
}

export async function beeperImport() {
  const run = ++bp.run;
  try {
    const media = bp.withMedia ? bp.media?.files || [] : [];
    if (media.length) {
      bpSet({ phase: 'sendingMedia', progress: 0 });
      if (!await beeperPieces(run, media, bp.upload)) return;
    }
    bpSet({ phase: 'importing' });
    const report = await beeperCall('import', JSON.stringify({ upload: bp.upload }));
    if (run !== bp.run) return;
    bpSet({ phase: 'done', report, upload: null });
    refreshArchiveChats(true); // the list of old conversations has Beeper's own chats now
  } catch (e) { if (run === bp.run) bpSet({ phase: 'error', error: (e as Error).message }); }
}

export function beeperCancel() {
  const upload = bp.upload;
  bp.run++;
  window.desktop?.beeperDone?.();
  bpSet({ phase: 'idle', upload: null, report: null, progress: 0, error: '', media: null, withMedia: true });
  beeperForget(upload);
}

export const BEEPER_NETS: Record<string, string> = { messenger: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp', discord: 'Discord', beeper: 'Beeper', sms: 'SMS', imessage: 'iMessage', linkedin: 'LinkedIn' };
/** What the import would add (plan) or added (import), per network. */
export function beeperTable(report: BeeperReply) {
  const nets = Object.entries(report.networks || {}).filter(([, n]) => n.chats);
  const sum = (k: 'chats' | 'new' | 'archive_bytes') => nets.reduce((a, [, n]) => a + (n[k] || 0), 0);
  const since = (ts: number | string | undefined) => (ts ? new Date(ts).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }) : '');
  return h('table', { class: 'bptable' },
    h('thead', {}, h('tr', {}, h('th', {}, T('Sieť')), h('th', {}, T('Chatov')), h('th', {}, T('Pribudne správ')), h('th', {}, T('Najstaršia')), h('th', {}, T('Miesto')))),
    h('tbody', {}, nets.map(([id, n]) => h('tr', {},
      h('td', {}, BEEPER_NETS[id] || id[0]!.toUpperCase() + id.slice(1)), h('td', {}, bpCount(n.chats)), h('td', {}, bpCount(n.new || 0)), h('td', {}, since(n.oldest)),
      h('td', {}, n.archive_bytes ? fileSize(n.archive_bytes) : '')))),
    h('tfoot', {}, h('tr', {}, h('td', {}, T('Spolu')), h('td', {}, bpCount(sum('chats'))), h('td', {}, bpCount(sum('new'))), h('td', {}),
      h('td', {}, sum('archive_bytes') ? fileSize(sum('archive_bytes')) : ''))));
}

export function beeperSettings() {
  if (!S.archiveAt && bp.phase === 'idle') return null; // no archive here, or it belongs to another account of the server
  const desktop = !!window.desktop?.beeperFind;
  // A button opens the hidden picker beside it (a label around it is never reached by Tab).
  const opens = (e: Event) => ((e.currentTarget as HTMLElement).nextElementSibling as HTMLElement).click();
  const pick = [h('button', { class: 'ghost bppick', type: 'button', onclick: opens }, icon('file'), T('Vybrať index.db')),
    h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: Event) => { const files = (e.target as HTMLInputElement).files; beeperPick(files!); (e.target as HTMLInputElement).value = ''; } })];
  const where = h('p', { class: 'hint' }, T('Beeper Desktop ho má v priečinku BeeperTexts: na Linuxe ~/.config/BeeperTexts, na Windowse BeeperTexts v %APPDATA%, na Macu ~/Library/Application Support/BeeperTexts. Najprv Beeper zavri. Ak je vedľa neho index.db-wal, vyber oba.'));
  const cancel = h('button', { class: 'ghost', type: 'button', onclick: beeperCancel }, T('Zrušiť'));
  const body = ({
    idle: () => [desktop ? h('button', { class: 'primary', type: 'button', onclick: beeperFind }, T('Nájsť Beeper')) : [pick, where]],
    finding: () => h('p', { class: 'hint' }, T('Hľadám Beeper…')),
    running: () => [h('p', { class: 'hint' }, T('Beeper je otvorený. Zavri ho celý (aj ikonu v lište), aby boli uložené aj posledné správy.')),
      h('button', { class: 'primary', type: 'button', onclick: beeperFind }, T('Skúsiť znova'))],
    notfound: () => [h('p', { class: 'hint' }, T('Na tomto počítači Beeper Desktop nie je. Ak ho máš na inom, skopíruj odtiaľ index.db.')), pick, where],
    sending: () => [h('p', { class: 'hint' }, T`Posielam históriu do Weftu… ${Math.floor(bp.progress * 100)} %`), cancel],
    counting: () => [h('p', { class: 'hint' }, T('Počítam, čo pribudne…')), cancel],
    ready: () => {
      const added = Object.values(bp.report!.networks || {}).reduce((a, n) => a + (n.new || 0), 0);
      const wanted = bp.report!.media_wanted || [];
      const m = bp.media;
      const withMedia = bp.withMedia && (m?.files.length as number) > 0;
      // Photos and files: a switch once some were found, else where to find them (a browser) or that Beeper has none.
      const media = !wanted.length ? null : m?.files.length ? sk.toggle({ label: T`Aj fotky a súbory: ${bpCount(m.files.length)}, ${fileSize(m.bytes)}`, on: bp.withMedia, change: (on) => bpSet({ withMedia: on }),
        note: m.files.length < m.wanted
          ? T`Beeper má uložené ${bpCount(m.files.length)} z ${bpCount(m.wanted)}; pri ostatných bude vo Wefte napísané, čo tam bolo.`
          : T('Beeper ich má uložené všetky.') })
        : desktop ? h('p', { class: 'hint' }, T('Fotky a súbory týchto správ Beeper uložené nemá; vo Wefte bude pri správe napísané, čo tam bolo.'))
          : [h('button', { class: 'ghost bppick', type: 'button', onclick: opens }, icon('images'), T('Pridať fotky a súbory')),
            h('input', { type: 'file', webkitdirectory: true, hidden: true, onchange: (e: Event) => { const files = (e.target as HTMLInputElement).files; beeperPickMedia(files!); (e.target as HTMLInputElement).value = ''; } }),
          h('p', { class: 'hint' }, m ? T`V tomto priečinku nie je ani jeden z ${bpCount(wanted.length)} súborov. Vyber priečinok media v BeeperTexts.`
            : T`Správy ukazujú ${bpCount(wanted.length)} fotiek a súborov. Ak ich chceš preniesť, vyber priečinok media v priečinku BeeperTexts; pošlú sa len tieto.`)];
      return [beeperTable(bp.report!), media,
        h('p', { class: 'hint' }, added
          ? [T('Správy, ktoré Weft už má, sa nepridajú. Chat padne do tej istej miestnosti, kde už vo Wefte píšeš; chaty sietí, ktoré Weft nemá, budú medzi starými konverzáciami. Pred zápisom sa archív zálohuje.'), ' ',
            withMedia ? T('Fotky a súbory budú pri správach.') : T('Fotky a súbory ostanú v Beeperi, vo Wefte bude pri správe napísané, čo tam bolo.')]
          : withMedia ? T('Správy už vo Wefte sú, prenesú sa k nim fotky a súbory.') : T('Weft už má všetko, čo je v tomto Beeperi.')),
        h('div', { class: 'row' }, added || withMedia ? h('button', { class: 'primary', type: 'button', onclick: beeperImport }, T('Preniesť')) : null, cancel)];
    },
    sendingMedia: () => [h('p', { class: 'hint' }, T`Posielam fotky a súbory… ${Math.floor(bp.progress * 100)} %`), cancel],
    importing: () => h('p', { class: 'hint' }, T('Prenášam…')),
    done: () => [h('p', { class: 'hint' }, T`Hotovo: pribudlo ${bpCount(bp.report!.added_messages || 0)} správ. Beeper môžeš nechať tak, Weft ho už nepotrebuje.`),
      bp.report!.media_copied ? h('p', { class: 'hint' }, T`Fotky a súbory: ${bpCount(bp.report!.media_copied)}, ${fileSize(bp.report!.media_bytes || 0)}.`) : null,
      h('button', { class: 'ghost', type: 'button', onclick: () => bpSet({ phase: 'idle', report: null }) }, T('Zavrieť'))],
    error: () => [h('p', { class: 'hint warn' }, bp.error), h('button', { class: 'primary', type: 'button', onclick: beeperCancel }, T('Skúsiť znova'))],
  } as Record<string, () => Child>)[bp.phase]!();
  if (bp.phase !== 'idle') sk.open('beeper'); // a move under way stays in sight
  return sk.section(T('Prejsť z Beeperu'),
    sk.more({ id: 'beeper', label: T('Preniesť históriu z Beeper Desktopu'), note: T('Najprv ukáže, čo pribudne; v Beeperi nič nezmení.') }, () => [
      h('p', {}, T('Siete pripoj vo Wefte vyššie, prihlásenia sa z Beeperu neprenášajú.')),
      h('div', { class: 'bpmove' }, body)]));
}


/** The three batch times as plain text fields (from tomorrow on); `where` keeps the menu's and Settings' fields apart. */
export function timeInputs(where: string) {
  const b = batchTarget();
  const drafts = (S.timeDrafts ||= []);
  // Plain text, always 24 h: a time field follows the system's AM/PM and redraws on every digit typed.
  const setTime = (i: number, typed: string) => {
    drafts[i] = undefined;
    const value = parseTime(typed);
    if (value === null) { alert(T('Čas napíš ako 7:30 alebo 1930.')); return render(); } // the old one comes back
    const times = [...b.times];
    times[i] = value;
    saveBatches({ times });
  };
  return [0, 1, 2].map((i) => h('input', {
    value: drafts[i] ?? b.times[i] ?? '', placeholder: 'hh:mm', inputmode: 'numeric', maxlength: 5, spellcheck: false,
    'aria-label': T`${i + 1}. čas`, 'data-root': `__btime-${where}${i}`,
    oninput: (e: Event) => { drafts[i] = (e.target as HTMLInputElement).value; },
    onchange: (e: Event) => setTime(i, (e.target as HTMLInputElement).value),
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); },
  }));
}
export const timesValid = (b = batchPrefs()) => b.times.some((t) => /^\d\d:\d\d$/.test(t));
export const WINDOW_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8];
export const WINDOW_LENGTHS = [5, 10, 15, 20, 30];

/** Settings' first section: when messages from others come in (one switch, one line about the chosen way) and how
 *  many reading windows a day of how many minutes. Every change here applies from tomorrow. */
// Settings → Správy → Jazyk: per device, like the browser's own language. Each language is named in itself. The page
// reloads to switch; unsent text is kept (drafts live in localStorage), but an attachment or a recording waits.
export const LANGS: [string, string][] = [['sk', 'Slovenčina'], ['en', 'English']]; // i18n-ignore: each language's own names
export function switchLang(lang: string) {
  if (lang === LANG) return;
  if (rec || S.attach.size || mailSending()) return alert(T('Pred zmenou jazyka odošli alebo zahoď prílohy a nahrávanie.'));
  persistDrafts();
  setLang(lang);
  location.reload();
}
export function langSetting() {
  return sk.choice({ label: T('Jazyk'), note: T('Len na tomto zariadení.'), value: LANG, options: LANGS, change: switchLang, button: (id) => ({ lang: id }) });
}
/** Settings → Správy → Správy v zariadení: how many chats the device holds whole (main/03-offline.ts) and what Weft's
 *  data take on it. The size is asked when the section is drawn, at most every 10 s. */
let keptAsked = 0;
export function keptSettings() {
  if (Date.now() - keptAsked > 10e3 && navigator.storage?.estimate) {
    keptAsked = Date.now();
    navigator.storage.estimate().then(({ usage = 0, quota = 0 }) => {
      if (usage === kept.bytes && quota === kept.quota) return;
      Object.assign(kept, { bytes: usage, quota });
      if (S.panel === 'settings') refresh();
    }, () => {});
  }
  const { whole, all } = keptCount();
  const size = kept.bytes ? T`Zaberajú ${Math.round(kept.bytes / 1048576)} MB.` : '';
  const search = deviceHoldsAll() ? T('Ctrl+K hľadá staré správy v zariadení.') : T('Ctrl+K sa na staré správy pýta aj servera.');
  const state = kept.full ? T`Miesto v zariadení nestačí: celých je ${whole} z ${all} chatov. Sťahovanie stojí, kým sa miesto neuvoľní.`
    : whole < all ? (kept.running ? T`Sťahujem staré správy: ${whole} z ${all} chatov je v zariadení celých.` : T`V zariadení je celých ${whole} z ${all} chatov, zvyšok sa stiahne sám.`)
      : T`Všetkých ${all} chatov je v zariadení celých. Staré správy sa čítajú odtiaľto, nie zo servera.`;
  const f = filesCount();
  const fstate = !filesOn() ? T('Vypnuté: súbor príde zo servera, keď ho otvoríš. Zapnutie ich stiahne všetky.')
    : files.full ? T`Miesto v zariadení nestačí na všetky súbory: hotových je ${f.done} z ${f.all} chatov. Sťahovanie stojí, kým sa miesto neuvoľní.`
      : f.done < f.all ? (files.running ? T`Sťahujem: hotových je ${f.done} z ${f.all} chatov.` : T`Hotových je ${f.done} z ${f.all} chatov, zvyšok sa stiahne sám.`)
        : T`Súbory všetkých ${f.all} chatov sú v zariadení a otvárajú sa odtiaľto, nie zo servera.`;
  const missed = filesOn() && files.missed && !files.running ? T`Server nevydal ${files.missed} z nich, skúsim ich znova o hodinu.` : '';
  return sk.section(T('Správy v zariadení'),
    sk.row({ label: T('Staré správy'), note: [state, size, search].filter(Boolean).join(' '), noteAttrs: { 'data-kept': `${whole}/${all}`, 'data-search': deviceHoldsAll() ? 'device' : 'server' } }),
    sk.toggle({ label: T('Držať v zariadení aj fotky, videá a súbory'), on: filesOn(), change: setFilesOn,
      note: [fstate, missed].filter(Boolean).join(' '), noteAttrs: { 'data-files': filesOn() ? `${f.done}/${f.all}` : 'off' } }));
}
export function batchSettings() {
  const now = batchPrefs();
  const b = batchTarget();
  const policy = feed.policy() as { count: number; minutes: number; next?: { count: number; minutes: number } } | undefined;
  const plan = policy?.next || policy || { count: readingWindow()?.count || 3, minutes: windowMinutes() };
  const setPolicy = (patch: { count?: number; minutes?: number }) => feed.setPolicy({ count: plan.count, minutes: plan.minutes, ...patch });
  const minutes = plan.minutes;
  const left = windowsLeft() ? T`ešte ${windowsWord(windowsLeft())}` : T('už žiadne');
  const modeNow = `${BATCH_MODES.find(([id]) => id === now.mode)?.[1] || ''}${now.mode === 'times' ? ` (${now.times.filter(Boolean).join(', ')})` : ''}${now.edupage && !b.edupage ? T(', EduPage počká') : ''}`;
  const saved = (p: Promise<unknown>) => { p.catch(() => alert(T('Nastavenie sa neuložilo.'))); render(); };
  return [
    S.feedAbsent ? null : sk.section(T('Nové správy'),
      sk.choice({ label: T('Kedy prídu'), value: b.mode, options: BATCH_MODES, change: (id) => saveBatches({ mode: id }),
        note: now.pending ? T`Platí od zajtra, dnes ešte ${modeNow}.` : b.mode === 'manual' ? T`Čakajú, kým klikneš na oko. Potom ${minutes} min chodia hneď.` : T`V týchto časoch a ${minutes} min potom.` }),
      b.mode === 'times' ? sk.row({ label: T('Časy'), note: timesValid(b) ? null : T('Zadaj aspoň jeden čas.'), control: timeInputs('settings') }) : null,
      sk.row({ label: T('Okná na čítanie'), note: policy?.next ? T`Od zajtra; dnes ešte ${policy.count}× po ${policy.minutes} min (${left}).` : T`Dnes ${left}, nové o polnoci.`,
        control: [
          h('select', { 'aria-label': T('Počet okien denne'), onchange: (e: Event) => setPolicy({ count: Number((e.target as HTMLSelectElement).value) }) },
            WINDOW_COUNTS.map((n) => h('option', { value: n, selected: plan.count === n }, `${n}×`))),
          h('select', { 'aria-label': T('Dĺžka okna'), onchange: (e: Event) => setPolicy({ minutes: Number((e.target as HTMLSelectElement).value) }) },
            WINDOW_LENGTHS.map((n) => h('option', { value: n, selected: plan.minutes === n }, `${n} min`)))] }),
      sk.toggle({ label: T('Feed otvorí aj nové správy'), on: feedOpensMessages(), change: (on) => saveBatches({ feedMessages: on ? undefined : false }),
        note: feedOpensMessages() ? T('Jedno okno pre feed aj správy.') : T('Feed má vlastné okno, správy čakajú na oko.') }),
      sk.toggle({ label: T('Aj EduPage počká'), on: !!b.edupage, change: (on) => saveBatches({ edupage: on }), note: b.edupage ? T('EduPage príde s ostatnými správami.') : T('EduPage vidíš hneď, aj na hodine.') }),
      sk.more({ id: 'windows-how', label: T('Ako fungujú okná na čítanie') }, () => [
        h('p', {}, T('Oko vedľa lupy otvorí nové správy spolu s feedom; ďalšie kliknutie počas okna čas nepredĺži. Zmena počtu, dĺžky, režimu aj časov platí od zajtra.')),
        h('p', {}, T('Keď feed (Ctrl+Shift+F) neotvára správy, otvorí okno len pre seba a správy počkajú na oko. Oko počas takého okna ukáže aj správy, nové okno to nezoberie. Každé okno sa počíta do denného počtu.'))])),
    sk.section(T('Inbox'),
      sk.toggle({ label: T('Ukázať v inboxe aj reakcie a odstránené správy'), on: inboxExtras(), change: (on) => saved(putAccount(INBOX_EXTRAS, { show: on })),
        note: inboxExtras() ? T('Najnovšia reakcia či odstránenie posunie chat hore.') : T('Riadok ukazuje poslednú správu, ktorá ostala.') }),
      S.feedAbsent ? null : workSettings(),
      sk.toggle({ label: T('Automaticky spájať chaty rovnakých ľudí'), on: mergeData().auto !== false,
        change: (on) => { saveMerges({ ...mergeData(), auto: on ? null : false }); autoMergeSoon(); },
        note: T('Rovnaké celé meno na viacerých sieťach; zdrobneniny len navrhne.') }),
      mergeSuggestions()),
    snoozeSettings(),
    sk.section(T('Písanie a hovory'),
      sk.toggle({ label: T('Ukázať ľuďom, že píšem'), on: typingOn(), change: (on) => { if (!on) typingStop(); saved(putAccount(TYPING, { send: on })); },
        note: T('Messenger, Instagram, WhatsApp a Discord uvidia „píše…“.') }),
      ringRow()),
    sk.section(T('Vzhľad a jazyk'), langSetting(), timeFormatRow(), lookSettings()),
    keptSettings(),
    mirrorSettings(),
    locationSettings(),
    bcSettings(),
  ];
}

// Settings → Správy → Vzhľad chatov: all chats alike (the default), or each chat its own colour of the palette, shown
// as a faint tint of its messages' background, with „Farba a tvar“ also each person's bubble corners. A one-to-one
// chat's colour is its person's: a merged chat is one person with one colour, and in a group that person's name and
// bubble edge wear the colour of their chat with Karchi; the others in the group take free colours. Colours come
// from the chat's or person's id, so every device shows the same. A colour picked in the chat's menu (Farba chatu…)
// or a person's profile wins and shows in every mode.
// Account data: { mode?: 'color' | 'both', people: { [user id | merge:<id> | group room id]: { color?, shape? } } }.
export const LOOK = 'sk.karchi.people.look';
export const LOOK_MODES: [string, string][] = [['same', T('Rovnako')], ['color', T('Farba')], ['both', T('Farba a tvar')]];
export const LOOK_COLORS = [T('Červená'), T('Žltá'), T('Zelená'), T('Modrá')]; // .look-c0… in app.css
export const LOOK_SHAPES = [T('Oblá'), T('Cíp'), T('Hranatá')]; // .look-s0…
export const lookData = (): LookData => (S.account[LOOK] as LookData | undefined) || {};
export const lookMode = () => (['color', 'both'].includes(lookData().mode as string) ? lookData().mode : 'same');
export function saveLook(data: LookData) {
  putAccount(LOOK, data).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
/** Picks (or with null fields clears) the look of one key. */
export function setLook(key: string, patch: LookPerson) {
  const data = lookData();
  const next = { ...(data.people?.[key] || {}), ...patch };
  for (const k of Object.keys(next)) if (next[k as keyof LookPerson] == null) delete next[k as keyof LookPerson];
  const people = { ...(data.people || {}) };
  if (Object.keys(next).length) people[key] = next; else delete people[key];
  saveLook({ ...data, people });
}
/** Who wears a merged chat's look and who has a one-to-one chat with Karchi. Rebuilt when any room changes (its
 *  version or members: a DM's person may arrive after the room) or Discord's channel list comes. */
export let lookKeys: LookKeys = { idx: null, sig: '', channels: null, map: new Map<string, string>(), dm: new Set<string>() };
export const lookIndex = () => perDraw('look', lookIndexNow);
function lookIndexNow() {
  const idx = mergeIndex();
  let versions = 0;
  let members = 0;
  for (const r of S.rooms.values()) { versions += r.version; members += r.members?.size || 0; }
  const sig = `${S.rooms.size}|${versions}|${members}`;
  if (lookKeys.idx !== idx || lookKeys.sig !== sig || lookKeys.channels !== dc.channels) {
    const map = new Map<string, string>();
    const dm = new Set<string>();
    for (const r of S.rooms.values()) {
      const p = !r.archiveOnly && isChat(r) && dmPartner(r);
      if (!p) continue;
      dm.add(p[0]);
      const g = idx.get(r.id);
      if (g) map.set(p[0], mergeKey(g));
    }
    lookKeys = { idx, sig, channels: dc.channels, map, dm };
  }
  return lookKeys;
}
/** Whose look a sender wears: their merged chat's, else their own. */
export const lookKey = (user: string) => lookIndex().map.get(user) || user;
/** The key of a chat's colour: its person's in a one-to-one chat, the room's in a group. */
export const chatLookKey = (r: Room) => { const p = dmPartner(r); return p ? lookKey(p[0]) : r.id; };
export const lookHash = (key: string) => { let x = 2166136261; for (let i = 0; i < key.length; i++) x = Math.imul(x ^ key.charCodeAt(i), 16777619); return x >>> 0; };
export const lookSlots = () => (lookMode() === 'both' ? LOOK_COLORS.length * LOOK_SHAPES.length : lookMode() === 'color' ? LOOK_COLORS.length : 0);
/** The look of a key: what Karchi picked, the rest from the key (colour and shape only where the mode shows them). */
export function lookOf(key: string): Look {
  const p = lookData().people?.[key] || {};
  const n = lookSlots();
  const s = n ? lookHash(key) % n : 0;
  const hex = typeof p.color === 'string' ? p.color : undefined;
  return { color: (hex ? null : p.color) ?? (n ? s % LOOK_COLORS.length : null), hex, shape: p.shape ?? (lookMode() === 'both' ? Math.floor(s / LOOK_COLORS.length) : null), radius: p.radius ?? null, pickedColor: p.color != null, pickedShape: p.shape != null } as Look;
}
/** The classes of a chat's message area: its tint (none while chats look alike) and its background of Karchi's own. */
export const chatTint = (r: Room) => {
  const key = chatLookKey(r);
  lookSheet();
  return `${lookClassesOf(key).tint}${bgClass(lookData().people?.[key]?.bg)}`;
};
export const lookClasses = (l: Look) => `${l.hex ? ` tinted ${hexClass(l.hex)}` : l.color != null ? ` tinted look-c${l.color}` : ''}${lookShapeClass(l)}`;
/** A shape of Karchi's own (the octagon, his corners): the placement shares colours around it and leaves the shape. */
const ownShape = (l: Look) => l.radius != null || (l.shape ?? 0) >= LOOK_SHAPES.length;
export const lookMemo = new Map<string, LookMemo>(); // room id -> { data, keys, version, size, looks: Map(user -> class names) }
/** The classes of a person's look in a room ('' for Karchi and while all look alike). */
export function lookClass(r: Room, user: string) {
  if (user === S.userId) return '';
  const data = lookData();
  const keys = lookIndex();
  let memo = lookMemo.get(r.id);
  if (!memo || memo.data !== data || memo.keys !== keys || memo.version !== r.version || memo.size !== r.members.size) {
    memo = { data, keys, version: r.version, size: r.members.size, looks: roomLooks(r) };
    lookMemo.set(r.id, memo);
  }
  if (!memo.looks.has(user)) { lookSheet(); memo.looks.set(user, lookClasses(lookOf(lookKey(user)))); }
  return memo.looks.get(user);
}
/** The looks of a group's people now in it (bridge bots too: they write). Who has a chat with Karchi wears its
 *  colour, as does one he picked a colour for; with „Farba a tvar“ two of the same colour get different shapes when
 *  one is free. The others take, by id, their own look or the next free one, a free colour before a free shape
 *  (shapes tell apart only those the colours cannot); a picked shape stays. With four colours two people with chats
 *  may share one. Someone who left keeps their own; a group fuller than the looks keeps everyone's own. */
export function roomLooks(r: Room) {
  const looks = new Map<string, string>();
  const n = lookSlots();
  const C = LOOK_COLORS.length;
  const both = lookMode() === 'both';
  if (!n || dmPartner(r)) return looks;
  const joined: string[] = [];
  for (const [id, m] of r.members) if (m.membership === 'join' && id !== S.userId && joined.push(id) > n) return looks;
  joined.sort();
  const { dm } = lookIndex();
  const all = joined.map((id): [string, Look] => { const l = lookOf(lookKey(id)); l.fixedColor = l.pickedColor || dm.has(id); return [id, l]; })
    .filter(([id, l]) => !l.hex || (looks.set(id, lookClasses(l)), false)); // his own colour is no slot of the palette
  const shapes = new Map<Look, number>();
  for (const [, l] of all) if (ownShape(l)) { shapes.set(l, l.shape); l.shape = 0; l.pickedShape = false; }
  const slotOf = (l: Look): number => (both ? l.color + C * l.shape : l.color);
  const taken = new Set<number>();
  const colors = new Set<number>();
  const take = (l: Look) => { taken.add(slotOf(l)); colors.add(l.color); };
  const free = (from: number, ok: (x: number) => boolean) => { for (let i = 0; i < n; i++) { const x = (from + i) % n; if (!taken.has(x) && ok(x)) return x; } return -1; };
  // A fixed colour (picked, or a chat's) goes first, most fixed first: a whole look, then a colour with any free
  // shape, then a picked shape with a free colour; the automatic ones share what is left.
  const place = (l: Look, fits: (y: number) => boolean) => {
    let x = free(slotOf(l), (y) => fits(y) && !colors.has(y % C));
    if (x < 0) x = free(slotOf(l), fits);
    if (x >= 0) { l.color = x % C; if (both) l.shape = Math.floor(x / C); }
    take(l);
  };
  const rank = (l: Look) => (l.fixedColor ? (l.pickedShape || !both ? 0 : 1) : l.pickedShape && both ? 2 : 3);
  for (const [, l] of all.filter(([, x]) => rank(x) === 0)) take(l);
  for (const [, l] of all.filter(([, x]) => rank(x) === 1)) place(l, (y) => y % C === l.color);
  for (const [, l] of all.filter(([, x]) => rank(x) === 2)) place(l, (y) => Math.floor(y / C) === l.shape);
  for (const [, l] of all.filter(([, x]) => rank(x) === 3)) place(l, () => true);
  // Where two still share a look, others move within what their picks allow (a matching over at most 12 looks), so
  // everyone differs whenever that is possible.
  for (const [, l] of all) Object.assign(l, { pick: slotOf(l), pickColor: l.color, pickShape: l.shape });
  const owner = new Array<Look | null>(n).fill(null);
  const claim = (l: Look, seen: Set<number>) => {
    for (let i = 0; i < n; i++) {
      const x = (l.pick + i) % n;
      const ok = [x === l.pick, x % C === l.pickColor, Math.floor(x / C) === l.pickShape, true][rank(l)];
      if (seen.has(x) || !ok) continue;
      seen.add(x);
      if (!owner[x] || claim(owner[x]!, seen)) { owner[x] = l; l.slot = x; return true; }
    }
    return false;
  };
  const clash: Look[] = [];
  for (const [, l] of all) { if (owner[l.pick]) clash.push(l); else { owner[l.pick] = l; l.slot = l.pick; } }
  for (const l of clash) claim(l, new Set());
  for (const [id, l] of all) {
    if (l.slot != null) { l.color = l.slot % C; if (both) l.shape = Math.floor(l.slot / C); }
    if (shapes.has(l)) l.shape = shapes.get(l)!;
    looks.set(id, lookClasses(l));
  }
  return looks;
}
/** Settings → Správy: how chats and people look. */
export function lookSettings() {
  const mode = lookMode();
  const demo: [string, string][] = [['Ema', T('Ideš zajtra?')], ['Peter', T('Jasné, o piatej.')], ['', T('Ja prídem neskôr.')]];
  return [
    sk.choice({ label: T('Vzhľad chatov'), value: mode as string, options: LOOK_MODES, change: (id) => saveLook({ ...lookData(), mode: id === 'same' ? undefined : id }),
      note: ({
        same: T('Všetky rovnako; jednému chatu dáš farbu v jeho menu.'),
        color: T('Každý chat má jemne zafarbené pozadie, na každom zariadení rovnaké.'),
        both: T('K farbe má každý človek aj svoj tvar rohov správy.'),
      } as Record<string, string>)[mode as string] }),
    h('div', { class: 'set-row wide', 'data-key': 'lookdemo' }, h('div', { class: `lookdemo${mode === 'same' ? '' : ' tinted look-c3'}`, 'aria-hidden': 'true' }, demo.map(([name, text], i) => {
      const look = mode === 'same' || !name ? '' : ` tinted look-c${i}${mode === 'both' && i ? ` look-s${i}` : ''}`;
      return h('div', { class: `msg${name ? '' : ' mine'}${look}`, 'data-key': `${mode}${i}` }, name ? h('div', { class: 'mname' }, name) : null, h('div', { class: 'mrow' }, h('div', { class: 'bubble' }, text)));
    }))),
  ];
}
/** Chat menu → Farba chatu…: the chat's colour, by number key or arrows. */
export function openChatLook(e?: { room?: Room; key: string }) {
  if (e?.room) openOverlay('chatlook', { key: e.key, index: 0 });
}
export function chatLookView(o: Overlay) {
  const e = entryOf(o.key);
  if (!e?.room) return null;
  const key = chatLookKey(e.room);
  const now = lookData().people?.[key]?.color ?? null;
  const choices: [string, number | null][] = [[T('Automaticky'), null], ...LOOK_COLORS.map((name, i): [string, number] => [name, i])];
  const pick = (v: number | null) => { S.overlay = null; setLook(key, { color: v }); };
  o.flat = choices.map(([, v]) => () => pick(v));
  return [
    h('div', { class: 'rsec' }, T`Farba chatu: ${e.title || ''}`),
    h('div', { class: 'results', tabindex: -1, 'data-root': '__overlay', onkeydown: (ev: KeyboardEvent) => {
      const n = Number(ev.key);
      if (n >= 1 && n <= o.flat!.length) { ev.preventDefault(); o.flat![n - 1]!(); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); o.index = (o.index! + (ev.key === 'ArrowDown' ? 1 : -1) + o.flat!.length) % o.flat!.length; render(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); o.flat![o.index!]!(); }
    } },
    choices.map(([label, v], i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, String(i + 1)), v == null ? null : h('i', { class: `swatch look-c${v}` }),
      h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, now === v ? T('vybraná') : '')]))),
  ];
}

/** The network of a person: of a chat they are in. */
export const workApp = (id: string) => [...S.rooms.values()].find((r) => r.app && r.members.has(id))?.app;
/** Settings → Správy: the people, groups and whole accounts marked „Práca“, whose messages never wait; people and
 *  groups are added from a chat's menu, accounts in Settings → Účty. */
export function workSettings() {
  const byName = (a: WorkEntry, b: WorkEntry) => a[1].name.localeCompare(b[1].name, 'sk');
  const people = (workPeople() as WorkEntry[]).sort(byName), groups = (workRooms() as WorkEntry[]).sort(byName), nets = (workNets() as WorkEntry[]).sort(byName), mails = (workMails() as WorkEntry[]).sort(byName);
  const row = (id: string, name: string, sub: string) => sk.row({ key: id, label: name, note: sub, control: h('button', { class: 'ghost', onclick: () => setWork([[id]], false) }, T('Odobrať')) });
  const all = people.length + groups.length + nets.length + mails.length;
  return [
    sk.more({ id: 'work-list', label: T`V Práci: ${all}`, note: T('Ich správy vidíš hneď, aj mimo okna na čítanie.') }, () => [
      h('p', {}, T('Ľudí a skupiny pridáš pravým klikom na chat → Práca, účet a mailovú adresu v Nastaveniach → Účty. Na chvíľu bez značky: pravý klik → Ukázať na chvíľu.')),
      nets.map(([id, w]) => row(id, appOf(id.slice(4))?.name || w.name, T('celý účet'))),
      mails.map(([id, w]) => row(id, w.name, T('každý nový mail do inboxu'))),
      groups.map(([id, w]) => { const r = S.rooms.get(id); return row(id, r ? roomTitle(r) : w.name, [T('skupina'), appOf(r?.app)?.name].filter(Boolean).join(', ')); }),
      people.map(([id, w]) => row(id, nickOf(id) || w.name, appOf(workApp(id))?.name || ''))]),
  ];
}

/** Settings → Správy: every pair the chats suggest („Aj na …“), to merge or refuse in one place. */
export function mergeSuggestions() {
  const pairs = new Map<string, MergePair>();
  for (const r of S.rooms.values()) {
    if (!canMerge(r)) continue;
    const g = groupOf(r.id);
    for (const x of mergeHints(r)) pairs.set([g ? g.id : r.id, x.id].sort().join('|'), [g, r, x]);
  }
  if (!pairs.size) return null;
  const side = (r: Room, g?: MergeGroup | null) => {
    const rooms = g ? g.rooms.map((id) => S.rooms.get(id)).filter(Boolean) as Room[] : [r];
    return `${g ? mergedTitle(g, rooms) : roomTitle(r)} (${rooms.map((x) => appOf(x.app)?.name).join(', ')})`;
  };
  return sk.more({ id: 'merge-pairs', label: T`Možno ten istý človek: ${pairs.size}`, note: T('Spoj ich, alebo povedz nie a znova ich neponúkne.') }, () =>
    sk.list('merge-pairs', [...pairs.entries()].map(([key, [g, r, x]]) => sk.row({ key, label: side(r, g), note: `+ ${side(x)}`, control: [
      h('button', { class: 'ghost', onclick: () => mergeChats([...(g ? g.rooms : [r.id]), x.id]) }, T('Spojiť')),
      h('button', { class: 'ghost', title: T('Neponúkať znova'), onclick: () => dismissHint(r.id, x.id) }, T('Nie'))] }))));
}

/** What is wrong with a login, after its name: the bridge's own words when it has them. */
export const linkStatus = (l: Login) => {
  const state = l.state?.state_event;
  if (!state || state === 'CONNECTED' || state === 'CONNECTING') return '';
  return l.state!.message ? ` · ${l.state!.message}` : ` · ${(state as string).toLowerCase()}`;
};

/** An app's name in Settings and Ctrl+N: a network still in beta says so after its name. */
export const appLabel = (app: LinkApp) => (app.beta ? `${app.name} (beta)` : app.name);

/** A network with an account: one row that opens (like EduPage's) to its accounts, each with its own sign-out, what
 *  the network adds (Gmail's codes, Discord's servers, Microsoft's features) and „Pridať ďalší účet“, so a second
 *  account never stands as one more row in the list. */
export function appAccounts(app: LinkApp, logins: Login[]) {
  const open = S.acctOpen === app.id;
  const down = logins.filter((l) => linkStatus(l)).length;
  const sub = !logins.length ? T('nepripojené') : logins.length === 1 ? logins[0]!.name + linkStatus(logins[0]!)
    : (logins.length < 5 ? T`${logins.length} účty` : T`${logins.length} účtov`) + (down ? ` · ${T`odpojené: ${down}`}` : '');
  return [
    openableAcct(app.id, app.icon, appLabel(app), sub),
    open ? h('div', { class: 'set-sub acctopts', 'data-key': `sub:${app.id}` },
      logins.map((l) => [sk.row({ key: `${app.id}:${l.id}`, cls: 'subacct', label: l.name, note: linkStatus(l) ? linkStatus(l).slice(3) : null,
        control: [signedOut(l) ? h('button', { class: 'primary', type: 'button', onclick: () => signInAgain(app, l) }, T('Znova prihlásiť')) : null,
          h('button', { class: 'ghost danger', type: 'button', onclick: () => unlink(app, l, l.name) }, T('Odhlásiť'))] }),
        app.id === 'gmail' || app.id === 'outlook' ? codeModeRow(l, app.id) : null,
        MAIL_APPS.includes(app.id) ? workMailToggle(l) : null]),
      logins.length ? workAccountToggle(app) : null,
      app.id === 'discord' ? discordServers() : null,
      app.id === 'discord' && logins.length ? discordStrangers() : null,
      app.id === 'teams' ? [msPresenceRows(), msChannelRows()] : null,
      app.flow === 'microsoft' ? microsoftFeatures(app) : null,
      !logins.length ? sk.row({ label: T('Žiadny účet'), control: h('button', { class: 'primary', type: 'button', onclick: () => startLink(app) }, T('Pripojiť')) })
        : app.multi ? sk.row({ label: T('Ďalší účet'), control: h('button', { class: 'primary', type: 'button', onclick: () => startLink(app) }, T('Pridať ďalší účet')) })
        : sk.row({ label: T`${app.name} vo Wefte vie zatiaľ len jeden účet.` })) : null,
  ];
}
/** Gmail and Outlook: what one-time codes and sign-in links from this address do. */
const codeModeRow = (l: Login, app: string) => {
  const select = codeModeSelect(l, app);
  return select ? sk.row({ label: T('Overovacie kódy'), note: T('Keď príde kód alebo prihlasovací odkaz.'), control: select }) : null;
};

/** Settings → Účty → a chat network: „Práca“ for the whole account, so every chat of it shows at once, also outside
 *  the reading window. Gmail and Outlook mark each address instead (workMailToggle). */
export function workAccountToggle(app: LinkApp) {
  if (!offered.windows() || ['gmail', 'outlook'].includes(app.id)) return null;
  const id = netKey(app.id);
  return sk.toggle({ key: `work:${id}`, label: T('Práca: celý účet'), note: T`Všetko z ${app.name} uvidíš hneď, aj mimo okna na čítanie.`, on: isMarked(id), change: (on) => setWork([[id, app.name]], on) });
}
/** Settings → Účty → Gmail or Outlook → an address: „Práca“ brings each of its new mails into the inbox, unread. */
export function workMailToggle(l: Login) {
  const id = mailWorkKey(l.name || l.id);
  return sk.toggle({ key: `work:${id}`, label: T('Práca: do inboxu'), note: T('Každý nový mail na túto adresu príde do inboxu ako neprečítaný.'), on: isMarked(id), change: (on) => setWork([[id, l.name || l.id]], on) });
}
/** Outlook and Teams: what Weft may do (one choice for both, bridge POST /features), what each account may do and what
 *  still waits for consent (bridge GET /consent, asked when the row opens). Signing in again asks for everything chosen;
 *  where only an admin may consent, one link grants it all. */
export const MS_FEATURES: Record<string, string> = {
  calendar: T('kalendár a stretnutia'), contacts: T('kontakty a ľudia, s ktorými píšeš'), tasks: T('úlohy (To Do)'),
  mailbox: T('automatická odpoveď a nastavenia schránky'), shared: T('zdieľané schránky a kalendáre'),
  presence: T('kto je online a tvoj stav v Teams'), channels: T('tímy, kanály a písanie do nich'),
  channel_read: T('čítanie kanálov a ľudia v tímoch'), chat_members: T('pridávanie ľudí do chatov'),
  recordings: T('prepisy a nahrávky stretnutí'), base: T('pošta, chaty a súbory'),
};
/** pending: ticks not yet saved; seq: each row's newest consent request, so an older answer that comes late is dropped. */
export const msFeat: { pending: Record<string, { on: boolean }>; chain: Promise<void>; seq: Record<string, number> } = { pending: {}, chain: Promise.resolve(), seq: {} };
export const msAsk = (id: string) => (msFeat.seq[id] = (msFeat.seq[id] || 0) + 1);
export function microsoftFeatures(app: LinkApp) {
  const all = (S.msConsent ||= {}) as Record<string, MsRow>;
  if (all[app.id] === undefined) {
    all[app.id] = 'loading';
    const seq = msAsk(app.id); // a later save or retry asks again, and its answer wins
    prov<MsConsent>(app, 'GET', '/consent').then((r) => { if (seq === msFeat.seq[app.id]) all[app.id] = r; }, () => { if (seq === msFeat.seq[app.id]) all[app.id] = null; })
      .then(() => { if (S.panel === 'settings') render(); });
  }
  let r = all[app.id];
  if (r === 'loading') return sk.row({ label: T('Čo smie Weft'), note: T('Zisťujem, čo Microsoft Weftu dovolil…') });
  if (!r) return sk.row({ label: T('Čo smie Weft'), note: T('Most Microsoftu neodpovedá.'),
    control: h('button', { class: 'ghost', type: 'button', onclick: () => { delete all[app.id]; render(); } }, T('Skontrolovať znova')) });
  // An account signed out since the bridge answered is no longer listed.
  const here = new Set((S.links[app.id] || []).map((l) => l.id));
  r = { ...r, logins: (r.logins || []).filter((l) => here.has(l.id)) };
  const waiting = r.logins.filter((l) => l.missing?.length);
  const askAll = (id: string) => startLink(app, app.flow, null, { ...(S.links[app.id]?.find((x) => x.id === id) || {}), full: true });
  // Ticks show at once; each click saves only its own change, one after another, so quick clicks add up and another
  // window's choices stay. Signing in and the admin's link wait until the bridge has them.
  const isOn = (c: MsChoice) => (c.id in msFeat.pending ? msFeat.pending[c.id]!.on : c.on);
  // The admin's link and its consent line wait for the bridge's fresh answer (a sign-in waits in startLink).
  const saving = Object.keys(msFeat.pending).length > 0 || !!r.stale;
  const choose = (e: Event, id: string) => {
    const on = (e.currentTarget as HTMLInputElement).checked;
    const mine = msFeat.pending[id] = { on };
    render();
    msFeat.chain = msFeat.chain.then(async () => {
      let res: MsConsent | undefined;
      try { res = await prov<MsConsent>(app, 'POST', '/features', { changes: { [id]: on } }); } catch { alert(T('Nastavenie sa neuložilo.')); }
      if (msFeat.pending[id] === mine) delete msFeat.pending[id];
      if (Object.keys(msFeat.pending).length) return;
      for (const a of LINKS.filter((x) => x.flow === 'microsoft')) {
        const seq = msAsk(a.id);
        if (all[a.id] && all[a.id] !== 'loading') all[a.id] = { ...(all[a.id] as MsConsent), ...(res?.choices ? { choices: res.choices } : {}), stale: true, failed: false };
        else all[a.id] = 'loading'; // a row not opened yet waits for this answer instead of asking again
        prov<MsConsent>(a, 'GET', '/consent').then((x) => { if (seq === msFeat.seq[a.id] && !Object.keys(msFeat.pending).length) all[a.id] = x; },
          () => { if (seq !== msFeat.seq[a.id]) return; if ((all[a.id] as MsConsent | undefined)?.stale) all[a.id] = { ...(all[a.id] as MsConsent), failed: true }; else if (all[a.id] === 'loading') all[a.id] = null; })
          .then(() => { if (S.panel === 'settings') render(); });
      }
      render();
    });
  };
  const copy = async (e: Event) => {
    const b = e.currentTarget as HTMLElement;
    try { await navigator.clipboard.writeText((r as MsConsent).admin_url!); b.textContent = T('Skopírované'); }
    catch { prompt(T('Odkaz pre správcu:'), (r as MsConsent).admin_url); }
  };
  return [
    sk.more({ id: `ms-features:${app.id}`, label: T('Čo smie Weft'), note: waiting.length ? T`Čaká na súhlas: ${waiting.map((l) => l.name).join(', ')}` : T('Platí pre Outlook aj Teams.') }, () => [
      r.failed ? h('p', {}, T('Most Microsoftu neodpovedá, výber sa možno neuložil.'), ' ',
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { delete all[app.id]; render(); } }, T('Skontrolovať znova'))) : null,
      h('p', {}, T('Prihlásenie a odkaz pre správcu pýtajú len zapnuté; vypnuté Weft nepoužije.')),
      sk.toggle({ label: T('pošta, chaty a súbory'), note: T('vždy'), on: true, disabled: true, change: () => {} }),
      (r.choices || []).map((c) => sk.toggle({ key: `feat:${c.id}`, label: MS_FEATURES[c.id] || c.name, note: c.admin ? T('povolí len správca') : c.work ? T('len pracovný alebo školský účet') : null,
        on: isOn(c), change: () => {}, input: { 'data-focus': `feat:${c.id}`, onchange: (e: Event) => choose(e, c.id) } })),
      (r.logins || []).map((l) => sk.row({ key: `ms:${l.id}`, label: l.name, note: l.error ? l.error
        : l.missing?.length ? T`čaká na súhlas: ${[...new Set(l.missing.map((m) => MS_FEATURES[m.feature] || m.what))].join(', ')}` : T('všetko vybrané je povolené'),
        control: waiting.length > 1 && l.missing?.length ? h('button', { class: 'ghost', type: 'button', disabled: saving, onclick: () => askAll(l.id) }, T('Povoliť vybrané')) : null })),
      waiting.length ? h('p', {}, T('Povoliť vybrané ťa prihlási znova a Microsoft sa spýta na všetko zapnuté naraz. Ak to škola alebo firma nedovolí, jej správca to povolí pre všetkých jedným odkazom.')) : null,
      waiting.length ? h('div', { class: 'row' },
        waiting.length === 1 ? h('button', { class: 'primary', type: 'button', disabled: saving, onclick: () => askAll(waiting[0]!.id) }, T('Povoliť vybrané')) : null,
        h('button', { class: 'ghost', type: 'button', disabled: saving, onclick: copy }, T('Kopírovať odkaz pre správcu')),
        h('button', { class: 'ghost', type: 'button', onclick: () => { delete all[app.id]; render(); } }, T('Skontrolovať znova'))) : null]),
  ];
}
