import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { CallError, Entry, MergedTimeline, Obj, Room, RoomModel } from '../types.ts';
import { addPeopleItem, focusBox, peopleChanged, msChannelHint, mirrorCopyOf, DC_ANNOUNCEMENTS, LINKS, sk, S, appOf, atWord, autosize, avatar, boxFrom, call, canMention, colonHits, colonWord, deleteDraft, dmPartner, doneBoxStash, dropAttachment, emojiNameOf, endEdit, entryOf, fileSize, h, inTime, isChat, joinedPeople, loadContacts, localUrl, mailAccounts, memberName, mentionHint, mentionHits, mentionLabel, messageSummary, openEmoji, openGifs, openLater, openOverlay, openStashAsk, phoneTarget, picked, prov, q, reachOf, rec, recordingBar, refresh, refreshArchiveChats, refreshLinks, render, renderSoon, roomPic, roomOf, roomTitle, saveEdit, select, sendChat, setDraft, startChat, stashView, switchVia, takeFiles, toggleArchive, toggleRecording, typingNote, typingOut, typingStop, useColon, useMention, connectorProfile, profileBlock, showMail, addMail, timelineOf, patchChildren, roomModel, typedSoon, renderChatSoon, renderChat, afterEvents } from './all.ts';
// ------------------------------------------------------------------ Discord without the bridge's limits

/* The Discord bridge opens only the newest 5 DMs at its start and others when a new message comes. The archive reads
 * the bridge's database (server/archive/discord.ts): Karchi's DM and group channels, and opens one of them on a
 * click through the bridge's own command. Nothing here writes to Discord; the bridge reads the channel (two GETs). */
type Dm = { channel: string; type?: string; chat?: string; room?: string; user?: string; name?: string; username?: string; bot?: boolean };
type DcContact = { id?: string; name?: string; username?: string; bot?: boolean; relationship: keyof typeof FRIENDSHIP; dm_room_mxid?: string; dm_channel?: string };
type PeopleHit = { ids: string[]; archive: string[]; members: string[]; done: boolean; busy: boolean; again: number };
type MemberStart = { app: string; id: string };
type Dc = {
  dms: Dm[] | null; channels: Record<string, { type?: number }> | null; at: number; failed: boolean; loading: Promise<void> | null;
  opening: Set<string>; people: Map<string, PeopleHit>; names: Map<string, string>; searchOff: number;
  wait: { mention: unknown; timer: ReturnType<typeof setTimeout> | 0 } | null;
};
export const dc: Dc = { dms: null, channels: null, at: 0, failed: false, loading: null, opening: new Set(), people: new Map(), names: new Map(), searchOff: 0, wait: null };
export const archiveGet = async <R = Obj>(path: string): Promise<R> => {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${S.token}` }, signal: AbortSignal.timeout(20e3) });
  const body = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw Object.assign(new Error(body.error || T`archív odpovedal ${res.status}`), { status: res.status });
  return body as R;
};
/** Karchi's Discord DMs and the type of each bridged channel, at most once in five minutes (`force`: now). */
export function loadDiscord(force = false) {
  if (!S.links.discord?.length && !S.rooms.size) return Promise.resolve();
  if (dc.loading) return dc.loading;
  if (!force && Date.now() - dc.at < 5 * 60e3) return Promise.resolve();
  dc.loading = Promise.all([archiveGet<{ dms?: Dm[] }>('/_archive/discord/dms'), archiveGet<{ channels?: Record<string, { type?: number }> }>('/_archive/discord/channels')]).then(([d, c]) => {
    const was = JSON.stringify([dc.failed, dc.dms, dc.channels]);
    dc.dms = d.dms || [];
    dc.channels = c.channels || {};
    dc.at = Date.now();
    dc.failed = false;
    for (const [room, ch] of Object.entries(dc.channels)) {
      const r = S.rooms.get(room);
      if (r && r.dcType !== ch.type) { r.dcType = ch.type; r.version++; peopleChanged(); }
    }
    if (was !== JSON.stringify([false, dc.dms, dc.channels])) refresh();
  }).catch(() => {
    // An archive without these endpoints (older deploy) or without the bridge's database: ask again in a minute.
    dc.at = Date.now() - 4 * 60e3;
    if (!dc.failed) { dc.failed = true; refresh(); }
  }).finally(() => { dc.loading = null; });
  return dc.loading;
}
/** A Discord announcement channel; also a room that came after the last load (it is drawn new, so it reads this). */
export const isAnnouncements = (r: Room | null | undefined) => !!r && (r.dcType ?? dc.channels?.[r.id]?.type) === DC_ANNOUNCEMENTS;
/** The Discord channel an old chat of the archive is, when it is one of Karchi's DMs or groups. */
export const dmOfArchive = (r: Room) => dc.dms?.find((x) => x.chat && `archive:${x.chat}` === r.id) || null;
export const discordProfileUrl = (user: string) => `https://discord.com/users/${encodeURIComponent(user)}`;
export const discordChannel = (channel: string) => `https://discord.com/channels/@me/${encodeURIComponent(channel)}`;

/** Under an old Discord chat: open it as a live chat (one click, one chat), or why not. */
export function discordCompose(r: Room) {
  if (dc.dms === null) {
    loadDiscord();
    return h('div', { class: 'cnote' }, dc.failed ? T('Starý chat z Discordu · iba na čítanie. Archív teraz nevie povedať, či sa dá otvoriť.') : T('Zisťujem, či sa dá chat otvoriť…'));
  }
  const x = dmOfArchive(r);
  if (!x) return h('div', { class: 'cnote' }, T('Starý chat z Discordu · iba na čítanie. Most tento kanál nepozná.'));
  const busy = dc.opening.has(x.channel);
  return h('div', { class: 'reach' },
    h('small', {}, x.type === 'group' ? T('Stará skupina z Discordu. Otvorením sa z nej stane živý chat s poslednými správami.')
      : T('Starý chat z Discordu. Otvorením sa z neho stane živý chat s poslednými správami; písať sa dá priateľom.')),
    h('div', { class: 'row' },
      h('button', { class: 'primary', disabled: busy, onclick: () => openDiscord(x, r.id) }, busy ? T('Otváram chat…') : T('Otvoriť chat')),
      h('a', { class: 'linkbtn', href: discordChannel(x.channel), target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť v Discorde ↗'))));
}

/** Ctrl+N's Discord people. A bridge with Weft's patch (GET /v1/contacts, server/bridges/discord-weft.patch) gives
 *  friends and DM partners with their friendship; the stock bridge (404) or one still connecting (503) leaves only
 *  the archive's DMs without a room. A DM channel opens through the archive; a friend without one (a new DM would
 *  write to Discord) gets his profile in the Discord app. */
export const FRIENDSHIP = { friend: () => T('priateľ'), outgoing: () => T('žiadosť odoslaná'), incoming: () => T('chce byť priateľ'), none: () => T('nie ste priatelia'), blocked: () => T('zablokovaný') };
export async function discordContacts() {
  if (!S.links.discord?.length) return [];
  const [, bridged] = await Promise.all([loadDiscord(), call<{ contacts?: DcContact[] }>('GET', '/contacts', undefined, LINKS.find((a) => a.id === 'discord')!.legacy).catch(() => null)]);
  const byChannel = new Map((dc.dms || []).map((x): [string, Dm] => [x.channel, x]));
  if (!Array.isArray(bridged?.contacts)) {
    return (dc.dms || []).filter((x) => x.type === 'dm' && !x.room && !x.bot && x.user)
      .map((x) => ({ id: x.user, name: x.name || x.username, app: 'discord', discord: x }));
  }
  return bridged.contacts.filter((c) => typeof c?.id === 'string' && !c.bot && FRIENDSHIP[c.relationship]).map((c) => {
    // A room Weft has is that chat; a DM channel without one (or one Karchi is not in) opens through the archive.
    const room = c.dm_room_mxid && S.rooms.has(c.dm_room_mxid) ? c.dm_room_mxid : '';
    const open = room ? {} : c.dm_channel && c.relationship !== 'blocked' ? { discord: byChannel.get(c.dm_channel) || { channel: c.dm_channel, type: 'dm' } } : { discordProfile: c.id };
    return { id: c.id, name: c.name || c.username || c.id, app: 'discord', dm_room_mxid: room, note: FRIENDSHIP[c.relationship](), ...open };
  });
}

// ------------------------------------------------------------------ replies to people who are not friends
/* The Discord bridge sends nothing to a non-friend by itself (forbid_dming_strangers). With Weft's patch
 * (server/bridges/discord-weft-strangers.patch) it lets through a reply in a DM channel that already exists, to a person
 * Karchi allowed once: his first message to them asks „Poslať aj tak?“ and the yes is the bridge's
 * PUT /v1/strangers/<id>; Settings → Účty → Discord lists them and takes it back (DELETE). A new DM, a friend request
 * or a captcha stay in the Discord app (Karchi, 2026-12-18). A bridge without the patch (404) or one still connecting
 * asks nothing here; the bridge decides and its refusal shows under the message. */
type Stranger = { id: string; name?: string; username?: string; since?: number; relationship?: string; dm_room_mxid?: string };
export const strangers: { list: Stranger[] | null | undefined; rel: Map<string, string> | null; at: number; loading: Promise<void> | null; asking: boolean } =
  { list: undefined, rel: null, at: 0, loading: null, asking: false };
const legacyBase = () => LINKS.find((a) => a.id === 'discord')!.legacy;
/** Whom Karchi allowed and every friendship the bridge knows, at most once a minute (`force`: now). */
export function loadStrangers(force = false) {
  if (!S.links.discord?.length) return Promise.resolve();
  if (strangers.loading) return strangers.loading;
  if (!force && strangers.list !== undefined && Date.now() - strangers.at < 60e3) return Promise.resolve();
  const signal = AbortSignal.timeout(8000);
  strangers.loading = Promise.all([
    call<{ strangers?: Stranger[] }>('GET', '/strangers', undefined, legacyBase(), signal),
    call<{ contacts?: DcContact[] }>('GET', '/contacts', undefined, legacyBase(), signal),
  ]).then(([a, c]) => {
    strangers.list = Array.isArray(a.strangers) ? a.strangers : null;
    strangers.rel = Array.isArray(c.contacts) ? new Map(c.contacts.filter((x) => x.id).map((x): [string, string] => [x.id!, x.bot ? 'bot' : x.relationship])) : null;
  }).catch(() => { strangers.list = null; strangers.rel = null; })
    .finally(() => { strangers.at = Date.now(); strangers.loading = null; if (S.panel === 'settings') render(); });
  return strangers.loading;
}
/** The Discord account of a ghost of the bridge (@discord_<id>:server), else ''. */
export const discordUser = (mxid: string) => /^@discordg?_(\d{1,20}):/.exec(mxid)?.[1] || '';

/** Before a message goes into a Discord DM: false when it must not go now (Karchi said no, or the person is blocked);
 *  the text then stays where it is. Asks only about a non-friend nobody allowed yet, once a person. */
export async function strangerYes(r: Room | null | undefined) {
  if (r?.app !== 'discord') return true;
  const other = dmPartner(r);
  const uid = other ? discordUser(other[0]) : '';
  if (!uid) return true;
  await loadStrangers();
  const rel = strangers.rel?.get(uid);
  // Unknown (an old bridge, one still connecting, not reachable) or a friend: the bridge decides, as before.
  if (!strangers.list || !strangers.rel || rel === undefined || rel === 'friend' || rel === 'bot') return true;
  if (strangers.list.some((x) => x.id === uid)) return true;
  const name = other![1]?.name || uid;
  if (rel === 'blocked') { alert(T`${name} je na Discorde zablokovaný, správa mu neodíde.`); return false; }
  if (strangers.asking) return false;
  strangers.asking = true;
  try {
    if (!confirm(T`${name} nie je tvoj priateľ na Discorde. Poslať aj tak?\n\nDiscord správu doručí, len ak to ${name} dovoľuje (inak ju odmietne alebo skončí v jeho žiadostiach o správu). Písanie ľuďom mimo priateľov Discord sleduje prísnejšie. Ďalšie správy ${name} už pôjdu bez otázky; vziať späť sa to dá v Nastaveniach → Účty → Discord.`)) return false;
    await call('PUT', `/strangers/${q(uid)}`, {}, legacyBase(), AbortSignal.timeout(15e3));
    strangers.list = [...strangers.list.filter((x) => x.id !== uid), { id: uid, name, since: Date.now(), relationship: rel, dm_room_mxid: r.id }];
    return true;
  } catch (err) {
    alert(T`Povolenie sa neuložilo, správa ostala v poli: ${(err as CallError).status === 404 ? T('s týmto človekom nemáš na Discorde chat') : (err as Error).message}`);
    return false;
  } finally {
    strangers.asking = false;
  }
}

/** Settings → Účty → Discord: whom Karchi allowed to write to without being friends, each with „Vziať späť“. */
export function discordStrangers() {
  if (!S.links.discord?.length) return null;
  if (strangers.list === undefined) { loadStrangers(); return sk.row({ key: 'dcstrangers', label: T('Ľudia mimo priateľov'), note: T('Zisťujem…') }); }
  if (strangers.list === null) return null; // a bridge without the patch: nothing to list
  if (!strangers.list.length) return sk.row({ key: 'dcstrangers', label: T('Ľudia mimo priateľov'), note: T('Nikto. Pri prvej správe človeku, ktorý nie je priateľ, sa Weft spýta.') });
  return [
    sk.list('discord-strangers', strangers.list.map((x) => sk.row({ key: `dcstranger:${x.id}`, label: x.name || x.username || x.id,
      note: x.since ? T`mimo priateľov · smieš mu písať od ${new Date(x.since).toLocaleDateString('sk-SK')}` : T('mimo priateľov · smieš mu písať'),
      control: h('button', { class: 'ghost danger', type: 'button', onclick: () => takeBackStranger(x) }, T('Vziať späť')) }))),
    h('p', {}, T('Týmto ľuďom Weft pošle správu, aj keď nie ste priatelia, len do chatu, ktorý už na Discorde máte. Nový chat začneš v appke Discord.')),
  ];
}
async function takeBackStranger(x: Stranger) {
  try {
    await call('DELETE', `/strangers/${q(x.id)}`, undefined, legacyBase(), AbortSignal.timeout(15e3));
    strangers.list = (strangers.list || []).filter((y) => y.id !== x.id);
  } catch (err) {
    alert(T`Nepodarilo sa: ${(err as Error).message}`);
  }
  render();
}

/** One of Karchi's Discord channels as a live room: the bridge opens it like its create-portal command
 *  (POST /v1/channels/<id>/open, server/bridges/discord-weft.patch). `archived`: the old chat whose history then
 *  belongs to it. */
export async function openDiscord(x: Dm, archived: string | null = null) {
  if (dc.opening.has(x.channel)) return;
  dc.opening.add(x.channel);
  const from = S.selected; // the chat open now: if Karchi stays there, the opened one replaces it
  render();
  try {
    const legacy = LINKS.find((a) => a.id === 'discord')!.legacy;
    const res = await call<{ state: string; room_id: string }>('POST', `/channels/${q(x.channel)}/open`, {}, legacy, AbortSignal.timeout(60e3)).catch((err: CallError) => {
      throw new Error(err.name === 'TimeoutError' ? T('most neodpovedá')
        : err.status === 404 && err.errcode === 'M_NOT_FOUND' ? T('tento chat nie je medzi tvojimi chatmi na Discorde')
        : err.status === 404 || err.status === 405 ? T('most je starší a chat otvoriť nevie')
        : err.status === 409 ? T('skupinu Weft neotvorí, kým je v moste prihlásený aj iný účet Discordu')
        : err.status === 503 ? T('most sa ešte pripája na Discord, skús to o chvíľu')
        : err.status === 502 ? T('Discord kanál neposlal')
        : err.message);
    });
    if (res.state === 'invited') await call('POST', `/rooms/${q(res.room_id)}/join`, {});
    else if (res.state !== 'joined') {
      if (confirm(T('Tento chat most už má, ale ty v ňom nie si. Otvoriť ho v appke Discord?'))) window.open(discordChannel(x.channel), '_blank', 'noopener');
      return;
    }
    x.room = res.room_id;
    const room = archived ? await linkArchived(archived, res.room_id) : res.room_id;
    if (S.selected === from && S.selected !== room) select(room);
    loadDiscord(true);
  } catch (err) {
    alert(T`Chat sa nepodarilo otvoriť: ${(err as Error).message}`);
  } finally {
    dc.opening.delete(x.channel);
    render();
  }
}

/** The thread an old Instagram chat of the export is: its folder ends with the thread's id (all of a folder whose
 *  person's name has no letters), which Instagram's own address /direct/t/<id>/ carries too. Its people need no
 *  search: the bridge opens that very thread. */
export const igThreadOf = (r: Room) => r.app === 'instagram' && /^archive:instagram:(?:inbox|message_requests)\/(?:[^/]*_)?(\d{6,20})$/.exec(r.id)?.[1] || '';

/** An old chat whose very chat on the network Weft knows: an Instagram export's thread id, a WhatsApp number. */
export const directOf = (r: Room) => !!(igThreadOf(r) || (r.archiveTo?.app === 'whatsapp' && typeof r.archiveTo.id === 'string' && r.archiveTo.id));

/** Under such an old chat: the message box as in any chat (Karchi, 2026-12-14: an imported conversation is written to
 *  like any other, never through a search). Enter takes the text, opens that very chat on the bridge (openDirect),
 *  moves the old history into it and sends exactly that text there; the live chat's own draft is never touched.
 *  Only when the bridge cannot open it does the name search come back, for a person the export names. */
export function directCompose(r: Room) {
  const app = LINKS.find((a) => a.id === r.app || a.id === r.archiveTo?.app);
  const note = r.directError ? h('div', { class: 'replybar directnote' }, h('span', {}, T`Chat sa nepodarilo otvoriť: ${r.directError}`),
    r.archiveTo?.query ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { r.directSearch = true; render(); } }, T('Hľadať podľa mena')) : null,
    igThreadOf(r) ? h('a', { class: 'linkbtn', href: `https://www.instagram.com/direct/t/${igThreadOf(r)}/`, target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť na Instagrame ↗')) : null)
    : r.sending ? h('div', { class: 'replybar directnote' }, h('span', {}, T`Otváram chat na ${app?.name || 'Instagram'}, správa odíde hneď potom…`)) : null;
  const send = () => {
    const text = S.drafts.get(r.id) || '';
    if (!text.trim() || r.sending) return;
    r.sending = text;
    deleteDraft(r.id);
    void openDirect(r);
  };
  const area = h('textarea', {
    rows: 1,
    value: S.drafts.get(r.id) || '',
    placeholder: T('Napíš správu…'),
    'data-root': r.id,
    oninput: (e: Event & { target: HTMLTextAreaElement }) => { setDraft(r.id, e.target.value); autosize(e.target); },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.repeat) return;
      e.preventDefault();
      send();
    },
  });
  return h('div', { class: 'ccompose' }, stashView(r), note,
    h('div', { class: 'crow' }, area, h('button', { class: 'send', type: 'button', title: T('Odoslať (Enter)'), onclick: send }, icon('arrow-up'))));
}

/** Opens the old chat's own chat on the bridge (an Instagram thread by its id, a WhatsApp number), moves the old
 *  history (and what Karchi typed meanwhile) into it and sends the text Enter took (`r.sending`) there. A failure
 *  puts that text back into the box and says why above it. */
export async function openDirect(r: Room) {
  const text = r.sending;
  if (!text) return;
  r.directError = null;
  render();
  try {
    const room = igThreadOf(r) ? await igThreadRoom(r) : await whatsappRoom(r);
    // Switching before the sync brought the live chat would draw „Otváram chat…“ in place of the box Karchi may be
    // typing in, and his next letters would go nowhere: the old chat stays until the live one is here.
    for (const end = Date.now() + 30e3; Date.now() < end && !(S.rooms.has(room) && isChat(S.rooms.get(room)!));) await new Promise((ok) => setTimeout(ok, 200));
    const linked = await linkArchived(r.id, room);
    r.sending = null;
    await sendChat(roomOf(linked), { text });
  } catch (err) {
    const now = S.drafts.get(r.id) || '';
    setDraft(r.id, now.trim() ? `${text}\n${now}` : text);
    r.directError = (err as Error).message;
  } finally {
    r.sending = null;
    render();
  }
}

/** The bridge opens the thread by its id (POST /v3/create_dm/thread:<id>, server/bridges/instagram-open-thread.patch),
 *  with the first account that has it. */
export const IG_LEFT_ROOM = 'SK.KARCHI.LEFT_ROOM';
async function igThreadRoom(r: Room): Promise<string> {
  const app = LINKS.find((a) => a.id === 'instagram')!;
  if (S.links.instagram === undefined) await refreshLinks();
  const logins = (S.links.instagram || []).filter((l) => ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event as string | undefined) || 'CONNECTED'));
  if (!logins.length) throw new Error(T`${app.name} je odpojený. Pripoj ho v Nastaveniach → Účty.`);
  let missing: CallError | null = null;
  for (const login of logins) {
    try {
      const room = (await call<{ dm_room_mxid?: string }>('POST', `/create_dm/${q(`thread:${igThreadOf(r)}`)}?login_id=${q(login.id)}&user_id=${q(S.userId!)}`, {}, app.base, AbortSignal.timeout(60e3))).dm_room_mxid;
      if (room) return room;
    } catch (err) {
      // Another account may have it (Instagram may refuse one that is not in the group with any error). That
      // Karchi left its room says more than another account's not found.
      if ((err as CallError).name === 'TimeoutError') throw new Error(T('most neodpovedá'));
      if (!missing || (err as CallError).errcode === IG_LEFT_ROOM || missing.errcode !== IG_LEFT_ROOM) missing = err as CallError;
    }
  }
  if (!missing) throw new Error(T('most nevrátil chat'));
  throw new Error(missing.status === 404 ? T('Instagram tento chat nenašiel, možno si zo skupiny odišiel')
    : missing.status === 400 ? T('most je starší a chat otvoriť nevie')
    : missing.errcode === IG_LEFT_ROOM ? T('jeho chat vo Wefte už je, ale odišiel si z neho')
    : missing.message);
}

/** WhatsApp knows the person by the number the history kept: exactly one chat, found or started. */
async function whatsappRoom(r: Room): Promise<string> {
  const app = LINKS.find((a) => a.id === 'whatsapp')!;
  if (S.links.whatsapp === undefined) await refreshLinks();
  const login = (S.links.whatsapp || []).find((l) => ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event as string | undefined) || 'CONNECTED'));
  if (!login) throw new Error(T`${app.name} je odpojený. Pripoj ho v Nastaveniach → Účty.`);
  const id = String(r.archiveTo!.id);
  const c = await inTime(app, prov<{ id?: string; dm_room_mxid?: string }>(app, 'GET', `/resolve_identifier/${q(id)}?login_id=${q(login.id)}`));
  const room = c.dm_room_mxid || (await inTime(app, prov<{ dm_room_mxid?: string }>(app, 'POST', `/create_dm/${q(c.id || id)}?login_id=${q(login.id)}`))).dm_room_mxid;
  if (!room) throw new Error(T('most nevrátil chat'));
  return room;
}

/** One click under an old chat: that person's live chat (found, or started once), with the old history in it. */
export async function writeTo(r: Room, c: { id?: string; room?: string }) {
  if (r.reaching) return;
  const app = LINKS.find((a) => a.id === r.archiveTo!.app)!;
  r.reaching = T('Otváram chat…');
  render();
  try {
    let room = c.room;
    if (!room) {
      // The account that found the person opens the chat: with two accounts on one network, never the other one.
      const login = reachOf.get(r.id)?.login;
      if (!login) throw new Error(T`${app.name} nie je pripojený`);
      room = (await inTime(app, prov<{ dm_room_mxid?: string }>(app, 'POST', `/create_dm/${q(c.id!)}?login_id=${q(login)}`))).dm_room_mxid;
    }
    if (!room) throw new Error(T('most nevrátil chat'));
    const linked = await linkArchived(r.id, room);
    if (linked !== room) alert(T('Táto stará história už bola pripojená k inému chatu (napr. v inom okne), otváram ten.'));
  } catch (err) {
    // The account that found the person went away since: look again with the accounts there are now.
    if (/not logged in|NOT_LOGGED_IN|login not found/i.test(`${(err as CallError).message} ${(err as CallError).errcode || ''}`)) { S.links[app.id] = undefined; reachOf.delete(r.id); }
    alert(T`Chat sa nepodarilo otvoriť: ${(err as CallError).message}`);
  } finally {
    r.reaching = null;
    render();
  }
}

/** The person is not among those found: Ctrl+N with that name, its network one Enter away. */
export function writeOther(r: Room) {
  const hits: { id?: string; name?: string; avatar?: string; room?: string }[] = reachOf.get(r.id)?.hits || [];
  openOverlay('new', { contacts: [], found: hits.filter((c) => c.id).map((c) => ({ id: c.id, name: c.name, avatar_url: c.avatar, dm_room_mxid: c.room, app: r.archiveTo!.app })),
    query: r.bridgeName || r.archiveTo!.query, link: r.id });
  loadContacts(S.overlay!);
}

/** A mail thread (Gmail, Outlook): a reply by mail to its newest sender, from the account it came to. */
export function writeArchived(r: Room) {
  const to = r.archiveTo!;
  const ofApp = mailAccounts().filter((l) => l.app!.id === to.app);
  const from = ofApp.find((l) => l.name === to.account || l.id === to.account) || ofApp[0];
  if (!from) return;
  // The answer already begun in this thread, else a new one beside whatever else is being written. It goes into the
  // thread (In-Reply-To its newest mail).
  const begun = [...S.mails].find(([, m]) => m.reply === r.id && !m.sent)?.[0];
  showMail(begun || addMail({ from: from.key, to: to.mail, subject: to.subject, reply: r.id, replyFrom: from.key }));
}

/** The old chat's history now belongs to the live room: the archive pages it under that room, and the old chat
 *  leaves search. Undo on asus: `bun server/archive/main.ts unlink <chat>`. */
export async function linkArchived(id: string, room: string): Promise<string> {
  const res = await fetch('/_archive/chats/link', {
    method: 'POST', headers: { Authorization: `Bearer ${S.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: id, room }),
    signal: AbortSignal.timeout(20e3),
  }).catch((err: Error) => { throw new Error(err.name === 'TimeoutError' ? T('archív neodpovedá') : err.message); });
  const body = await res.json().catch(() => ({})) as { room?: string; error?: string };
  // Linked already (another window did it): go to the room it was linked to, if that chat is still here.
  if (res.status === 409 && body.room && body.room !== room && !S.rooms.has(body.room)) throw new Error(T('stará história je už pripojená k chatu, ktorý tu už nie je'));
  if (res.status === 409 && body.room) room = body.room;
  else if (res.status === 409) throw new Error(T('táto stará história k tomuto chatu nepatrí, nič sa nepresunulo'));
  else if (res.status === 503) throw new Error(T('archív teraz nevie prečítať most Discordu, nič sa nepresunulo. Skús to o chvíľu.'));
  else if (!res.ok) throw new Error(body.error || T`archív odpovedal ${res.status}`);
  const live = S.rooms.get(room);
  if (live) { live.historyDone = false; live.archiveRetry = 0; }
  // What Karchi began writing in the old chat goes on in the live one; a draft the live chat had already stays above it.
  const draft = S.drafts.get(id);
  const had = (S.drafts.get(room) || '').trim();
  if (draft?.trim()) setDraft(room, had ? `${S.drafts.get(room)}\n${draft}` : draft);
  if (draft !== undefined) deleteDraft(id);
  const files = S.attach.get(id);
  if (files?.length) { S.attach.set(room, [...(S.attach.get(room) || []), ...files]); S.attach.delete(id); }
  if (S.selected === id) select(room);
  S.rooms.delete(id);
  refreshArchiveChats(true);
  render();
  return room;
}

/** The top of a chat whose whole history is loaded: who it is with, the way Messenger opens a conversation. */
export function chatIntro(r: Room, app: { icon: string; name: string } | null | undefined, group: boolean) {
  const people = joinedPeople(r);
  const profile = connectorProfile(r);
  return h('div', { class: 'cintro' },
    roomPic(r, roomTitle(r), 48), // the header's thumbnail, already loaded; CSS draws it larger
    h('b', {}, roomTitle(r)),
    h('small', {}, app ? h('img', { src: app.icon, alt: '' }) : null, app?.name || 'Chat'),
    group ? h('button', { class: 'cmembers', onclick: (e: MouseEvent & { currentTarget: HTMLElement }) => clickMembers(r, e.currentTarget), ...membersHover(r, 'intro') },
      h('span', { class: 'stack' }, membersSorted(r).slice(0, 5).map((p) => avatar(p.avatar!, p.name, 24))),
      memberCount(people.length + 1)) : null,
    profile ? profileBlock(profile) : null);
}
export const memberCount = (n: number) => `${n} ${n === 1 ? T('člen') : n < 5 ? T('členovia') : T('členov')}`;

// A group's members, opened by resting the mouse on its name or member line, as in Beeper. The list stays
// open while the mouse is on it, so a member can be clicked. It lives outside #app: the redraw on every
// sync would otherwise throw it away under the cursor.
export let membersPop: { room: string; el: HTMLElement; hover: boolean; where?: string } | null = null; // { room, el }
export let openTimer: ReturnType<typeof setTimeout> | 0 = 0;
export let closeTimer: ReturnType<typeof setTimeout> | 0 = 0;
export let openFor: string | null = null; // the room whose list opens once the mouse has rested
export let shutAt: { x: number; y: number } | null = null; // where the mouse was when the list was closed on purpose: no reopening until it moves
export const canHover = matchMedia('(hover: hover)');
export let mouseAt = { x: -1, y: -1 };
export const within = (el: Element | null | undefined, x: number, y: number) => { const b = el?.getBoundingClientRect(); return !!b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; };
// A list opened by hovering closes once the mouse is off both the name and the list. Watched here rather than
// by mouseleave, which a redraw of the name under the resting mouse can swallow.
document.addEventListener('mousemove', (e) => {
  mouseAt = { x: e.clientX, y: e.clientY };
  if (!membersPop?.hover) return;
  if (within(membersPop.el, e.clientX, e.clientY) || within(document.querySelector(`[data-members="${membersPop.where}"]`), e.clientX, e.clientY)) {
    clearTimeout(closeTimer);
    closeTimer = 0;
  } else if (!closeTimer) closeTimer = setTimeout(closeMembers, 250);
}, { capture: true, passive: true });
export function membersHover(r: Room, where: string) {
  return {
    'data-members': where,
    onmouseenter: (e: MouseEvent & { currentTarget: HTMLElement }) => {
      clearTimeout(closeTimer);
      closeTimer = 0;
      // A redraw puts a new element under the resting mouse: the wait already running goes on.
      const still = shutAt && shutAt.x === mouseAt.x && shutAt.y === mouseAt.y;
      if (!canHover.matches || membersPop?.room === r.id || openFor === r.id || still) return;
      const el = e.currentTarget;
      openFor = r.id;
      openTimer = setTimeout(() => { openFor = null; openMembers(r, el, true); }, 350);
    },
    // A redraw takes the element from under the mouse and the browser calls that leaving: the mouse stayed.
    onmouseleave: (e: MouseEvent & { currentTarget: HTMLElement }) => { if (e.currentTarget.isConnected) leaveMembers(); },
  };
}
export function leaveMembers() {
  clearTimeout(openTimer);
  openFor = null;
  if (membersPop) closeTimer = setTimeout(closeMembers, 250);
}
/** A click opens the list at once (a touch screen has no resting mouse); one already open stays. */
export function clickMembers(r: Room, el: HTMLElement) {
  clearTimeout(openTimer);
  openFor = null;
  if (membersPop?.room !== r.id) openMembers(r, el);
}
/** Esc, a wheel turn, a member or the chat's menu clicked: a redraw puts a new name under the resting mouse,
 *  which must not open the list again until the mouse moves. */
export function shutMembers() {
  shutAt = { ...mouseAt };
  closeMembers();
}
export function closeMembers() {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  closeTimer = 0;
  openFor = null;
  membersPop?.el.remove();
  membersPop = null;
}
/** A group's members by name: the order of the list and of the faces under the group's name. */
export const membersSorted = (r: Room) => joinedPeople(r).map(([id, mem]) => ({ id, avatar: mem.avatar, name: memberName(r, id) }))
  .sort((a, b) => a.name.localeCompare(b.name, 'sk'));
export function openMembers(r: Room, anchor: HTMLElement, hovered?: boolean, focus?: boolean) {
  // A sync may have redrawn the chat since the mouse came: the same spot in the new page.
  if (!anchor.isConnected) anchor = document.querySelector<HTMLElement>(`[data-members="${anchor.dataset.members}"]`) as HTMLElement;
  if (!anchor || S.selected !== r.id || S.overlay) return;
  const at = anchor.getBoundingClientRect();
  if (hovered && !within(anchor, mouseAt.x, mouseAt.y)) return;
  closeMembers();
  const people = membersSorted(r);
  const el = h('div', {
    class: 'mpop', onmouseenter: () => { clearTimeout(closeTimer); closeTimer = 0; }, onmouseleave: leaveMembers,
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const rows = [...el.querySelectorAll<HTMLButtonElement>('button.mprow')];
      const i = rows.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1);
      rows[(i + rows.length) % rows.length]?.focus();
    },
  },
    h('div', { class: 'mphead' }, memberCount(people.length + 1)),
    h('div', { class: 'mplist' },
      people.map((p) => (canOpenMember(r, p.id)
        ? h('button', { class: 'mprow', title: T`Otvoriť chat s: ${p.name}`, onclick: (e: MouseEvent & { currentTarget: HTMLElement }) => openMember(r, p.id, e.currentTarget) }, avatar(p.avatar!, p.name, 28), h('span', {}, p.name))
        : h('div', { class: 'mprow off', title: T`Chat s ${p.name} sa z Weftu založiť nedá` }, avatar(p.avatar!, p.name, 28), h('span', {}, p.name)))),
      h('div', { class: 'mprow me' }, avatar(r.members.get(S.userId!)?.avatar!, T('Ty'), 28), h('span', {}, T('Ty')))),
    ((x) => (x ? h('button', { class: 'mprow mpadd', onclick: () => { shutMembers(); x.run(); } }, icon('plus'), h('span', {}, x.label)) : null))(addPeopleItem(r)));
  document.body.append(el);
  membersPop = { room: r.id, el, hover: !!hovered, where: anchor.dataset.members };
  const left = Math.max(8, Math.min(at.left + at.width / 2 - el.offsetWidth / 2, innerWidth - el.offsetWidth - 8));
  const below = at.bottom + 6;
  const top = below + el.offsetHeight <= innerHeight - 8 ? below : Math.max(8, at.top - 6 - el.offsetHeight);
  Object.assign(el.style, { left: `${left}px`, top: `${top}px` });
  if (focus) el.querySelector<HTMLButtonElement>('button.mprow')?.focus();
}
document.addEventListener('pointerdown', (e) => {
  if (membersPop && !membersPop.el.contains(e.target as Node) && !(e.target as Element).closest?.('[data-members]')) closeMembers();
}, true);
// The list stays where it opened, so turning the wheel elsewhere or resizing the window closes it.
addEventListener('resize', () => closeMembers());
document.addEventListener('wheel', (e) => { if (membersPop && !membersPop.el.contains(e.target as Node)) shutMembers(); }, { capture: true, passive: true });

/** A member's one-to-one chat in the same network, if Karchi has one. */
export const memberDm = (r: Room, id: string) => [...S.rooms.values()].find((x) => x.app === r.app && isChat(x) && dmPartner(x)?.[0] === id);
/** The bridge and network id behind a member's ghost (`@whatsapp_lid-123:…` → whatsapp, lid-123), for the
 *  bridges that find and start chats; WhatsApp names group members by LID and DMs by phone, so only the bridge
 *  can tell whether a chat with them exists. */
export function memberStart(r: Room, id: string): MemberStart | null {
  const m = id.match(/^@(facebook|instagram|whatsapp|teams)_([a-z0-9-]+):/);
  const app = m && ({ facebook: 'messenger', instagram: 'instagram', whatsapp: 'whatsapp', teams: 'teams' } as Record<string, string>)[m[1]!];
  return app === r.app && S.links[app!]?.length ? { app: app!, id: m![2]! } : null;
}
/** Whether clicking a member can lead to a chat with them; a row that cannot is not offered as a button. */
export const canOpenMember = (r: Room, id: string) => !!(memberDm(r, id) || memberStart(r, id));

export let memberAsk = 0; // the latest member click waiting for its bridge; an older answer is dropped
/** A member clicked in a group: the one-to-one chat with them, started on the bridge when there is none yet. */
export async function openMember(r: Room, id: string, row?: HTMLElement) {
  const dm = memberDm(r, id);
  const start = !dm && memberStart(r, id);
  if (!dm && !start) return;
  if (dm) { shutMembers(); return startChat({ key: dm.id }); }
  // Asking first creates nothing: it finds the chat Karchi already has under another id. WhatsApp can take
  // seconds, so the row says so and the list stays until the answer.
  const ask = ++memberAsk;
  row?.classList.add('busy');
  if (row) row.lastChild!.textContent += T(' · hľadám chat…');
  const app = LINKS.find((a) => a.id === (start as MemberStart).app)!;
  let found: { id?: string; dm_room_mxid?: string };
  try {
    found = await prov<{ id?: string; dm_room_mxid?: string }>(app, 'GET', `/resolve_identifier/${q((start as MemberStart).id)}`);
  } catch (err) {
    if (ask === memberAsk && S.selected === r.id) { shutMembers(); alert(T`Chat sa nepodarilo nájsť: ${(err as Error).message}`); }
    return;
  }
  // Karchi moved on (another chat, another member): this answer is no longer wanted.
  if (ask !== memberAsk || S.selected !== r.id) return;
  shutMembers();
  startChat({ app: (start as MemberStart).app, contact: { id: found.id || (start as MemberStart).id, dm_room_mxid: found.dm_room_mxid } });
}

/** The network a merged chat writes through, beside the message box; a click goes to the next one. */
/** A merged chat's parts and its group, as chatCompose's network switch reads them. */
export function viaSwitch(r: Room, t: MergedTimeline | null) {
  if (!t || t.parts.length < 2) return null;
  const i = t.parts.indexOf(r);
  const next = t.parts[(i + 1) % t.parts.length]!;
  const app = appOf(r.app);
  return h('button', {
    class: 'viasw', title: T`Odíde cez ${app?.name} · klik: cez ${appOf(next.app)?.name}`, 'aria-label': T`Odoslať cez ${app?.name}, zmeniť`,
    onclick: () => switchVia({ merged: t.g } as Entry, next.id),
  }, h('img', { src: app?.icon, alt: '' }), h('span', {}, app?.name));
}

/** Only the message box of the open chat is drawn again: the lists over it, its buttons, whom it answers. */
export function drawBox(r: Room) {
  const box = document.querySelector<HTMLElement>('.workspace-message .ccompose');
  const t = timelineOf(r);
  if (!box) return render();
  patchChildren(box, [...chatCompose(r, roomModel(r), t.g ? t as MergedTimeline : null).childNodes]);
  if (S.focusComposer && !S.overlay) focusBox(); // the caret after a picked name goes there now, not at a later render under his next letters
}
/** The same once the letter just typed is on the screen: the list that follows it never holds it back. */
let boxQueued = false;
export function drawBoxSoon(r: Room) {
  if (boxQueued) return;
  boxQueued = true;
  requestAnimationFrame(() => afterEvents(() => { boxQueued = false; if (S.view === 'main' && S.selected === r.id) drawBox(r); }));
}

/** `t`: a merged chat's timeline (timelineOf); its composer writes to `r` and can switch to another of its chats. */
export function chatCompose(r: Room, m: RoomModel, t: MergedTimeline | null = null) {
  // Still editing while the message itself is not loaded (a limited sync drops what is held): Enter never sends the edit as a new message.
  const editing = S.editing?.room === r.id;
  const reply = S.replyTo?.room === r.id ? m.byId.get(S.replyTo.event) : null;
  const files = S.attach.get(r.id) || [];
  const area = h('textarea', {
    rows: 1,
    value: S.drafts.get(r.id) || '',
    placeholder: mirrorCopyOf(r)?.kind === 'group' ? T`Len pre: ${mirrorCopyOf(r)!.people.map((p) => p.name).join(', ')}` : msChannelHint(r) || T('Napíš správu…'),
    'data-root': r.id,
    oninput: (e: Event & { target: HTMLTextAreaElement }) => {
      const before = S.drafts.get(r.id) || '';
      const was = slashWord(before);
      setDraft(r.id, e.target.value);
      // An app's chat from the phone: the first letter in an empty box fixes whom the answer goes to, the person the
      // note named, shown as a reply from then on; a message that comes meanwhile changes nothing. A draft kept from
      // before (a reload) names no one: Karchi picks with Odpovedať.
      if (r.app === 'phone' && S.replyTo?.room !== r.id && !before.trim() && e.target.value.trim()) {
        const to = phoneTarget(r);
        if (to) S.replyTo = { room: r.id, event: to.event_id };
      }
      typingNote(r, e.target.value);
      typedSoon();
      if (!e.target.value.trim() && !(S.attach.get(r.id) || []).length) { boxFrom.delete(r.id); doneBoxStash(r.id); }
      if (!e.target.value.trim()) picked.delete(r.id); // an emptied box forgets who its names were
      autosize(e.target);
      const word = colonWord(e.target.value, e.target.selectionStart!);
      const colonWas = S.colon?.room === r.id ? S.colon.word : '';
      S.colon = word ? { room: r.id, word, at: e.target.selectionStart!, index: 0 } : null;
      const who = canMention(r) ? atWord(e.target.value, e.target.selectionStart!) : null;
      const whoWas = S.mention?.room === r.id ? S.mention.word : null;
      S.mention = who != null ? { room: r.id, word: who, at: e.target.selectionStart!, index: 0 } : null;
      // The lists of commands, emoji and people follow what is typed.
      if (slashWord(e.target.value) !== was || word !== colonWas || who !== whoWas || !before.trim() !== !e.target.value.trim()) drawBoxSoon(r);
    },
    // A list opening under the box (@names, :emoji) blurs it for a moment; only a box that stays without the keys stops.
    onblur: () => setTimeout(() => { if (typingOut && (!document.hasFocus() || (document.activeElement as HTMLElement | null)?.dataset?.root !== typingOut.room)) typingStop(); }),
    onfocus: () => { if (S.pick) { S.pick = null; renderChatSoon(); } }, // the keys are back in the box: no message is picked
    onkeydown: (e: KeyboardEvent & { target: HTMLTextAreaElement }) => {
      const draft = S.drafts.get(r.id) || '';
      const found = colonHits(r);
      if (found.length) {
        const c = S.colon!;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); c.index = (c.index + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; drawBox(r); return; }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); useColon(r, found[c.index] || found[0]!); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); c.off = true; drawBox(r); return; }
        if (/^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) { S.colon = null; renderChatSoon(); } // the cursor leaves the word
      }
      const people = mentionHits(r);
      if (people.length) {
        const a = S.mention!;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); a.index = (a.index + (e.key === 'ArrowDown' ? 1 : -1) + people.length) % people.length; drawBox(r); return; }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); useMention(r, (people[a.index] || people[0]!).id); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); a.off = true; drawBox(r); return; }
        if (/^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) { S.mention = null; renderChatSoon(); }
      }
      const hits = slashHits(draft);
      if (e.key === 'Tab' && hits.length) { e.preventDefault(); useSlash(r, hits[0]!); return; }
      // ↑ in an empty box picks the newest message (chatKey); E then edits Karchi's own.
      if (e.key === 'ArrowUp' && !e.target.value && !files.length && !S.editing) return;
      if (e.key !== 'Enter' || (e.shiftKey && !e.ctrlKey && !e.metaKey) || e.altKey) return;
      e.preventDefault();
      if (e.repeat) return; // a held Enter (one that picked a chat a moment ago) sends nothing
      if (editing) return saveEdit(r);
      // A command is the first word: what follows it is the message, or for /gif what to look for.
      const cmd = SLASH.find(([name]) => new RegExp(`^/${name}(\\s|$)`, 'i').test(draft.trim()));
      if (cmd) {
        const rest = draft.trim().slice(cmd[0].length + 1).trim();
        if (cmd[0] === 'gif') { deleteDraft(r.id); return openGifs(r, rest); }
        setDraft(r.id, rest);
        return openLater(r);
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) return openLater(r); // Ctrl+Shift+Enter: send later
      // Ctrl+Enter sends and archives the chat, as in Beeper, once Weft's server took the whole message (a refusal
      // by the network later brings the chat back: lastFailed).
      const archive = e.ctrlKey || e.metaKey;
      sendChat(r).then((ok) => ok && archive && toggleArchive(entryOf(r.id)));
    },
  });
  const hits = slashHits(S.drafts.get(r.id) || '');
  const found = colonHits(r);
  const people = mentionHits(r);
  // The field's row has a key: a list or an answer that comes over it never takes its place, so the field keeps the keys.
  return h('div', { class: 'ccompose' },
    people.length ? h('div', { class: 'slash mentions', 'data-key': 'people' }, people.map(({ id, server }, i) => h('button', {
      class: `res mini${i === S.mention!.index ? ' on' : ''}`, 'data-key': id, onmousedown: (ev: MouseEvent) => ev.preventDefault(), onclick: () => useMention(r, id),
    }, avatar(r.members.get(id)?.avatar!, mentionLabel(r, id), 28),
    h('div', { class: 'rmeta' }, h('b', {}, mentionLabel(r, id), mentionHint(r, id, server))),
    i === S.mention!.index ? h('kbd', {}, 'Tab') : null))) : null,
    hits.length ? h('div', { class: 'slash', 'data-key': 'commands' }, hits.map(([name, hint], i) => h('button', { class: `res mini${i === 0 ? ' on' : ''}`, onclick: () => useSlash(r, [name]) },
      h('div', { class: 'rmeta' }, h('b', {}, `/${name}`, h('small', {}, hint))), i === 0 ? h('kbd', {}, 'Tab') : null))) : null,
    found.length ? h('div', { class: 'slash', 'data-key': 'emoji' }, found.map((e, i) => h('button', { class: `res mini${i === S.colon!.index ? ' on' : ''}`, onmousedown: (ev: MouseEvent) => ev.preventDefault(), onclick: () => useColon(r, e) },
      h('span', { class: 'eico' }, e), h('div', { class: 'rmeta' }, h('b', {}, emojiNameOf(e))), i === S.colon!.index ? h('kbd', {}, 'Tab') : null))) : null,
    S.scheduling === r.id ? h('div', { class: 'replybar' }, h('span', {}, T('Nahrávam prílohy a plánujem…'))) : null,
    editing ? h('div', { class: 'replybar' },
      h('span', {}, h('b', {}, T('Upravuješ správu')), T(' · Enter uloží, Esc zruší')),
      h('button', { class: 'ghost', title: T('Zrušiť (Esc)'), onclick: endEdit }, icon('close'))) : null,
    reply ? h('div', { class: 'replybar' },
      h('span', {}, T('Odpovedáš '), h('b', {}, memberName(r, reply.sender)), ': ', messageSummary(m, reply)),
      h('button', { class: 'ghost', title: T('Zrušiť (Esc)'), onclick: () => { S.replyTo = null; render(); } }, icon('close'))) : S.replyTo?.room === r.id ? h('div', { class: 'replybar' }, // answered before a reload and not loaded yet: still said
      h('span', {}, T('Odpovedáš na staršiu správu')),
      h('button', { class: 'ghost', title: T('Zrušiť (Esc)'), onclick: () => { S.replyTo = null; render(); } }, icon('close'))) : null,
    stashView(r),
    files.length && boxFrom.get(r.id) ? h('div', { class: 'replybar relayfrom' }, h('span', {}, boxFrom.get(r.id))) : null,
    files.length ? h('div', { class: 'atts' }, files.map((f) => h('div', { class: `att${f.type.startsWith('image/') ? ' pic' : ''}`, title: `${f.name} · ${fileSize(f.size)}` },
      f.type.startsWith('image/') ? h('img', { src: localUrl(f), alt: f.name }) : [h('b', {}, f.name), h('small', {}, fileSize(f.size))],
      h('button', { class: 'attx', title: T('Odobrať'), onclick: () => dropAttachment(r, f) }, icon('close'))))) : null,
    rec?.room === r.id ? recordingBar() : h('div', { class: `crow${editing ? ' editing' : ''}`, 'data-key': 'row' },
      viaSwitch(r, t),
      h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: Event & { target: HTMLInputElement }) => { const files = [...e.target.files!]; e.target.value = ''; takeFiles(files); } }),
      h('button', { class: 'attach', title: T('Pridať obrázok alebo súbor (obrázok vložíš aj Ctrl+V)'), onclick: (e: MouseEvent & { currentTarget: HTMLElement }) => e.currentTarget.parentNode!.querySelector<HTMLInputElement>('input[type=file]')!.click() }, icon('plus')),
      h('button', { class: 'gifbtn', title: 'GIF (aj /gif)', onclick: () => openGifs(r) }, 'GIF'),
      h('button', { class: 'attach emojibtn', title: T('Emoji (aj :meno, napríklad :srdce)'), onmousedown: (e: MouseEvent) => e.preventDefault(), onclick: () => openEmoji(r) }, icon('smile')),
      h('button', { class: 'attach micbtn', title: T('Nahrať hlasovku (Ctrl+Shift+A)'), onclick: toggleRecording }, icon('mic')),
      area,
      !editing && ((S.drafts.get(r.id) || '').trim() || files.length) ? h('button', {
        class: 'gifbtn stashbtn', title: T('Odložiť koncept na neskôr, aj s pripomienkou; uvidíš ho v každom okne (Ctrl+S)'), onclick: () => openStashAsk(r),
      }, icon('clipboard-note'), h('span', {}, T('Odložiť'))) : null,
      h('button', {
        class: 'send', title: editing ? T('Uložiť úpravu (Enter)') : T('Odoslať (Enter). Pravým klikom neskôr (Ctrl+Shift+Enter)'),
        onclick: () => (editing ? saveEdit(r) : sendChat(r)), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); if (!editing) openLater(r); },
      }, icon('arrow-up'))));
}

/** Commands typed at the start of a message. */
export const SLASH: [string, string][] = [['gif', T('Poslať GIF, napríklad /gif mačka')], ['sendlater', T('Odoslať neskôr, čas vyberieš')]];
/** The command word being typed ("/sen"), or '' once a space or anything else follows. */
export const slashWord = (text: string) => (/^\/\S*$/.test(text) ? text : '');
export const slashHits = (text: string) => { const w = slashWord(text).slice(1).toLowerCase(); return slashWord(text) ? SLASH.filter(([name]) => name.startsWith(w)) : []; };
export function useSlash(r: Room, [name]: string[]) {
  setDraft(r.id, `/${name} `);
  S.focusComposer = true;
  const box = document.querySelector<HTMLTextAreaElement>(`[data-root="${CSS.escape(r.id)}"]`);
  if (box) { box.value = `/${name} `; box.setSelectionRange(box.value.length, box.value.length); }
  renderChat();
}
