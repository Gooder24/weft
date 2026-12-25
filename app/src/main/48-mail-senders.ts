import type { Room } from '../types.ts';
import { LANG, T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { keptFor } from '../keep.ts';
import { codesInInbox, inboxState, batchWindow, sk, MAIL_APPS, S, appOf, archiveMedia, avatar, closeOverlay, dayLabel, fullDate, h, listDate, mediaInPlace, offered, openArchiveFile, preview, putAccount, render, renderMaily, roomModel, select, setBox, sizeNote, togglePanel, withoutFileLines, WORK, workMailAccount, workMailKeyed } from './all.ts';
import { MAIL_PREFS, SEEN_MAIL, SENDERS, decideRule, forgetSeen, groupSenders, isFresh, markSeen, newSince, rawCount, rawSenders, wanted } from '../mail-senders.ts';
import { FORWARD, MAX_TO, readForward } from '../mail-forward.ts';
import type { Forward, Forwards } from '../mail-forward.ts';
import type { Kind, Prefs, Rule, Rules, Seen, Sender, Thread } from '../mail-senders.ts';
// ------------------------------------------------------------------ Maily by sender (docs/navrhy/2026-12-inbox-zero)
// The view „Maily“ (S.box 'mail': the inbox head's „Maily“ button, Ctrl+J → Zobraziť: Maily) lists every sender
// (address) of new mail Karchi has not decided on, one row each; its pane shows that sender's new mail and asks
// Chcem (C: their mail comes into the inbox), Nechcem (N, also O: never shown again; the connector host,
// server/connect/unsubscribe.ts, unsubscribes by itself two minutes later the way the sender offers, never from a
// discussion list, and what still comes goes to Trash; Karchi 2026-12-13 merged Zrušiť odber into it) or
// Videné (Ctrl+E). Leaving a sender
// whose mail was in sight makes it seen, and so does opening a mail anywhere. Settings → Maily lists every sender and changes the word. The rules are
// in ../mail-senders.ts.

const NONE = {}; // the same one each time: the lists below are made again only when one of these changes
export const mailRules = () => (S.account[SENDERS] || NONE) as Rules;
export const mailSeen = () => (S.account[SEEN_MAIL] || NONE) as Seen;
export const mailPrefs = () => (S.account[MAIL_PREFS] || NONE) as Prefs;
/** A mail thread's sender as the archive names it (its newest mail of someone else), kept by takeArchiveChats. */
export const senderOf = (r: Room | null | undefined) => r?.mailFrom || '';
/** A thread of an address Karchi wants, newer than his word: it is in the inbox like a work address's (workMailNew). */
export const wantMailNew = (r: Room) => !!r.archiveOnly && wanted(mailRules()[senderOf(r)], r.archiveLast || 0);

const pl = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
const mailsWord = (n: number) => pl(n, T('mail'), T('maily'), T('mailov'));

// The archive's mail threads change only when its list comes again (takeArchiveChats bumps mailTick).
let mailTick = 0;
export const mailChanged = () => { mailTick++; };
let threadMemo: { tick: number; work: unknown; codes: boolean; inbox: unknown; list: Thread[] } | null = null;
/** Mail threads Maily sorts: not those of an account marked „Práca: do inboxu“, which come into the inbox anyway. */
export function mailThreads(): Thread[] {
  const work = S.account[WORK];
  const codes = codesInInbox();
  const inbox = inboxState();
  if (threadMemo?.tick === mailTick && threadMemo.work === work && threadMemo.codes === codes && threadMemo.inbox === inbox) return threadMemo.list;
  const list: Thread[] = [];
  for (const r of S.rooms.values()) {
    // A one-time code's mail is no sender to decide on: the corner window showed it (Settings → Labs brings it back).
    if (!r.archiveOnly || !MAIL_APPS.includes(r.app as string) || !senderOf(r) || workMailAccount(r) || (r.mailCode && !codesInInbox())) continue;
    const title = r.bridgeName || '';
    const sep = title.indexOf(' · ');
    list.push({ id: r.id, addr: senderOf(r), name: r.mailName || '', app: r.app!, account: r.mailAddress || '',
      ts: r.archiveLast || 0, mine: !!r.archiveLastMine, subject: sep < 0 ? '' : title.slice(sep + 3), preview: '', seen: inbox[r.id]?.seen || 0 });
  }
  threadMemo = { tick: mailTick, work, codes, inbox, list };
  return list;
}
let senderMemo: { threads: Thread[]; seen: Seen; prefs: Prefs; list: Sender[] } | null = null;
/** Every sender, newest first; recounted when the archive's list, the seen marks or the preferences change. */
export function mailSenders(): Sender[] {
  const seen = mailSeen(), prefs = mailPrefs(), threads = mailThreads();
  if (senderMemo?.threads === threads && senderMemo.seen === seen && senderMemo.prefs === prefs) return senderMemo.list;
  senderMemo = { threads, seen, prefs, list: groupSenders(threads, seen, prefs, Date.now()) };
  return senderMemo.list;
}
export const senderBy = (addr: string | null | undefined) => (addr ? mailSenders().find((s) => s.addr === addr) : undefined);
/** The senders Maily lists now. */
export function mailRows() {
  const all = mailSenders(), rules = mailRules(), show = mailPrefs().show, keep = S.mailKeep || null;
  return rowsKept([all, rules, show, keep], () => rawSenders(all, rules, show, keep));
}
const rowsKept = keptFor<Sender[]>();
/** With no sender open while the list has some (Všetky turned on, new mail came), the first one opens. */
export function settleSel() {
  if (S.box !== 'mail' || S.mailSel) return;
  const first = mailRows()[0];
  if (first) { S.mailSel = first.addr; S.mailKeep = first.addr; }
}
export const newMailCount = () => rawCount(mailSenders(), mailRules());

/** Maily counts from its first opening: older mail than the week before it starts as seen. */
function countFrom() {
  if (mailPrefs().from || preview()) return;
  putAccount(MAIL_PREFS, { ...mailPrefs(), from: Date.now() }).catch(() => {});
}
/** Entering Maily: the first sender opens, the pane is the sender's (an open chat closes). */
export function enterMail() {
  countFrom();
  S.mailKeep = null;
  S.mailFlash = '';
  S.mailSel = mailRows()[0]?.addr || null;
  S.mailKeep = S.mailSel;
}
/** Leaving a sender whose mail was in sight (no window over it) makes it seen, on every device. */
export function leaveSender() {
  if (S.mailUnsub?.from === 'maily' && S.mailUnsub.phase !== 'going') S.mailUnsub = null;
  const s = S.mailShown && S.mailShown === S.mailSel ? senderBy(S.mailSel) : null;
  S.mailShown = null;
  S.mailKeep = null;
  if (!s || mailRules()[s.addr]) return;
  const next = markSeen(mailSeen(), s.addr, s.newest);
  if (next !== mailSeen()) putAccount(SEEN_MAIL, next).catch(() => {});
}
/** The sender after this one in the list (the one before at the end), for when this one leaves it. */
function nextOf(addr: string) {
  const rows = mailRows();
  const at = rows.findIndex((s) => s.addr === addr);
  const rest = rows.filter((s) => s.addr !== addr && (s.fresh > 0 || mailPrefs().show === 'all'));
  return rest.find((s) => rows.indexOf(s) > at) || rest.findLast((s) => rows.indexOf(s) < at) || null;
}
export function pickSender(addr: string | null) {
  if (addr !== S.mailSel) leaveSender();
  S.mailSel = addr;
  S.mailKeep = addr;
  S.mailFlash = '';
  if (S.selected) select(null); else renderMaily();
}
/** Videné (Ctrl+E): nothing decided, the sender's mail is seen and the next one opens. */
export function seenSender() {
  const s = senderBy(S.mailSel);
  if (!s) return;
  const next = nextOf(s.addr);
  S.mailShown = s.addr;
  leaveSender();
  S.mailSel = next?.addr || null;
  S.mailKeep = S.mailSel;
  dropUnsub();
  S.mailFlash = T`${s.name}: videné. Keď od nich príde niečo nové, ukáže sa to tu znova.`;
  renderMaily();
}
/** Karchi's word on an address. Maily's open sender leaves for the next one (also when decided in Settings);
 *  `fromMaily` says so in a note there. */
export function decideSender(addr: string, kind: Kind, fromMaily = true, extra: Partial<Rule> = {}) {
  const s = senderBy(addr);
  const now = Date.now();
  const rules = mailRules();
  const rule = decideRule(addr, kind, rules, mailSeen(), mailPrefs(), now, extra);
  const moving = S.mailSel === addr;
  const next = moving ? nextOf(addr) : null;
  putAccount(SENDERS, { ...rules, [addr]: rule }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  const seen = forgetSeen(mailSeen(), addr);
  if (seen !== mailSeen()) putAccount(SEEN_MAIL, seen).catch(() => {});
  const name = s?.name || addr;
  const inbox = kind === 'want' && s ? s.threads.filter((t) => wanted(rule, t.ts)).length : 0;
  S.mailFlash = !fromMaily ? '' : kind === 'want' ? (inbox ? T`${name}: chceš. ${pl(inbox, T('mail je'), T('maily sú'), T('mailov je'))} v inboxe, ďalšie pôjdu rovno tam.` : T`${name}: chceš. Ďalšie maily pôjdu rovno do inboxu.`)
    : T`${name}: nechceš. Weft sa od nich o 2 minúty odhlási, ak to ponúkajú, a ich maily pôjdu ${binOf(s?.app)}, aj staré (objednávky, faktúry a prílohy ostanú); vo vyhľadávaní nájdeš všetky. Do vtedy to zastaví Chcem v Nastaveniach → Maily.`;
  if (moving) {
    dropUnsub(); // a window over the sender that just left must not stay over the next one
    S.mailShown = null;
    S.mailSel = next?.addr || null;
    S.mailKeep = S.mailSel;
  }
  if (kind === 'hide' && !rules[addr]) renderMaily(); else render(); // wanted mail comes into the inbox
}

/** The inbox's way into Maily, on top of its list, with the count of new mail from undecided senders. */
export function mailButton() {
  // Outside a reading window mail says nothing of itself, not even this row (Karchi, 2026-12-14: „nech to tam ani nie
  // je ukázané keď to nie je v okne“); Ctrl+é and Ctrl+J still open the mail.
  if (S.box !== 'inbox' || !offered.mail() || !mailThreads().length || batchWindow().cut !== Infinity) return null;
  const n = newMailCount();
  if (!n && mailPrefs().show !== 'all') return null; // all seen: nothing of it in the inbox (Karchi, 2026-12-22)
  return h('button', { class: `mailbtn${n ? ' has' : ''}`, 'data-key': '__maily', title: T('Maily od odosielateľov, o ktorých si ešte nerozhodol (aj Ctrl+J → Zobraziť: Maily). Ctrl+é otvorí všetky maily.'), onclick: () => setBox('mail') },
    icon('mail'), h('span', {}, T('Maily')),
    h('small', {}, n ? pl(n, T('nový'), T('nové'), T('nových')) : T('nič nové')));
}
/** Short, for the narrow list head: how many senders, and „všetky“ when Settings shows the seen ones too. */
export const mailHeadNote = () => mailPrefs().show === 'all' ? T`všetky · ${mailRows().length}` : pl(mailRows().length, T('adresa'), T('adresy'), T('adries'));

/** One sender's row in Maily's list: same size as a chat's, so the list draws only what is in sight. */
export function senderRow(s: Sender) {
  const app = appOf(s.app);
  return h('button', {
    class: `item mailsender${s.fresh ? ' unread' : ' seen'}${S.mailSel === s.addr ? ' sel' : ''}`, 'data-key': `sender:${s.addr}`, title: s.addr,
    onclick: () => pickSender(s.addr),
  },
  h('div', { class: 'avwrap' }, avatar(null, s.name, 40), app ? h('img', { class: 'badge', src: app.icon, alt: app.name }) : null),
  h('div', { class: 'meta' },
    h('div', { class: 'who' }, h('span', {}, s.name), h('time', {}, listDate(s.newest))),
    h('div', { class: 'prev' }, h('span', {}, s.threads[0]!.subject || T('(bez predmetu)')),
      s.fresh ? h('b', { class: 'count' }, s.fresh > 99 ? '99+' : String(s.fresh)) : h('i', { class: 'seenmark' }, T('videné')))));
}

/** What Weft knows of a sender, in a few words. */
function hintOf(s: Sender) {
  const local = s.addr.slice(0, s.addr.indexOf('@'));
  const replied = s.threads.find((t) => t.mine);
  if (replied) return T`odpísal si im ${dayLabel(replied.ts)}`;
  if (/^(no-?reply|donotreply|do-not-reply|notifications?|mailer-daemon)/i.test(local)) return T('automatický mail (noreply)');
  if (s.threads.length === 1) return T('prvý mail od nich');
  return T`${mailsWord(s.threads.length)} od ${fullDate(s.threads.at(-1)!.ts)}`;
}
/** A thread's newest mail: its text, short, and its files, which open right here (Karchi, 2026-12-25: „nemôžem to
 *  stiahnuť alebo pozrieť“). A picture shows small and opens large; another file downloads. */
function newestOf(id: string) {
  const r = S.rooms.get(id);
  const ev = r && roomModel(r).messages.at(-1);
  if (!r || !ev) return { text: '', files: null };
  const files = ev.archiveFiles || [];
  const pictures = archiveMedia(ev);
  return {
    text: withoutFileLines(String(ev.content?.body || ''), files).replace(/\s+/g, ' ').trim().slice(0, 200),
    files: files.length ? h('div', { class: 'mailfiles' }, files.map((f, n) => {
      const it = pictures.find((x) => x.file === f);
      const name = String(f.name || T('Súbor')), open = () => { dropUnsub(); void openArchiveFile(r, ev, n); };
      return it && it.content.msgtype === 'm.image'
        ? h('button', { class: 'mthumb', 'data-key': `file:${f.id}`, title: name, 'aria-label': T`Otvoriť ${name}`, onclick: open }, mediaInPlace(it.content.url, 480, (url) => h('img', { src: url, alt: '' }), () => h('span', { class: 'mwait' })))
        : h('button', { class: 'mfile', 'data-key': `file:${f.id}`, onclick: open }, icon('file'), `${name}${sizeNote(f.size as number | undefined)}`);
    })) : null,
  };
}
const SHOWN = 30; // threads drawn at first in the pane; „Ďalšie“ shows the rest
export function senderPane() {
  settleSel();
  const s = senderBy(S.mailSel);
  const flash = S.mailFlash ? h('div', { class: 'mailflash', role: 'status' }, S.mailFlash) : null;
  if (!s) {
    S.mailShown = null;
    return h('div', { class: 'detail mailpane' }, h('div', { class: 'empty' },
      h('h2', {}, T('Nič nové.')),
      h('p', {}, T('Všetko, čo prišlo, si už videl alebo rozhodol. Videné nájdeš: Nastavenia → Maily → Všetky.')),
      h('p', {}, T('Mail od odosielateľov „Chcem“ je v inboxe, od „Nechcem“ len vo vyhľadávaní.'))), flash);
  }
  // In sight only with nothing over it: leaving it later makes it seen.
  if (!S.panel && !S.overlay) S.mailShown = s.addr;
  const since = newSince(s.addr, mailSeen(), mailPrefs(), Date.now());
  const fresh = s.threads.filter((t) => isFresh(t, since));
  const all = mailPrefs().show === 'all' || !fresh.length;
  const list = all ? s.threads : fresh;
  const more = S.mailMore === s.addr ? list.length : SHOWN;
  const app = appOf(s.app);
  return h('div', { class: 'detail mailpane' },
    h('div', { class: 'mailhead' },
      h('h2', {}, s.name),
      h('div', { class: 'from' }, h('b', {}, s.addr), ` · ${app?.name || s.app}${s.account ? ` ${s.account}` : ''}`),
      h('div', { class: 'reason' }, icon('eye'), h('span', {}, hintOf(s)))),
    h('div', { class: 'mails', 'data-scroll': `mail:${s.addr}` },
      list.slice(0, more).map((t) => {
        const last = newestOf(t.id);
        return h('div', { class: 'mailitem', 'data-key': t.id }, h('button', {
          class: `mailrow${fresh.includes(t) ? '' : ' old'}`, title: T('Otvoriť mail'),
          onclick: () => { dropUnsub(); select(t.id); },
        }, h('time', {}, `${dayLabel(t.ts)} ${listDate(t.ts).includes(':') ? listDate(t.ts) : ''}`.trim()), h('b', {}, t.subject || T('(bez predmetu)')), h('p', {}, last.text)), last.files);
      }),
      list.length > more ? h('button', { class: 'ghost mmore', onclick: () => { S.mailMore = s.addr; renderMaily(); } }, T`Ďalšie: ${list.length - more}`) : null),
    flash,
    h('div', { class: 'mbar' },
      h('button', { class: 'primary', title: T('Ich maily pôjdu do inboxu medzi chaty'), onclick: () => decideSender(s.addr, 'want') }, icon('check'), h('span', {}, T('Chcem v inboxe')), h('kbd', {}, 'C')),
      h('button', { class: 'act', title: T('Weft sa od nich odhlási, ak to ponúkajú, a ich maily pôjdu do koša, aj staré; vo vyhľadávaní ostanú'), onclick: () => decideSender(s.addr, 'hide') }, icon('bell-off'), h('span', {}, T('Nechcem')), h('kbd', {}, 'N')),
      h('button', { class: 'act', title: T('Nič nerozhodne, len zmizne, kým nepríde niečo nové'), onclick: seenSender }, icon('eye'), h('span', {}, T('Videné')), h('kbd', {}, 'Ctrl+E'))));
}

/** Maily's keys while no mail is open: ↑↓ senders, C Chcem, N (or O, Zrušiť odber's old key) Nechcem, Ctrl+E Videné (Esc back to the inbox is the
 *  inbox's own, after a ringing call, a code and the board's window). */
export function mailKey(e: KeyboardEvent, key: string, typing: boolean) {
  if (S.box !== 'mail' || S.selected || typing || e.altKey || e.isComposing) return false;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod && (key === 'arrowdown' || key === 'arrowup')) {
    const rows = mailRows();
    const at = rows.findIndex((s) => s.addr === S.mailSel);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (key === 'arrowdown' ? 1 : -1)))];
    if (next && next.addr !== S.mailSel) pickSender(next.addr);
    return true;
  }
  if (!S.mailSel) return false;
  if (mod && !e.shiftKey && key === 'e') { seenSender(); return true; }
  if (mod || e.shiftKey) return false;
  if (key === 'c') { decideSender(S.mailSel, 'want'); return true; }
  if (key === 'n' || key === 'o') { decideSender(S.mailSel, 'hide'); return true; }
  return false;
}

// ------------------------------------------------------------------ Odísť zo skupiny
// Nechcem unsubscribes by itself (the connector host), except from a discussion list: leaving one ends the mail of all
// its people. Settings → Maily offers it for such a sender („Odísť zo skupiny“, O): this window says how the list
// offers it and Enter asks the host to do it now.
/** Where an account's mail goes from an unwanted sender: Gmail's Trash, Outlook's Deleted Items. */
const binOf = (app: string | null | undefined) => (app === 'outlook' ? T('do Odstránených položiek') : T('do koša'));
async function connect(path: string, body?: unknown) {
  const res = await fetch(`/_connect/${path}`, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
    headers: { Authorization: `Bearer ${S.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as Record<string, unknown>;
}
const str = (v: unknown) => (typeof v === 'string' ? v : '');
type Unsub = NonNullable<typeof S.mailUnsub>;
const HOWS = ['click', 'mail', 'web', 'none'] as const;
// Its parts carry data-focus: in Settings, drawn whole, that keeps the keys in the window through a render. While it
// loads the keys sit on the window itself, never on Späť, so an Enter pressed as it gets ready unsubscribes.
const focusUnsubNow = () => (document.querySelector<HTMLElement>('.mailunsub [data-focus="mu:go"]:not([disabled])')
  || document.querySelector<HTMLElement>('.mailunsub'))?.focus({ preventScroll: true });
/** A sentence of the connector host or a bridge (they speak Slovak) in Weft's language: its English when there is
 *  one, else in English Weft's own `fallback`, never Slovak in an English Weft. */
const said = (error: string, fallback: string) => !error ? '' : LANG === 'sk' || T(error) !== error ? T(error) : fallback;
const focusUnsub = () => { focusUnsubNow(); requestAnimationFrame(focusUnsubNow); };
/** O: the window asks the host how the sender offers unsubscribing (read from its newest mail; nothing is sent). */
export async function openUnsub(addr: string, from: Unsub['from']) {
  if (unsubShown()?.addr === addr) return;
  const d: Unsub = { addr, from, phase: 'load' };
  S.mailUnsub = d;
  render();
  focusUnsub();
  try {
    const o = await connect('unsubscribe/offer', { addr });
    d.how = HOWS.find((x) => x === o.how) || 'none';
    d.site = str(o.site); d.url = str(o.url); d.net = str(o.net); d.group = str(o.group); d.unknown = said(str(o.error), T('Weft sa teraz nedozvedel, ako sa od nich odhlásiť.'));
  } catch {
    d.how = 'none';
    d.unknown = T('Weft sa teraz nedozvedel, ako sa od nich odhlásiť.');
  }
  d.phase = 'ask';
  if (S.mailUnsub === d) { render(); focusUnsub(); }
}
/** The window when it is on screen: over its own sender in Maily, or under its row in Settings → Maily. */
export function unsubShown() {
  const d = S.mailUnsub;
  if (!d) return null;
  return d.from === 'maily' ? (S.box === 'mail' && !S.panel && !S.selected && S.mailSel === d.addr ? d : null)
    : (S.panel === 'settings' && S.setTab === 'mail' && setState().addr === d.addr ? d : null);
}
/** Esc anywhere while the window is open closes it first (Maily's and Settings' own Esc come after it). */
export function closeUnsub() {
  const d = S.mailUnsub;
  if (!d || d.phase === 'going') return; // a request on its way finishes; its answer closes the window
  S.mailUnsub = null;
  render();
  if (d.from === 'set') focusSender(d.addr);
}
/** Enter: unsubscribe the way offered. A request that went out stands whatever happens to the window. */
async function unsubGo() {
  const d = S.mailUnsub;
  if (!d || d.phase !== 'ask') return;
  if (d.how === 'web' && d.url) { window.open(d.url, '_blank', 'noopener'); return unsubDone(d, 'web'); }
  if (d.how !== 'click' && d.how !== 'mail') return unsubDone(d, 'none');
  d.phase = 'going';
  d.error = '';
  render();
  try {
    const r = await connect('unsubscribe', { addr: d.addr });
    if (r.sent === true) return unsubDone(d, d.how);
    d.error = said(str(r.error), T('Žiadosť neodišla.')) || T('Žiadosť neodišla.');
    if (str(r.url)) { d.how = 'web'; d.url = str(r.url); }
  } catch {
    d.error = T('Služba teraz neodpovedá, skús to o chvíľu.');
  }
  d.phase = 'ask';
  if (S.mailUnsub === d) { render(); focusUnsub(); }
}
/** Another sender or filter took the place: a window not yet sending goes with its sender. */
const dropUnsub = () => { if (S.mailUnsub && S.mailUnsub.phase !== 'going') S.mailUnsub = null; };
function unsubDone(d: Unsub, how: string) {
  if (S.mailUnsub === d) S.mailUnsub = null;
  optoutAt = 0; // what the host noted shows at once
  if (unwanted(mailRules()[d.addr])) { render(); loadOptout(); if (d.from === 'set') focusSender(d.addr); return; }
  if (d.from === 'set') { setDecide(senderBy(d.addr) || { addr: d.addr } as Sender, 'hide', { how, unsubAt: Date.now() }); return; }
  decideSender(d.addr, 'hide', true, { how, unsubAt: Date.now() });
}
const HOW_TEXT = (d: Unsub) => {
  const acc = d.net === 'outlook' ? T('z tvojho Outlooku') : T('z tvojho Gmailu');
  if (d.group && (d.how === 'click' || d.how === 'mail')) return T`Odísť zo skupiny ${d.group}: Weft pošle žiadosť na ${d.site || T('adresu z hlavičky ich mailu')}${d.how === 'mail' ? ` ${acc}` : ''}. Prestanú ti chodiť maily všetkých ľudí z tej skupiny, nielen od tohto odosielateľa.`;
  return d.how === 'click' ? T`Odhlásenie jedným klikom: Weft pošle žiadosť na ${d.site || T('adresu z hlavičky ich mailu')}. Nič neotváraš.`
    : d.how === 'mail' ? T`Odhlásenie mailom: Weft im ${acc} pošle krátky mail na ${d.site ? T`adresu na ${d.site}` : T('adresu, ktorú na to uviedli')}.`
    : d.how === 'web' ? T`Odhlásenie na ich stránke (${d.site || ''}): otvorí sa v prehliadači a dokončíš ho tam.`
    : d.unknown ? T`${d.unknown} Weft im nič nepošle.` : T('Odhlásenie neponúkajú, Weft im nič nepošle.');
};
/** The window, over Maily's pane or Settings → Maily; its own keys (Enter, Esc) never reach the views under it. */
export function unsubView() {
  const d = S.mailUnsub;
  if (!d) return null;
  const s = senderBy(d.addr);
  const bin = binOf(d.net || s?.app);
  const go = d.how === 'web' ? T('Otvoriť ich stránku') : d.how === 'none' ? T`Posielať ${bin}` : d.group ? T('Odísť zo skupiny') : T('Zrušiť odber');
  return h('div', { class: 'mailunsub', role: 'dialog', 'aria-label': T('Zrušiť odber'), 'data-key': '__unsub', 'data-focus': 'mu:box', tabindex: -1,
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeUnsub(); }
      else if (e.key === 'Enter' && !(e.target as Element).matches('[data-focus="mu:back"]')) { e.preventDefault(); e.stopPropagation(); void unsubGo(); }
      else if (e.key !== 'Tab') e.stopPropagation(); // C, N, O, 1–5, ↑↓, Ctrl+E mean nothing here
    } },
  h('div', { class: 'muhead' }, icon('trash'), h('h3', {}, d.group ? T('Odísť zo skupiny') : T('Zrušiť odber')), h('small', {}, `${s?.name || d.addr} · ${d.addr}`)),
  d.phase === 'load' ? h('p', { class: 'muhow' }, T('Zisťujem, ako sa od nich odhlásiť…')) : [
    h('p', { class: 'muhow' }, icon(d.how === 'none' ? 'close' : d.how === 'web' ? 'link' : d.how === 'mail' ? 'mail' : 'send'), h('span', {}, HOW_TEXT(d))),
    h('p', { class: 'muhow' }, icon('trash'), h('span', {}, T`Čo od nich príde odteraz, Weft presunie ${bin}. Archív Weftu si kópiu nechá, nájdeš ju vo vyhľadávaní.`)),
  ],
  d.error ? h('p', { class: 'muerr', role: 'status' }, d.error) : null,
  d.phase === 'going' ? h('p', { class: 'muhow', role: 'status' }, T('Posiela sa žiadosť…')) : null,
  h('div', { class: 'mufoot' },
    h('button', { type: 'button', class: 'ghost', 'data-focus': 'mu:back', disabled: d.phase === 'going', onclick: closeUnsub }, T('Späť'), h('kbd', {}, 'Esc')),
    h('button', { type: 'button', class: 'primary', 'data-focus': 'mu:go', disabled: d.phase !== 'ask', onclick: () => void unsubGo() }, icon('trash'), h('span', {}, go), h('kbd', {}, 'Enter'))));
}

/** Why an open mail thread is in the inbox, under it: its address is wanted. */
export function mailReason(r: Room) {
  const addr = senderOf(r);
  const rule = mailRules()[addr];
  if (rule?.kind !== 'want' || workMailKeyed(r)) return null;
  return h('div', { class: 'cnote mailwhy' }, T`V inboxe: maily od ${addr} chceš (od ${dayLabel(rule.since)}). `,
    h('button', { class: 'linkbtn', onclick: () => { closeOverlay(); togglePanel('settings', 'mail'); } }, T('Zmeniť v Nastaveniach → Maily')));
}

// ------------------------------------------------------------------ Settings → Maily
const FILTERS: [string, string][] = [['all', T('Všetci')], ['want', T('Chcem')], ['hide', T('Nechcem')], ['none', T('Nerozhodnutí')]];
// „unsub“ is the older Zrušiť odber: Nechcem now, as it does the same.
const KINDS: Record<Kind, string> = { want: T('Chcem'), hide: T('Nechcem'), unsub: T('Nechcem') };
const unwanted = (rule: Rule | undefined) => rule?.kind === 'hide' || rule?.kind === 'unsub';
const PAGE = 50;
type SetState = { filter: string; addr: string | null; all: boolean; count: number };
const setState = (): SetState => (S.mailSet ||= { filter: 'all', addr: null, all: false, count: PAGE });
const fits = (f: string, rule: Rule | undefined) => f === 'all' || (f === 'none' ? !rule : f === 'hide' ? unwanted(rule) : rule?.kind === f);
function setList() {
  const rules = mailRules(), st = setState();
  return mailSenders().filter((s) => fits(st.filter, rules[s.addr]));
}
function setShow(show: 'new' | 'all') {
  putAccount(MAIL_PREFS, { ...mailPrefs(), show }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
function setFilter(f: string) {
  dropUnsub();
  Object.assign(setState(), { filter: f, addr: null, all: false, count: PAGE });
  render();
  focusSet(`mf:${f}`);
}
// Settings is drawn whole: a control with data-focus keeps the keys through any render (render() in 47-one-time-codes.ts).
const focusSet = (id: string) => document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
const focusSender = (addr: string) => focusSet(`ms:${addr}`);
function setPick(addr: string) {
  const st = setState();
  if (st.addr !== addr) dropUnsub();
  st.all = st.addr === addr ? !st.all : false;
  st.addr = addr;
  render();
  focusSender(addr);
}
function setDecide(s: Pick<Sender, 'addr'>, kind: Kind, extra: Partial<Rule> = {}) {
  const was = mailRules()[s.addr];
  if (was?.kind === kind || (kind === 'hide' && unwanted(was))) return;
  if (kind !== 'unsub') dropUnsub(); // Chcem or Nechcem by mouse under an open window: the window goes
  decideSender(s.addr, kind, false, extra);
  optoutAt = 0; // the next draw asks the host what it noted for it
  const st = setState();
  st.all = false;
  // Out of the filter now: the keys go to the row that took its place.
  const list = setList();
  if (!list.some((x) => x.addr === s.addr)) {
    const at = Math.min(list.length - 1, Math.max(0, mailSenders().filter((x) => fits(st.filter, mailRules()[x.addr]) || x.addr === s.addr).findIndex((x) => x.addr === s.addr)));
    st.addr = list[at]?.addr || null;
  }
  render();
  if (st.addr) focusSender(st.addr);
  else focusSet(`mf:${st.filter}`); // the keys stay in Settings → Maily
}
/** ↑↓ rows, 1–4 the filters, Enter all of a sender's mail, C Chcem, N (or O) Nechcem, O on a Nechcem sender of a
 *  discussion list Odísť zo skupiny (on one whose page only offers it, the page); from the section's name on the left
 *  too (its ↑↓ move between sections). */
export function setKeys(e: KeyboardEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || (e.target as Element).matches('input, textarea, select')) return;
  const st = setState();
  const list = setList().slice(0, st.count);
  const at = list.findIndex((s) => s.addr === st.addr);
  const key = e.key.toLowerCase();
  // By key position: on a Slovak keyboard the number row gives + ľ š č ť.
  const n = /^Digit[1-4]$/.test(e.code) ? Number(e.code.slice(5)) - 1 : '1234'.indexOf(e.key);
  if (n >= 0 && (e.key.length === 1 || /^Digit/.test(e.code))) { e.preventDefault(); return setFilter(FILTERS[n]![0]); }
  if (key === 'arrowdown' || key === 'arrowup') {
    e.preventDefault();
    const next = list[Math.max(0, Math.min(list.length - 1, (at < 0 ? -1 : at) + (key === 'arrowdown' ? 1 : -1)))];
    if (next) { if (next.addr !== st.addr) dropUnsub(); st.addr = next.addr; st.all = false; render(); focusSender(next.addr); }
    return;
  }
  const s = list[at];
  if (!s) return;
  if (key === 'enter' && (e.target as Element).matches('.srow')) { e.preventDefault(); return setPick(s.addr); }
  if (key === 'c') { e.preventDefault(); return setDecide(s, 'want'); }
  if (key === 'n' || (key === 'o' && !unwanted(mailRules()[s.addr]))) { e.preventDefault(); return setDecide(s, 'hide'); }
  if (key === 'o') { e.preventDefault(); return optoutAct(s.addr); }
}
/** O on a Nechcem sender: what the host left to Karchi. A discussion list asks in the window; a page opens. */
function optoutAct(addr: string) {
  const o = S.mailOptout?.[addr];
  if (o?.state === 'group') return void openUnsub(addr, 'set');
  if (o?.state === 'web' && o.url) window.open(o.url, '_blank', 'noopener');
}
let optoutAt = 0;
/** What became of each Nechcem sender (unsubscribed how, a group, a page) and how many of its mails went to Trash,
 *  what the forwarding rules did and how many mails with a code went,
 *  asked again at most once a minute while Settings shows them. */
function loadOptout() {
  if (Date.now() - optoutAt < 60_000) return;
  optoutAt = Date.now();
  connect('unsubscribe').then((r) => {
    S.mailTrashed = (r.trashed || {}) as Record<string, number>;
    S.mailOptout = (r.optout || {}) as NonNullable<typeof S.mailOptout>;
    S.mailCodes = Number(r.codes) || 0;
    S.mailForwarded = (r.forward || {}) as NonNullable<typeof S.mailForwarded>;
    render();
  }).catch(() => {});
}
/** One line under a Nechcem sender: how unsubscribing went and how many mails went to Trash since. */
function optoutLine(s: Sender) {
  const o = S.mailOptout?.[s.addr];
  const n = S.mailTrashed?.[s.addr] || 0;
  const bin = s.app === 'outlook' ? T('Odstránené položky') : T('kôš');
  const trash = n ? T`${mailsWord(n)} → ${bin}` : T`ďalšie maily → ${bin}`;
  const what = !o ? T('odhlásenie o chvíľu')
    : o.state === 'sent' ? (o.how === 'mail' ? T`odhlásené mailom ${dayLabel(o.at)}` : T`odhlásené jedným klikom ${dayLabel(o.at)}`)
    : o.state === 'group' ? T`skupina ${o.group}: Weft z nej sám neodíde (O)`
    : o.state === 'web' ? T`odhlásiť sa dá len na ich stránke (O)`
    : o.state === 'going' ? T('odhlasuje sa…')
    : o.state === 'failed' ? (o.tries >= 3 ? T('odhlásenie neprešlo') : T('odhlásenie zatiaľ neprešlo, Weft to skúsi znova'))
    : T('odhlásenie neponúkajú');
  return `${what} · ${trash}`;
}

// ------------------------------------------------------------------ What happens to mail by itself
const forwardRules = () => (S.account[FORWARD] || {}) as Forwards;
const fwForm = () => (S.mailFw ||= { from: '', words: '', to: '', error: '' });
function putForwards(next: Forwards) {
  putAccount(FORWARD, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
/** „Preposielať…“ under a sender: the form opens with their address in it, the keys in „Komu“. */
function forwardFrom(addr: string) {
  Object.assign(fwForm(), { from: addr, error: '' });
  sk.open('mail-forward');
  render();
  focusSet('fw:to');
  document.querySelector('.setpane [data-focus="fw:to"]')?.scrollIntoView({ block: 'center' });
}
function addForward() {
  const f = fwForm();
  const rule = readForward(f.from, f.words, f.to, Date.now());
  if (typeof rule === 'string') {
    f.error = rule === 'from' ? T('Od: napíš celú adresu alebo @doménu.')
      : rule === 'to' ? T`Komu: napíš e-mailovú adresu, najviac ${MAX_TO} oddelených čiarkou.` : T('Odosielateľovi sa jeho vlastné maily neposielajú.');
    render();
    return focusSet(rule === 'from' ? 'fw:from' : 'fw:to');
  }
  S.mailFw = undefined;
  const id = `f${Date.now().toString(36)}`;
  putForwards({ ...forwardRules(), [id]: rule });
  // Its row stands above the form: the keys and the view go to it, so he sees it runs.
  focusSet(`fwo:${id}`);
  document.querySelector(`.setpane [data-focus="fwo:${id}"]`)?.scrollIntoView({ block: 'center' });
}
/** One rule: who from and to whom, under it the words it waits for and what it did. */
function forwardRow(id: string, r: Forward) {
  const did = S.mailForwarded?.[id];
  const note = [r.words ? T`predmet obsahuje „${r.words}“` : '', did?.sent ? T`preposlané: ${did.sent}, naposledy ${dayLabel(did.last)}` : T('zatiaľ nič neprišlo'),
    did?.error ? said(did.error, T('posledný mail neodišiel')) : ''].filter(Boolean).join(' · ');
  const name = `${r.from} → ${r.to.join(', ')}`;
  return sk.row({ label: name, note, key: `fw:${id}`, cls: 'fwrule', control: [
    h('button', { type: 'button', class: 'ghost', 'data-focus': `fwx:${id}`, 'aria-label': T`Zmazať preposielanie ${name}`, title: T('Zmazať'), onclick: () => { const next = { ...forwardRules() }; delete next[id]; putForwards(next); } }, icon('trash')),
    // Turned on again, it counts from now: what came while it was off stays here.
    sk.switch(!r.off, (on) => putForwards({ ...forwardRules(), [id]: on ? { from: r.from, words: r.words, to: r.to, since: Date.now() } : { ...r, off: true } }), { 'aria-label': name, 'data-focus': `fwo:${id}` })] });
}
function autoSettings() {
  const f = fwForm();
  const field = (k: 'from' | 'words' | 'to', label: string, note: string, placeholder: string) => sk.row({ label, note, control: h('input', { value: f[k], placeholder, 'aria-label': label, 'data-focus': `fw:${k}`,
    spellcheck: false, autocapitalize: 'none', autocomplete: 'off', oninput: (e: Event) => { f[k] = (e.currentTarget as HTMLInputElement).value; },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); addForward(); } } }) });
  return sk.section(T('Samo od seba'),
    sk.toggle({ label: T('Maily s kódom do koša'), on: mailPrefs().tokens !== false,
      note: S.mailCodes ? T`Overovacie kódy a prihlasovacie odkazy, hodinu po príchode. Zatiaľ ${S.mailCodes}.` : T('Overovacie kódy a prihlasovacie odkazy, hodinu po príchode.'),
      input: { 'data-focus': 'mail:tokens' }, change: (on) => { putAccount(MAIL_PREFS, { ...mailPrefs(), tokens: on }).catch(() => alert(T('Nastavenie sa neuložilo.'))); render(); } }),
    Object.entries(forwardRules()).map(([id, r]) => (r && Array.isArray(r.to) ? forwardRow(id, r) : null)),
    sk.more({ id: 'mail-forward', label: T('Automaticky preposielať'), note: T('Nové maily od niekoho pošle Weft sám ďalej.') }, () => [
      field('from', T('Od'), T('Adresa alebo celá doména, napríklad @skola.sk.'), 'meno@skola.sk'),
      field('words', T('Slová v predmete'), T('Nepovinné: len maily, ktoré ich majú.'), T('faktúra')),
      field('to', T('Komu'), T('Viac adries oddeľ čiarkou.'), 'niekto@example.com'),
      f.error ? h('p', { class: 'fwerr', role: 'alert' }, f.error) : null,
      h('div', { class: 'sacts' }, h('button', { type: 'button', class: 'primary', 'data-focus': 'fw:add', onclick: addForward }, icon('forward'), h('span', {}, T('Preposielať')))),
      h('p', {}, T('Platí pre maily, ktoré prídu odteraz, aj s prílohami, z tvojej adresy, na ktorú prišli. Maily s kódom sa neposielajú nikdy.'))]));
}
export function mailSettings() {
  loadOptout();
  const st = setState(), rules = mailRules(), show = mailPrefs().show || 'new';
  const all = mailSenders();
  const list = setList();
  return h('div', { class: 'mailset' },
    sk.section(T('Zobrazenie'),
      sk.choice({ label: T('Maily ukazujú'), value: show, options: [['new', T('Len nové')], ['all', T('Všetky')]], change: setShow,
        note: show === 'new' ? T('Čo si ešte nevidel; videné zmiznú.') : T('Aj videné, sivou.'), button: (v) => ({ 'data-focus': `mo:${v}` }) }),
      sk.more({ id: 'mail-how', label: T('Ako fungujú Maily') }, () => [
        h('p', {}, T('Gmail a Outlook po odosielateľoch: pri každej adrese povieš, či jej maily chceš v inboxe. Nechcem sa od nich aj odhlási, ak to ponúkajú, a ich maily pôjdu do koša, aj staré. V schránke ostanú objednávky, faktúry, maily s prílohou a ľudia, ktorí píšu cez skupinu.')),
        h('p', {}, T('Mail, ktorý otvoríš kdekoľvek vo Wefte, je videný a do inboxu už nepríde. Čo je v koši, sa z Gmailu stratí po 30 dňoch; Weft si kópiu nechá, nájde ju Ctrl+K.')),
        h('p', {}, T('Klávesy: ↑↓ odosielateľ, 1–4 filtre, Enter všetky maily, C Chcem, N Nechcem.'))])),
    autoSettings(),
    sk.section(T('Odosielatelia'),
      h('div', { class: 'set-row wide' }, h('div', { class: 'chips' }, FILTERS.map(([f, label], i) => h('button', { type: 'button', class: `chip${st.filter === f ? ' on' : ''}`, 'data-f': f, 'data-focus': `mf:${f}`, 'aria-pressed': String(st.filter === f), onclick: () => setFilter(f) },
        `${label} ${all.filter((s) => fits(f, rules[s.addr])).length}`, h('kbd', {}, String(i + 1)))))),
      list.length ? null : sk.row({ label: T('Nikto taký.') }),
    h('div', { class: 'slist' }, list.slice(0, st.count).map((s) => {
      const rule = rules[s.addr];
      const open = st.addr === s.addr;
      const shown = open ? (st.all ? s.threads : s.threads.slice(0, 2)) : [];
      return h('div', { class: `srowwrap${open ? ' on' : ''}`, 'data-key': s.addr },
        h('button', { type: 'button', class: 'srow', 'data-addr': s.addr, 'data-focus': `ms:${s.addr}`, 'aria-expanded': String(open), onclick: () => setPick(s.addr) },
          avatar(null, s.name, 28),
          // The Trash line goes under the address: beside the tag it would squeeze the name to nothing.
          h('span', { class: 'rmeta' }, h('b', {}, s.name), h('small', {}, s.addr),
            unwanted(rule) ? h('small', { class: 'strash' }, optoutLine(s)) : null),
          h('span', { class: `tag ${rule?.kind === 'want' ? 'ok' : 'off'}` },
            rule ? `${KINDS[rule.kind]} ${T`od ${dayLabel(rule.since)}`}` : T('nerozhodnutý')),
          h('small', { class: 'scount' }, mailsWord(s.threads.length))),
        open ? h('div', { class: 'sopen' },
          shown.map((t) => h('div', { class: 'smail' }, h('time', {}, listDate(t.ts)), h('span', {}, t.subject || T('(bez predmetu)')))),
          !st.all && s.threads.length > 2 ? h('small', {}, T`Enter: všetky maily (${s.threads.length})`) : null,
          h('div', { class: 'sacts' },
            h('button', { type: 'button', 'data-focus': `mw:${s.addr}`, class: `ghost${rule?.kind === 'want' ? ' on' : ''}`, disabled: rule?.kind === 'want', onclick: () => setDecide(s, 'want') }, icon('check'), h('span', {}, T('Chcem')), h('kbd', {}, 'C')),
            h('button', { type: 'button', 'data-focus': `mh:${s.addr}`, class: `ghost${unwanted(rule) ? ' on' : ''}`, disabled: unwanted(rule), onclick: () => setDecide(s, 'hide') }, icon('bell-off'), h('span', {}, T('Nechcem')), h('kbd', {}, 'N')),
            h('button', { type: 'button', 'data-focus': `mf:${s.addr}`, class: 'ghost', title: T('Nové maily od nich pošle Weft sám ďalej'), onclick: () => forwardFrom(s.addr) }, icon('forward'), h('span', {}, T('Preposielať…'))),
            unwanted(rule) && S.mailOptout?.[s.addr]?.state === 'group' ? h('button', { type: 'button', 'data-focus': `mu:${s.addr}`, class: 'ghost', onclick: () => optoutAct(s.addr) }, icon('trash'), h('span', {}, T('Odísť zo skupiny')), h('kbd', {}, 'O')) : null,
            unwanted(rule) && S.mailOptout?.[s.addr]?.state === 'web' ? h('button', { type: 'button', 'data-focus': `mu:${s.addr}`, class: 'ghost', onclick: () => optoutAct(s.addr) }, icon('link'), h('span', {}, T('Otvoriť ich stránku')), h('kbd', {}, 'O')) : null),
            unwanted(rule) ? h('small', {}, S.mailOptout?.[s.addr]?.state === 'sent'
              ? T('Odhlásenie sa vrátiť nedá (žiadosť už odišla); Chcem ich maily len prestane posielať do koša.')
              : T('Chcem ich maily prestane posielať do koša a vráti ich do inboxu.')) : null,
            S.mailUnsub?.from === 'set' && S.mailUnsub.addr === s.addr ? unsubView() : null) : null);
    })),
    list.length > st.count ? h('button', { type: 'button', class: 'set-row set-more', onclick: () => { st.count += PAGE; render(); } }, h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, T`Ukázať ďalších (${list.length - st.count})`))) : null));
}
