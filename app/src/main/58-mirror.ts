import { LANG, T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { MIRROR, MIRROR_STATE, type MirrorItem, type MirrorState, announceText, cleanName, introText, shortNames } from '../mirror-text.ts';
import type { CallError, Child, Entry, Ev, GroupPerson, MirrorForm, Obj, Overlay, Room } from '../types.ts';
import { GROUP_NAME_MAX, LINKS, S, appOf, archiveGet, avatar, bareName, call, cmdInput, dmPartner, entries, fileContent, ghostKey, groupFaces, groupInvites, groupNumber, groupPeople, h, hiddenApps, highlighted, isChat, isConnector, isDirect, isNetErr, isNetGroup, joinedPeople, listScroll, loadContacts, mediaFile, nameScore, networkName, norm, openOverlay, putAccount, q, remoteAsk, render, resultRow, roomPic, roomTitle, select, sk, waLogin } from './all.ts';
// ------------------------------------------------------------------ a group for someone without an account there

/* „Pridať niekoho bez účtu…“ in a group's menu (Karchi, 2026-12-16): someone who has no account on the group's network
 * reads it on one they have. Weft makes the copy there (a group of the same name and picture with Karchi and them; on a
 * network whose bridge makes no groups, their one-to-one chat) and writes it into account data sk.karchi.mirror;
 * server/mirror/ on asus then sends each message of the group into the copy and, when Karchi lets them write, theirs
 * into the group through him. How it all reads is app/src/mirror-text.ts. Weft offers it only once that service said it
 * runs (sk.karchi.mirror.state). Nothing is made before Karchi confirms it, as the networks tell people at once. */

/** The networks a copy can go to; only these bridges make a group (the Meta ones from three people up, with Karchi). */
const TO = ['whatsapp', 'messenger', 'instagram', 'discord', 'teams', 'matrix', 'priamo'];
const GROUP_FROM: Record<string, number> = { whatsapp: 1, messenger: 2, instagram: 2 };

const items = (): MirrorItem[] => (S.account[MIRROR] as { items?: MirrorItem[] } | undefined)?.items || [];
export const mirrorOffered = () => !!S.account[MIRROR_STATE];
const stateOf = (it: MirrorItem) => (S.account[MIRROR_STATE] as { items?: Record<string, MirrorState | undefined> } | undefined)?.items?.[it.id];
export const liveMirrors = () => items().filter((it) => it.status !== 'ended');
const mirrorsOf = (r: Room) => liveMirrors().filter((it) => it.room === r.id);
export const mirrorCopyOf = (r: Room | null | undefined) => (r ? liveMirrors().find((it) => it.to_room === r.id) : undefined);
const names = (it: Pick<MirrorItem, 'people'>) => it.people.map((p) => p.name).join(', ');
const netName = (net: string) => appOf(net)?.name || '';
const iconOf = (net: string) => h('img', { src: appOf(net)?.icon, alt: appOf(net)?.name || '' });
/** What the service marks every message with that it sends as Karchi. */
export const mirrorMark = (ev: Ev | null | undefined) => ev?.content?.[MIRROR] as { item: string; kind: string; from?: string } | undefined;
/** Someone else's words that went out in Karchi's name: not the copy's first message nor its notes. */
export const mirrorWords = (ev: Ev) => ['copy', 'out', 'edit', 'react', 'history'].includes(mirrorMark(ev)?.kind || '');

let roomsMemo: { of: unknown; ids: Set<string> } = { of: null, ids: new Set() };
/** Whether messages go into this chat in Karchi's name: the server's unread count starts over at each of them. */
export function mirrorRoom(id: string) {
  const of = S.account[MIRROR];
  if (roomsMemo.of !== of) roomsMemo = { of, ids: new Set(liveMirrors().flatMap((it) => [it.room, it.to_room])) };
  return roomsMemo.ids.has(id);
}
/** When Karchi last wrote into the chat himself, not through a copy. */
export const ownLast = (evs: Ev[]) => evs.findLast((ev) => ev.sender === S.userId && !mirrorMark(ev))?.origin_server_ts || 0;

/** Changes the list as it is on asus now, so two windows never undo each other. */
async function saveMirrors(change: (list: MirrorItem[]) => MirrorItem[]) {
  const now = await call<{ items?: MirrorItem[] }>('GET', `/user/${q(S.userId!)}/account_data/${MIRROR}`)
    .catch((err: CallError) => (err.status === 404 ? {} : isNetErr(err) ? { items: items() } : Promise.reject(err)) as { items?: MirrorItem[] });
  await putAccount(MIRROR, { items: change(now.items || []) });
  render();
}
const patch = (it: MirrorItem, to: Partial<MirrorItem>) => saveMirrors((list) => list.map((x) => (x.id === it.id ? { ...x, ...to } : x)))
  .catch((err: CallError) => { alert(T`Neuložilo sa: ${err.message}`); render(); });

// ---- its picture and its history

/** The group's picture for its copy: its own, else the two faces Weft shows for it, drawn into one; '' without any. */
async function pictureFor(r: Room) {
  const own = r.state.get('m.room.avatar|')?.url;
  const faces = groupFaces(r);
  if (own || !faces.length) return own || '';
  const pics = await Promise.all(faces.map(async ([mxc]) => { const img = new Image(); img.src = (await mediaFile(mxc)) || ''; await img.decode(); return img; }));
  const size = 640, d = size * 0.56;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = canvas.getContext('2d')!;
  const disc = (x: number, r2: number) => { g.beginPath(); g.arc(x, x, r2, 0, 2 * Math.PI); };
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  // Both stay inside the circle every app cuts a group's picture to.
  pics.forEach((img, i) => {
    const at = size * (i ? 0.61 : 0.39), side = Math.min(img.naturalWidth, img.naturalHeight);
    disc(at, d / 2 + size * 0.02);
    g.fill();
    g.save();
    disc(at, d / 2);
    g.clip();
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, at - d / 2, at - d / 2, d, d);
    g.restore();
  });
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  return blob ? (await fileContent(new File([blob], 'skupina.jpg', { type: 'image/jpeg' }))).url : '';
}

/** What asus holds of a group, read once its form or settings show: messages, files, the first one's time. */
type Held = { total: number; files: number; first: number | null };
const heldOf = new Map<string, Held | null>(); // null while it is asked or when it could not be read
function groupHistory(room: string) {
  if (!heldOf.has(room)) {
    heldOf.set(room, null);
    Promise.all([archiveGet<{ total?: number; first?: number | null }>(`/_archive/stats?room=${q(room)}`), archiveGet<{ total?: number }>(`/_archive/rooms/${q(room)}/media?limit=1`)])
      .then(([s, m]) => { heldOf.set(room, { total: s.total || 0, files: m.total || 0, first: s.first ?? null }); if (S.overlay?.kind === 'mirror' || S.overlay?.kind === 'settings') render(); })
      .catch(() => { setTimeout(() => heldOf.delete(room), 10e3); });
  }
  return heldOf.get(room);
}
/** How long it takes at the service's pace (server/mirror/past.ts: a message each 6 s, some ten old ones in it, 600 a day). */
function howLong(total: number, files: number) {
  const sends = Math.ceil(total / 10) + files, min = Math.ceil(sends / 10);
  return sends > 600 ? T`${Math.ceil(sends / 600)} d` : min >= 60 ? T`${Math.round(min / 60)} h` : T`${min} min`;
}
function historyNote(room: string, files: boolean) {
  const x = groupHistory(room);
  return [x?.first ? T`Správ: ${x.total}, od ${new Date(x.first).toLocaleDateString(LANG === 'en' ? 'en-GB' : 'sk')}.` : '', T('Pri každej bude v texte jej čas.'), x?.first ? T`Potrvá asi ${howLong(x.total, files ? x.files : 0)}.` : ''].filter(Boolean).join(' ');
}
const filesNote = (room: string) => { const x = groupHistory(room); return x ? T`Spolu: ${x.files}` : null; };

// ---- making one

/** A group of a network whose messages can be copied. */
export const canMirror = (r: Room | null | undefined): r is Room => !!r && !!r.app && mirrorOffered() && !!isChat(r) && !r.archiveOnly && !isConnector(r) && r.app !== 'edupage' && isNetGroup(r) && !mirrorCopyOf(r);

export function openMirror(r: Room) {
  openOverlay('mirror', { contacts: [], group: { name: '', picked: [], state: 'idle', error: '', checking: '' }, mirror: { room: r.id, step: 'who', write: false, announce: null } satisfies MirrorForm });
  void loadContacts(S.overlay!);
}
export const openMirrorItem = (id: string) => openOverlay('mirror', { item: id });

const netOfPick = (x: GroupPerson) => x.app || 'whatsapp';
const linked = (net: string) => (net === 'priamo' ? !!S.links.matrix?.length : !!S.links[net]?.length) && !hiddenApps().has(net);
/** The people a copy can be for: whoever Karchi has a chat with on another network, then WhatsApp's contacts. */
function mirrorPeople(o: Overlay, r: Room): GroupPerson[] {
  const out: GroupPerson[] = [];
  const seen = new Set<string>();
  for (const e of entries(true, true)) {
    const x = e.kind === 'room' ? e.room : null;
    if (!x || x.archiveOnly || !TO.includes(x.app!) || x.app === r.app || !linked(x.app!) || !isDirect(x) || isNetGroup(x)) continue;
    const p = dmPartner(x);
    const key = p && (ghostKey(p[0]) || `${x.app}:${p[0]}`);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: p[0], key, name: bareName(roomTitle(x)), avatar: p[1].avatar, sortTs: e.sortTs, app: x.app!, room: x.id });
  }
  if (r.app !== 'whatsapp' && linked('whatsapp')) for (const x of groupPeople(o)) if (!seen.has(x.key)) out.push({ ...x, name: bareName(x.name), app: 'whatsapp' });
  return out;
}

const kindFor = (picked: GroupPerson[]): MirrorItem['kind'] => (picked.length >= (GROUP_FROM[netOfPick(picked[0]!)] ?? Infinity) ? 'group' : 'dm');
/** How a person signs into the group: their own name on their network, not the nickname Karchi gave them. */
const publicName = (x: GroupPerson) => cleanName((x.room && S.rooms.has(x.room) && networkName(S.rooms.get(x.room)!, x.id)) || x.name);
function draftItem(o: Overlay, r: Room): MirrorItem {
  const f = o.mirror!, picked = o.group!.picked;
  return {
    id: crypto.randomUUID(), room: r.id, to_room: '', kind: kindFor(picked), net: r.app!, to_net: netOfPick(picked[0]!), name: roomTitle(r, false),
    people: picked.map((x) => ({ id: x.id, name: publicName(x) })), write: f.write, sign: true, ...(f.announce ?? f.write ? { announce: true } : {}), ...(f.history ? { history: { files: f.files !== false } } : {}), ...(f.seen ? { seen: true } : {}), ...(f.readers ? { readers: true } : {}), at: Date.now(), status: 'on',
  };
}

function pick(o: Overlay, x: GroupPerson) {
  const g = o.group!;
  g.picked = g.picked.some((p) => p.key === x.key) ? g.picked.filter((p) => p.key !== x.key) : [...g.picked, x];
  g.error = '';
  toStep(o, g.picked.length ? 'how' : 'who');
}
export function toStep(o: Overlay, step: MirrorForm['step']) {
  o.mirror!.step = step;
  Object.assign(o, { query: '', index: 0 });
  render();
  document.querySelector<HTMLElement>('.cmd.mirror [data-root="__overlay"]')?.focus();
}
async function pickNumber(o: Overlay, number: string) {
  await groupNumber(o, number);
  if (S.overlay === o && o.group!.picked.length && !o.group!.error && !o.query) toStep(o, 'how');
}

const cut = (name: string) => { let out = name; while (new TextEncoder().encode(out).length > GROUP_NAME_MAX) out = [...out].slice(0, -1).join(''); return out.trim(); };
const loginFor = (net: string) => (net === 'whatsapp' ? waLogin() : (S.links[net] || []).find((l) => ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event as string | undefined) || 'CONNECTED')));
/** The network's group with the same name and picture. The Meta bridges take them only once it exists. */
async function makeGroup(it: MirrorItem, r: Room, picked: GroupPerson[]) {
  const app = LINKS.find((a) => a.id === it.to_net)!;
  const login = loginFor(it.to_net);
  if (!login) throw new Error(T`${app.name} nie je pripojený.`);
  const picture = await pictureFor(r).catch(() => ''); // without it the copy still works
  const whole = it.to_net === 'whatsapp';
  const data = await call<{ mxid?: string; failed_participants?: Record<string, Parameters<typeof groupInvites>[0][number][1]> }>('POST', `/create_group/group?user_id=${q(S.userId!)}&login_id=${q(login.id)}`,
    { ...(whole ? { name: { name: cut(it.name) }, ...(picture ? { avatar: { url: picture } } : {}) } : {}), participants: picked.map((x) => x.id) }, app.base);
  if (!data.mxid) throw new Error(T('most nevrátil chat skupiny'));
  if (!whole) for (const [type, content] of [['m.room.name', { name: it.name }], ...(picture ? [['m.room.avatar', { url: picture }]] : [])] as [string, Obj][])
    await call('PUT', `/rooms/${q(data.mxid)}/state/${type}`, content).catch(() => {}); // without them the copy still works
  return { room: data.mxid, failed: Object.entries(data.failed_participants || {}) };
}
async function makeChat(it: MirrorItem, x: GroupPerson) {
  if (x.room) return x.room;
  const app = LINKS.find((a) => a.id === it.to_net)!;
  const data = await call<{ dm_room_mxid?: string }>('POST', `/create_dm/${q(x.id)}?user_id=${q(S.userId!)}`, {}, app.base);
  if (!data.dm_room_mxid) throw new Error(T('most chat neotvoril'));
  return data.dm_room_mxid;
}

export async function createMirror(o: Overlay) {
  const g = o.group!, f = o.mirror!, r = S.rooms.get(f.room);
  if (!r || g.state === 'creating') return;
  if (!g.picked.length) return toStep(o, 'who');
  const it = draftItem(o, r);
  if (it.kind === 'dm' && it.people.length > 1) { g.error = T`${netName(it.to_net)} skupinu spraviť nedovolí, nechaj len jedného človeka.`; return render(); }
  if (it.kind === 'dm' && liveMirrors().some((x) => x.to_room === g.picked[0]!.room && x.room === r.id)) { g.error = T('Tento človek už skupinu číta.'); return render(); }
  const ask = f.made ? '' : it.kind === 'group' ? T`Vytvoriť skupinu „${it.name}“ (${netName(it.to_net)}) s: ${names(it)}? Hneď sa to ukáže aj tam a začnú chodiť správy.`
    : T`Posielať správy zo skupiny „${it.name}“ do chatu s: ${names(it)}? Prvá správa odíde hneď.`;
  if (ask && !confirm(ask)) return;
  Object.assign(g, { state: 'creating', error: '' });
  render();
  let failed: Parameters<typeof groupInvites>[0] = [];
  try {
    if (!f.made) {
      if (it.kind === 'group') { const made = await makeGroup(it, r, g.picked); f.made = made.room; failed = made.failed; }
      else f.made = await makeChat(it, g.picked[0]!);
    }
    const item = { ...it, to_room: f.made!, at: Date.now() };
    const add = (list: MirrorItem[]) => [...list.filter((x) => x.id !== item.id), item];
    await saveMirrors(add);
    // Another window that saved its list at the same moment may have written over it: the copy's people would wait in vain.
    setTimeout(() => { if (!items().some((x) => x.id === item.id)) void saveMirrors(add).catch(() => {}); }, 3000);
    if (S.overlay === o) S.overlay = null;
    render();
  } catch (err) {
    g.error = f.made ? T`Skupina je vytvorená, ale prenos sa neuložil: ${(err as CallError).message}. Skús to znova, druhá nevznikne.` : T`Nepodarilo sa: ${(err as CallError).message || T('neznáma chyba')}`;
    if (S.overlay === o) render(); else alert(g.error);
  } finally { g.state = 'idle'; }
  if (failed.length) await groupInvites(failed, g.picked);
}

function whoView(o: Overlay, r: Room) {
  const g = o.group!;
  const net = g.picked[0] && netOfPick(g.picked[0]);
  const query = norm(o.query!).trim();
  const people = mirrorPeople(o, r).filter((x) => !g.picked.some((p) => p.key === x.key) && (!net || x.app === net))
    .map((x) => ({ x, score: query ? nameScore(x.name, query) : 0 })).filter((p) => p.score >= 0)
    .sort((a, b) => a.score - b.score || b.x.sortTs! - a.x.sortTs!).slice(0, 40).map((p) => p.x);
  const ask = remoteAsk('whatsapp', o.query!);
  const number = r.app !== 'whatsapp' && (!net || net === 'whatsapp') && linked('whatsapp') && ask.kind === 'id' ? ask.value : '';
  o.flat = [...(number ? [() => void pickNumber(o, number)] : []), ...people.map((x) => () => pick(o, x))];
  if (o.index! >= o.flat.length) o.index = 0;
  const shift = number ? 1 : 0;
  return [
    cmdInput(o, number || linked('whatsapp') && r.app !== 'whatsapp' ? T('Meno alebo číslo na WhatsApp') : T('Meno')),
    h('div', { class: 'rnote dim' }, T`Kto má čítať skupinu „${roomTitle(r)}“ bez účtu na sieti ${netName(r.app!)}?`),
    h('div', { class: 'results', ...listScroll(o) },
      number ? resultRow(o, null, 0, [
        h('div', { class: 'avwrap' }, h('div', { class: 'icon grpicon' }, icon('plus')), h('img', { class: 'badge', src: appOf('whatsapp')?.icon, alt: '' })),
        h('div', { class: 'rmeta' }, h('b', {}, `+${number}`), h('small', {}, g.checking === number ? T('Overujem na WhatsAppe…') : T('WhatsApp najprv overí, či toto číslo má'))),
      ]) : null,
      people.map((x, i) => resultRow(o, x, i + shift, [
        h('div', { class: 'avwrap' }, avatar(x.avatar!, x.name, 40), h('img', { class: 'badge', src: appOf(x.app)?.icon, alt: '' })),
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(x.name, o.query!)), h('small', {}, appOf(x.app)?.name || '')),
      ])),
      people.length || number ? null : h('div', { class: 'empty' }, linked('whatsapp') && r.app !== 'whatsapp' ? T('Nikoho takého nepoznám. Napíš celé číslo na WhatsApp s predvoľbou.') : T('Nikoho takého na iných sieťach nepoznám.'))),
    h('div', { class: 'rnote grperr' }, g.error),
  ];
}

/** Who sees that Karchi read the group when someone writes through him: these networks mark it read by themselves. */
const readsItself = (net: string) => ['messenger', 'instagram'].includes(net);
const writeNote = (it: MirrorItem) => [T`Odíde to od teba a začne sa menom: „${shortNames([['x', it.people[0]?.name || '']]).get('x')!}: …“`,
  readsItself(it.net) ? T`${netName(it.net)} pri tom skupinu označí ako prečítanú tebou.` : ''].filter(Boolean).join(' ');
/** Everyone in a group by the name the service finds, Karchi first (his messages come to the copy under his name too). */
const namesIn = (r: Room): [string, string][] => {
  const own = r.members.get(S.userId!)?.name || S.names.get(S.userId!) || '';
  return [...(own ? [[S.userId!, own] as [string, string]] : []), ...joinedPeople(r).map(([id]): [string, string] => [id, networkName(r, id)])];
};
function howView(o: Overlay, r: Room) {
  const g = o.group!, f = o.mirror!;
  const it = draftItem(o, r);
  const busy = g.state === 'creating';
  const min = GROUP_FROM[it.to_net];
  const members = [...shortNames(namesIn(r)).values()];
  const where = it.kind === 'group' ? T`Vznikne skupina (${netName(it.to_net)}) s rovnakým menom a fotkou: ty a ${names(it)}.`
    : min ? T`${netName(it.to_net)} spraví skupinu až pre dvoch ďalších ľudí. S jedným pôjdu správy do vášho chatu.`
      : T`${netName(it.to_net)} skupinu spraviť nedovolí, správy pôjdu do vášho chatu.`;
  return h('div', { class: 'mirrorform', tabindex: -1, 'data-root': '__overlay', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void createMirror(o); } } },
    h('div', { class: 'setpane', 'data-scroll': 'mirror:how' },
      h('div', { class: 'mirrorhead' }, roomPic(r, roomTitle(r), 40), h('div', { class: 'rmeta' }, h('b', {}, it.name), h('small', {}, iconOf(it.net), icon('arrow-right'), iconOf(it.to_net), names(it)))),
      h('p', { class: 'mirrorwhere' }, where),
      h('div', { class: 'mirrorpicks' },
        g.picked.map((p) => h('button', { class: 'chip on', 'data-key': p.key, title: T('Odobrať'), disabled: busy || !!f.made, onclick: () => pick(o, p) }, `${p.name} ×`)),
        min ? h('button', { class: 'chip', disabled: busy || !!f.made, onclick: () => toStep(o, 'who') }, T('Pridať ďalšieho')) : null),
      sk.section('',
        sk.toggle({ label: T('Môže písať do skupiny'), on: f.write, disabled: busy, change: (on) => { f.write = on; render(); }, note: f.write ? writeNote(it) : T('Do skupiny sa z kópie nič nedostane.') }),
        sk.toggle({ label: T('Povedať to skupine'), on: !!(f.announce ?? f.write), disabled: busy, change: (on) => { f.announce = on; render(); }, note: T`Od teba tam príde: „${announceText(it)}“` }),
        sk.toggle({ label: T('Poslať celú históriu'), on: !!f.history, disabled: busy, change: (on) => { f.history = on; render(); }, note: f.history ? historyNote(r.id, f.files !== false) : T('Kópia začne až novými správami.') }),
        seenRow(it, (on) => { f.seen = on; render(); }, busy),
        readersRow(it, (on) => { f.readers = on; render(); }, busy),
        f.history && groupHistory(r.id)?.files !== 0 ? sk.toggle({ label: T('Aj staré fotky a súbory'), on: f.files !== false, disabled: busy, change: (on) => { f.files = on; render(); }, note: f.files !== false ? filesNote(r.id) : T('Namiesto nich bude v texte, že tam boli.') }) : null),
      h('h3', {}, T('Prvá správa v kópii')),
      h('div', { class: 'mirrorintro' }, introText(it, members))),
    h('div', { class: 'grpform' },
      h('small', { class: 'mirrorerr', role: 'alert' }, g.error),
      h('button', { class: 'chip go', disabled: busy, onclick: () => void createMirror(o) }, busy ? T('Vytváram…') : it.kind === 'group' ? T('Vytvoriť skupinu') : T('Začať posielať'))));
}

export function mirrorView(o: Overlay): Child {
  if (o.item) {
    const it = items().find((x) => x.id === o.item);
    if (!it || it.status === 'ended') return h('div', { class: 'empty' }, T('Táto kópia skončila.'));
    return h('div', { class: 'mirrorform', tabindex: -1, 'data-root': '__overlay' },
      h('div', { class: 'setpane', 'data-scroll': 'mirror:item' },
        h('div', { class: 'mirrorhead' }, S.rooms.get(it.room) ? roomPic(S.rooms.get(it.room)!, it.name, 40) : avatar('', it.name, 40),
          h('div', { class: 'rmeta' }, h('b', {}, it.name), h('small', {}, iconOf(it.net), icon('arrow-right'), iconOf(it.to_net), names(it)))),
        sk.section('', mirrorRows(it))));
  }
  const r = S.rooms.get(o.mirror!.room);
  if (!r) return null;
  return o.mirror!.step === 'how' && o.group!.picked.length ? howView(o, r) : whoView(o, r);
}

// ---- managing one

const go = (id: string) => { S.overlay = null; S.panel = null; select(id); render(); };
function standing(it: MirrorItem) {
  const s = stateOf(it);
  if (it.status === 'paused') return T('Pozastavené. Čo medzitým v skupine príde, sa už nepošle.');
  if (s?.left) return T('V kópii okrem teba nikto nie je, správy stoja.');
  return !s?.sent && !s?.waiting ? T('Zatiaľ v skupine nič nové neprišlo.') : s.waiting ? T`Poslané: ${s.sent} · čaká: ${s.waiting}` : T`Poslané: ${s.sent}`;
}
/** The whole history of a copy that already runs: sent when Karchi turns it on, held when he turns it off. */
function historyRows(it: MirrorItem): Child[] {
  const p = stateOf(it)?.history, on = !!it.history && !it.history.stop;
  const lost = p?.lost ? T` · neprešlo: ${p.lost}` : '';
  if (it.history && p?.ready && !p.left) return [sk.row({ key: 'history', label: T('Celá história'), note: p.total ? T`Odoslaná, správ: ${p.total - (p.lost || 0)}` + lost : T('Staršie správy Weft nemá.') })];
  const went = p?.ready ? T`Odoslané: ${p.total - p.left - (p.lost || 0)} z ${p.total}` + lost : '';
  const turn = (yes: boolean) => {
    if (yes && !it.history && !confirm(T`Poslať celú históriu skupiny „${it.name}“ pre: ${names(it)}? ${historyNote(it.room, true)}`)) return render();
    void patch(it, { history: { files: it.history?.files ?? true, ...(yes ? {} : { stop: true }) } });
  };
  return [
    sk.toggle({ key: 'history', label: T('Poslať celú históriu'), on, change: turn,
      note: !it.history ? historyNote(it.room, true) : !on ? [T('Zastavené.'), went].filter(Boolean).join(' ') : p?.ready ? `${went}${p.tomorrow ? T(' · zvyšok zajtra') : ''}` : T('Zbieram staré správy…') }),
    on && groupHistory(it.room)?.files !== 0 ? sk.toggle({ key: 'history-files', label: T('Aj staré fotky a súbory'), on: it.history!.files, change: (files) => void patch(it, { history: { files } }), note: it.history!.files ? filesNote(it.room) : T('Namiesto nich bude v texte, že tam boli.') }) : null,
  ];
}
/** A copy made while Weft had no picture of the group (or whose network refused it) gets it by a click: its people see it change. */
function pictureRow(it: MirrorItem): Child {
  const group = S.rooms.get(it.room), copy = S.rooms.get(it.to_room);
  if (it.kind !== 'group' || !group || !copy || copy.state.get('m.room.avatar|')?.url || !(group.state.get('m.room.avatar|')?.url || groupFaces(group).length)) return null;
  return sk.row({ key: 'picture', label: T('Kópia nemá fotku'), note: T('Dostane tú istú, akú má skupina.'), control: h('button', { class: 'ghost', onclick: () => {
    pictureFor(group).then((url) => call('PUT', `/rooms/${q(copy.id)}/state/m.room.avatar`, { url })).catch((err: CallError) => alert(T`Nepodarilo sa: ${err.message || T('neznáma chyba')}`));
  } }, T('Dať fotku')) });
}
/** Whether the group sees how far they read: Karchi's reaction with their sign on the newest message they read. */
function seenRow(it: MirrorItem, change: (on: boolean) => void, disabled = false): Child {
  const signs = stateOf(it)?.signs || [];
  const who = signs.length ? `${signs.map((s) => `${s.sign} ${s.name}`).join(' · ')}. ` : '';
  return sk.toggle({ key: 'seen', label: T('Ukázať skupine, pokiaľ čítajú'), on: !!it.seen, disabled, change,
    note: it.seen ? who + T('Znak si zmenia v kópii správou /znak 🦊. Reakcia môže autorovi správy zazvoniť.')
      : T('Na najnovšej správe, ktorú už majú prečítanú, bude od teba reakcia 👁️ a bude sa posúvať.') });
}
/** They may see who of the group read what (server/mirror/readers.ts): by asking /videli, or reactions they turn on. */
function readersRow(it: MirrorItem, change: (on: boolean) => void, disabled = false): Child {
  const react = stateOf(it)?.readers?.react;
  return sk.toggle({ key: 'readers', label: T('Smie vidieť, kto číta'), on: !!it.readers, disabled, change,
    note: !it.readers ? T('V kópii sa spýtajú /videli a dostanú mená, kto zo skupiny správu má prečítanú. Skupina to raz dostane napísané.')
      : `${react ? T('Reakcie na správach majú zapnuté.') : T('Reakcie na správach si zapnú v kópii cez /nastavenia.')} ${T('Vidno to len pri tých, ktorí posielajú potvrdenia o prečítaní.')}` });
}
/** One copy's rows, the same over the chat and in Settings → Správy. */
export function mirrorRows(it: MirrorItem): Child[] {
  const s = stateOf(it);
  const src = S.rooms.get(it.room);
  const members = src ? namesIn(src) : [];
  const short = shortNames(members);
  return [
    sk.row({ label: T('Chaty'), control: [
      h('button', { class: 'ghost', onclick: () => go(it.room) }, T('Skupina')), h('button', { class: 'ghost', onclick: () => go(it.to_room) }, T('Kópia'))] }),
    sk.toggle({ label: T('Posielať správy'), on: it.status === 'on', note: standing(it), change: (on) => void patch(it, on ? { status: 'on', since: Date.now() } : { status: 'paused' }) }),
    sk.toggle({ label: T('Môže písať do skupiny'), on: it.write, change: (on) => void patch(it, { write: on }), note: it.write ? writeNote(it) : T('Do skupiny sa z kópie nič nedostane.') }),
    seenRow(it, (on) => void patch(it, { seen: on })),
    readersRow(it, (on) => void patch(it, { readers: on })),
    ...historyRows(it),
    pictureRow(it),
    it.write ? sk.toggle({ label: T('Podpísať menom'), on: it.sign, change: (on) => void patch(it, { sign: on }), note: it.sign ? null : T('Skupina neuvidí, že to nepíšeš ty.') }) : null,
    s?.held.length ? sk.row({ label: T`Ostalo medzi vami: ${s.held.length}`, note: T('Odpoveď na tvoje slová v kópii. Do skupiny pôjde, keď na ňu príde 👍.') }) : null,
    (s?.failed || []).slice(0, 3).map((f) => sk.row({ key: `fail:${f.event}`, label: f.out ? T('Do skupiny neprešlo') : T('Do kópie neprešlo'), note: f.why })),
    members.length ? sk.more({ id: `mirror-names:${it.id}`, label: T('Mená v kópii') }, () => members.map(([id]) => sk.row({ key: id, label: bareName(networkName(src!, id)), control:
      h('input', { type: 'text', value: it.names?.[id] || '', placeholder: short.get(id), maxlength: 40, 'aria-label': T`Meno v kópii: ${networkName(src!, id)}`, 'data-root': `mirrorname:${it.id}:${id}`,
        onchange: (e: Event) => { const v = cleanName((e.currentTarget as HTMLInputElement).value); const next = { ...it.names, [id]: v }; if (!v) delete next[id]; void patch(it, { names: next }); } }) }))) : null,
    sk.row({ label: T('Skončiť'), note: T('V kópii sa ukáže, že skupina sa sem už neprenáša. Čo už prišlo, ostane.'), control: h('button', { class: 'ghost danger', onclick: () => {
      if (!confirm(T`Skončiť posielanie skupiny „${it.name}“ pre: ${names(it)}?`)) return;
      if (S.overlay?.kind === 'mirror') S.overlay = null;
      void patch(it, { status: 'ended' });
    } }, T('Skončiť')) }),
  ];
}
export function mirrorSettings(): Child {
  const live = liveMirrors();
  return mirrorOffered() && live.length ? sk.section(T('Skupiny pre ľudí bez účtu'),
    live.map((it) => sk.more({ id: `mirror:${it.id}`, label: `${it.name} → ${names(it)}`, note: standing(it), lead: [iconOf(it.net), iconOf(it.to_net)] }, () => mirrorRows(it)))) : null;
}

/** The chat menu's items: a new reader, and each copy there is. */
export const mirrorMenu = (e: Entry | null | undefined): { label: string; run: () => void }[] => {
  const r = e?.kind === 'room' ? e.room : null;
  if (!r || !mirrorOffered()) return [];
  const here = [...mirrorsOf(r), ...(mirrorCopyOf(r) ? [mirrorCopyOf(r)!] : [])];
  return [...(canMirror(r) ? [{ label: T('Pridať niekoho bez účtu…'), run: () => openMirror(r) }] : []), ...here.map((it) => ({ label: T`Kópia pre: ${names(it)}`, run: () => openMirrorItem(it.id) }))];
};
/** The line under a chat's name: who else reads the group, or whose copy this is. */
export function mirrorHint(parts: Room[]): Child {
  const copy = parts.map(mirrorCopyOf).find(Boolean);
  const list = copy ? [copy] : parts.flatMap(mirrorsOf);
  const it = list[0];
  if (!it) return null;
  const paused = list.every((x) => x.status === 'paused');
  const words = copy ? [h('span', {}, T('Kópia skupiny ')), h('b', {}, it.name)]
    : [h('span', {}, paused ? T`Pozastavené na ${netName(it.to_net)}: ` : T`Posiela sa na ${netName(it.to_net)}: `), h('b', {}, list.map(names).join(', '))];
  const why = copy ? T`Čo kto napíše v skupine „${it.name}“, posiela Weft sem, aby to videli: ${names(it)}.`
    : T`Čo tu kto napíše, posiela Weft na ${netName(it.to_net)}, lebo tu nemajú účet: ${list.map(names).join(', ')}.`;
  return h('div', { class: 'mergehint mirrorhint', title: why }, iconOf(copy ? it.net : it.to_net), h('div', { class: 'what' }, words),
    copy ? h('button', { class: 'ghost', onclick: () => go(it.room) }, T('Otvoriť')) : null,
    list.map((x) => h('button', { class: 'ghost', 'data-key': x.id, onclick: () => openMirrorItem(x.id) }, list.length > 1 ? T`Nastaviť: ${names(x)}` : T('Nastaviť'))));
}
