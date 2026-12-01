import { T } from '../i18n.ts';
import type { Child, Entry, LinkApp, Login, Overlay, StashItem } from '../types.ts';
import { icon } from '../icons.ts';
import { LINKS, S, appLabel, appOf, archiveFixed, bcBeta, bcKeyOf, canMerge, closeThread, ctxItem, ctxMenu, dayLabel, dmPartner, eduAtts, eduNote, entryOf, entryRooms, entryWorkPeople, fileContent, fileSize, h, isNetGroup, isWork, joinedPeople, listScroll, netKey, offered, openBroadcast, openChatLook, openGallery, openMembers, openMergePick, openNick, openProfile, openRemind, personChat, prov, q, remindAt, remindChoices, render, resultRow, roomTitle, selKey, select, setWork, stashDo, stashFor, stashMemo, stashNow, stashedFiles, takeFiles, timeLabel, toggleArchive, toggleLow, togglePanel, toggleRead, unmergeChats } from './all.ts';
// ------------------------------------------------------------------ new mail (Gmail, Outlook)

export const MAIL_APPS = ['gmail', 'outlook'];
export type MailAccount = Login & { app: LinkApp; key: string };
/** A stashed draft as the stash keeps it (`weft draft --mail` writes `mail`; a thread's answer names its room). */
type StashMail = Parameters<typeof stashedFiles>[0] & { room?: string; mail?: { to?: string; cc?: string; subject?: string; from?: string; [k: string]: unknown } };
/** The rooms with something stashed, kept beside the stash's own memo (main/04-stash.ts stashMemo). */
type MemoRooms = { rooms?: { view: unknown; set: Set<string> } };
/** One of the menu's rows (main/31-editing-and-deleting-own.ts ctxItem, with the menu's own click handling). */
type MenuItem = (glyph: Child, label: string, note: string | null, fn: () => void) => HTMLElement;
/** Mail logins that can send: the ones each bridge holds and that are not waiting for a new sign-in, each with its
 *  app and a key ("gmail:<id>") that names it among all of them. */
export const mailAccounts = (): MailAccount[] => MAIL_APPS.flatMap((id) => (S.links[id] || [])
  .filter((l) => l.state?.state_event !== 'BAD_CREDENTIALS')
  .map((l) => ({ ...l, app: LINKS.find((a) => a.id === id)!, key: `${id}:${l.id}` })));
/** The account the open mail goes from (an older draft's plain id is a Gmail one); null when that account is no
 *  longer connected: the mail then never goes from another one by itself. */
export const mailFrom = () => {
  const from = S.mail?.from || '';
  if (!from) return mailAccounts()[0] || null;
  return mailAccounts().find((l) => l.key === from || (!from.includes(':') && l.app.id === 'gmail' && l.id === from)) || null;
};
/** The app of the open mail's account, also when it is not connected now. */
export const mailApp = () => mailFrom()?.app || LINKS.find((a) => a.id === (S.mail?.from?.includes(':') ? S.mail.from.split(':')[0] : 'gmail'))!;
export const MAIL = 'mail:new';
// Gmail takes 25 MB per mail and files grow by a third on the way; Outlook.com takes 20 MB of files. The bridges
// hold the same limits.
export const MAIL_LIMITS: Record<string, { bytes: number; mb: number }> = { gmail: { bytes: 25 * 1024 * 1024 * 3 / 4, mb: 18 }, outlook: { bytes: 20 * 1024 * 1024, mb: 20 } };
export const mailLimit = () => MAIL_LIMITS[mailApp()?.id] || MAIL_LIMITS.gmail!;
/** A mail being written that a reload would lose. */
export const mailUnsent = () => !!S.mail && !S.mail.sent && (['to', 'cc', 'subject', 'text'].some((k) => String(S.mail![k] || '').trim()) || !!S.attach.get(MAIL)?.length);

export function openMail(to = '', subject = '', account = '') {
  S.overlay = null;
  const from = account || mailFrom()?.key || '';
  // A mail being written stays; a new address and subject only fill empty fields, and a reply that names its account
  // (a mail thread's) goes from it. A mail already written to someone else, or one without an address that a thread's
  // reply would take over, is replaced only when Karchi agrees.
  const m = S.mail && !S.mail.sent ? S.mail : null;
  const was = m?.to!.trim() || '';
  const other = m && to && mailUnsent() && (was ? was.toLowerCase() !== to.trim().toLowerCase() : !!account);
  if (other && !confirm(T`Máš rozpísaný mail${was ? T` pre ${was}` : ''}. Zahodiť ho a písať odpoveď pre ${to}?`)) S.mail = m;
  else if (m && !other) S.mail = { ...m, from: account || m.from, to: m.to || to, subject: m.subject || subject };
  else {
    if (other) S.attach.delete(MAIL); // the discarded mail's files go with it
    S.mail = { from, to, cc: '', subject, text: '' };
  }
  select(MAIL);
  S.focusComposer = false;
  setTimeout(() => document.querySelector<HTMLElement>(`[data-root="mail:${!S.mail!.to ? 'to' : S.mail!.subject ? 'text' : 'subject'}"]`)?.focus());
}

/** The new mail on the right: from, to, copy, subject, text and files; Ctrl+Enter sends. */
export function mailView() {
  const m = S.mail || (S.mail = { from: mailAccounts()[0]?.key || '', to: '', cc: '', subject: '', text: '' });
  const accounts = mailAccounts();
  const sender = mailFrom();
  const files = S.attach.get(MAIL) || [];
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMail(); } };
  const field = (id: string, label: string, props: Record<string, unknown> = {}) => h('label', { class: 'mfield' }, h('span', {}, label),
    h('input', { value: m[id], 'data-root': `mail:${id}`, disabled: !!m.sending, oninput: (e: { target: HTMLInputElement }) => { m[id] = e.target.value; }, onkeydown: keys, ...props }));
  const head = h('div', { class: 'chead' },
    h('button', { class: 'back', title: T('Späť'), onclick: closeThread }, '‹'),
    h('div', { class: 'icon mailicon' }, icon('mail')),
    h('div', { class: 'ctitle' }, h('b', {}, m.reply && sender?.key === m.replyFrom ? T('Odpoveď mailom') : T('Nový mail')), h('small', {}, h('img', { src: mailApp().icon, alt: '' }), appLabel(mailApp()))));
  if (m.sent) {
    return h('div', { class: 'detail chat mail' }, head,
      h('div', { class: 'msgs' }, h('div', { class: 'cstart' }, m.sent,
        h('div', {}, h('button', { class: 'primary', onclick: () => { S.mail = null; openMail('', '', m.from); } }, T('Napísať ďalší'))))));
  }
  // Without any account a mail already being written stays on screen (it says why it cannot go when sent).
  if (!accounts.length && !mailUnsent()) {
    return h('div', { class: 'detail chat mail' }, head, h('div', { class: 'msgs' }, h('div', { class: 'cstart' }, T('Najprv pripoj Gmail alebo Outlook v Nastaveniach → Účty.'))));
  }
  return h('div', { class: 'detail chat mail' }, head,
    h('div', { class: 'mailform' },
      accounts.length > 1 || !sender
        ? h('label', { class: 'mfield' }, h('span', {}, T('Od')), h('select', { disabled: !!m.sending, onchange: (e: { target: HTMLSelectElement }) => { m.from = e.target.value; m.error = ''; render(); } },
          sender ? null : h('option', { value: '', selected: true, disabled: true }, T('vyber účet (pôvodný už nie je pripojený)')),
          accounts.map((l) => h('option', { value: l.key, selected: l.key === sender?.key }, new Set(accounts.map((x) => x.app)).size > 1 ? `${l.name} (${l.app.name})` : l.name))))
        : h('div', { class: 'mfield' }, h('span', {}, T('Od')), h('span', { class: 'mfrom' }, accounts[0]!.name)),
      m.reply ? h('div', { class: 'note', 'data-key': 'mreply' }, sender?.key === m.replyFrom
        ? T`Odpoveď vo vlákne ${mailThreadTitle(m.reply)}`
        : T`Z iného účtu, ako na ktorý vlákno ${mailThreadTitle(m.reply)} prišlo, odíde ako nový mail.`) : null,
      field('to', 'Komu', { placeholder: T('adresa@gmail.com, ďalšia@…'), type: 'email', multiple: true }),
      field('cc', T('Kópia')),
      field('subject', T('Predmet')),
      h('textarea', { class: 'mtext', value: m.text, placeholder: T('Text mailu… (Ctrl+Enter odošle)'), 'data-root': 'mail:text', disabled: !!m.sending,
        oninput: (e: { target: HTMLTextAreaElement }) => { m.text = e.target.value; }, onkeydown: keys }),
      eduNote(MAIL),
      m.error ? h('div', { class: 'note' }, m.error) : null,
      eduAtts(MAIL),
      h('div', { class: 'mfoot' },
        h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: { target: HTMLInputElement }) => { const files = [...e.target.files!]; e.target.value = ''; takeFiles(files); } }),
        h('button', { class: 'ghost attachfile', disabled: !!m.sending, title: T('Pridať prílohu (aj Ctrl+V alebo pretiahnutím)'), onclick: (e: MouseEvent) => ((e.currentTarget as HTMLElement).previousSibling as HTMLInputElement).click() }, icon('plus'), T('Príloha')),
        files.length ? h('small', {}, fileSize(files.reduce((n, f) => n + f.size, 0))) : null,
        h('button', { class: 'primary', disabled: !!m.sending, onclick: sendMail }, m.sending ? T('Odosielam…') : T('Odoslať')))));
}

export async function sendMail() {
  const m = S.mail;
  if (!m || m.sending) return;
  const files = S.attach.get(MAIL) || [];
  if (!m.to!.trim()) { m.error = T('Napíš, komu mail ide.'); return render(); }
  if (!m.text!.trim() && !files.length) { m.error = T('Mail je prázdny.'); return render(); }
  const sender = mailFrom();
  if (!sender) {
    m.error = m.from ? T`Účet ${m.from.split(':').slice(1).join(':') || m.from} už nie je pripojený. Vyber iný v poli Od alebo ho pripoj v Nastaveniach → Účty.` : T('Najprv pripoj Gmail alebo Outlook v Nastaveniach → Účty.');
    return render();
  }
  if (files.reduce((n, f) => n + f.size, 0) > mailLimit().bytes) { m.error = T`Prílohy spolu nad ${mailLimit().mb} MB ${sender.app.name} neprenesie.`; return render(); }
  // The draft left the stash meanwhile (sent or deleted in another window): say so once, a second press sends.
  if (m.stash && !(stashNow().items || []).some((it) => it.id === m.stash)) {
    m.stash = '';
    m.error = T('Tento koncept už nie je v Odložených: odišiel alebo ho zmazali v inom okne. Ak ho chceš poslať aj tak, odošli ho znova.');
    return render();
  }
  m.sending = true;
  m.error = '';
  render();
  try {
    const uploaded = await Promise.all(files.map(async (f) => {
      const c = await fileContent(f);
      return { url: c.url, name: f.name, mimetype: c.info.mimetype };
    }));
    const reply = m.reply && sender.key === m.replyFrom ? m.reply : '';
    await prov(sender.app, 'POST', `/send/${q(sender.id)}`, { to: m.to, cc: m.cc, subject: m.subject, text: m.text, files: uploaded, ...(reply ? { reply } : {}) });
    if (m.stash) stashDo({ op: 'del', id: m.stash }); // the draft it was made from is done
    S.mail = { from: sender.key, sent: reply ? T`Odpoveď odišla z ${sender.name} na ${m.to!.trim()} do vlákna ${mailThreadTitle(reply)}. ${sender.app.name} ju má v Odoslanej pošte.`
      : T`Mail odišiel z ${sender.name} na ${m.to!.trim()}. ${sender.app.name} ho má v Odoslanej pošte.` };
    S.attach.delete(MAIL);
  } catch (err) {
    m.error = (err as Error)?.message || T('Mail neodišiel. Skús to znova.');
  }
  m.sending = false;
  render();
}

/** A stashed draft that is a mail: an answer in a mail thread, or a new mail (`weft draft --mail`, room „mail:new“). */
export const isMailDraft = (it: StashMail) => it.room === MAIL || (it.room!.startsWith('archive:') && MAIL_APPS.includes(S.rooms.get(it.room!)?.app as string));
/** A mail thread's subject, as its inbox row shows it. */
export const mailThreadTitle = (id: string) => { const t = S.rooms.get(id)?.bridgeName || ''; return `„${t.includes(' · ') ? t.slice(t.indexOf(' · ') + 3) : t || T('vlákno')}“`; };
/** Rooms with something stashed (an old mail thread with a draft is shown in the inbox). */
export function stashedRooms() {
  const view = stashNow();
  if ((stashMemo as MemoRooms).rooms?.view !== view) (stashMemo as MemoRooms).rooms = { view, set: new Set((view.items || []).map((it) => it.room as string)) };
  return (stashMemo as MemoRooms).rooms!.set;
}

/** A mail's draft goes into the mail form: an answer in its thread (to its newest sender, from the account it came to,
 *  In-Reply-To its newest mail) or a new mail. It stays in the stash until that mail is sent, so closing the form or a
 *  reload loses nothing; sending it from the form takes it out. */
export async function takeMailDraft(it: StashMail) {
  if (S.mail?.stash === it.id && !S.mail.sent) { S.overlay = null; select(MAIL); return render(); }
  const r = it.room === MAIL ? null : S.rooms.get(it.room!);
  const thread = r?.archiveTo?.mail ? r.archiveTo : null;
  const want = it.mail || (thread && { to: thread.mail, subject: thread.subject, from: '' });
  if (!want) return;
  // The thread's account (as „Odpovedať mailom“), else the one the agent named, else the first.
  const ofApp = thread ? mailAccounts().filter((l) => l.app.id === thread.app) : [];
  const from = (thread && (ofApp.find((l) => l.name === thread.account || l.id === thread.account) || ofApp[0])?.key) || want.from || mailFrom()?.key || '';
  if (mailUnsent() && !confirm(T`Máš rozpísaný mail${S.mail!.to?.trim() ? T` pre ${S.mail!.to!.trim()}` : ''}. Zahodiť ho a otvoriť koncept?`)) return;
  S.attach.delete(MAIL);
  S.overlay = null;
  S.mail = { from, to: want.to || '', cc: want.cc || '', subject: want.subject || '', text: it.body || '', stash: it.id, ...(r ? { reply: r.id, replyFrom: from } : {}) };
  select(MAIL);
  S.focusComposer = false;
  render();
  setTimeout(() => document.querySelector<HTMLElement>('[data-root="mail:text"]')?.focus());
  if (!it.files?.length) return;
  try {
    const files = await stashedFiles(it);
    if (S.mail?.stash === it.id) { S.attach.set(MAIL, [...(S.attach.get(MAIL) || []), ...files]); render(); }
  } catch {
    if (S.mail?.stash === it.id) { S.mail.error = T('Prílohy konceptu sa nepodarilo stiahnuť; ostali v Odložených, pridaj ich znova alebo skús koncept otvoriť neskôr.'); render(); }
  }
}

/** New mails' drafts (`weft draft --mail`) over the list: a click opens one in the mail form, the bin deletes it. */
export function newMailDrafts() {
  return stashFor([MAIL]).map((it: StashMail) => h('div', { class: 'banner draft', 'data-key': `maildraft:${it.id}`, title: T('Otvoriť koncept mailu'), onclick: () => takeMailDraft(it) },
    icon('mail'), h('span', {}, h('b', {}, T('Koncept mailu')), ` ${it.mail?.to || ''}${it.mail?.subject ? ` · ${it.mail.subject}` : ''}`,
      it.by ? h('small', {}, ` · ${T`od ${it.by === 'agent' ? T('agenta') : it.by}`}`) : null),
    h('button', { title: T('Zmazať koncept mailu'), 'aria-label': T('Zmazať koncept mailu'), onclick: (e: MouseEvent) => {
      e.stopPropagation();
      if (confirm(T`Zmazať koncept mailu${it.mail?.to ? T` pre ${it.mail.to}` : ''}?`)) { stashDo({ op: 'del', id: it.id }); render(); }
    } }, icon('trash'))));
}

export function remindView(o: Overlay) {
  const e = entryOf(o.key);
  const choices = remindChoices();
  o.flat = choices.map(([, ts]) => () => remindAt(e, ts));
  if (e?.remind) o.flat.push(() => remindAt(e, null));
  return [
    h('div', { class: 'rsec' }, T`Pripomenúť: ${e?.title || ''}`),
    h('div', { class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay', onkeydown: (ev: KeyboardEvent) => {
      const n = Number(ev.key);
      if (n >= 1 && n <= o.flat!.length) { ev.preventDefault(); o.flat![n - 1]!(); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); o.index = (o.index! + (ev.key === 'ArrowDown' ? 1 : -1) + o.flat!.length) % o.flat!.length; render(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); o.flat![o.index!]!(); }
    } },
    choices.map(([label, ts], i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, String(i + 1)), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, `${dayLabel(ts)} ${timeLabel(ts)}`)])),
    e?.remind ? resultRow(o, null, choices.length, [h('kbd', { class: 'num' }, String(choices.length + 1)), h('div', { class: 'rmeta' }, h('b', {}, T('Zrušiť pripomienku'))), h('time', {}, `${dayLabel(e.remind)} ${timeLabel(e.remind)}`)]) : null),
  ];
}

/** The chat menu's „Práca“: the person (one-to-one or merged chat) or the group itself, and when its whole account is
 *  work, a second item that says so and opens that account in Settings → Účty. */
export function workItem(e: Entry, item: MenuItem) {
  const rooms = entryRooms(e);
  const group = rooms.length === 1 && !rooms[0]!.archiveOnly && isNetGroup(rooms[0]!) ? rooms[0]! : null;
  const people = group ? [] : entryWorkPeople(e);
  const net = rooms.find((r) => r.app && isWork(netKey(r.app)));
  const app = net && appOf(net.app === 'priamo' ? 'matrix' : net.app);
  const own = group ? isWork(group.id) : people.some(([id]) => isWork(id));
  return [
    group || people.length ? item(icon('briefcase'), own ? T('Zrušiť značku Práca') : T('Práca: ukázať hneď'), null,
      () => setWork(group ? [[group.id, roomTitle(group, false)]] : people, !own)) : null,
    net ? item(icon('sliders'), T`Práca: celý účet ${app?.name || net.app}`, null, () => { S.acctOpen = app?.id || null; togglePanel('settings', 'accounts'); }) : null,
  ];
}
export function menuView(o: Overlay) {
  const e = entryOf(o.key);
  if (!e) return null;
  const item: MenuItem = (glyph, label, key, fn) => ctxItem(glyph, label, key, () => { S.overlay = null; fn(); render(); });
  const room = e.kind === 'room' ? e.room : null;
  return ctxMenu(o, [
    // What Karchi does with the chat in the inbox.
    [archiveFixed(e) && !e.unread ? null : item(icon(e.unread ? 'mail-open' : 'mail'), e.unread ? T('Označiť ako prečítané') : T('Označiť ako neprečítané'), 'Ctrl+Shift+U', () => toggleRead(e)),
      archiveFixed(e) ? null : item(icon('archive'), e.archived ? T('Vrátiť z archívu') : T('Archivovať'), 'Ctrl+E', () => toggleArchive(e))],
    // When it should come back and how loud.
    [item(icon('bell'), T('Pripomenúť…'), 'Ctrl+L', () => openRemind(e)),
      e.remind ? item(icon('bell-off'), T('Zrušiť pripomienku'), `${dayLabel(e.remind)} ${timeLabel(e.remind)}`, () => remindAt(e, null)) : null,
      item(icon(e.low ? 'arrow-up' : 'arrow-down'), e.low ? T('Zrušiť nízku prioritu') : T('Nízka priorita'), null, () => toggleLow(e)),
      offered.windows() ? workItem(e, item) : null],
    // What is in the chat.
    [room ? item(icon('images'), T('Galéria'), 'Ctrl+P', () => openGallery(room)) : null,
      // The members list, also where there is no mouse to rest on the group's name.
      room && e.key === selKey() && !dmPartner(room) && joinedPeople(room).length
        ? item(icon('users'), T('Členovia'), null, () => openMembers(room, document.querySelector<HTMLElement>('[data-members="head"]')!, false, true)) : null,
      room && !room.archiveOnly ? item(icon('label'), T('Prezývka…'), null, () => openNick(e)) : null,
      room ? item(icon('fill'), T('Farba chatu…'), null, () => openChatLook(e)) : null,
      personChat(e) ? item(icon('user'), T('Profil'), null, () => openProfile(e)) : null,
      bcBeta() && bcKeyOf(e as Pick<Entry, 'kind' | 'key' | 'room' | 'rooms'>) ? item(icon('users'), T('Rozoslať…'), null, () => openBroadcast(bcKeyOf(e as Pick<Entry, 'kind' | 'key' | 'room' | 'rooms'>))) : null],
    // Merged chats: one more of the person's chats, or apart again.
    [room && canMerge(room) ? item(icon('link'), T('Spojiť s…'), null, () => openMergePick(room)) : null,
      e.merged?.auto ? h('div', { class: 'mnote' }, T`Spojené automaticky: ${e.merged.auto === 'people' ? T('ten istý človek v mape ľudí') : T('rovnaké meno')} (${e.rooms!.map((x) => appOf(x.app)?.name).join(', ')})`) : null,
      e.merged ? e.rooms!.map((x) => item(h('img', { src: appOf(x.app)?.icon, alt: '' }), T`Oddeliť ${appOf(x.app)?.name}: ${roomTitle(x)}`, null, () => unmergeChats(e.merged!, x.id))) : null,
      e.merged ? item(icon('unlink'), T('Rozpojiť všetky'), null, () => unmergeChats(e.merged!)) : null],
  ]);
}
