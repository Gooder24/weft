import { labTools, labView } from './61-labs.ts';
import type { Child, Entry, Overlay, Room, ViewNode } from '../types.ts';
import type { BcOverlay } from './14-rozoslat.ts';
import type { EmojiOverlay } from './11-emoji.ts';
import type { LaterOverlay } from './13-send-later.ts';
import { LANG, LOCALE, T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { addPeopleItem, addPeopleView, msTasksOn, msTasksOpen, mirrorMenu, mirrorView, openLocations, locationsView, toggleAllMail, BATCH_MODES, BOXES, LANGS, openEduLater, LINKS, MONTHS, RING_MODES, S, showFeed, signOutWeft, stashShortcut, switchLang, appOf, eduMenuView, appsInUse, archiveFixed, archiveGet, avatar, batchPrefs, batchTarget, bcBeta, bcData, bcKeyOf, bcView, board, callButtonTarget, callWhere, canMerge, canOpenWindow, cancelLink, chatLookView, closeOverlay, cmdInput, dmPartner, emojiView, entryOf, forwardLast, forwardPickView, gal, gifView, h, hiddenApps, highlighted, isDirect, editLast, laterView, listScroll, memberName, memberStart, menuView, mergePickView, msgMenuView, newChatView, nextUnread, nickView, norm, offered, openBroadcast, openBroadcastItem, openCall, openEmoji, openGallery, openGifs, openLater, openMail, openMergePick, openNewChat, openNewGroup, openNick, openOverlay, openProfile, openRelay, openRemind, openSearch, openWindow, personChat, prov, q, relayPickView, tempView, openTemp, tempKeys, render, replyToLast, resultRow, ringMode, roomAvatar, sameSig, saveBatches, saveRing, searchRedrawSoon, searchSig, searchView, selectedEntry, setBox, setShowAll, switchVia, toggleApp, toggleArchive, toggleBoard, toggleCalendar, togglePanel, toggleRead, toggleRecording, unmergeChats, viewerView, voice, voiceShortcut, windowMinutes, snoozeView } from './all.ts';
// ------------------------------------------------------------------ the card beside a message's picture

// A click on the picture beside someone's message opens a small card out of it: what Karchi and that person wrote
// each other over the whole history the archive has (GET /_archive/stats, all networks of a merged chat at once).
// In a group it is about Karchi's own chat with that person, when Weft has one. The name opens the full profile.
/** GET /_archive/stats: one chat's (or merged chat's) counts over the whole archive, for the card beside a picture. */
type Stats = { total: number; me: number; them: number; first: number | null; streak: number; reply: { them: number | null; me: number | null }; months: [string, number][] };
/** statsCache's entry: `data` once read, `error` when the archive did not answer, `loading` while it is asked. */
type StatsItem = { at?: number; data?: Stats; error?: boolean; loading?: boolean };
/** The card's overlay (S.overlay, kind 'whocard'): the picture it grows out of, the person, and the chat it reads (key). */
type WhoCard = { kind: 'whocard'; was: HTMLElement; room: string; user: string; key: string | null; at: { left: number; right: number; top: number; bottom: number }; grownDone: boolean; grown?: Promise<void>; finding?: boolean; findFailed?: boolean };
export const statsCache = new Map<string, StatsItem>(); // room ids joined by ' ' → { at, data } or { at, error }; loading: true while asked
export const STATS_FRESH = 2 * 60e3;

/** The chat (an inbox entry) Karchi has with this one person, on any network; null when there is none. In a
 *  one-to-one chat every message not Karchi's is the person's, also an archived one under its old name. */
export function personEntry(r: Room, user: string): Entry | null | undefined {
  if (isDirect(r) && dmPartner(r)) return entryOf(r.id);
  const dm = [...S.rooms.values()].find((x) => !x.archiveOnly && isDirect(x) && dmPartner(x)?.[0] === user);
  return dm ? entryOf(dm.id) : null;
}
export const statsRooms = (e: Entry | null | undefined): string[] => (e?.kind === 'room' ? (e.rooms || [e.room!]).filter((x) => !x.archiveOnly).map((x) => x.id).sort() : []);

export function loadStats(e: Entry | null | undefined) {
  const rooms = statsRooms(e);
  const key = rooms.join(' ');
  const had = statsCache.get(key);
  if (!rooms.length || had?.loading || (had && Date.now() - had.at! < (had.error ? 10e3 : STATS_FRESH))) return;
  statsCache.set(key, { ...had, loading: true });
  archiveGet<Stats>(`/_archive/stats?${rooms.map((id) => `room=${q(id)}`).join('&')}`)
    .then((data) => statsCache.set(key, { at: Date.now(), data }))
    .catch(() => statsCache.set(key, { ...had, at: Date.now(), error: true, loading: false }))
    .finally(() => { if (S.overlay?.kind === 'whocard') redrawCard(S.overlay as WhoCard); });
}
// The card keeps its first drawing while it grows out of the picture (personCardView, o.grown); what came meanwhile
// shows right after.
export function redrawCard(o: WhoCard) {
  (o.grown || Promise.resolve()).then(() => {
    if (S.overlay !== o) return;
    const had = !!document.activeElement?.closest?.('.whocard');
    render();
    if (had) document.querySelector<HTMLElement>('.whocard .pc-name')?.focus({ preventScroll: true }); // the new drawing keeps the keys
    countUp();
  });
}

export function openPersonCard(ev: MouseEvent, r: Room, user: string) {
  const at = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  const e = personEntry(r, user);
  const o: WhoCard = { kind: 'whocard', was: ev.currentTarget as HTMLElement, room: r.id, user, key: e?.key || null, at: { left: at.left, right: at.right, top: at.top, bottom: at.bottom }, grownDone: true };
  S.overlay = o as Overlay;
  loadStats(e);
  // WhatsApp names group members by LID and DMs by phone: only the bridge knows their chat (it creates nothing).
  const start = !e && r.app === 'whatsapp' && memberStart(r, user);
  if (start) {
    o.finding = true;
    prov<{ dm_room_mxid?: string }>(LINKS.find((a) => a.id === 'whatsapp')!, 'GET', `/resolve_identifier/${q(start.id)}`)
      .then((found) => {
        const dm = found.dm_room_mxid && S.rooms.has(found.dm_room_mxid) && entryOf(found.dm_room_mxid);
        if (dm) { o.key = dm.key; loadStats(dm); } else if (found.dm_room_mxid) o.findFailed = true; // a chat Weft has not loaded
      })
      .catch(() => { o.findFailed = true; })
      .finally(() => { o.finding = false; redrawCard(o); });
  }
  render();
  // It grows out of the picture once: a circle opening from the picture's centre. The keys go to its name (Enter: the
  // full profile, Esc: closed), not to the chat behind it.
  const card = document.querySelector<HTMLElement>('.whocard');
  card?.querySelector<HTMLElement>('.pc-name')?.focus({ preventScroll: true });
  if (card && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const box = card.getBoundingClientRect();
    const x = (at.left + at.right) / 2 - box.left, y = (at.top + at.bottom) / 2 - box.top;
    const far = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y)) + 4;
    const grow = card.animate([{ clipPath: `circle(14px at ${x}px ${y}px)`, transform: 'scale(.94)' }, { clipPath: `circle(${far}px at ${x}px ${y}px)`, transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(.2, .7, .3, 1)' });
    o.grownDone = false;
    o.grown = grow.finished.catch(() => {}).then(() => { o.grownDone = true; });
  }
  countUp();
}

/** The card's numbers run up to their value once, when they first show. */
export function countUp() {
  const card = document.querySelector<HTMLElement>('.whocard');
  const els = card ? [...card.querySelectorAll<HTMLElement>('[data-n]:not([data-counted])')] : [];
  if (!els.length) return;
  els.forEach((el) => el.setAttribute('data-counted', ''));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / 600);
    const eased = 1 - (1 - k) ** 3;
    for (const el of els) if (el.isConnected) el.textContent = Math.round(Number(el.dataset.n) * eased).toLocaleString(LOCALE);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** How long an answer takes, rounded as people say it. */
export function answerTime(ms: number) {
  const min = Math.round(ms / 60e3);
  return min < 1 ? T('minúty') : min < 60 ? `${min} min` : `${Math.round(min / 60)} h`;
}
export const daysWord = (n: number) => `${n.toLocaleString(LOCALE)} ${n === 1 ? T('deň') : n >= 2 && n <= 4 ? T('dni') : T('dní')}`;
export const eventsWord = (n: number) => `${n} ${n === 1 ? T('udalosťou') : T('udalosťami')}`;
export const messagesWord = (n: number) => (n === 1 ? T('správa') : n >= 2 && n <= 4 ? T('správy') : T('správ'));

export function personCardView(o: WhoCard) {
  const r = S.rooms.get(o.room);
  if (!r) return null;
  const e = o.key ? entryOf(o.key) : null;
  const had = e && statsCache.get(statsRooms(e).join(' '));
  const sig = [e?.key, e?.title, o.finding, o.findFailed, had?.at, had?.error].join('|');
  const live = document.querySelector<HTMLElement & ViewNode>('#app > .veil.whoveil');
  if (live?._o === o && (live._sig === sig || !o.grownDone)) return live;
  const veil = whoCard(o, r, e);
  Object.assign(veil, { _o: o, _sig: sig });
  return veil;
}
export function whoCard(o: WhoCard, r: Room, e: Entry | null | undefined) {
  const title = e ? e.title : memberName(r, o.user);
  const pic = r.members.get(o.user)?.avatar || (e && roomAvatar(e.rooms?.find(roomAvatar) || e.room!));
  const apps = [...new Set((e ? e.rooms || [e.room!] : [r]).map((x) => x.app))].map(appOf).filter(Boolean);
  const got = e && statsCache.get(statsRooms(e).join(' '));
  const st = got?.data;
  const close = () => closeOverlay();
  const full = () => { S.overlay = null; if (e && personChat(e)) openProfile(e); else openProfile(null, { room: r, user: o.user }); };
  // Beside the picture, toward the middle of the window; upward from it when it sits low, as the newest messages do.
  const W = 248;
  const left = o.at.right + 10 + W <= innerWidth - 8 ? o.at.right + 10 : Math.max(8, o.at.left - 10 - W);
  const up = o.at.bottom > 280;
  const place = up ? { left: `${left}px`, bottom: `${Math.max(8, innerHeight - o.at.bottom)}px` } : { left: `${left}px`, top: `${Math.max(8, o.at.top)}px` };
  const n = (v: number) => h('span', { 'data-n': String(v) }, v.toLocaleString(LOCALE));
  const first = st?.first ? new Date(st.first) : null;
  // The bars start at the month of the first message, not two years back for someone written to since October.
  const fromYm = first ? `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}` : '';
  const months = st ? st.months.filter(([ym]) => ym >= fromYm) : [];
  const top = Math.max(1, ...months.map(([, c]) => c));
  const monthLabel = ([ym, c]: [string, number]) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}: ${c.toLocaleString(LOCALE)}`;
  const shortMonth = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;
  const firstName = String(title).split(/\s+/)[0];
  return h('div', { class: 'veil clear whoveil', onclick: close, oncontextmenu: (ev: MouseEvent) => { ev.preventDefault(); close(); } },
    h('div', { class: 'whocard', style: place, onclick: (ev: MouseEvent) => ev.stopPropagation() },
      h('div', { class: 'pc-head' }, avatar(pic!, title, 28),
        h('div', { class: 'pc-who' },
          h('button', { class: 'pc-name', title: T('Celý profil'), onclick: full }, title),
          h('div', { class: 'pc-sum' },
            st ? [n(st.total), ` ${messagesWord(st.total)}`] : got?.error ? T('archív teraz neodpovedá') : e || o.finding ? T('počítam…') : o.findFailed ? T('chat sa nepodarilo nájsť') : T('len v skupinách'),
            apps.map((a) => h('img', { src: a!.icon, alt: a!.name, title: a!.name }))))),
      st?.total ? [
        h('div', { class: 'pc-sec' },
          h('div', { class: 'pc-split', title: T`ty ${st.me} · ${firstName} ${st.them}` }, h('i', { style: { width: `${(st.me / st.total) * 100}%` } })),
          h('div', { class: 'pc-legend' }, h('span', {}, h('em', { class: 'me' }), T('ty'), ' ', n(st.me)), h('span', {}, h('em'), `${firstName} `, n(st.them)))),
        h('dl', { class: 'pc-sec pc-rows' },
          h('dt', {}, T('Od')), h('dd', {}, `${MONTHS[first!.getMonth()]} ${first!.getFullYear()}`),
          // One day is no run: the row shows from two days on.
          st.streak >= 2 ? [h('dt', {}, T('Séria')), h('dd', {}, T`${daysWord(st.streak)} po sebe`)] : null,
          h('dt', {}, T('Odpovedá')), h('dd', {}, st.reply.them == null ? '–' : T`typicky do ${answerTime(st.reply.them)}`, st.reply.me == null ? null : h('small', {}, T` · ty do ${answerTime(st.reply.me)}`))),
        h('div', { class: 'pc-sec' },
          h('div', {
            class: 'pc-spark',
            // The month under the pointer is named under the bars; nothing covers the card.
            onpointerover: (ev: PointerEvent & { currentTarget: HTMLElement }) => { const b = (ev.target as HTMLElement).closest<HTMLElement>('i[data-m]'); ev.currentTarget.parentElement!.querySelector<HTMLElement>('.pc-mon')!.textContent = b ? b.dataset.m! : ''; },
            onpointerleave: (ev: PointerEvent & { currentTarget: HTMLElement }) => { ev.currentTarget.parentElement!.querySelector<HTMLElement>('.pc-mon')!.textContent = ''; },
          }, months.map((m, i) => h('i', { 'data-m': monthLabel(m), style: { height: `${Math.max(2, Math.round((m[1] / top) * 18))}px`, animationDelay: `${i * 20}ms` } }))),
          h('div', { class: 'pc-axis' }, h('span', {}, shortMonth(months[0]![0])), h('span', { class: 'pc-mon' }), h('span', {}, shortMonth(months.at(-1)![0])))),
      ] : null));
}

export const SHORTCUTS = [
  ['Ctrl+J', T('Nájsť nástroj podľa mena (bez skratky)')], ['Ctrl+K', T('Hľadať chaty, ľudí a správy')], ['Ctrl+F', T('Hľadať v otvorenom chate (Enter staršie, Shift+Enter novšie)')], ['Ctrl+N', T('Nová správa (aj Ctrl+Shift+K)')], ['Ctrl+Shift+F', T('Denný feed (otvorí okno na čítanie)')], ['Ctrl+U', T('Ďalší neprečítaný chat')],
  // avoid-ai-design-ignore: CP3 — literal arrow keys in the shortcut reference.
  ['Ctrl+1 … 9', T('Prvých 9 chatov')], ['Ctrl+Tab', T('Ďalší chat (so Shift predošlý)')], ['Alt+← →', T('Späť a dopredu medzi chatmi')], ['Ctrl+↓', T('Na najnovšie správy v chate')],
  ['Ctrl+E', T('Archivovať / vrátiť')], ['Ctrl+Shift+U', T('Prečítané / neprečítané')],
  ['Ctrl+L', T('Odložiť chat (vráti sa v zvolený čas)')], ['Ctrl+R', T('Odpovedať na poslednú správu')], ['Ctrl+Z', T('Upraviť svoju poslednú správu (v prázdnom poli)')], ['Ctrl+Enter', T('Odoslať a archivovať')],
  ['Ctrl+é', T('Všetky maily, nefiltrované; znova späť do inboxu')], // i18n-ignore (the key's own name)
  ['Ctrl+Shift+A', T('Nahrať hlasovku (Enter odošle, Esc zahodí)')],
  ['Ctrl+Shift+Space', T('Hlasovka: prehrať / pozastaviť (v chate prvú nevypočutú)')], ['← →', T('Na hlasovke: o 5 s späť a dopredu (Space prehrá, Ctrl+S stiahne)')],
  ['↑ ↓', T('Označiť správu v chate (↑ v prázdnom poli; ↓ za najnovšou a Esc späť do poľa)')], ['Ctrl+↑ ↓', T('Označená správa: o deň alebo dlhú pauzu (čiarky na pravom okraji chatu)')],
  ['→ ←', T('Označená správa: tvoja predošlá / predošlá od niekoho iného')], ['R  F  E', T('Označená správa: odpovedať, preposlať, upraviť svoju')], ['Tab', T('Označená správa: reakcie a akcie nad ňou (Enter vyberie)')],
  ['Shift+Enter', T('Nový riadok')], ['Ctrl+Shift+S', T('Len neprečítané / všetky')], ['Ctrl+S', T('Odložiť koncept (spýta sa, kedy pripomenúť; Ctrl+S znova = bez pripomienky); v prázdnom poli vziať odložený')], ['Ctrl+G', T('Známky (Tab prepína)')], ['Ctrl+M', T('Ľudia: mapa, koho odkiaľ poznáš')], ['Ctrl+D', T('Kalendár (D T M R Z zobrazenie, ← → posun, Home dnes, N nová, / hľadať)')],
  ...(window.desktop?.board ? [['Ctrl+B', T('Nástenka: súbory a text do tvojich zariadení cez LocalSend (↓ z poľa do zoznamu)')]] : []),
  ['Ctrl+,', T('Nastavenia')], ['Esc', T('Zavrieť, zrušiť odpoveď, zavrieť chat')],
  ['Ctrl+V', T('Vložiť obrázok do správy')], ['Ctrl+← →, koliesko', T('Obrázky a videá: predošlý a ďalší (na obrázku aj ← →)')], ['← → / Space', T('Video: o 5 s späť a dopredu / prehrať; podržať Space = 2× rýchlo')], ['Ctrl+koliesko', T('Obrázky: priblížiť (aj dvojklik, + − 0)')],
  ['Ctrl+S', T('Obrázky: stiahnuť')], ['Ctrl+P', T('Galéria chatu: fotky a videá (šípky, Enter, PageUp/PageDown po mesiacoch, J ukáže v chate)')], ['Ctrl+Shift+Enter', T('Odoslať neskôr (aj /sendlater, pravý klik na odoslať)')], ['/gif', T('Poslať GIF')],
  [':srdce', T('Emoji podľa mena (Tab alebo Enter vloží)')],
];

/** One tool for Ctrl+J (toolList): its name, the other words it is found by, its shortcut, what runs it, whether it can run now, and whether it never wins by its name alone. */
type Tool = [name: string, more: string, key: string | null, run: (() => void) & { panel?: string }, can: boolean, last: boolean];
/** Every tool and action Weft has, for Ctrl+J: [name, other words it is found by, shortcut, run, false when it needs
 *  an open chat and none is (an EduPage thread counts for archive, read and remind, not for writing), true when it
 *  never wins by its name alone (it hides or archives a lot at once: "edupage" means grades, not hiding EduPage)]. */
export function toolList(): Tool[] {
  const e = selectedEntry();
  const selected = S.rooms.get(S.selected!);
  const r = selected?.archiveOnly ? null : selected;
  const call = callButtonTarget(r!); // only where the chat has a call: elsewhere Ctrl+J does not offer it
  const show = (name: string) => Object.assign(() => { if (S.panel !== name) togglePanel(name); }, { panel: name }); // never closes it
  const hidden = hiddenApps();
  return ([
    [T('Hľadať chaty, ľudí a správy'), 'search find vyhladavanie najst', 'Ctrl+K', () => openSearch()],
    [T('Nová správa'), 'new message napisat novy chat konverzacia', 'Ctrl+N', openNewChat],
    ...(offered.mail() ? [[T('Nový mail'), 'gmail outlook email napisat novy mail posta', null, () => openMail()]] : []),
    ...(bcBeta() ? [[T('Rozoslať…'), 'rozoslat broadcast hromadna sprava viacerym ludom oznam pozvanka beta', null, () => openBroadcast(bcKeyOf(e))],
      ...(bcData().items || []).slice(0, 3).map((it) => [T`Rozoslanie: ${it.title}`, 'rozoslat rozoslane odpovede stav koncept', null, () => openBroadcastItem(it.id)])] : []),
    ...(S.links.whatsapp?.length && !hidden.has('whatsapp') ? [[T('Nová skupina na WhatsAppe'), 'whatsapp nova skupina group vytvorit', null, openNewGroup]] : []),
    ...(offered.grades() ? [[T('Známky'), 'edupage znamky hodnotenie skola grades', 'Ctrl+G', show('grades')]] : []),
    ...(offered.people() ? [[T('Ľudia: mapa, koho odkiaľ poznáš'), 'people mapa priatelia kamarati kamosi friends vetvy druzina', 'Ctrl+M', show('people')]] : []),
    ...[addPeopleItem(e?.kind === 'room' ? e.room : null)].flatMap((x) => (x ? [[x.label, 'pridat cloveka do skupiny clena clen member add invite pozvat', null, x.run]] : [])),
    ...mirrorMenu(e).map((x) => [x.label, 'pridat cloveka bez uctu skupina kopia preposielat ina siet mirror', null, x.run]),
    ...labTools(),
    [T('Poloha ľudí'), 'poloha kde su ludia mapa location zdielat ziva gps miesto', '', openLocations],
    ...(offered.calendar() ? [[T('Kalendár'), 'kalendar calendar kalendarix udalosti rozvrh tyzden mesiac', 'Ctrl+D', toggleCalendar]] : []),
    ...(msTasksOn() ? [[T('Úlohy (To Do)'), 'ulohy tasks todo microsoft outlook teams planner nova uloha', '', msTasksOpen]] : []),
    ...(board.available ? [[T('Nástenka: súbory a text do mojich zariadení'), 'nastenka board localsend poslat subor fotku mobil telefon zariadenie preniest', 'Ctrl+B', () => { if (S.panel !== 'board') toggleBoard(); }]] : []),
    ...(offered.automations() ? [[T('Automatizácie'), 'procesy skripty cron ulohy systemd hermes automatizacie', '', () => { location.href = '/automatizacie/'; }]] : []),
    [T('Nastavenia'), 'settings ucty ucet pripojit siete tema tmavy gmail outlook teams microsoft mail email login', 'Ctrl+,', show('settings')],
    ...(offered.grades() ? [[T('EduPage: oznamy a predmety'), 'edupage oznamy typy predmety skryt suplovanie farby ikony skupina nastavenia', '', () => togglePanel('settings', 'edupage')]] : []),
    ...(!S.feedAbsent ? [[T('Denný feed'), 'feed citanie clanky x youtube instagram novinky rss', 'Ctrl+Shift+F', showFeed]] : []),
    ...LANGS.filter(([id]) => id !== LANG).map(([id, label]) => [T`Jazyk: ${label}`, 'jazyk language anglictina english slovencina', '', () => switchLang(id)]),
    [S.showAll ? T('Len neprečítané') : T('Všetky chaty, aj prečítané'), 'unread neprecitane precitane vsetky filter', 'Ctrl+Shift+S', () => setShowAll(!S.showAll)],
    [T('Ďalší neprečítaný chat'), 'next unread dalsi neprecitany', 'Ctrl+U', nextUnread],
    [T('Späť na predošlý chat'), 'back spat predosly naspat chat historia', 'Alt+←', () => { if (history.state?.thread || history.state?.closed) history.back(); }],
    [T('Dopredu na ďalší chat'), 'forward dopredu dalej chat historia', 'Alt+→', () => history.forward()],
    ...(batchPrefs().mode !== 'live' && offered.windows() && canOpenWindow() ? [[T`Ukázať nové správy a feed na ${windowMinutes()} min`, 'zobrazit cakaju caka spravy nove reveal okno citanie', '', openWindow]] : []),
    ...BATCH_MODES.filter(([id]) => offered.windows() && id !== batchTarget().mode).map(([id, label]) => [T`Nové správy: ${label!.toLowerCase()} (od zajtra)`,
      'zobrazovat davky 3x denne casy rusit vyrusovat notifikacie', '', () => saveBatches({ mode: id })]),
    [S.box === 'allmail' ? T('Späť do inboxu') : T('Zobraziť: Všetky maily'), 'vsetky maily mail nefiltrovane inbox posta', 'Ctrl+é', toggleAllMail, offered.mail()], // i18n-ignore
    ...BOXES.filter(([id]) => id !== S.box && id !== 'allmail').map(([id, label]) => [T`Zobraziť: ${label}`, 'zobrazenie priecinok folder view', '', () => setBox(id)]),
    ...appsInUse(hidden).map((a) => [`${hidden.has(a.id) ? T('Ukázať') : T('Skryť')} ${a.name}`, 'siet filter aplikacia', '', () => toggleApp(a.id), true, !hidden.has(a.id)]),
    [e?.archived ? T('Vrátiť chat z archívu') : T('Archivovať chat'), 'archive archiv hotovo', 'Ctrl+E', () => toggleArchive(e), !!e && !archiveFixed(e)],
    // An old chat or mail of the archive is never unread: no line for it.
    ...(archiveFixed(e) && !e!.unread ? [] : [[e?.unread ? T('Označiť ako prečítané') : T('Označiť ako neprečítané'), 'read unread precitane neprecitane', 'Ctrl+Shift+U', () => toggleRead(e), !!e]]),
    [T('Odložiť chat'), 'odlozit snooze remind pripomienka neskor', 'Ctrl+L', () => openRemind(e), !!e],
    [T('Ukázať na chvíľu…'), 'na chvilu docasne ukazat hned temporary praca', '', () => openTemp(e), !!e && offered.windows() && tempKeys(e).length > 0],
    [T('Odložiť koncept / vziať odložený'), 'odlozit odlozene stash koncept draft neskor', 'Ctrl+S', stashShortcut, !!r],
    [T('Odpovedať na poslednú správu'), 'reply odpoved', 'Ctrl+R', replyToLast, !!r],
    [T('Upraviť svoju poslednú správu'), 'edit opravit upravit', 'Ctrl+Z', editLast, !!r],
    [T('Nahrať hlasovku'), 'voice hlasova sprava audio nahravka mikrofon', 'Ctrl+Shift+A', toggleRecording, !!r],
    [T('Prehrať / pozastaviť hlasovku'), 'voice hlasovka prehrat pustit pozastavit audio play pause', 'Ctrl+Shift+Space', voiceShortcut, !!voice.event || !!r],
    ...(offered.later() ? [[T('Odoslať neskôr'), 'send later sendlater naplanovat', 'Ctrl+Shift+Enter', () => (e?.thread ? openEduLater(e.thread.id) : openLater(r!)), !!r || !!e?.thread]] : []),
    [T('Preposlať poslednú správu…'), 'forward preposlat poslat dalej zdielat share', '', () => forwardLast(r!), !!r],
    [T('Keď odpíše, ukázať odpoveď kamošovi…'), 'relay screenshot preposlat odpoved kamos cakam odpise obrazok', '', () => openRelay(r!), !!r],
    [T('Poslať GIF'), 'gif klipy obrazok', '/gif', () => openGifs(r!), !!r],
    ...(call ? [[callWhere(call.network), 'call hovor volat zavolat videohovor telefon video', '', () => openCall(r!)]] : []),
    ...RING_MODES.filter(([id]) => id !== ringMode()).map(([id, label]) => [T`Hovory: ${label.toLowerCase()}`, 'hovor zvonenie zvonit call ring telefon tichy rezim', '', () => saveRing(id)]),
    [T('Galéria: fotky a videá chatu'), 'galeria fotky videa obrazky media photos', 'Ctrl+P', () => openGallery(selected), !!selected],
    [T('Vložiť emoji'), 'emoji smajlik', ':meno', () => openEmoji(r!), !!r],
    [T('Prezývka chatu'), 'nickname prezyvka premenovat meno rename', '', () => openNick(e), !!e && e.kind === 'room' && !e.room!.archiveOnly],
    [T('Profil človeka: status, bio, aktivita'), 'profil profile about bio status zamena pronouns aktivita hra pocuva servery ucty', '', () => openProfile(e), personChat(e)],
    [T('Spojiť chat s iným chatom toho istého človeka'), 'merge spojit zlucit chaty siete osoba', '', () => openMergePick(r!), canMerge(r)],
    ...(e?.merged ? [
      [T('Rozpojiť spojený chat'), 'unmerge rozpojit oddelit chaty', '', () => unmergeChats(e.merged!)],
      ...e.rooms!.filter((x) => x.id !== S.selected).map((x) => [T`Odoslať cez ${appOf(x.app)?.name}`, 'via siet poslat cez prepnut ucet', '', () => switchVia(e, x.id)]),
    ] : []),
    [T('Klávesové skratky'), 'shortcuts skratky klavesy help pomoc', 'Ctrl+/', () => openOverlay('help')],
    [T('Odhlásiť sa z Weftu'), 'odhlasit logout sign out koniec', '', signOutWeft, true, true],
  ] as Tool[]).map<Tool>(([name, more, key, fn, can = true, last = false]) => [name, more, key, fn, can, last]);
}

/** How well a typed word fits a tool's word: 3 the same, 2 its start, 1 the same but for the ending ("mapu", "hlasovka"). */
export function wordFit(w: string, x: string) {
  if (x === w) return 3;
  if (x.startsWith(w)) return 2;
  let i = 0;
  while (i < w.length && w[i] === x[i]) i++;
  return i >= Math.max(3, w.length - 2) ? 1 : 0;
}

/** Ctrl+J: find any tool by its name, without knowing its shortcut; Enter runs it. What can run now comes first, then
 *  the best fit (a word of the name before one of its other words), then a shorter name before a longer. */
export function toolsView(o: Overlay) {
  const words: string[] = norm(o.query).split(/\s+/).filter(Boolean);
  const split = (t: string): string[] => norm(t).split(/[\s:,/]+/).filter(Boolean);
  const tools = toolList().map((t) => {
    const [name, more] = [split(t[0]), split(t[1])];
    const fits = words.map((w) => Math.max(...name.map((x) => wordFit(w, x) * (t[5] ? 1 : 2)), ...more.map((x) => wordFit(w, x))));
    return { t, score: fits.every(Boolean) ? fits.reduce((a, b) => a + b, 0) - (t[5] ? 0.5 : 0) : 0 };
  }).filter((x) => (words.length ? x.score > 0 : x.t[4])) // nothing typed: only what can run now
    .sort((a, b) => (words.length ? (b.t[4] as unknown as number) - (a.t[4] as unknown as number) || b.score - a.score || a.t[0].length - b.t[0].length : 0)).map((x) => x.t);
  // A chat's action without an open chat stays listed, greyed, and says why it does nothing. Running a tool closes
  // the panel under it, so what it does (a reply, a recording) is not hidden behind the map.
  o.flat = tools.map(([, , , fn, can]) => () => { if (!can) return; S.overlay = null; if (S.panel !== 'link' && fn.panel !== S.panel) S.panel = null; render(); fn(); });
  if (o.index! >= o.flat.length) o.index = 0;
  return [
    cmdInput(o, offered.grades() ? T('Nástroj alebo akcia, napr. známky, mapa, hlasovka') : T('Nástroj alebo akcia, napr. hlasovka, GIF')),
    h('div', { class: 'results', ...listScroll(o) }, tools.length
      ? tools.map(([name, , key, , can], i) => resultRow(o, null, i, [
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(name, o.query)), can ? null : h('small', {}, T('Najprv otvor chat'))),
        key ? h('kbd', {}, key) : null], can ? '' : ' dim'))
      : h('div', { class: 'empty' }, T('Taký nástroj tu nie je.'))),
  ];
}

export function overlayView(): Element | null {
  const o = S.overlay;
  if (!o) return null;
  if (o.kind === 'menu') return menuView(o);
  if (o.kind === 'msgmenu') return msgMenuView(o);
  if (o.kind === 'edumenu') return eduMenuView(o);
  if (o.kind === 'whocard') return personCardView(o as WhoCard);
  const close = () => closeOverlay();
  if (o.kind === 'image') return viewerView(o);
  if (o.kind === 'gallery') return gal?.el || null;
  // Ctrl+K stays as it is when the window under it is drawn again: when search's data changed (sync, the archive's
  // chats), its results follow in a quiet moment, so new data never holds up typing.
  const live = (o.kind === 'search' && document.querySelector<HTMLElement & ViewNode>('#app > .veil.search')) as (HTMLElement & ViewNode) | null;
  if (live?._o === o) { if (!o.base || !sameSig((o.base as { sig: unknown[] }).sig, searchSig())) searchRedrawSoon(o); return live; }
  // Ctrl+L and Ctrl+S open the same list (53-sidebar.ts): with the message box its draft goes along.
  const body = o.kind === 'labs' ? labView(o) : o.kind === 'search' ? searchView(o) : o.kind === 'new' ? newChatView(o) : o.kind === 'remind' ? snoozeView(o, false) : o.kind === 'chatlook' ? chatLookView(o) : o.kind === 'stashask' ? snoozeView(o, true) : o.kind === 'chvila' ? tempView(o)
    : o.kind === 'gif' ? gifView(o) : o.kind === 'emoji' ? emojiView(o as EmojiOverlay) : o.kind === 'later' ? laterView(o as LaterOverlay) : o.kind === 'tools' ? toolsView(o) : o.kind === 'merge' ? mergePickView(o) : o.kind === 'relay' ? relayPickView(o) : o.kind === 'forward' ? forwardPickView(o) : o.kind === 'nick' ? nickView(o) : o.kind === 'poloha' ? locationsView(o) : o.kind === 'mirror' ? mirrorView(o) : o.kind === 'pridat' ? addPeopleView(o) : o.kind === 'broadcast' ? bcView(o as BcOverlay)
    : [h('div', { class: 'rsec' }, T('Klávesové skratky')), h('div', { class: 'results keys', ...listScroll(o) }, SHORTCUTS.map(([k, label]) => h('div', { class: 'krow' }, h('kbd', {}, k), label)))];
  // Pickers that send the open chat's message elsewhere stand over that chat, not over the inbox beside it.
  const pane = ((o.kind === 'forward' || o.kind === 'relay') && document.querySelector('#app .detail.chat')?.getBoundingClientRect()) as DOMRect | undefined;
  const side = pane?.left! > 0 && pane!.width >= 360 ? { paddingLeft: `${Math.round(pane!.left) + 16}px`, paddingRight: `${Math.max(0, Math.round(innerWidth - pane!.right)) + 16}px` } : null;
  const veil = h('div', { class: `veil${o.kind === 'search' || o.kind === 'tools' || o.kind === 'merge' || o.kind === 'relay' || o.kind === 'forward' ? ' search' : ''}${side ? ' overchat' : ''}`, style: side, onclick: (e: MouseEvent) => onVeil(e) && close() }, h('div', { class: `cmd ${o.kind}`, onclick: (e: MouseEvent) => e.stopPropagation() },
    h('button', { class: 'pclose', title: T('Zavrieť'), onclick: close }, icon('close')), body));
  if (o.kind === 'search') {
    veil._o = o;
    veil.addEventListener('wheel', wheelThrough, { passive: true }); // never waits for the page: the veil is drawn whole
  }
  return veil;
}

// A veil closes only on a click that also began on a veil: a scrollbar dragged or text selected out of a panel,
// or a press whose panel the next render replaced, ends on it without closing what is open.
export let pressedOn: Element | null = null;
document.addEventListener('pointerdown', (e) => { pressedOn = e.target as Element | null; }, true);
addEventListener('click', () => { pressedOn = null; }); // a press counts for its own click only
document.addEventListener('pointercancel', () => { pressedOn = null; }, true);
/** The wheel over the open chat beside Ctrl+K scrolls the chat; Ctrl+K stays open and keeps the cursor. Over its
 *  own results the wheel scrolls them as usual. */
export function wheelThrough(e: WheelEvent) {
  if (e.ctrlKey || (e.target as Element).closest('.cmd')) return; // Ctrl+wheel (and a touchpad pinch) zooms
  const veil = e.currentTarget as HTMLElement;
  const chat = document.elementsFromPoint(e.clientX, e.clientY).find((x) => !veil.contains(x))?.closest<HTMLElement>('[data-scroll=chat]');
  if (!chat) return;
  const step = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? chat.clientHeight : 1;
  chat.scrollBy({ top: e.deltaY * step, behavior: 'instant' });
}
export const onVeil = (e: MouseEvent) => { const ok = e.target === e.currentTarget && !!pressedOn?.classList?.contains('veil'); pressedOn = null; return ok; };

export const panel = (content: Child, size = '') => h('div', { class: 'veil', onclick: (e: MouseEvent) => onVeil(e) && (S.panel === 'link' ? cancelLink() : (S.panel = null, render())) },
  h('div', { class: `panel ${size}`, 'data-scroll': 'panel', onclick: (e: MouseEvent) => e.stopPropagation() },
    h('button', { class: 'pclose', title: T('Zavrieť'), onclick: () => (S.panel === 'link' ? cancelLink() : (S.panel = null, render())) }, icon('close')), content));
