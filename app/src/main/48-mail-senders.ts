import type { Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { MAIL_APPS, S, appOf, avatar, closeOverlay, dayLabel, fullDate, h, listDate, offered, preview, putAccount, render, roomModel, select, setBox, togglePanel, workMailKeyed } from './all.ts';
import { MAIL_PREFS, SEEN_MAIL, SENDERS, decideRule, forgetSeen, groupSenders, isFresh, markSeen, newSince, rawCount, rawSenders, wanted } from '../mail-senders.ts';
import type { Kind, Prefs, Rule, Rules, Seen, Sender, Thread } from '../mail-senders.ts';
// ------------------------------------------------------------------ Maily by sender (docs/navrhy/2026-12-inbox-zero)
// The view „Maily“ (S.box 'mail': the inbox head's „Maily“ button, Ctrl+J → Zobraziť: Maily) lists every sender
// (address) of new mail Karchi has not decided on, one row each; its pane shows that sender's new mail and asks
// Chcem (C: their mail comes into the inbox), Nechcem (N: never shown again) or Videné (Ctrl+E). Leaving a sender
// whose mail was in sight makes it seen. Settings → Maily lists every sender and changes the word. The rules are
// in ../mail-senders.ts.

export const mailRules = () => (S.account[SENDERS] || {}) as Rules;
export const mailSeen = () => (S.account[SEEN_MAIL] || {}) as Seen;
export const mailPrefs = () => (S.account[MAIL_PREFS] || {}) as Prefs;
/** A mail thread's sender as the archive names it (its newest mail of someone else), kept by takeArchiveChats. */
export const senderOf = (r: Room | null | undefined) => r?.mailFrom || '';
/** A thread of an address Karchi wants, newer than his word: it is in the inbox like a work address's (workMailNew). */
export const wantMailNew = (r: Room) => !!r.archiveOnly && wanted(mailRules()[senderOf(r)], r.archiveLast || 0);

const pl = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
const mailsWord = (n: number) => pl(n, T('mail'), T('maily'), T('mailov'));

// The archive's mail threads change only when its list comes again (takeArchiveChats bumps mailTick).
let mailTick = 0;
export const mailChanged = () => { mailTick++; };
let threadMemo: { tick: number; list: Thread[] } | null = null;
export function mailThreads(): Thread[] {
  if (threadMemo?.tick === mailTick) return threadMemo.list;
  const list: Thread[] = [];
  for (const r of S.rooms.values()) {
    if (!r.archiveOnly || !MAIL_APPS.includes(r.app as string) || !senderOf(r)) continue;
    const title = r.bridgeName || '';
    const sep = title.indexOf(' · ');
    list.push({ id: r.id, addr: senderOf(r), name: r.mailName || '', app: r.app!, account: r.mailAddress || '',
      ts: r.archiveLast || 0, mine: !!r.archiveLastMine, subject: sep < 0 ? '' : title.slice(sep + 3), preview: '' });
  }
  threadMemo = { tick: mailTick, list };
  return list;
}
let senderMemo: { tick: number; seen: Seen; prefs: Prefs; list: Sender[] } | null = null;
/** Every sender, newest first; recounted when the archive's list, the seen marks or the preferences change. */
export function mailSenders(): Sender[] {
  const seen = mailSeen(), prefs = mailPrefs();
  if (senderMemo?.tick === mailTick && senderMemo.seen === seen && senderMemo.prefs === prefs) return senderMemo.list;
  senderMemo = { tick: mailTick, seen, prefs, list: groupSenders(mailThreads(), seen, prefs, Date.now()) };
  return senderMemo.list;
}
export const senderBy = (addr: string | null | undefined) => (addr ? mailSenders().find((s) => s.addr === addr) : undefined);
/** The senders Maily lists now. */
export const mailRows = () => rawSenders(mailSenders(), mailRules(), mailPrefs().show, S.mailKeep || null);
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
  if (S.selected) select(null); else render();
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
  S.mailFlash = T`${s.name}: videné. Keď od nich príde niečo nové, ukáže sa to tu znova.`;
  render();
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
    : kind === 'hide' ? T`${name}: nechceš. Ich maily sem ani do inboxu už neprídu, nájdeš ich len vo vyhľadávaní.`
    : T`${name}: odber zrušený.`;
  if (moving) {
    S.mailShown = null;
    S.mailSel = next?.addr || null;
    S.mailKeep = S.mailSel;
  }
  render();
}

/** The inbox's way into Maily, on top of its list, with the count of new mail from undecided senders. */
export function mailButton() {
  if (S.box !== 'inbox' || !offered.mail() || !mailThreads().length) return null;
  const n = newMailCount();
  return h('button', { class: `mailbtn${n ? ' has' : ''}`, 'data-key': '__maily', title: T('Maily od odosielateľov, o ktorých si ešte nerozhodol (aj Ctrl+J → Zobraziť: Maily)'), onclick: () => setBox('mail') },
    icon('mail'), h('span', {}, T('Maily')), h('small', {}, n ? pl(n, T('nový'), T('nové'), T('nových')) : T('nič nové')));
}
export const mailHeadNote = () => `${mailPrefs().show === 'all' ? T('všetky') : T('len nové')} · ${pl(mailRows().length, T('odosielateľ'), T('odosielatelia'), T('odosielateľov'))}`;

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
/** The newest mail's text of a thread, short. */
function previewOf(id: string) {
  const r = S.rooms.get(id);
  const body = r ? String(roomModel(r).messages.at(-1)?.content?.body || '') : '';
  return body.replace(/\s+/g, ' ').trim().slice(0, 200);
}
const SHOWN = 30; // threads drawn at first in the pane; „Ďalšie“ shows the rest
export function senderPane() {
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
    h('div', { class: 'mphead' },
      h('h2', {}, s.name),
      h('div', { class: 'from' }, h('b', {}, s.addr), ` · ${app?.name || s.app}${s.account ? ` ${s.account}` : ''}`),
      h('div', { class: 'reason' }, icon('eye'), h('span', {}, hintOf(s)))),
    h('div', { class: 'mails', 'data-scroll': `mail:${s.addr}` },
      list.slice(0, more).map((t) => h('button', {
        class: `mrow${fresh.includes(t) ? '' : ' old'}`, 'data-key': t.id, title: T('Otvoriť mail'),
        onclick: () => select(t.id),
      }, h('time', {}, `${dayLabel(t.ts)} ${listDate(t.ts).includes(':') ? listDate(t.ts) : ''}`.trim()), h('b', {}, t.subject || T('(bez predmetu)')), h('p', {}, previewOf(t.id)))),
      list.length > more ? h('button', { class: 'ghost mmore', onclick: () => { S.mailMore = s.addr; render(); } }, T`Ďalšie: ${list.length - more}`) : null),
    flash,
    h('div', { class: 'mbar' },
      h('button', { class: 'primary', title: T('Ich maily pôjdu do inboxu medzi chaty'), onclick: () => decideSender(s.addr, 'want') }, icon('check'), h('span', {}, T('Chcem v inboxe')), h('kbd', {}, 'C')),
      h('button', { class: 'act', title: T('Ich maily sa už neukážu, ostanú vo vyhľadávaní'), onclick: () => decideSender(s.addr, 'hide') }, icon('bell-off'), h('span', {}, T('Nechcem')), h('kbd', {}, 'N')),
      h('button', { class: 'act', title: T('Nič nerozhodne, len zmizne, kým nepríde niečo nové'), onclick: seenSender }, icon('eye'), h('span', {}, T('Videné')), h('kbd', {}, 'Ctrl+E'))));
}

/** Maily's keys while no mail is open: ↑↓ senders, C Chcem, N Nechcem, Ctrl+E Videné, Esc back to the inbox. */
export function mailKey(e: KeyboardEvent, key: string, typing: boolean) {
  if (S.box !== 'mail' || S.selected || typing || e.altKey || e.isComposing) return false;
  const mod = e.ctrlKey || e.metaKey;
  if (key === 'escape') { setBox('inbox'); return true; }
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
  if (key === 'n') { decideSender(S.mailSel, 'hide'); return true; }
  return false;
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
const FILTERS: [string, string][] = [['all', T('Všetci')], ['want', T('Chcem')], ['hide', T('Nechcem')], ['unsub', T('Odber zrušený')], ['none', T('Nerozhodnutí')]];
const KINDS: Record<Kind, string> = { want: T('Chcem'), hide: T('Nechcem'), unsub: T('Odber zrušený') };
const PAGE = 50;
type SetState = { filter: string; addr: string | null; all: boolean; count: number };
const setState = (): SetState => (S.mailSet ||= { filter: 'all', addr: null, all: false, count: PAGE });
const fits = (f: string, rule: Rule | undefined) => f === 'all' || (f === 'none' ? !rule : rule?.kind === f);
function setList() {
  const rules = mailRules(), st = setState();
  return mailSenders().filter((s) => fits(st.filter, rules[s.addr]));
}
function setShow(show: 'new' | 'all') {
  putAccount(MAIL_PREFS, { ...mailPrefs(), show }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
function setFilter(f: string) {
  Object.assign(setState(), { filter: f, addr: null, all: false, count: PAGE });
  render();
  focusSet(`mf:${f}`);
}
// Settings is drawn whole: a control with data-focus keeps the keys through any render (render() in 47-one-time-codes.ts).
const focusSet = (id: string) => document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
const focusSender = (addr: string) => focusSet(`ms:${addr}`);
function setPick(addr: string) {
  const st = setState();
  st.all = st.addr === addr ? !st.all : false;
  st.addr = addr;
  render();
  focusSender(addr);
}
function setDecide(s: Sender, kind: Kind) {
  if (mailRules()[s.addr]?.kind === kind) return;
  decideSender(s.addr, kind, false);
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
/** ↑↓ rows, 1–5 the filters, Enter all of a sender's mail, C Chcem, N Nechcem; from the section's name on the left
 *  too (its ↑↓ move between sections). */
export function setKeys(e: KeyboardEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || (e.target as Element).matches('input, textarea, select')) return;
  const st = setState();
  const list = setList().slice(0, st.count);
  const at = list.findIndex((s) => s.addr === st.addr);
  const key = e.key.toLowerCase();
  const n = '12345'.indexOf(e.key);
  if (n >= 0 && e.key.length === 1) { e.preventDefault(); return setFilter(FILTERS[n]![0]); }
  if (key === 'arrowdown' || key === 'arrowup') {
    e.preventDefault();
    const next = list[Math.max(0, Math.min(list.length - 1, (at < 0 ? -1 : at) + (key === 'arrowdown' ? 1 : -1)))];
    if (next) { st.addr = next.addr; st.all = false; render(); focusSender(next.addr); }
    return;
  }
  const s = list[at];
  if (!s) return;
  if (key === 'enter' && (e.target as Element).matches('.srow')) { e.preventDefault(); return setPick(s.addr); }
  if (key === 'c') { e.preventDefault(); return setDecide(s, 'want'); }
  if (key === 'n') { e.preventDefault(); return setDecide(s, 'hide'); }
}
export function mailSettings() {
  const st = setState(), rules = mailRules(), show = mailPrefs().show || 'new';
  const all = mailSenders();
  const list = setList();
  const opt = (v: 'new' | 'all', label: string, sub: string) => h('button', { type: 'button', 'data-focus': `mo:${v}`, class: `opt${show === v ? ' on' : ''}`, 'aria-pressed': String(show === v), onclick: () => setShow(v) }, h('b', {}, label), h('small', {}, sub));
  return h('div', { class: 'mailset' },
    h('h2', {}, T('Maily')),
    h('p', {}, T('Gmail a Outlook po odosielateľoch: pri každej adrese povieš, či jej maily chceš v inboxe. Klávesy: ↑↓, 1–5 filtre, Enter všetky maily, C Chcem, N Nechcem.')),
    h('h3', {}, T('Zobrazenie Maily ukazuje')),
    h('div', { class: 'opts' }, opt('new', T('Len nové'), T('čo si ešte nevidel; videné zmiznú')), opt('all', T('Všetky'), T('aj videné, sivou'))),
    h('h3', {}, T('Odosielatelia')),
    h('div', { class: 'chips' }, FILTERS.map(([f, label], i) => h('button', { type: 'button', class: `chip${st.filter === f ? ' on' : ''}`, 'data-f': f, 'data-focus': `mf:${f}`, 'aria-pressed': String(st.filter === f), onclick: () => setFilter(f) },
      `${label} ${all.filter((s) => fits(f, rules[s.addr])).length}`, h('kbd', {}, String(i + 1))))),
    list.length ? null : h('p', {}, T('Nikto taký.')),
    h('div', { class: 'slist' }, list.slice(0, st.count).map((s) => {
      const rule = rules[s.addr];
      const open = st.addr === s.addr;
      const shown = open ? (st.all ? s.threads : s.threads.slice(0, 2)) : [];
      return h('div', { class: `srowwrap${open ? ' on' : ''}`, 'data-key': s.addr },
        h('button', { type: 'button', class: 'srow', 'data-addr': s.addr, 'data-focus': `ms:${s.addr}`, 'aria-expanded': String(open), onclick: () => setPick(s.addr) },
          avatar(null, s.name, 28),
          h('span', { class: 'rmeta' }, h('b', {}, s.name), h('small', {}, s.addr)),
          h('span', { class: `tag ${rule?.kind === 'want' ? 'ok' : rule?.kind === 'unsub' ? 'warn' : 'off'}` },
            rule ? `${KINDS[rule.kind]} ${T`od ${dayLabel(rule.since)}`}` : T('nerozhodnutý')),
          h('small', { class: 'scount' }, mailsWord(s.threads.length))),
        open ? h('div', { class: 'sopen' },
          shown.map((t) => h('div', { class: 'smail' }, h('time', {}, listDate(t.ts)), h('span', {}, t.subject || T('(bez predmetu)')))),
          !st.all && s.threads.length > 2 ? h('small', {}, T`Enter: všetky maily (${s.threads.length})`) : null,
          h('div', { class: 'sacts' },
            h('button', { type: 'button', 'data-focus': `mw:${s.addr}`, class: `ghost${rule?.kind === 'want' ? ' on' : ''}`, disabled: rule?.kind === 'want', onclick: () => setDecide(s, 'want') }, icon('check'), h('span', {}, T('Chcem')), h('kbd', {}, 'C')),
            h('button', { type: 'button', 'data-focus': `mh:${s.addr}`, class: `ghost${rule?.kind === 'hide' ? ' on' : ''}`, disabled: rule?.kind === 'hide', onclick: () => setDecide(s, 'hide') }, icon('bell-off'), h('span', {}, T('Nechcem')), h('kbd', {}, 'N')))) : null);
    })),
    list.length > st.count ? h('button', { type: 'button', class: 'ghost', onclick: () => { st.count += PAGE; render(); } }, T`Ukázať ďalších (${list.length - st.count})`) : null);
}
