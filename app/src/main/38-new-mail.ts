import { canCategorize, editCommunities } from './61-labs.ts';
import { T } from '../i18n.ts';
import type { CallError, Child, Entry, LinkApp, Login, MailDraft, Overlay, Room, StashFile } from '../types.ts';
import { icon } from '../icons.ts';
import { accountFor, choseAccount, MAIL_FROM, oneAddress } from '../mail-account.ts';
import { changesItem, addPeopleItem, msPeopleOffer, fromStash, isNew, mailStashDone, newCanWait, isNetErr, newHas, newKey, newMenu, openStashAsk, pruneNew, saveNew, mirrorMenu, isMarked, CONNECTORS, connectorProfile, LINKS, S, appLabel, appOf, archiveFixed, bcBeta, bcKeyOf, canMerge, closeThread, ctxItem, ctxMenu, dmPartner, eduAtts, eduNote, entryOf, entryRooms, entryWorkPeople, fileContent, fileInput, fileSize, h, isNetGroup, joinedPeople, netKey, offered, openBroadcast, openChatLook, openGallery, openMembers, openMergePick, openNick, openProfile, openRemind, personChat, prov, putAccount, q, remindAt, resultRow, render, snoozeWhen, tempKeys, tempUntil, tempWords, openTemp, roomTitle, selKey, select, setWork, stashMemo, stashNow, stashedFiles, toggleArchive, toggleLow, togglePanel, toggleRead, unmergeChats, typedSoon, renderMail } from './all.ts';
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
/** The account a mail goes from (an older draft's plain id is a Gmail one); null when that account is no longer
 *  connected: the mail then never goes from another one by itself. */
export const mailFrom = (m?: Pick<MailDraft, 'from'> | null) => {
  const from = m?.from || '';
  if (!from) return mailAccounts()[0] || null;
  return mailAccounts().find((l) => l.key === from || (!from.includes(':') && l.app.id === 'gmail' && l.id === from)) || null;
};
/** The accounts a mail to `to` can go from, the one it goes from by itself first. */
export const accountsTo = (to: string) => { const all = mailAccounts(), first = accountFor(all, to, S.account[MAIL_FROM]); return first ? [first, ...all.filter((l) => l !== first)] : all; };
/** The app of a mail's account, also when it is not connected now. */
export const mailApp = (m?: Pick<MailDraft, 'from'> | null) => mailFrom(m)?.app || LINKS.find((a) => a.id === (m?.from?.includes(':') ? m.from.split(':')[0] : 'gmail'))!;
export const MAIL = 'mail:new'; // a new mail's key starts with it (S.selected, S.mails); the stash's room for them
// Gmail takes 25 MB per mail and files grow by a third on the way; Outlook.com takes 20 MB of files. The bridges
// hold the same limits.
export const MAIL_LIMITS: Record<string, { bytes: number; mb: number }> = { gmail: { bytes: 25 * 1024 * 1024 * 3 / 4, mb: 18 }, outlook: { bytes: 20 * 1024 * 1024, mb: 20 } };
export const mailLimit = (m?: Pick<MailDraft, 'from'> | null) => MAIL_LIMITS[mailApp(m)?.id] || MAIL_LIMITS.gmail!;
export const mailSending = () => [...S.mails.values()].some((m) => m.sending);

/** One more new mail; its key. */
export function addMail(m: Partial<MailDraft>) {
  pruneNew();
  const key = newKey(MAIL);
  S.mails.set(key, { from: mailFrom()?.key || '', to: '', cc: '', subject: '', text: '', at: Date.now(), ...m });
  saveNew();
  return key;
}
/** Opens a mail's form with the keys in its first empty field. */
export function showMail(key: string) {
  S.overlay = null;
  S.focusComposer = false;
  select(key); // draws it
  const m = S.mails.get(key);
  const first = !m?.to ? 'to' : m.subject ? 'text' : 'subject'; // now: what he types meanwhile must not move the keys on
  setTimeout(() => document.querySelector<HTMLElement>(`[data-root="mail:${first}"]`)?.focus());
}
/** A new mail: the one already begun to that address, else one more beside those being written. */
export function openMail(to = '', account = '') {
  const at = to.trim().toLowerCase();
  const begun = at && [...S.mails].find(([key, m]) => newHas(key) && !m.reply && !m.stash && m.to?.trim().toLowerCase() === at)?.[0];
  showMail(begun || addMail({ to, subject: '', ...(account ? { from: account, picked: true } : at ? { from: accountsTo(at)[0]?.key || '' } : {}) }));
}

/** Preposlať with an address typed instead of a chat's name (Karchi, 2026-12-29): a row for each account the mail can go
 *  from, the likely one first. A row opens the mail with what is forwarded in it; Karchi sends it himself. */
export function forwardMailRows(o: Overlay, what: { text?: string; file?: StashFile } | null | undefined) {
  const to = oneAddress(o.query || '');
  if (!to || !what) return null;
  const accounts = accountsTo(to);
  return {
    go: accounts.map((l) => () => showMail(addMail({ to, from: l.key, picked: true, changed: true, text: what.text || '', ...(what.file ? { lost: [what.file] } : {}) }))),
    head: h('div', { class: 'rsec' }, accounts.length ? T`Poslať mailom na ${to} z účtu` : T('Mailom sa dá poslať po pripojení Gmailu alebo Outlooku v Nastaveniach → Účty.')),
    rows: accounts.map((l, i) => resultRow(o, null, i, [h('div', { class: 'avwrap' }, h('div', { class: 'icon mailicon' }, icon('mail')), h('img', { class: 'badge', src: l.app.icon, alt: '' })),
      h('div', { class: 'rmeta' }, h('b', {}, l.name), h('small', {}, l.app.name))], ' fwdmail')),
  };
}

/** The new mail on the right: from, to, copy, subject, text and files; Ctrl+Enter sends. */
export function mailView(key: string) {
  if (!S.mails.has(key)) S.mails.set(key, { from: mailAccounts()[0]?.key || '', to: '', cc: '', subject: '', text: '', at: Date.now() });
  const m = S.mails.get(key)!;
  if (m.lost?.length && !tried.has(key)) void bringFiles(key);
  // What Karchi writes is kept at once, and its row in the inbox says it.
  const wrote = () => { m.changed = true; m.failed = false; saveNew(); typedSoon(); };
  const accounts = mailAccounts();
  const sender = mailFrom(m);
  const files = S.attach.get(key) || [];
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMail(key); } };
  // Until he picks an account himself, the mail goes from the one that fits whom it is for.
  const follow = () => {
    if (m.picked || m.reply || m.stash || !m.to?.trim()) return;
    const from = accountsTo(m.to)[0]?.key;
    if (from && from !== m.from) { m.from = from; saveNew(); renderMail(); }
  };
  // To and copy name people of the company as they are typed, once a Microsoft account is connected.
  const people = (id: 'to' | 'cc', props: Record<string, unknown> = {}) => {
    const root = `mail:${id}`, offer = msPeopleOffer(root, m[id] || '', (v) => { m[id] = v; wrote(); if (id === 'to') follow(); });
    return [field(id, id === 'to' ? 'Komu' : T('Kópia'), { ...props, ...offer.input,
      oninput: (e: { target: HTMLInputElement }) => { m[id] = e.target.value; wrote(); offer.typed(e.target.value); if (offer.list) renderMail(); if (id === 'to') follow(); },
      onkeydown: (e: KeyboardEvent) => { if (!offer.key(e)) keys(e); } }), offer.list];
  };
  const field = (id: string, label: string, props: Record<string, unknown> = {}) => h('label', { class: 'mfield' }, h('span', {}, label),
    h('input', { value: m[id], 'data-root': `mail:${id}`, disabled: !!m.sending, oninput: (e: { target: HTMLInputElement }) => { m[id] = e.target.value; wrote(); }, onkeydown: keys, ...props }));
  const head = h('div', { class: 'chead' },
    h('button', { class: 'back', title: T('Späť'), onclick: closeThread }, '‹'),
    h('div', { class: 'icon mailicon' }, icon('mail')),
    h('div', { class: 'ctitle' }, h('b', {}, m.reply && sender?.key === m.replyFrom ? T('Odpoveď mailom') : T('Nový mail')), h('small', {}, h('img', { src: mailApp(m).icon, alt: '' }), appLabel(mailApp(m)))));
  if (m.sent) {
    return h('div', { class: 'detail chat mail' }, head,
      h('div', { class: 'msgs' }, h('div', { class: 'cstart' }, m.sent,
        h('div', {}, h('button', { class: 'primary', onclick: () => { S.mails.delete(key); showMail(addMail({ from: m.from })); } }, T('Napísať ďalší'))))));
  }
  // Without any account a mail already being written stays on screen (it says why it cannot go when sent).
  if (!accounts.length && !newHas(key)) {
    return h('div', { class: 'detail chat mail' }, head, h('div', { class: 'msgs' }, h('div', { class: 'cstart' }, T('Najprv pripoj Gmail alebo Outlook v Nastaveniach → Účty.'))));
  }
  return h('div', { class: 'detail chat mail' }, head,
    h('div', { class: 'mailform' },
      accounts.length > 1 || !sender
        ? h('label', { class: 'mfield' }, h('span', {}, T('Od')), h('select', { disabled: !!m.sending, onchange: (e: { target: HTMLSelectElement }) => { m.from = e.target.value; m.picked = m.changed = true; m.error = ''; m.failed = false; saveNew(); render(); } },
          sender ? null : h('option', { value: '', selected: true, disabled: true }, T('vyber účet (pôvodný už nie je pripojený)')),
          accounts.map((l) => h('option', { value: l.key, selected: l.key === sender?.key }, new Set(accounts.map((x) => x.app)).size > 1 ? `${l.name} (${l.app.name})` : l.name))))
        : h('div', { class: 'mfield' }, h('span', {}, T('Od')), h('span', { class: 'mfrom' }, accounts[0]!.name)),
      m.reply ? h('div', { class: 'note', 'data-key': 'mreply' }, sender?.key === m.replyFrom
        ? T`Odpoveď vo vlákne ${mailThreadTitle(m.reply)}`
        : T`Z iného účtu, ako na ktorý vlákno ${mailThreadTitle(m.reply)} prišlo, odíde ako nový mail.`) : null,
      people('to', { placeholder: T('adresa@gmail.com, ďalšia@…'), type: 'email', multiple: true }),
      people('cc'),
      field('subject', T('Predmet')),
      h('textarea', { class: 'mtext', value: m.text, placeholder: T('Text mailu… (Ctrl+Enter odošle)'), 'data-root': 'mail:text', disabled: !!m.sending,
        oninput: (e: { target: HTMLTextAreaElement }) => { m.text = e.target.value; wrote(); }, onkeydown: keys }),
      eduNote(key),
      m.error ? h('div', { class: 'note' }, m.error) : null,
      eduAtts(key),
      h('div', { class: 'mfoot' },
        fileInput(),
        h('button', { class: 'ghost attachfile', disabled: !!m.sending, title: T('Pridať prílohu (aj Ctrl+V alebo pretiahnutím)'), onclick: (e: MouseEvent) => ((e.currentTarget as HTMLElement).previousSibling as HTMLInputElement).click() }, icon('plus'), T('Príloha')),
        files.length ? h('small', {}, fileSize(files.reduce((n, f) => n + f.size, 0))) : null,
        newCanWait(key) ? h('button', { class: 'ghost attachfile', title: T('Odložiť koncept na neskôr, aj s pripomienkou; uvidíš ho v každom okne (Ctrl+S)'), onclick: () => openStashAsk({ id: key }) }, icon('clipboard-note'), T('Odložiť')) : null,
        h('button', { class: 'primary', disabled: !!m.sending, onclick: () => sendMail(key) }, m.sending ? T('Odosielam…') : T('Odoslať')))));
}

export async function sendMail(key: string) {
  const m = S.mails.get(key);
  if (!m || m.sending || m.sent) return;
  if (m.lost?.length) {
    const got = bringFiles(key);
    render();
    if (!(await got)) return; // the form says why
  }
  for (let i = 0; m.stash && !S.homeSynced && i < 50; i++) await new Promise((r) => setTimeout(r, 100)); // Weft was just opened: what is stashed comes with its first sync
  if (m.sending || m.sent || S.mails.get(key) !== m) return; // pressed twice meanwhile, or thrown away
  const files = S.attach.get(key) || [];
  if (!m.to?.trim()) { m.error = T('Napíš, komu mail ide.'); return render(); }
  if (!m.text?.trim() && !files.length) { m.error = T('Mail je prázdny.'); return render(); }
  const sender = mailFrom(m);
  if (!sender) {
    m.error = m.from ? T`Účet ${m.from.split(':').slice(1).join(':') || m.from} už nie je pripojený. Vyber iný v poli Od alebo ho pripoj v Nastaveniach → Účty.` : T('Najprv pripoj Gmail alebo Outlook v Nastaveniach → Účty.');
    return render();
  }
  if (files.reduce((n, f) => n + f.size, 0) > mailLimit(m).bytes) { m.error = T`Prílohy spolu nad ${mailLimit(m).mb} MB ${sender.app.name} neprenesie.`; return render(); }
  if (m.stash && !S.homeSynced) { m.error = T('Weft ešte načítava Odložené. Skús to o chvíľu.'); return render(); }
  // The draft left the stash meanwhile (sent or deleted in another window): say so once, a second press sends.
  if (m.stash && !(stashNow().items || []).some((it) => it.id === m.stash)) {
    m.stash = '';
    m.error = T('Tento koncept už nie je v Odložených: odišiel alebo ho zmazali v inom okne. Ak ho chceš poslať aj tak, odošli ho znova.');
    return render();
  }
  let posted = false; // the bridge may have it: from then on a lost connection does not mean it stayed here
  m.sending = m.changed = true;
  m.error = '';
  m.failed = false;
  saveNew();
  render();
  try {
    const uploaded = await Promise.all(files.map(async (f) => {
      const c = await fileContent(f);
      return { url: c.url, name: f.name, mimetype: c.info.mimetype };
    }));
    const reply = m.reply && sender.key === m.replyFrom ? m.reply : '';
    posted = true;
    await prov(sender.app, 'POST', `/send/${q(sender.id)}`, { to: m.to, cc: m.cc, subject: m.subject, text: m.text, files: uploaded, ...(reply ? { reply } : {}) });
    if (m.stash) mailStashDone(m);
    void putAccount(MAIL_FROM, choseAccount(S.account[MAIL_FROM], `${m.to}, ${m.cc || ''}`, sender.key, Date.now())).catch(() => {}); // the mail went; next time the rule picks
    const sent = reply ? T`Odpoveď odišla z ${sender.name} na ${m.to!.trim()} do vlákna ${mailThreadTitle(reply)}. ${sender.app.name} ju má v Odoslanej pošte.`
      : T`Mail odišiel z ${sender.name} na ${m.to!.trim()}. ${sender.app.name} ho má v Odoslanej pošte.`;
    // Still on it: the form says it went. Gone elsewhere: its row in the inbox is done.
    if (S.selected === key) S.mails.set(key, { from: sender.key, sent }); else S.mails.delete(key);
    S.attach.delete(key);
  } catch (err) {
    // An answer of the bridge says why; without one (a lost connection, a reload, Caddy alone) nobody knows.
    m.error = posted && isNetErr(err) && !(err as CallError).details?.error ? T('Spojenie sa prerušilo, kým mail odchádzal, takže mohol odísť. Pozri Odoslanú poštu, než ho pošleš znova.') : isNetErr(err) && !posted ? T('Spojenie sa prerušilo, mail neodišiel. Skús to znova.') : (err as Error)?.message || T('Mail neodišiel. Skús to znova.');
    m.failed = true;
  }
  m.sending = false;
  saveNew();
  render();
  // The fields were shut while it was going: the keys go back, so Ctrl+Enter sends it again.
  if (m.failed && S.selected === key && document.activeElement === document.body) document.querySelector<HTMLElement>('[data-root="mail:text"]')?.focus();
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
  const open = [...S.mails].find(([, m]) => m.stash === it.id && !m.sent)?.[0];
  if (open) return showMail(open);
  const r = it.room === MAIL ? null : S.rooms.get(it.room!);
  const thread = r?.archiveTo?.mail ? r.archiveTo : null;
  const want = it.mail || (thread && { to: thread.mail, subject: thread.subject, from: '' });
  if (!want) return;
  // The thread's account (as „Odpovedať mailom“), else the one the agent named, else the first.
  const ofApp = thread ? mailAccounts().filter((l) => l.app.id === thread.app) : [];
  const from = (thread && (ofApp.find((l) => l.name === thread.account || l.id === thread.account) || ofApp[0])?.key) || want.from || mailFrom()?.key || '';
  const key = addMail({ from, to: want.to || '', cc: want.cc || '', subject: want.subject || '', text: it.body || '', stash: it.id, ...(r ? { reply: r.id, replyFrom: from } : {}),
    ...(it.files?.length ? { lost: [...it.files] } : {}) });
  showMail(key);
  void bringFiles(key);
  setTimeout(() => document.querySelector<HTMLElement>('[data-root="mail:text"]')?.focus());
}
const bringing = new Map<string, Promise<boolean>>();
const tried = new Set<string>(); // asked once by the form itself; after a failure sending or „Odložiť“ asks again
/** The files of the stashed draft a mail was made from, while the form lacks them (just opened, or Weft was reloaded
 *  since). True once nothing is missing; sending and putting off wait for it, as both end that stashed draft. */
export function bringFiles(key: string): Promise<boolean> {
  const m = S.mails.get(key);
  if (!m?.lost?.length) return Promise.resolve(true);
  tried.add(key);
  if (!bringing.has(key)) { const want = m.lost; bringing.set(key, Promise.resolve().then(() => bring(key, m, want))); }
  return bringing.get(key)!;
}
export const filesComing = (key: string) => bringing.has(key) || !tried.has(key);
const bringFailed = (m: MailDraft) => (m.stash ? T('Prílohy konceptu sa nepodarilo stiahnuť, ostali v Odložených. Skús to znova, alebo ich odober krížikom.')
  : T('Prílohu sa nepodarilo stiahnuť. Skús to znova, alebo ju odober krížikom.'));
/** The form's error without the one above: the files came, or are no longer wanted. */
const noBringError = (m: MailDraft) => { m.error = (m.error || '').replace(bringFailed(m), '').trim(); };
async function bring(key: string, m: MailDraft, want: StashFile[]) {
  const files = await stashedFiles({ files: want } as Parameters<typeof stashedFiles>[0]).catch(() => null);
  bringing.delete(key);
  if (S.mails.get(key) !== m) return false;
  noBringError(m);
  if (files) {
    const still = files.filter((_, i) => m.lost?.includes(want[i]!)); // one taken away meanwhile stays away
    files.forEach((f, i) => fromStash.set(f, want[i]!));
    if (still.length) S.attach.set(key, [...still, ...(S.attach.get(key) || [])]);
    m.lost = undefined;
  } else if (m.lost?.length) m.error = `${m.error} ${bringFailed(m)}`.trim();
  saveNew();
  render();
  return !m.lost?.length;
}
/** × on a stashed file this window does not hold: the mail goes without it. */
export function dropLost(key: string, file: StashFile) {
  const m = S.mails.get(key);
  if (!m?.lost || m.sending) return;
  m.lost = m.lost.filter((f) => f !== file);
  if (!m.lost.length) noBringError(m);
  m.changed = true;
  saveNew();
  render();
}

/** The chat menu's „Práca“: the person (one-to-one or merged chat) or the group itself, and when its whole account is
 *  work, a second item that says so and opens that account in Settings → Účty. */
export function workItem(e: Entry, item: MenuItem) {
  const rooms = entryRooms(e);
  const group = rooms.length === 1 && !rooms[0]!.archiveOnly && isNetGroup(rooms[0]!) ? rooms[0]! : null;
  const people = group ? [] : entryWorkPeople(e);
  const net = rooms.find((r) => r.app && isMarked(netKey(r.app)));
  const app = net && appOf(net.app === 'priamo' ? 'matrix' : net.app);
  const own = group ? isMarked(group.id) : people.some(([id]) => isMarked(id));
  return [
    group || people.length ? item(icon('briefcase'), own ? T('Zrušiť značku Práca') : T('Práca: ukázať hneď'), null,
      () => setWork(group ? [[group.id, roomTitle(group, false)]] : people, !own)) : null,
    net ? item(icon('sliders'), T`Práca: celý účet ${app?.name || net.app}`, null, () => { S.acctOpen = app?.id || null; togglePanel('settings', 'accounts'); }) : null,
  ];
}
const platformLink = (r: Room) => { const c = CONNECTORS.find((x) => x.id === r.app); return c && 'link' in c ? c.link : ''; };
export function menuView(o: Overlay) {
  if (isNew(o.key) || o.key?.startsWith('stash:')) return newMenu(o);
  const e = entryOf(o.key);
  if (!e) return null;
  const item: MenuItem = (glyph, label, key, fn) => ctxItem(glyph, label, key, () => { S.overlay = null; fn(); render(); });
  const room = e.kind === 'room' ? e.room : null;
  return ctxMenu(o, [
    // What Karchi does with the chat in the inbox.
    [archiveFixed(e) && !e.unread ? null : item(icon(e.unread ? 'mail-open' : 'mail'), e.unread ? T('Označiť ako prečítané') : T('Označiť ako neprečítané'), 'Ctrl+Shift+U', () => toggleRead(e)),
      archiveFixed(e) ? null : item(icon('archive'), e.archived ? T('Vrátiť z archívu') : T('Archivovať'), 'Ctrl+E', () => toggleArchive(e))],
    // When it should come back and how loud.
    [item(icon('alarm-clock'), T('Odložiť…'), 'Ctrl+L', () => openRemind(e)),
      e.snoozed ? item(icon('undo'), T('Vrátiť do inboxu'), snoozeWhen(e.remind!), () => remindAt(e, null)) : null,
      offered.windows() && !e.work && tempKeys(e).length ? item(icon('eye'), T('Ukázať na chvíľu…'), tempUntil(e) ? tempWords(e) : null, () => openTemp(e)) : null,
      item(icon(e.low ? 'arrow-up' : 'arrow-down'), e.low ? T('Zrušiť nízku prioritu') : T('Nízka priorita'), null, () => toggleLow(e)),
      offered.windows() ? workItem(e, item) : null],
    // What is in the chat.
    [room ? item(icon('images'), T('Galéria'), 'Ctrl+P', () => openGallery(room)) : null,
      // The members list, also where there is no mouse to rest on the group's name.
      room && e.key === selKey() && !dmPartner(room) && joinedPeople(room).length && !connectorProfile(room)
        ? item(icon('users'), T('Členovia'), null, () => openMembers(room, document.querySelector<HTMLElement>('[data-members="head"]')!, false, true)) : null,
      ((x) => (x ? item(icon('clipboard-note'), x.label, null, x.run) : null))(e.key === selKey() ? changesItem(S.rooms.get(S.selected!)) : null),
      canCategorize(e) ? item(icon('users'), T('Spoločenstvá'), null, () => editCommunities(e)) : null,
      room && !room.archiveOnly ? item(icon('label'), T('Prezývka…'), null, () => openNick(e)) : null,
      room ? item(icon('fill'), T('Farba chatu…'), null, () => openChatLook(e)) : null,
      personChat(e) ? item(icon('user'), T('Profil'), null, () => openProfile(e)) : null,
      // A chat made from a platform's mails: its own page (the bar that offered it under the chat is gone; Karchi, 2026-12-14).
      room && platformLink(room) ? item(icon('arrow-right'), T`Otvoriť ${appOf(room.app)?.name || ''}`, null, () => window.open(platformLink(room), '_blank', 'noopener')) : null,
      ((x) => (x ? item(icon('plus'), x.label, null, x.run) : null))(addPeopleItem(room)),
      mirrorMenu(e).map((x) => item(icon('user'), x.label, null, x.run)),
      bcBeta() && bcKeyOf(e as Pick<Entry, 'kind' | 'key' | 'room' | 'rooms'>) ? item(icon('users'), T('Rozoslať…'), null, () => openBroadcast(bcKeyOf(e as Pick<Entry, 'kind' | 'key' | 'room' | 'rooms'>))) : null],
    // Merged chats: one more of the person's chats, or apart again.
    [room && canMerge(room) ? item(icon('link'), T('Spojiť s…'), null, () => openMergePick(room)) : null,
      e.merged?.auto ? h('div', { class: 'mnote' }, T`Spojené automaticky: ${e.merged.auto === 'people' ? T('ten istý človek v mape ľudí') : T('rovnaké meno')} (${e.rooms!.map((x) => appOf(x.app)?.name).join(', ')})`) : null,
      e.merged ? e.rooms!.map((x) => item(h('img', { src: appOf(x.app)?.icon, alt: '' }), T`Oddeliť ${appOf(x.app)?.name}: ${roomTitle(x)}`, null, () => unmergeChats(e.merged!, x.id))) : null,
      e.merged ? item(icon('unlink'), T('Rozpojiť všetky'), null, () => unmergeChats(e.merged!)) : null],
  ]);
}
