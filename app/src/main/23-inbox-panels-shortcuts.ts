import { keepDraw, perDraw } from '../keep.ts';
import type { SideSections } from './53-sidebar.ts';
import type { Child, Entry, Ev, LinkApp, Login, NewFrom, Obj, Overlay, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { closeViewer, renderViewer, ref, copyUnsure, toStep, SET_PAGES, connectorTakes, splitSections, sideOrder, sideFoot, deviceSearchStart, messagesOpen, FRIENDS, LINKS, MAIL_APPS, S, hmDrafts, activeCode, copyPlain, eduCopyText, batchPrefs, batchWindow, bcKey, board, cal, calCloseBox, calKeepCalendar, calNewCal, calStopEditing, calendarKey, calendarView, cancelLink, chatKey, chatToNew, chatView, clearOnOpen, clearPeople, closeFeed, closeGallery, codeKey, codeView, detailView, dismissCode, eduFromGhost, eduQuiet, endEdit, lastEditableIn, lastFailed, startEdit, entries, entryDraft, entryStash, feed, firstNew, gal, galDraw, galleryKey, gradesView, GRADE_MODES, groupOf, h, homeView, inDiscordThread, isPriamo, isRedacted, itemRow, keyOfRoom, linkView, loadConnectors, loadContacts, loadDiscordServers, loadPhones, loadRoomHistory, mailView, markRoomRead, markSeen, membersPop, newEduView, nowPlaying, offlineBanner, opaque, openGallery, overlayView, panel, patchChildren, peopleView, pm, preview, profileView, lookPanelHeld, rec, refreshArchiveChats, refreshLinks, remoteDrop, render, ringView, ringing, roomModel, roomTitle, scheduleBatch, searchRedrawSoon, selKey, select, setGradeMode, setNaming, setSearchRest, settingsView, showFeed, shutMembers, signInAgain, signedOut, stashShortcut, stashedRooms, stopRecording, stopRing, threadNote, timeLabel, timelineOf, titleOf, toggleArchive, toggleBoard, toggleCalendar, toggleRead, toggleRecording, updates, viewerKey, voiceShortcut, windowButton, workMailNew, writeIn, leaveSender, enterMail, mailButton, mailHeadNote, mailRows, senderRow, mailThreads, senderPane, mailKey, settleSel, closeUnsub, chatFindable, openChatFind, unsubShown, chatFindOpen, closeChatFind, newEntries, unsentIn, entryFiles, isEduNew, isMailKey, isNew, newTitle, newsWaits, refreshNews, recount, msEnsure, msTasksEnsure } from './all.ts';
import { loadBot } from './63-discord-bot.ts';
// ------------------------------------------------------------------ inbox, panels, shortcuts
/** A screen point: the mouse's, or where an overlay was opened with it. */
type Point = { x: number; y: number };
/** A connected account that lost its connection (downAccounts): `out` is the login to sign in again, if any. */
type Down = { id: string; name: string; icon: string; app?: LinkApp; out: Partial<Login> | null };

/** Apps that can feed the inbox; each chat belongs to one. */
/** Connectors (server/connect): chats made from the mails a platform sends (read-only) or from Karchi's phone (`phone`;
 *  beta: what he writes there goes out from the phone, see phoneChat). The host on asus has the rules; here are
 *  their name, icon, page and what Settings → Účty says about them. */
const social = (id: string, name: string, link: string | undefined, about: string) => ({ id, name, icon: `/${id}.svg`, phone: true, social: true, link, about });
export const SOCIAL_NETS = [
  social('snapchat', 'Snapchat', 'https://www.snapchat.com/web', T('Snapy a správy z notifikácií Snapchatu v telefóne, chat ku každému človeku.')),
  social('tiktok', 'TikTok', 'https://www.tiktok.com/messages', T('Správy z notifikácií TikToku v telefóne, chat ku každému človeku.')),
  social('threads', 'Threads', 'https://www.threads.com/', T('Správy z notifikácií Threads v telefóne, chat ku každému človeku.')),
  social('bump', 'Bump', undefined, T('Správy z notifikácií Bumpu v telefóne, chat ku každému človeku.')),
  social('bereal', 'BeReal', undefined, T('Notifikácie BeRealu v telefóne, chat ku každému človeku.')),
  social('locket', 'Locket', undefined, T('Notifikácie Locketu v telefóne, chat ku každému človeku.')),
];
export const CONNECTORS = [
  { id: 'vinted', name: 'Vinted', icon: '/vinted.png', link: 'https://www.vinted.sk/inbox', about: T('Nákupy, ponuky a nové správy, chat ku každej veci.') },
  { id: 'packeta', name: 'Packeta', icon: '/packeta.png', link: 'https://tracking.packeta.com/', about: T('Zásielky: kde sú, do kedy a kód na Z-BOX.') },
  { id: 'orders', name: T('Objednávky'), icon: '/orders.svg', about: T('Objednávky z e-shopov (AliExpress a ďalšie): chat ku každej veci či objednávke, ako ide.'), note: T('Z mailov e-shopov · iba na čítanie') },
  { id: 'cofounder', name: 'Co-Founder Matching', icon: '/cofounder.svg', link: 'https://www.startupschool.org/cofounder-matching/inbox', about: T('YC Co-Founder Matching: chat ku každému človeku s jeho profilom a správami; čo mu napíšeš, odíde ako odpoveď na mail od YC.') },
  { id: 'discordbot', name: 'Discord bot', icon: '/discord.png', bot: true, about: T('Tvoj vlastný bot na Discorde: kto mu napíše, kde ťa spomenú a správy, ktoré mu pošleš z menu Discordu.') },
  { id: 'sms', name: 'SMS', icon: '/sms.svg', phone: true, about: T('SMS z telefónu, chat ku každému číslu.') },
  { id: 'phone', name: T('Telefón'), icon: '/phone.svg', phone: true, about: T('Notifikácie appiek, ktoré si v telefóne vybral, chat ku každej appke.') },
  // Networks without a safe bridge (docs/navrhy/2026-12-zabavne-siete/): their app's notifications on the phone, a chat
  // per person or group, which merges with the person's other chats; an answer goes through the notification (beta).
  ...SOCIAL_NETS,
];
export const isConnector = (r: Room | null | undefined) => !!r && CONNECTORS.some((c) => c.id === r.app);
/** Beta: a connector's chats that take messages. An SMS chat's go out as SMS; in an app's chat (many conversations in
 *  one) each answers one message, through its notification on the phone (server/connect/outbox.ts); the Discord bot's
 *  go out as the bot (server/connect/discord.ts). */
export const phoneChat = (r: Room | null | undefined) => !!r && (r.app === 'sms' || r.app === 'phone' || r.app === 'discordbot' || isSocial(r));
/** A person's or group's chat on a network the phone brings (Snapchat…): one conversation, so an answer needs no pick. */
export const isSocial = (r: Room | null | undefined) => !!r && SOCIAL_NETS.some((c) => c.id === r.app);
/** What a message in an app's chat answers when none was picked: the newest that came from someone. */
export function phoneTarget(r: Room) {
  const t = timelineOf(r);
  return t.msgs.findLast((x: Ev) => x.sender !== S.userId && !x.pending && x.content?.msgtype !== 'm.notice' && !isRedacted(roomModel(t.roomOf(x)), x)) || null;
}
export const APPS = [
  { id: 'edupage', name: 'EduPage', icon: '/edupage.png' },
  { id: 'messenger', name: 'Messenger', icon: '/messenger.ico' },
  { id: 'instagram', name: 'Instagram', icon: '/instagram.png' },
  { id: 'discord', name: 'Discord', icon: '/discord.png' },
  { id: 'whatsapp', name: 'WhatsApp', icon: '/whatsapp.webp' },
  { id: 'telegram', name: 'Telegram', icon: '/telegram.svg' },
  { id: 'teams', name: 'Teams', icon: '/teams.png' },
  { id: 'gmail', name: 'Gmail', icon: '/gmail.ico' },
  { id: 'outlook', name: 'Outlook', icon: '/outlook.png' },
  { id: 'matrix', name: 'Matrix', icon: '/matrix.svg' },
  { id: 'x', name: 'X', icon: '/x.svg' },
  { id: 'priamo', name: 'Priamo', icon: '/priamo.svg' },
  { id: 'hermes', name: 'Hermes', icon: '/hermes.svg' },
  ...CONNECTORS,
];
export const hiddenApps = () => perDraw('hidden', () => new Set<string>(JSON.parse(localStorage.getItem('ep_hidden_apps') || '[]')));
/** The networks a filter can matter for: those with a chat here, and hidden ones (so they can come back). */
export function appsInUse(hidden: Set<string> = hiddenApps()) {
  const used = new Set<string | null>();
  for (const r of S.rooms.values()) used.add(r.app);
  return APPS.filter((a) => used.has(a.id) || hidden.has(a.id));
}
export function toggleApp(id: string) {
  const hidden = hiddenApps();
  if (hidden.has(id)) hidden.delete(id);
  else hidden.add(id);
  localStorage.setItem('ep_hidden_apps', JSON.stringify([...hidden]));
  render();
}

export function setShowAll(on: boolean) {
  S.showAll = on;
  localStorage.setItem('ep_show_all', on ? '1' : '0');
  render();
}

/** Opens a floating panel ('grades' or 'settings'), or closes it when it is already open. */
export function togglePanel(name: string, tab?: string) {
  if (S.panel === 'link') cancelLink();
  if (tab) S.setTab = tab; // the settings section to open on
  const over = !S.menu && !S.overlay && S.panel !== 'link'; // nothing else goes away with it
  S.panel = S.panel === name && !tab ? null : name; // a section asked for opens, never closes
  S.menu = false;
  S.overlay = null;
  if (S.panel === 'settings') { calNewCal.asking = null; refreshLinks(); (loadConnectors as (change?: unknown) => unknown)(); (loadPhones as (action?: unknown) => unknown)(); void loadBot(); if (S.links.discord?.length) loadDiscordServers(); }
  if (over) renderPanel(); else render();
  // Settings take the keys: a page of Účty (Maily's keys work only inside it) on its way back, else the menu's tab.
  if (S.panel === 'settings') document.querySelector<HTMLElement>(SET_PAGES[S.setTab!] ? '.setpane [data-root="set-back"]' : '.setnav [aria-selected="true"]')?.focus();
  // With a mouse the cursor waits in the search; on a phone that would pop the keyboard over the map.
  if (S.panel === 'people' && matchMedia('(pointer: fine)').matches) (pm as typeof pm & { input?: HTMLInputElement }).input?.focus();
}

export const BOXES: [string, string, (e: Entry) => unknown][] = [
  ['inbox', 'Inbox', (e) => (!e.archived && !e.low) || e.begun],
  ['archive', T('Archív'), (e) => e.done],
  ['reminders', T('Pripomienky'), (e) => e.remind! > 0],
  ['low', T('Nízka priorita'), (e) => e.low && !e.archived],
  // Gmail and Outlook by sender (main/48-mail-senders.ts): its list is senders, not these entries; a mail opened from it
  // is one of them.
  ['mail', T('Maily'), (e) => MAIL_APPS.includes(e.app as string) && !!e.room?.archiveOnly],
  // Every mail thread of every account, newest first, as chat rows: nothing filtered (Ctrl+é; Karchi, 2026-12-14:
  // „tá skratka má otvoriť ten nefiltrovaný mail inbox“), not even codes, undecided or unwanted senders.
  ['allmail', T('Všetky maily'), (e) => MAIL_APPS.includes(e.app as string) && !!e.room?.archiveOnly],
];
/** The views whose list holds the archive's mail threads too. */
export const mailBox = () => S.box === 'mail' || S.box === 'allmail';
/** Ctrl+é: every mail, unfiltered; again, back to the inbox. */
export const toggleAllMail = () => setBox(S.box === 'allmail' ? 'inbox' : 'allmail');
export const inBox = (box: string) => BOXES.find(([id]) => id === box)?.[2] || BOXES[0]![2];
export function setBox(box: string) {
  if (S.box === 'mail' && box !== 'mail') leaveSender();
  const into = box === 'mail' && S.box !== 'mail';
  S.box = box;
  S.menu = false;
  if (box === 'mail' || box === 'allmail') refreshArchiveChats(true);
  if (into) {
    enterMail();
    // The pane is the sender's: an open chat closes (Alt+← opens it again).
    if (S.selected) return select(null);
  }
  render();
}

/** The chats the list shows: one of the views, and in the inbox only unread ones unless Ctrl+Shift+S. */
export function visibleEntries(list: Entry[] = entries(mailBox())) {
  const hidden = hiddenApps();
  // Conversations that exist only in the archive (no bridge room) are in no list but Maily: Ctrl+K finds them. A mail
  // thread with a draft waiting (an agent's `weft draft`) is in the inbox too, until the draft is sent or deleted.
  // A work address's new mail is in the inbox too („Práca“, workMailNew).
  // So is an old chat Karchi began to write into, and every new message begun or put off until now (60-new-drafts.ts).
  const news = S.box === 'inbox' ? newEntries() : [];
  const mine = list.filter((e) => !hidden.has(e.app as string) && (!e.room?.archiveOnly || unsentIn(e.room.id) || (MAIL_APPS.includes(e.app as string) && (mailBox() || stashedRooms().has(e.room.id) || workMailNew(e.room)))));
  if (news.length) mine.push(...news), mine.sort((a, b) => b.sortTs! - a.sortTs!);
  const pool = mine.filter(inBox(S.box));
  // As in Beeper, a chat leaves the unread list as soon as it is read, even while it stays open. One whose newest
  // message of Karchi's did not go stays, so it is not forgotten.
  // Just started, what the kept copy calls unread may be read long since: it waits for asus (copyUnsure).
  const unsure = copyUnsure();
  const waits = (e: Entry) => e.kind === 'new' || !!entryDraft(e).trim() || entryFiles(e).length > 0 || entryStash(e).length > 0 || lastFailed(e);
  // A mail already seen is no chat to keep in sight: it leaves the inbox also with the read chats shown (Karchi,
  // 2026-12-22); Ctrl+é, Maily and Ctrl+K have it.
  const seenMail = (e: Entry) => !!e.room?.archiveOnly && MAIL_APPS.includes(e.app as string) && !e.unread && !waits(e);
  const listed = S.box !== 'inbox' ? pool : S.showAll ? pool.filter((e) => !seenMail(e)) : pool.filter((e) => (e.unread && !unsure) || waits(e));
  // The inbox's sections (53-sidebar.ts) take their chats out of its rows; `order` is how the keys go through both.
  const { sections, rows: shown } = splitSections(mine, listed);
  return { mine, pool, shown, sections, order: sideOrder(sections, shown) };
}
export const entryOf = (key: string | null | undefined): Entry | undefined => {
  if (!key) return undefined;
  const k = keyOfRoom(key);
  const all = !!S.rooms.get(key)?.archiveOnly;
  // The list being drawn has it already (mainView); one it leaves out is looked for among all of them.
  return perDraw<Entry[]>('entries', () => entries(all)).find((e) => e.key === k) || perDraw(`entries:${all}`, () => entries(all)).find((e) => e.key === k);
};
export const selectedEntry = () => entryOf(S.selected);

/** After archiving or snoozing the open chat, the next one opens, as in Beeper. */
// A read chat has already left `shown`, so its place in `pool` (same order) decides what is next.
export function selectAfter(e: Entry) {
  const { pool, order: shown } = visibleEntries();
  const at = pool.findIndex((x) => x.key === e.key);
  const rest = shown.filter((x) => x.key !== e.key);
  const next = rest.find((x) => pool.indexOf(x) > at) || rest.findLast((x) => pool.indexOf(x) < at);
  select(next ? next.key : null);
}

export function moveSelection(step: number) {
  const { pool, order: shown } = visibleEntries();
  if (!shown.length) return;
  const i = shown.findIndex((x) => x.key === selKey());
  if (i >= 0) return select(shown[(i + step + shown.length) % shown.length]!.key);
  const at = pool.findIndex((x) => x.key === selKey());
  const next = step > 0 ? shown.find((x) => pool.indexOf(x) > at) || shown[0] : shown.findLast((x) => pool.indexOf(x) < at) || shown.at(-1);
  select(next!.key);
}

export function nextUnread() {
  const { pool } = visibleEntries();
  const unread = pool.filter((e) => e.unread && e.key !== selKey());
  const i = pool.findIndex((x) => x.key === selKey());
  const next = unread.find((e) => pool.indexOf(e) > i) || unread[0];
  if (next) select(next.key);
}

/** The chat whose message box Karchi emptied himself (Ctrl+Shift+Backspace, Ctrl+A Backspace, Ctrl+X, a redo of
 *  those): there Ctrl+Z brings the text back, as in any field, until he types again or leaves the chat (`leftEmptied`,
 *  from render). An undo back to the empty box before typing ends it. */
let emptiedIn: string | null = null;
document.addEventListener('input', (e) => {
  const box = e.target;
  if (!(box instanceof HTMLTextAreaElement) || !box.closest('.ccompose')) return;
  emptiedIn = !box.value && (e as InputEvent).inputType !== 'historyUndo' ? S.selected as string : null;
}, true);
/** Another chat is open: the box's undo belongs to the one left, so Ctrl+Z there edits the last message again. */
export function leftEmptied() { if (emptiedIn && emptiedIn !== S.selected) emptiedIn = null; }
/** Whether Ctrl+Z now means „edit my last message“: a chat is open, nothing is being edited, and the keys are in
 *  its empty message box without files (not one he just emptied himself) or in no field at all. */
export function editLastKey(typing: boolean) {
  const r = S.rooms.get(S.selected as string);
  if (!r || S.editing || S.attach.get(r.id)?.length) return false;
  if (!typing) return true;
  const box = document.activeElement as HTMLTextAreaElement;
  return !!box.closest('.ccompose') && !box.value && emptiedIn !== r.id;
}
export function editLast() {
  const r = S.rooms.get(S.selected as string);
  const [lr, ev] = r ? lastEditableIn(r) : [];
  if (ev) startEdit(lr as Room, ev as Ev);
  else alert(T('V tomto chate nie je tvoja správa, ktorú sa dá upraviť.'));
  render();
}

export function replyToLast() {
  const open = S.rooms.get(S.selected as string);
  if (!open || open.archiveOnly || (isConnector(open) && open.app !== 'phone' && open.app !== 'discordbot' && !connectorTakes(open))) return;
  const t = timelineOf(open);
  const ev = t.msgs.findLast((x: Ev) => x.sender !== S.userId && !x.pending && !isRedacted(roomModel(t.roomOf(x)), x));
  if (!ev) return;
  // Never an older message instead: the newest one is from a Discord thread, and Weft cannot answer there.
  if (inDiscordThread(t.roomOf(ev), ev.event_id)) return alert(threadNote());
  const r = t.roomOf(ev);
  writeIn(r); // a merged chat answers through the chat the message came in
  S.replyTo = { room: r.id, event: ev.event_id };
  S.focusComposer = true;
  render();
}

export function openMenu(ev: MouseEvent, e: Entry | null | undefined) {
  ev.preventDefault?.();
  ev.stopPropagation?.();
  if (!e) return;
  S.menu = false;
  S.overlay = { kind: 'menu', key: e.key, x: ev.clientX, y: ev.clientY };
  render();
}
// Every scrolling list stays where Karchi left it when the window is drawn again (the mouse picking a row, a setting
// changed, a sync): render() keeps the place of each element with a data-scroll key. Typing a new query starts at the
// top again (cmdInput), the keyboard's choice is brought into sight (overlayMark).
export const listScroll = (o: Overlay) => ({ 'data-scroll': `list:${o.kind}:${o.query ?? ''}` });
// A list that opens under a resting mouse ignores it until it really moves, so the keyboard keeps the choice.
// The browser also sends mouse events when the list is redrawn under the cursor; those carry the same position.
export let pointerAt: Point | null = null;
document.addEventListener('mousemove', (e) => { pointerAt = { x: e.screenX, y: e.screenY }; }, true);
export function pointerMoved(o: Overlay, ev: MouseEvent) {
  if (o.mouse) return true;
  if (!o.from) { o.from = { x: ev.screenX, y: ev.screenY }; return false; }
  return (o.mouse = ev.screenX !== (o.from as Point).x || ev.screenY !== (o.from as Point).y);
}
export const openOverlay = (kind: string, extra: Obj = {}) => {
  if (S.panel === 'link') cancelLink();
  remoteDrop(S.overlay);
  const alone = kind === 'labs' && !S.panel && !S.menu;
  S.panel = null;
  S.menu = false;
  S.overlay = { kind, query: '', index: 0, from: pointerAt, ...extra };
  if (alone) renderPanel(); else render();
};
/** Ctrl+K lays its overlay over the window as it is: rebuilding the whole window first made it open slowly. */
export function openSearch() {
  deviceSearchStart(); // old messages are found in the device's copies: read while Karchi types
  const root = document.getElementById('app')!;
  if (S.view !== 'main' || S.panel || S.overlay || S.menu || !root.querySelector(':scope > .shell')) return openOverlay('search');
  const was = document.activeElement as HTMLElement | null;
  S.overlay = { kind: 'search', query: '', index: 0, from: pointerAt, was, wasRoot: was?.dataset?.root };
  root.append(overlayView()!);
  root.querySelector<HTMLElement>(':scope > .veil .cmdinput')?.focus({ preventScroll: true });
  // Every chat is gathered while Karchi starts typing, not on his first letter.
  const o = S.overlay;
  ((globalThis.requestIdleCallback || setTimeout) as typeof requestIdleCallback)(() => { if (S.overlay === o && !o.base?.all) searchRedrawSoon(o); }, { timeout: 400 });
}
/** Ctrl+J opens above whatever is open (the map, grades, an image): Esc goes back to it, and to the message box. */
export function openTools() {
  S.menu = false;
  const was = document.activeElement as HTMLInputElement | null;
  const composer = !!was?.closest?.('.ccompose');
  // Ctrl+K's field and this one share a data-root: keep where its cursor was, or render would carry this one's over.
  const caret: [number | null, number | null] | null = was?.dataset?.root === '__overlay' && S.overlay ? [was.selectionStart, was.selectionEnd] : null;
  S.overlay = { kind: 'tools', query: '', index: 0, from: pointerAt, back: S.overlay, composer, was, caret };
  render();
}
/** Esc or a click beside an overlay: Ctrl+J's goes back to what was under it. */
/** `back`: Esc, which first steps Ctrl+N's network mode (or its list of one network's people) back to Karchi's own people (the field keeps the cursor and
 *  what is typed); a click beside the overlay closes it whole. */
export function closeOverlay(back = false) {
  const o = S.overlay;
  if (o?.kind === 'new' && o.remote) {
    remoteDrop(o);
    if (back) { o.remote = null; o.index = 0; o.navigated = false; render(); return; }
  }
  if (o?.kind === 'new' && o.eduClass && back) { Object.assign(o, { eduClass: null, query: '', index: 0, navigated: false }); render(); return; }
  if (o?.kind === 'new' && o.only && !o.eduAdd && back) { Object.assign(o, { only: null, index: 0, navigated: false }); render(); return; }
  if (o?.kind === 'new' && o.group && back) {
    if ((o.group as { state?: string }).state !== 'creating') { Object.assign(o, { group: null, query: '', index: 0, navigated: false }); render(); }
    return; // Esc while the group is being made waits for its answer
  }
  if (o?.kind === 'mirror' && o.group && back) {
    if (o.group.state === 'creating') return; // the same here
    if (o.mirror!.step === 'how' && !o.mirror!.made) { o.group.picked = []; return toStep(o, 'who'); }
  }
  // Ctrl+K's overlay goes as it came, the window under it stays; the cursor returns where it was.
  const veil = o?.kind === 'search' && !S.panel && document.querySelector<HTMLElement>('#app > .veil.search');
  if (veil) {
    S.overlay = null;
    setSearchRest(null);
    veil.remove();
    // A sync may have rebuilt the window meanwhile: then the same field is found again by its data-root.
    const back = o.was?.isConnected ? o.was : o.wasRoot && document.querySelector<HTMLElement>(`[data-root="${CSS.escape(o.wasRoot)}"]`);
    if (back && back !== document.body) back.focus({ preventScroll: true });
    return;
  }
  if (o?.gallery && gal) { S.overlay = { kind: 'gallery' }; renderViewer(); galDraw(true); return; } // back to the grid, same place
  if (o?.kind === 'gallery') return closeGallery();
  if (o?.kind === 'image') return closeViewer();
  if (o?.kind === 'emoji' && !o.react) Object.assign(S, { focusComposer: true, caret: o.at }); // the cursor goes back
  if (o?.kind === 'tools' && o.composer && !o.back && !S.panel) S.focusComposer = true;
  S.overlay = o?.kind === 'tools' ? o.back || null : null;
  render();
  if (o?.kind === 'whocard' && o.was?.isConnected) o.was.focus({ preventScroll: true }); // the keys go back to the picture
  // Back on the map, the cursor is in its search again; back in Ctrl+K, where it was in its text.
  if (o?.kind === 'tools' && !o.back && o.was?.isConnected && !o.composer) o.was.focus();
  if (o?.kind === 'tools' && o.caret) try { document.querySelector<HTMLInputElement>('[data-root="__overlay"]')?.setSelectionRange(...o.caret); } catch { /* not a text field */ }
}
export function openRemind(e: Entry | null | undefined) {
  if (!e) return;
  hmDrafts.clear(); // a half-typed „Vlastný čas“ of an earlier window starts over
  openOverlay('remind', { key: e.key });
}
export function openNewChat() {
  openOverlay('new', { contacts: [] });
  loadContacts(S.overlay as Overlay);
}

// Ctrl+K search, Ctrl+Shift+K or Ctrl+N new chat, Ctrl+E archive, Ctrl+Shift+U read/unread,
// Ctrl+L remind, Ctrl+U next unread, Ctrl+R reply, Ctrl+Shift+A voice message, Ctrl+Shift+S unread/all, Ctrl+, settings,
// Ctrl+F find in the open chat, Ctrl+Shift+F daily feed, Ctrl+G grades (Tab switches its view), Ctrl+M people map, Ctrl+D calendar, Ctrl+J any tool by name, Ctrl+/ all shortcuts, Esc steps back,
// Ctrl+P the chat's photos and videos, Ctrl+Shift+Space plays or pauses a voice message, Ctrl+B the board (desktop app).
document.addEventListener('keydown', (e) => {
  if (S.view !== 'main') return;
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
  const key = e.key.toLowerCase();
  const typing = /^(input|textarea|select)$/i.test(document.activeElement?.tagName || '');
  const run = (fn: () => unknown) => { e.preventDefault(); fn(); };
  // A list reached from the menu has the keyboard: Esc hands it back to the message box.
  if (key === 'escape' && membersPop) return run(() => { const had = (membersPop as { el: Element } | null)!.el.contains(document.activeElement); shutMembers(); if (had) { S.focusComposer = true; render(); } });
  // Ctrl+P: the chat's gallery (printing means nothing in Weft); again, from the viewer too, closes it.
  if (mod && !e.shiftKey && key === 'p') return run(() => (gal ? closeGallery() : openGallery(S.rooms.get(S.selected as string))));
  if (S.overlay?.kind === 'gallery' && galleryKey(e)) return;
  if (S.overlay?.kind === 'image' && viewerKey(e)) return;
  if (S.overlay?.kind === 'broadcast' && bcKey(e)) return;
  // Ctrl+S: the message box to the stash, or an empty box takes from it. Never the browser's „save page“.
  if (mod && !e.shiftKey && key === 's') return run(() => { if (S.overlay?.kind === 'stashask' || S.overlay?.kind === 'remind') S.overlay.flat?.[(S.overlay.index as number) || 0]!(); else if (!S.overlay && !S.panel && !e.isComposing) stashShortcut(); });
  // Ctrl+Shift+Space: the voice message in hand plays or pauses, else the open chat's first unheard one starts.
  if (mod && e.shiftKey && e.code === 'Space') return run(voiceShortcut);
  // While a voice message records, Enter sends it and Esc throws it away.
  if (rec && !S.overlay && !S.panel && (key === 'enter' || key === 'escape')) return run(() => stopRecording(key === 'enter'));
  // A Gmail code in the corner: Enter copies it while nothing else has the keyboard.
  if (key === 'enter' && codeKey(e, key)) return;
  // Something came to the board (or waits for Prijať) in the corner: Enter takes it, the same way.
  if (key === 'enter' && board.popKey(e)) return;
  // Ctrl+F: find in the open chat; without one the key stays the browser's.
  if (mod && !e.shiftKey && key === 'f' && chatFindable()) return run(openChatFind);
  if (mod && ((e.shiftKey && key === 'k') || (!e.shiftKey && key === 'n'))) run(openNewChat);
  else if (mod && !e.shiftKey && key === 'k') run(() => (S.overlay?.kind === 'search' ? closeOverlay() : openSearch()));
  else if (mod && e.shiftKey && key === 's') run(() => setShowAll(!S.showAll));
  else if (mod && !e.shiftKey && key === ',') run(() => togglePanel('settings'));
  else if (mod && !e.shiftKey && key === 'g') run(() => offered.grades() && togglePanel('grades'));
  else if (mod && !e.shiftKey && key === 'm') run(() => offered.people() && togglePanel('people'));
  else if (mod && e.shiftKey && key === 'f') run(showFeed);
  else if (mod && !e.shiftKey && key === 'd') run(toggleCalendar);
  else if (mod && !e.shiftKey && key === 'b' && board.available) run(toggleBoard);
  else if (mod && !e.shiftKey && key === 'j') run(() => (S.overlay?.kind === 'tools' ? closeOverlay() : openTools()));
  else if (mod && (key === '/' || key === '?')) run(() => (S.overlay?.kind === 'help' ? (S.overlay = null, render()) : openOverlay('help')));
  // Tab steps through the grade book's tabs, except inside Skúsiť's form, where it moves between its fields.
  else if (key === 'tab' && S.panel === 'grades' && !mod && !(e.target as HTMLElement).closest?.('.gtry')) run(() => setGradeMode(GRADE_MODES[(GRADE_MODES.indexOf(S.gradeMode) + (e.shiftKey ? 2 : 1)) % 3]!));
  else if (key === 'escape' && S.overlay) run(() => closeOverlay(true));
  else if (key === 'escape' && chatFindOpen()) run(closeChatFind);
  // Esc in the calendar's editor, detail or search closes that, not the feed beside it.
  else if (key === 'escape' && !S.panel && (cal.edit || cal.detail || cal.search || cal.tasks) && document.activeElement?.closest('.home-calendar')) run(() => (cal.edit ? (cal.edit = null, render()) : calCloseBox()));
  // Feed's own keys (categories, tiles, its reader) come before Esc closes it.
  else if (S.surface === 'feed' && !S.panel && !S.overlay && !typing && feed.key(e)) e.preventDefault();
  else if (key === 'escape' && S.surface === 'feed' && !S.panel) run(closeFeed);
  else if (key === 'escape' && S.panel === 'link') run(cancelLink);
  else if (key === 'escape' && S.panel === 'people' && (pm as typeof pm & { naming?: boolean }).naming) run(() => setNaming(false));
  else if (key === 'escape' && S.panel === 'people' && (pm.sel || pm.query)) run(clearPeople);
  else if (key === 'escape' && (!S.panel || S.panel === 'calendar') && cal.edit) run(() => { cal.edit = null; render(); });
  else if (key === 'escape' && (!S.panel || S.panel === 'calendar') && (cal.detail || cal.search || cal.tasks)) run(calCloseBox);
  else if (key === 'escape' && S.panel === 'settings' && calNewCal.editing) run(() => calStopEditing((calNewCal.editing as { id: string } | null)!.id));
  else if (key === 'escape' && S.panel === 'settings' && calNewCal.asking) run(() => calKeepCalendar(calNewCal.asking!));
  else if (key === 'escape' && S.panel === 'board' && board.popShown()) board.popKey(e);
  else if (key === 'escape' && unsubShown()) run(closeUnsub);
  else if (key === 'escape' && (S.panel || S.menu)) run(() => { S.panel = null; S.menu = false; render(); });
  else if ((S.panel === 'calendar' || (!S.panel && document.activeElement?.closest('.home-calendar'))) && !typing && !mod && !e.altKey && calendarKey(e)) e.preventDefault();
  else if (S.panel === 'board' && !S.overlay && board.key(e)) e.preventDefault();
  // A message's menu shows Ctrl+C at the row it copies: the key does the same while the menu is open.
  else if (mod && !e.shiftKey && key === 'c' && (S.overlay?.kind === 'msgmenu' || S.overlay?.kind === 'edumenu')) {
    const row = [...document.querySelectorAll<HTMLElement>('.menu.ctx .mi')].find((b) => b.querySelector('kbd')?.textContent === 'Ctrl+C');
    if (row) run(() => row.click());
  } else if (S.overlay || S.panel) return;
  // Maily with no mail open: ↑↓ senders, C Chcem, N Nechcem, Ctrl+E Videné, Esc back to the inbox.
  else if (mailKey(e, key, typing)) e.preventDefault();
  // Alt+← → (also Ctrl+Alt+← →): back and forward between the chats opened, as a browser's history. Back stops at
  // the first chat Weft opened here, so it never leaves Weft.
  else if (e.altKey && !e.shiftKey && !e.metaKey && (key === 'arrowleft' || key === 'arrowright')) run(() => (key === 'arrowright' ? history.forward() : (history.state?.thread || history.state?.closed) && history.back()));
  // Ctrl+Z in an empty message box (or outside any field) edits Karchi's last message; with text it undoes typing.
  else if (mod && !e.shiftKey && key === 'z' && editLastKey(typing)) run(editLast);
  else if (chatKey(e, key, typing)) e.preventDefault();
  // Ctrl+C in an open EduPage thread, nothing marked: its first message (replies through their right click).
  else if (mod && !e.shiftKey && key === 'c' && (!typing || boxBare(false)) && getSelection()?.isCollapsed !== false && selectedEntry()?.kind === 'thread') run(() => copyPlain(eduCopyText(selectedEntry()!.thread!.root)));
  else if (mod && !e.shiftKey && key === 'e') run(() => toggleArchive(selectedEntry()));
  else if (mod && e.shiftKey && key === 'u') run(() => toggleRead(selectedEntry()));
  else if (mod && !e.shiftKey && key === 'u') run(nextUnread);
  else if (mod && !e.shiftKey && key === 'l') run(() => (isNew(S.selected) ? stashShortcut() : openRemind(selectedEntry())));
  else if (mod && !e.shiftKey && key === 'r') run(replyToLast);
  else if (mod && e.shiftKey && key === 'a') run(toggleRecording);
  else if (e.ctrlKey && key === 'tab') run(() => moveSelection(e.shiftKey ? -1 : 1));
  // Ctrl+é (Ctrl+0 by position): every mail, unfiltered; again, back to the inbox.
  else if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.code === 'Digit0' || key === 'é')) run(toggleAllMail); // i18n-ignore
  // By key position, not the character: on a Slovak keyboard the number row gives + ľ š č ť ž ý á í.
  else if (e.ctrlKey && !e.shiftKey && !e.altKey && /^Digit[1-9]$/.test(e.code)) run(() => { const t = visibleEntries().order[Number(e.code.slice(5)) - 1]; if (t) select(t.key); });
  else if (e.ctrlKey && !e.altKey && !e.shiftKey && key === 'arrowdown' && document.querySelector('[data-scroll=chat]')) run(chatToNew);
  else if (key === 'escape' && S.editing) run(endEdit);
  else if (key === 'escape' && S.replyTo) run(() => { S.replyTo = null; render(); });
  // Esc in an empty message box goes on to the steps below (a ringing call, a code, closing the chat), as it did
  // before the box took the keys on opening.
  else if (key === 'escape' && typing && !boxBare(true)) run(() => (document.activeElement as HTMLElement).blur());
  else if (key === 'escape' && ringing.list.length) run(() => { const it = ringing.list.at(-1); stopRing((x) => x === it); render(); });
  else if (key === 'escape' && activeCode()) run(() => dismissCode(activeCode()));
  else if (key === 'escape' && board.popShown()) board.popKey(e);
  else if (key === 'escape' && S.selected) run(() => select(null));
  else if (key === 'escape' && S.box !== 'inbox') run(() => setBox('inbox'));
  else if (!typing && !mod && !e.altKey && e.key.length === 1 && S.rooms.has(S.selected as string) && !(e.key === ' ' && document.activeElement?.matches('button, [role=slider]'))) {
    // Typing anywhere goes into the open chat's message box; Space on a focused button presses it.
    document.querySelector<HTMLElement>('.ccompose textarea')?.focus();
  }
});

/** The keys are in the open chat's message box with nothing marked in it; `empty` also asks for no text or files. */
function boxBare(empty: boolean) {
  const box = document.activeElement;
  if (!(box instanceof HTMLTextAreaElement) || !box.matches('.ccompose textarea, .compose textarea')) return false;
  if (!empty) return box.selectionStart === box.selectionEnd;
  return !box.value && !(S.attach.get(box.dataset.root || '') || []).length;
}

// In the narrow window the inbox is a sideways strip: the mouse wheel moves along it.
document.addEventListener('wheel', (e) => {
  const strip = (e.target as Element).closest?.('.sidelist');
  if (!strip || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || getComputedStyle(strip).flexDirection !== 'row') return;
  e.preventDefault();
  strip.scrollLeft += e.deltaY;
}, { passive: false });

export const fileSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

/** Updates and offline status stay with inbox controls instead of a separate header. */
export function workspaceStatus() {
  return h('div', { class: 'workspace-status' },
    S.offline ? h('small', { role: 'status' }, 'Offline') : null,
    S.updateAvailable ? h('button', { class: 'update-app', onclick: () => updates.apply().then((why) => { if (why) alert(why); }, () => alert(T('V zariadení nie je miesto na rozpísané prílohy. Pošli ich alebo odober, potom aktualizuj.'))) }, T('Aktualizovať Weft')) : null);
}

/** What the menus offer this account: services the server answered notOffered for, and the people map nobody filled. */
export const offered = {
  grades: () => S.edupage !== false,
  people: () => !!(S.account[FRIENDS]?.people as unknown[] | undefined)?.length,
  calendar: () => !cal.absent,
  automations: () => !S.automationsAbsent,
  mail: () => !(S.linksAbsent.has('gmail') && S.linksAbsent.has('outlook')),
  windows: () => !S.feedAbsent,
  // server/sendlater sends only the owner's items and has no API to ask; the owner's services come together, so the
  // feed's absence says the same. Without it, nothing may wait for a send that never comes. (Only offering it; items
  // already handed over are sent by the service either way.)
  later: () => !S.feedAbsent,
};

/** Which networks the inbox shows, in a few words: the shorter list of names, else a count, so the head stays one line. */
function netsNote(hidden: Set<string>) {
  const nets = appsInUse(hidden);
  const off = nets.filter((a) => hidden.has(a.id)), on = nets.filter((a) => !hidden.has(a.id));
  const names = (list: typeof nets) => list.map((a) => a.name).join(', ');
  if (!off.length) return '';
  if (!on.length) return T(' · všetky siete skryté');
  if (on.length <= 2 && on.length < off.length) return T` · len ${names(on)}`;
  if (off.length <= 2) return T` · bez ${names(off)}`;
  return T` · bez ${off.length} sietí`;
}

/** Inbox filter, search and settings; new chat on touch screens. */
export function sideHead() {
  const hidden = hiddenApps();
  return h('div', { class: 'sidehead' },
    // The open view and its filter on the left, as Beeper's "Inbox / Unread". No menu (Karchi, 2026-12-07): views and
    // filters are in Ctrl+J, unread only is Ctrl+Shift+S; another view's name takes him back to the inbox.
    h(S.box === 'inbox' ? 'div' : 'button', { class: 'boxname', ...(S.box === 'inbox' ? {} : { type: 'button', title: T('Späť do Inboxu'), onclick: () => setBox('inbox') }) },
      h('b', {}, BOXES.find(([id]) => id === S.box)![1]),
      ((sub) => h('small', { title: sub }, sub))(S.box === 'mail' ? mailHeadNote() : (S.box === 'inbox' && !S.showAll ? T('Neprečítané') : T('Všetky')) +
        netsNote(hidden) +
        (batchWindow().until && !messagesOpen() ? T` · otvorené do ${timeLabel(batchWindow().until)}` : !batchWindow().until && batchWindow().next ? T` · ďalšie o ${timeLabel(batchWindow().next)}` : ''))),
    // Messages that wait come in with one click, never by themselves; no count, so nothing draws the eye.
    batchPrefs().mode !== 'live' && !S.feedAbsent ? windowButton() : null,
    h('button', { class: 'filter', title: T('Hľadať (Ctrl+K)'), onclick: () => openSearch() }, icon('search')),
    // A new chat on any network (also Ctrl+N), with its word: the pencil alone said nothing.
    h('button', { class: 'filter word', title: T('Nová správa (Ctrl+N)'), onclick: openNewChat }, icon('pencil'), h('span', {}, T('Nová'))),
    h('button', { class: 'filter', title: T('Nastavenia (Ctrl+,)'), 'aria-label': T('Nastavenia'), onclick: () => togglePanel('settings') }, icon('sliders')));
}

/** EduPage's saved login lost its connection (a refused login, the bridge's own outage); importing its history after a
 *  sign-in (BACKFILLING) is connected, as on the other networks. */
export const eduDown = () => !!S.logins[0]?.state?.state_event && !['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes(S.logins[0]!.state!.state_event as string);
/** Accounts that lost their connection: { id, name, icon, app, out }. out: the login to sign in again ({} when the
 *  network's login is gone), null while the bridge reconnects by itself. */
export function downAccounts() {
  const down: Down[] = [];
  if (eduDown()) down.push({ id: 'edupage', name: 'EduPage', icon: '/edupage.png', out: null });
  // The Matrix bridge's Priamo account is the network Priamo of its own: one down leaves the other usable.
  const nets = LINKS.flatMap((app) => (app.id !== 'matrix' ? [{ app, id: app.id, name: app.name, icon: app.icon, logins: S.links[app.id] }]
    : [{ app, id: 'matrix', name: app.name, icon: app.icon, logins: S.links.matrix?.filter((l) => !isPriamo(l.id)) },
      { app, id: 'priamo', name: 'Priamo', icon: '/priamo.svg', logins: S.links.matrix?.filter((l) => isPriamo(l.id)) }]));
  for (const { app, id, name: net, icon: pic, logins } of nets) {
    const broken = logins?.some((l) => l.state?.state_event && !['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes(l.state.state_event as string));
    // A network whose login is gone while its chats stay in the list gets no new messages: say so, as Beeper does.
    const orphaned = logins?.length === 0 && [...S.rooms.values()].some((r) => r.app === id);
    const out: Partial<Login> | null = orphaned ? {} : logins?.find(signedOut) || null;
    // One of several accounts (Gmail) is named: the others may work.
    const name = app.multi && out?.name ? `${net} ${out.name}` : net;
    if (orphaned || broken || out) down.push({ id, name, icon: pic, app, out });
  }
  return down;
}

/** A bar on top of the list for each account that lost its connection, like Beeper's; a click opens settings. A
 *  signed-out one says so and signs in again from the bar. Hiding a bar holds until the account breaks another way. */
export const downKey = (d: Down) => `${d.id}:${d.out ? `out:${d.out.id ?? ''}` : 'down'}`;
export function disconnectedBanners() {
  return downAccounts().filter((d) => !S.dismissed?.has(downKey(d))).map((d) => h('div', { class: 'banner', 'data-key': downKey(d), onclick: () => togglePanel('settings', 'accounts') },
    h('img', { src: d.icon, alt: '' }), h('span', {}, d.out ? T`${d.name} je odhlásený` : T`${d.name} je odpojený`),
    d.out ? h('button', { class: 'again', title: T('Služba toto prihlásenie ukončila. Prihlás sa znova; správy ostanú.'),
      onclick: (e: MouseEvent) => { e.stopPropagation(); signInAgain(d.app!, d.out!.id ? d.out as Login : null); } }, T('Znova prihlásiť')) : null,
    h('button', { title: T('Skryť'), onclick: (e: MouseEvent) => { e.stopPropagation(); (S.dismissed ||= new Set<string>()).add(downKey(d)); render(); } }, icon('close'))));
}

/** Once per opened chat, before it reads itself: where its unread messages start (the "Nové správy" line), and
 *  render() opens the chat there. More unread than loaded: older pages come (at most 6) until the start shows. */
export function findNewStart(open: Entry) {
  if (S.newFor !== open.key) {
    S.newFor = open.key;
    // A merged chat: the line goes above the oldest new message of any of its chats.
    const at = (nf: NewFrom) => S.rooms.get(nf.room)?.events.get(nf.event as string)?.origin_server_ts ?? Infinity;
    S.newFrom = (open.counts || [[open.room!, open.count]] as [Room, number][]).filter(([, n]) => n > 0)
      .map(([r, n]) => ({ ...firstNew(r, n, r.receipts.get(S.userId as string)), pages: 0, version: r.version }))
      .sort((a, b) => at(a) - at(b))[0] || null;
    S.scrollNew = true;
    S.onLine = false;
  }
  const nf = S.newFrom;
  if (!nf?.short) return;
  const r = S.rooms.get(nf.room);
  if (!r) return;
  if (nf.version !== r.version) {
    const next = firstNew(r, nf.count, nf.receipt, nf.to);
    // The last allowed page came without the start: the line stays at the oldest message and loading stops for good.
    S.newFrom = { ...next, short: next.short && nf.pages + 1 < 6, pages: nf.pages + 1, version: r.version };
    // Found or given up, once: the chat moves to the line, unless search brought Karchi to a message.
    if (!S.newFrom.short && !S.focusEvent) S.scrollNew = true;
  }
  if (S.newFrom!.short && !r.loading) setTimeout(() => loadRoomHistory(r));
}

/** What the window drew last: the list of chats, and which of them is open. */
let lastDrawn: { list: Entry[]; open: Entry | null; box: unknown } | null = null;
export let chatAlone = false;
/** The open chat is what the window drew last, with nothing over it. */
export const chatShown = () => !S.panel && !S.overlay && S.surface !== 'feed' && lastDrawn?.open?.kind === 'room' && lastDrawn.open.key === selKey() && lastDrawn.box === S.box;
/** Draws the open chat again and nothing else: more of its older messages came or are to be drawn. The chats beside it
 *  stay as they are on the screen; with a window over them, or another chat on the screen, everything is drawn. */
export function renderChat(): boolean {
  chatAlone = chatShown();
  const alone = chatAlone;
  try { render(); return alone; } finally { chatAlone = false; }
}
/** Something of his own in the open chat (a message sent, a reaction, an edit): the chat shows it at once, its row in
 *  the list follows like news. */
export function renderOwn() { if (renderChat()) refreshNews('list'); }
/** Draws the open panel or overlay again (or for the first time) and nothing under it: another tab, a row that opens, an
 *  answer only it shows, a letter typed in its field. When what is under it changed as well, everything is drawn. */
export function renderPanel() {
  panelAlone = !!(S.panel || S.overlay) && S.view === 'main' && S.shownKey === (S.selected ? selKey() : null) && lastDrawn?.box === S.box
    && !!document.querySelector('#app > .shell') && !!document.querySelector('.feed-drawer') === (S.surface === 'feed');
  try { render(); } finally { panelAlone = false; }
}
export let panelAlone = false;
/** The chats the window drew last, for a panel or an overlay drawn alone over them. */
export const drawnList = () => (panelAlone && !mailBox() ? lastDrawn!.list : null);
/** The same for answers that come one after another: one draw shows all that came by the next frame. */
let panelDue = false;
export function renderPanelSoon() {
  if (panelDue) return;
  panelDue = true;
  requestAnimationFrame(() => { panelDue = false; if (S.panel && S.panel !== 'link') renderPanel(); });
}
export let listWaits = false; // the list is about to be drawn: what the opening changes in it needs no draw of its own
/** A chat was just picked in the list: it is drawn first, alone with its row marked, and the list beside it (one less
 *  unread, another title) right after it is on the screen. */
export function renderOpened() {
  const open = lastDrawn?.list.find((e) => e.key === selKey());
  if (open?.kind !== 'room' || newsWaits()) return render();
  const row = document.querySelector<HTMLElement>(`.sidelist > .item[data-key="${CSS.escape(open.key)}"]`);
  const was = lastDrawn!;
  lastDrawn = { ...was, open };
  opening = listWaits = true;
  renderChat();
  if (!opening) { listWaits = false; return; } // the whole window was drawn
  opening = false;
  for (const x of document.querySelectorAll('.sidelist > .item.sel')) x.classList.remove('sel');
  row?.classList.add('sel');
  if (!preview()) setTimeout(() => clearOnOpen(open)); // the list may wait for a gap between the keys, and the chat be left by then
  requestAnimationFrame(() => setTimeout(() => { listWaits = false; refreshNews('list'); }));
}
/** The calendar moved, opened something or takes letters: it is drawn alone where it stands at home, the chats beside
 *  it stay as they are on the screen. With a chat, a panel, a window or Feed there everything is drawn. */
export let homeAlone = false;
export function renderHome() {
  homeAlone = S.view === 'main' && !S.panel && !S.overlay && S.surface !== 'feed' && !S.selected && S.box !== 'mail' && !!lastDrawn && !lastDrawn.open && lastDrawn.box === S.box;
  try { render(); } finally { homeAlone = false; }
}
/** refresh() for news that only the calendar shows. */
export const refreshHome = () => { if (S.view === 'main' && S.panel !== 'link') renderHome(); };
function homeAgain(): Child[] | null {
  const root = document.getElementById('app')!, side = root.querySelector(':scope > .shell > .side'), home = root.querySelector(':scope > .shell > .workarea > .home:only-child');
  if (!side || !home || root.querySelector(':scope > .veil')) return null;
  return [h('div', { class: 'shell' }, ref(side), h('div', { class: 'workarea' }, homeNow())), ...[...root.children].slice(1).map(ref)];
}
/** News is drawn in two halves, so neither holds a key for long: the chats first, with what stands beside them (the
 *  open chat, or the calendar at home) left as it is on the screen, then that beside alone (renderBeside). Says whether
 *  only the first half was drawn. */
export let listAlone = false;
let listGiven: Entry[] | null = null;
export function renderList(list: Entry[] | null = null): boolean {
  const open = lastDrawn?.open;
  listAlone = S.view === 'main' && !S.panel && !S.overlay && S.surface !== 'feed' && !!lastDrawn && lastDrawn.box === S.box && S.box !== 'mail' && !S.newFrom?.short
    && S.shownKey === (S.selected ? selKey() : null) && (S.selected ? open?.kind === 'room' && open.key === selKey() : !open);
  listGiven = list;
  try { render(); return listAlone; } finally { listAlone = false; listGiven = null; }
}
export const renderBeside = () => (S.selected ? renderChat() : renderHome());
/** What stands beside the chats now, when it is still what `open` needs. */
function besideNow(open: Entry | null): Element | null {
  const area = document.querySelector('#app > .shell > .workarea');
  const el = area?.childElementCount === 1 && !document.querySelector('#app > .veil') ? area.firstElementChild : null;
  return el?.matches(open ? `.workspace-message[data-key="${CSS.escape(`open:${open.key}`)}"]` : '.home') ? el : null;
}
/** Maily went to another sender, whose mails say nothing new of the chats: its list and pane are drawn, the chats and
 *  mails behind them are not counted again. */
export let mailyAlone = false;
export function renderMaily() {
  mailyAlone = S.view === 'main' && S.box === 'mail' && !S.selected && !S.panel && !S.overlay && S.surface !== 'feed' && !!lastDrawn && !lastDrawn.open && lastDrawn.box === 'mail';
  try { render(); } finally { mailyAlone = false; }
}
function mailyAgain(): Child[] | null {
  const root = document.getElementById('app')!;
  if (!root.querySelector(':scope > .shell > .workarea > .workspace-message:only-child > .mailpane') || root.querySelector(':scope > .veil')) return null;
  return [h('div', { class: 'shell has-sel' }, sideView(() => null), h('div', { class: 'workarea' }, openView(senderPane(), null))), ...[...root.children].slice(1).map(ref)];
}
/** Only the new mail's form changed (the people offered under Komu): it is drawn alone. */
export let mailAlone = false;
export function renderMail() {
  mailAlone = S.view === 'main' && isMailKey(S.selected) && !S.panel && !S.overlay && S.surface !== 'feed' && !!lastDrawn && !lastDrawn.open && lastDrawn.box === S.box;
  try { render(); } finally { mailAlone = false; }
}
function mailAgain(): Child[] | null {
  const root = document.getElementById('app')!, side = root.querySelector(':scope > .shell > .side'), form = root.querySelector(':scope > .shell > .workarea > .workspace-message:only-child');
  if (!side || form?.getAttribute('data-key') !== `open:${S.selected}` || root.querySelector(':scope > .veil')) return null;
  return [h('div', { class: 'shell has-sel' }, ref(side), h('div', { class: 'workarea' }, openView(mailView(S.selected as string), S.selected))), ...[...root.children].slice(1).map(ref)];
}
/** On a phone the chats and the calendar are two pages (Karchi, 2026-12-25: on an iPhone 5s both at once left the list
 *  under two rows). Weft opens on the chats; the sections of the foot stand with the calendar. A wider window shows both
 *  at once and has no tabs (app.css, 700 px). */
let phonePage: 'chats' | 'calendar' = 'chats';
const phoneTabs = () => h('nav', { class: 'phonetabs', 'aria-label': T('Stránky') }, ([['chats', T('Správy')], ['calendar', T('Kalendár')]] as const).map(([id, label]) =>
  h('button', { type: 'button', class: phonePage === id ? 'on' : '', 'aria-current': phonePage === id ? 'page' : null, onclick: () => showPhonePage(id) }, label)));
function showPhonePage(id: typeof phonePage) {
  if (id === 'calendar' && cal.view === 'week') cal.view = 'list'; // seven columns are 40 px each there: nothing in them can be read
  phonePage = id;
  listGiven = !newsWaits() && lastDrawn?.box === S.box ? lastDrawn.list : null; // the chats are the ones just drawn
  try { render(); } finally { listGiven = null; }
}
const phone = matchMedia('(max-width: 700px)');
phone.addEventListener('change', () => { if (S.view === 'main') render(); });
/** Only one page is seen (app.css, 700 px), so only that one is built. Maily and Feed show two parts at once there. */
const onePage = () => phone.matches && S.box !== 'mail' && S.surface !== 'feed';
/** The page out of sight stays as it was last drawn; coming to it draws it. */
const homeNow = () => {
  if (!onePage() || phonePage === 'calendar') return homeView();
  void msEnsure(); // what the calendar asks for as it is drawn: there when he comes to it
  void msTasksEnsure();
  const was = document.querySelector('#app > .shell > .workarea > .home');
  return was && !was.querySelector('.feed-drawer') ? ref(was) : h('main', { class: 'detail home', 'data-scroll': 'home' });
};
/** `under`: an open chat covers all of it on a phone. */
function sideView(foot: () => Child, under = false) {
  const one = onePage(), away = one && phonePage === 'calendar';
  const was = one && (under || away) ? document.querySelector('#app > .shell > .side') : null, list = was?.querySelector(':scope > .sidelist');
  if (under && was) return ref(was);
  return h('div', { class: `side${phonePage === 'calendar' && S.box !== 'mail' ? ' oncalendar' : ''}` }, sideHead(), workspaceStatus(), nowPlaying(),
    list ? ref(list) : h('div', { class: 'sidelist', 'data-scroll': 'side', onscroll: sideScrolled }, sideItems()),
    one && !away ? h('div', { class: 'sidefoot', 'data-scroll': 'sidefoot' }) : foot(), phoneTabs());
}
/** Keyed by the open chat: another chat starts from a fresh pane (its own scroll), the same one is patched. */
const openView = (message: Child, key: string | null) => h('section', { class: 'workspace-message', 'aria-label': T('Otvorená správa'), 'data-key': `open:${key}` }, message);
let opening = false;
function chatAgain(): Child[] | null {
  const root = document.getElementById('app')!, side = root.querySelector(':scope > .shell > .side'), chat = root.querySelector(':scope > .shell > .workarea > .workspace-message');
  const { list, open } = lastDrawn!;
  if (!side || root.querySelector(':scope > .veil') || (!opening && (chat?.getAttribute('data-key') !== `open:${open!.key}` || root.querySelector('.home')))) return null;
  keepDraw('entries', list);
  if (!preview()) { findNewStart(open!); for (const r of (open!.rooms || [open!.room]) as Room[]) markRoomRead(r); }
  return [
    h('div', { class: 'shell has-sel' }, ref(side), h('div', { class: 'workarea' },
      openView(chatView(open!.room!, open), open!.key))),
    ...[...root.children].slice(1).map(ref),
  ];
}

export function mainView(): Child[] {
  const again = (chatAlone && chatAgain()) || (homeAlone && homeAgain()) || (mailyAlone && mailyAgain()) || (mailAlone && mailAgain());
  if (again) return again;
  if (panelAlone) return [ref(document.querySelector('#app > .shell')!), ...panels()];
  opening = false;
  const list = listGiven || entries(mailBox());
  const open = list.find((e) => e.key === selKey()) || null;
  if (open?.kind !== 'room') S.newFor = null;
  // The new-messages line and the read marks wait for the first sync (the kept copy may be old).
  if (open && !preview()) {
    if (open.kind === 'room') findNewStart(open);
    if (open.kind === 'thread') markSeen(open.thread);
    else for (const r of (open.rooms || [open.room]) as Room[]) markRoomRead(r);
    setTimeout(() => clearOnOpen(open as Entry));
    // Reading it changes the list: the chat leaves Unread on this same render, not on the next sync.
    if (open.unread) recount(open);
  }
  keepDraw('entries', list);
  lastDrawn = { list, open, box: S.box };
  const { mine, pool, shown, sections } = visibleEntries(list);
  sideLast = { shown, pool, sections };
  const quiet = eduQuiet();
  const unread = copyUnsure() ? 0 : mine.filter((e) => e.unread && inBox('inbox')(e) && !(quiet && e.app === 'edupage')).length;
  scheduleBatch();
  const pendingRoom = !open && (S.selected?.startsWith('!') || (S.selected && S.selected === S.justSent));
  if (S.selected?.startsWith('edu:@')) eduFromGhost(S.selected.slice(4)); // an older window's one-person message
  const newEdu = isEduNew(S.selected) ? S.selected : null;
  // The window title names the open chat as its header does ("(3) Name · Weft"): x270's work log reads it.
  const named = open?.kind === 'room' ? (open.merged && groupOf(open.room!.id) ? open.title : roomTitle(open.room!))
    : newEdu ? newTitle(newEdu) : open ? titleOf(open.thread!) : '';
  document.title = `${unread ? `(${unread}) ` : ''}${named ? `${named} · ` : ''}Weft`;
  const beside = listAlone && (open ? open.kind === 'room' : !S.selected) ? besideNow(open) : null;
  if (beside) return [h('div', { class: `shell${open ? ' has-sel' : ''}` }, sideView(() => sideFoot(sections, mine), !!open), h('div', { class: 'workarea' }, ref(beside))), ...panels()];
  listAlone = false;
  const message = open?.kind === 'room' ? chatView(open.room!, open)
    : isMailKey(S.selected) ? mailView(S.selected)
    : S.box === 'mail' && !S.selected ? senderPane()
    : newEdu ? newEduView(newEdu)
      : pendingRoom ? h('div', { class: 'detail' }, h('div', { class: 'empty' }, T('Otváram chat…')))
        : open ? detailView(open.thread!) : null;
  // An open conversation takes the whole workspace; the calendar fills it only when nothing is open. The feed
  // (Ctrl+Shift+F) still opens beside a conversation, so its draft stays where it is.
  const home = !message || S.surface === 'feed';
  return [
    h('div', { class: `shell${message ? ' has-sel' : ''}` },
      sideView(() => (S.box === 'inbox' ? sideFoot(sections, mine) : null), !!message),
      h('div', { class: `workarea${message && home ? ' has-chat' : ''}` },
        message ? openView(message, open?.key || S.selected) : null,
        home ? homeNow() : null)),
    ...panels(),
  ];
}
/** What stands over the workspace: the open panel, the overlay, the corner windows. */
function panels(): Child[] {
  return [
    // Patched, so Skúsiť's typed points and its focus stay under a sync's redraw.
    S.panel === 'grades' ? panel(gradesView()) : null,
    opaque(S.panel === 'settings' ? panel(settingsView()) : null),
    opaque(S.panel === 'people' ? panel(peopleView(), 'wide') : null),
    // The calendar is patched like the one at home, never drawn whole: a press on Uložiť or a field stays under a redraw.
    S.panel === 'calendar' ? panel(calendarView(), 'wide') : null,
    opaque(S.panel === 'link' ? panel(linkView()) : null),
    opaque(S.panel === 'profile' ? lookPanelHeld() || panel(profileView()) : null), // held while a look's slider is dragged or its colour's code typed
    // Patched, so a send or an arrival never takes the cursor out of its text box.
    S.panel === 'board' ? panel(board.view()) : null,
    ['later', 'remind', 'stashask', 'chvila', 'labs'].includes(S.overlay?.kind as string) ? overlayView() : opaque(overlayView()), // the „when“ lists are patched: their typed time and clicks stay
    codeView(),
    board.popView(),
    ringView(),
  ];
}

// The inbox draws only the rows in sight (and some around them); spacers stand for the rest, so a list of
// hundreds of chats costs as much as one screen of them. Scrolling redraws only the list.
export let sideLast: { shown: Entry[]; pool: Entry[]; sections: SideSections } = { shown: [], pool: [], sections: { chvila: [], odlozene: [], drafts: [] } };
export let sideRowH = 0; // measured height of one row
export const SIDE_ALL = 60; // a list this short is drawn whole
export function sideRange(n: number): [number, number] {
  const list = document.querySelector<HTMLElement>('.sidelist');
  if (n <= SIDE_ALL) return [0, n];
  const rowH = sideRowH || 56;
  if (!list?.isConnected) return [0, Math.min(n, 30)];
  if (!list.clientHeight) { // out of sight (a phone's other page, an open chat): the rows it showed last
    const size = Math.max(30, sideDrawn[1] - sideDrawn[0]), from = Math.min(sideDrawn[0], Math.max(0, n - size));
    return [from, Math.min(n, from + size)];
  }
  const top = list.querySelector(':scope > [data-key="__top"]');
  const y0 = top ? top.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop : 0;
  const span = Math.ceil(list.clientHeight / rowH) + 30;
  // The scroll may belong to a longer list (another folder, a filter): the window never starts past the end.
  const from = Math.min(Math.max(0, Math.floor((list.scrollTop - y0) / rowH) - 10), Math.max(0, n - span));
  return [from, Math.min(n, from + span)];
}
/** How many rows the list has: Maily's senders, else the chats. */
const sideLen = () => (S.box === 'mail' ? mailRows().length : sideLast.shown.length);
export function sideItems() {
  if (S.box === 'mail') return mailSideItems();
  const { shown, pool, sections } = sideLast;
  const [from, to] = sideRange(shown.length);
  const rowH = sideRowH || 56;
  // New mail from senders Karchi has not decided on: Maily, with their count, on top of the list.
  const items: (HTMLElement | Comment)[] = [...(S.offline ? [offlineBanner()] : disconnectedBanners()), mailButton()].filter(Boolean) as HTMLElement[];
  if (shown.length > SIDE_ALL) items.push(h('div', { 'data-key': '__top', 'aria-hidden': 'true', style: { height: `${from * rowH}px` } }));
  const today = new Date().toDateString(); // the rows' dates read "today" or "yesterday"
  items.push(...shown.slice(from, to).map((e) => itemRow(e, today)));
  if (shown.length > SIDE_ALL) items.push(h('div', { 'data-key': '__end', 'aria-hidden': 'true', style: { height: `${(shown.length - to) * rowH}px` } }));
  // Without EduPage (a new server) the first sync is the end of loading; with it, its room's history.
  if (!shown.length && (copyUnsure() || !(S.edupage === false ? S.homeSynced : S.roomId && S.historyDone))) {
    items.push(h('div', { class: 'empty' }, T('Sťahujem správy…')));
  } else if (!pool.length && !sections.chvila.length && !sections.odlozene.length) {
    items.push(h('div', { class: 'empty' }, S.box === 'inbox' ? T('Zatiaľ žiadne správy.') : T('Nič tu nie je.')));
  }
  sideDrawn = [from, to];
  return items;
}
/** Maily's list: one row per sender, drawn like the chats (only those in sight). */
function mailSideItems() {
  settleSel();
  const rows = mailRows();
  const [from, to] = sideRange(rows.length);
  const rowH = sideRowH || 56;
  const items: (HTMLElement | Comment)[] = S.offline ? [offlineBanner()] : [];
  if (rows.length > SIDE_ALL) items.push(h('div', { 'data-key': '__top', 'aria-hidden': 'true', style: { height: `${from * rowH}px` } }));
  items.push(...rows.slice(from, to).map(senderRow));
  if (rows.length > SIDE_ALL) items.push(h('div', { 'data-key': '__end', 'aria-hidden': 'true', style: { height: `${(rows.length - to) * rowH}px` } }));
  if (!rows.length) items.push(h('div', { class: 'empty' }, S.archiveAt || mailThreads().length ? T('Nič nové.') : T('Sťahujem maily…')));
  sideDrawn = [from, to];
  return items;
}
export let sideDrawn: [number, number] = [0, 0];
export let sideFrame = 0;
// A list that grows (a bigger window, the list shown again) or rows that change height (the font arriving)
// would show the spacers: measure again and draw what came into sight.
export let sideWatched: HTMLElement | null = null;
export function sideRemeasure() {
  const list = sideWatched;
  if (!list?.isConnected) return;
  const was = sideRowH, [from, to] = sideDrawn;
  sideRowH = list.querySelector<HTMLElement>(':scope > .item')?.offsetHeight || sideRowH;
  const now = sideRange(sideLen());
  if (sideRowH !== was || now[0] !== from || now[1] !== to) sideScrolled({ currentTarget: list }, true);
}
export const sideResize = new ResizeObserver(sideRemeasure);
document.fonts?.ready.then(sideRemeasure);
export function sideWatch(root: HTMLElement) {
  const list = root.querySelector<HTMLElement>('.sidelist');
  if (list === sideWatched) return;
  if (sideWatched) sideResize.disconnect();
  sideWatched = list;
  if (list) sideResize.observe(list);
}
/** Scrolling the inbox past the drawn rows draws the ones coming into sight, without a full render. */
export function sideScrolled(e: { currentTarget: HTMLElement }, always = false) {
  const list = e.currentTarget;
  if (sideFrame || sideLen() <= SIDE_ALL) return;
  sideFrame = requestAnimationFrame(() => {
    sideFrame = 0;
    if (!list.isConnected) return;
    const rowH = sideRowH || 56;
    const top = list.querySelector(':scope > [data-key="__top"]');
    const y0 = top ? top.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop : 0;
    const first = (list.scrollTop - y0) / rowH;
    const last = first + list.clientHeight / rowH;
    const [from, to] = sideDrawn;
    if (always || (from > 0 && first < from + 3) || (to < sideLen() && last > to - 3)) patchChildren(list, sideItems());
  });
}


export const setSideRowH = (v: typeof sideRowH) => (sideRowH = v);
